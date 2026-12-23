import { CheckoutError } from "./delivery.js";

// Never interpolate provider messages, request data, URLs or exceptions into logs.
function known(value: unknown, allowed: string[]) {
  return allowed.find(item => item === value) ?? "unknown";
}

function configuration(reason: string): never {
  console.error("[YooKassa]", JSON.stringify({operation: "configuration", reason}));
  throw new CheckoutError(503, "configuration");
}

function networkReason(error: unknown) {
  if (error instanceof Error && error.name === "TimeoutError") return "timeout";
  const cause = error instanceof Error ? error.cause : undefined;
  const code = cause && typeof cause === "object" && "code" in cause ? cause.code : undefined;
  return known(code, [
    "ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ECONNRESET", "ENETUNREACH", "EHOSTUNREACH",
    "ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT",
    "UND_ERR_SOCKET", "CERT_HAS_EXPIRED", "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
    "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "ERR_TLS_CERT_ALTNAME_INVALID", "SELF_SIGNED_CERT_IN_CHAIN"
  ]);
}

function rejection(body: unknown) {
  const data = body && typeof body === "object" ? body as Record<string, unknown> : {};
  const code = known(data.code, ["invalid_request", "invalid_credentials", "forbidden", "not_found",
    "too_many_requests", "internal_server_error"]);
  const parameter = known(data.parameter, ["amount", "amount.value", "amount.currency", "capture",
    "confirmation", "confirmation.type", "confirmation.return_url", "return_url", "metadata",
    "metadata.order_id", "metadata.attempt_id", "receipt", "receipt.items", "receipt.customer",
    "payment_method_data", "Idempotence-Key", "idempotence_key", "shop_id"]);
  // Some API errors only identify the affected field in their free-form description.
  const description = typeof data.description === "string" ? data.description : "";
  const hint = /\breceipt\b/i.test(description) ? "receipt" :
    /\breturn_url\b/i.test(description) ? "return_url" :
    /\bidempotence[-_]key\b/i.test(description) ? "idempotence_key" : undefined;
  return {code, parameter, hint};
}

export function settings() {
  const {YOOKASSA_SHOP_ID: shop = "", YOOKASSA_SECRET_KEY: key = "", APP_URL: origin = ""} = process.env;
  const url = URL.parse(origin);
  if (!/^[1-9]\d*$/.test(shop)) configuration("invalid_shop_id");
  if (!/^test_\S+$/.test(key)) configuration("missing_or_invalid_test_key");
  if (!url || url.username || url.password ||
    url.pathname !== "/" || url.search || url.hash ||
    !(url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))))
    configuration("invalid_app_url");
  return {shop, key, origin: url.origin};
}

export function paymentBody(order: string, attempt: string, total: number, origin: string) {
  const value = Math.floor(total / 100) + "." + String(total % 100).padStart(2, "0");
  return {
    amount: {value, currency: "RUB"}, capture: true,
    confirmation: {type: "redirect", return_url: origin + "/checkout/result?order=" + order},
    metadata: {order_id: order, attempt_id: attempt}
  };
}

export type Attempt = {
  id: string; order_id: string; shop_id: string; payment_id: string | null;
  payload: ReturnType<typeof paymentBody>; status: string; created_at: Date;
};

export const validPaymentId = (id: unknown): id is string =>
  typeof id === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(id);

export async function exchange(attempt: Attempt, total: number, notificationId?: string) {
  const {shop, key} = settings();
  if (shop !== attempt.shop_id) configuration("shop_changed");
  const id = attempt.payment_id ?? notificationId;
  const operation = !id ? "create" : notificationId ? "webhook" : "status";
  let http: number | undefined;
  function fail(reason: string, details: Record<string, string | undefined> = {}): never {
    console.error("[YooKassa]", JSON.stringify({operation, http, reason, ...details}));
    if (reason === "idempotency_window_expired") throw new CheckoutError(409, "review");
    throw new CheckoutError(502, "gateway");
  }
  // Never replay an ambiguous POST beyond the provider's 24-hour guarantee.
  if (!id && Date.now() - attempt.created_at.getTime() >= 23 * 3600000)
    fail("idempotency_window_expired");
  const headers: Record<string, string> = {
    Authorization: "Basic " + Buffer.from(shop + ":" + key).toString("base64")
  };
  if (!id) {
    headers["Idempotence-Key"] = attempt.id;
    headers["Content-Type"] = "application/json";
  }
  const response = await fetch("https://api.yookassa.ru/v3/payments" + (id ? "/" + id : ""), {
    method: id ? "GET" : "POST", headers, redirect: "error", signal: AbortSignal.timeout(9000),
    body: id ? undefined : JSON.stringify(attempt.payload)
  }).catch(error => fail("network", {code: networkReason(error)}));
  http = response.status;
  const p = await response.json().catch(error => {
    if (error instanceof SyntaxError) fail("invalid_json");
    fail("response_read_failed", {code: networkReason(error)});
  });
  if (!response.ok) fail("api_rejected", rejection(p));
  if (!validPaymentId(p?.id)) fail("invalid_payment_id");
  if (id && p.id !== id) fail("payment_id_mismatch");
  if (p.test !== true) fail("test_mode_not_confirmed");
  if (p.metadata?.order_id !== attempt.order_id) fail("order_mismatch");
  if (p.metadata?.attempt_id !== attempt.id) fail("attempt_mismatch");
  if (p.amount?.currency !== "RUB") fail("currency_mismatch");
  if (p.amount.value !== paymentBody(attempt.order_id, attempt.id, total, "").amount.value) fail("amount_mismatch");
  if (!["pending", "waiting_for_capture", "canceled", "succeeded"].includes(p.status)) fail("invalid_status");
  if (p.status === "succeeded" && p.paid !== true) fail("payment_not_confirmed");
  let redirect: string | undefined;
  if (p.status === "pending" && p.confirmation?.type === "redirect") {
    const url = typeof p.confirmation.confirmation_url === "string" ? URL.parse(p.confirmation.confirmation_url) : null;
    if (!url || url.protocol !== "https:" || url.username || url.password || url.port ||
      !/(^|\.)(yoomoney|yookassa)\.ru$/i.test(url.hostname)) fail("invalid_confirmation_url");
    redirect = url.href;
  }
  if (p.status === "canceled") {
    const code = known(p.cancellation_details?.reason, [
      "card_expired", "country_forbidden", "deal_expired", "expired_on_capture", "expired_on_confirmation",
      "fraud_suspected", "general_decline", "identification_required", "insufficient_funds", "internal_timeout",
      "invalid_card_number", "invalid_csc", "issuer_unavailable", "loan_application_expired", "loan_declined",
      "loan_declined_by_payer", "payment_method_limit_exceeded", "payment_method_restricted", "permission_revoked",
      "unsupported_mobile_operator", "canceled_by_merchant", "canceled_by_user", "3d_secure_failed"
    ]);
    console.warn("[YooKassa]", JSON.stringify({operation, http, reason: "canceled", code}));
  }
  return {paymentId: String(p.id), status: String(p.status), redirect};
}
