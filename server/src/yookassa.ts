import { CheckoutError } from "./delivery.js";

export function settings() {
  const {YOOKASSA_SHOP_ID: shop = "", YOOKASSA_SECRET_KEY: key = "", APP_URL: origin = ""} = process.env;
  const url = URL.parse(origin);
  if (!/^[1-9]\d*$/.test(shop) || !/^test_\S+$/.test(key) || !url || url.username || url.password ||
    url.pathname !== "/" || url.search || url.hash ||
    !(url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))))
    throw new CheckoutError(503, "configuration");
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
  if (shop !== attempt.shop_id) throw new CheckoutError(503, "configuration");
  const id = attempt.payment_id ?? notificationId;
  // Never replay an ambiguous POST beyond the provider's 24-hour guarantee.
  if (!id && Date.now() - attempt.created_at.getTime() >= 23 * 3600000)
    throw new CheckoutError(409, "review");
  const headers: Record<string, string> = {
    Authorization: "Basic " + Buffer.from(shop + ":" + key).toString("base64")
  };
  if (!id) {
    headers["Idempotence-Key"] = attempt.id;
    headers["Content-Type"] = "application/json";
  }
  try {
    const response = await fetch("https://api.yookassa.ru/v3/payments" + (id ? "/" + id : ""), {
      method: id ? "GET" : "POST", headers, redirect: "error", signal: AbortSignal.timeout(9000),
      body: id ? undefined : JSON.stringify(attempt.payload)
    });
    if (!response.ok) throw new Error();
    const p = await response.json();
    if (!validPaymentId(p.id) || (id && p.id !== id) || p.test !== true ||
      p.metadata?.order_id !== attempt.order_id || p.metadata?.attempt_id !== attempt.id ||
      p.amount?.currency !== "RUB" || p.amount.value !== paymentBody(attempt.order_id, attempt.id, total, "").amount.value ||
      !["pending", "waiting_for_capture", "canceled", "succeeded"].includes(p.status) ||
      (p.status === "succeeded" && p.paid !== true)) throw new Error();
    let redirect: string | undefined;
    if (p.status === "pending" && p.confirmation?.type === "redirect") {
      const url = new URL(p.confirmation.confirmation_url);
      if (url.protocol !== "https:" || url.username || url.password || url.port ||
        !/(^|\.)(yoomoney|yookassa)\.ru$/i.test(url.hostname)) throw new Error();
      redirect = url.href;
    }
    return {paymentId: String(p.id), status: String(p.status), redirect};
  } catch {
    throw new CheckoutError(502, "gateway");
  }
}
