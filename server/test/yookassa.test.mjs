import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { exchange, paymentBody, settings } from "../src/yookassa.ts";

test("YooKassa diagnostics expose only approved fields and preserve checkout errors", async t => {
  const marker = randomUUID();
  const secret = "test" + "_" + marker;
  const privateText = marker + "@example.org\nAuthorization: " + secret;
  const origin = "https://example.org";
  const config = {YOOKASSA_SHOP_ID: "123", YOOKASSA_SECRET_KEY: secret, APP_URL: origin};
  const previous = {...process.env};
  Object.assign(process.env, config);
  t.after(() => {
    for (const key of Object.keys(config)) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });
  const attempt = {
    id: randomUUID(), order_id: randomUUID(), shop_id: config.YOOKASSA_SHOP_ID,
    created_at: new Date(), payment_id: null
  };
  attempt.payload = paymentBody(attempt.order_id, attempt.id, 100, origin);
  const payment = {id: randomUUID(), test: true, amount: attempt.payload.amount,
    metadata: attempt.payload.metadata, status: "pending"};
  const logs = [];
  const capture = (...args) => logs.push(args);
  t.mock.method(console, "error", capture);
  t.mock.method(console, "warn", capture);
  let reply;
  t.mock.method(global, "fetch", async () => reply());

  function check(expected) {
    // Exact equality excludes extra arguments, identifiers, stack traces and raw response data.
    assert.equal(logs.length, 1);
    const args = logs.pop();
    assert.equal(args.length, 2);
    assert.equal(args[0], "[YooKassa]");
    assert.deepEqual(JSON.parse(args[1]), expected);
  }
  async function failure(expected, row = attempt, notification) {
    await assert.rejects(exchange(row, 100, notification), {status: 502, code: "gateway"});
    check(expected);
  }

  process.env.APP_URL = origin + "/" + marker;
  assert.throws(settings, {status: 503, code: "configuration"});
  check({operation: "configuration", reason: "invalid_app_url"});
  process.env.APP_URL = origin;
  reply = () => Response.json({code: "invalid_request", parameter: "receipt", description: privateText}, {status: 400});
  await failure({operation: "create", http: 400, reason: "api_rejected", code: "invalid_request", parameter: "receipt"});
  reply = () => Response.json({code: "invalid_credentials", description: privateText}, {status: 401});
  await failure({operation: "create", http: 401, reason: "api_rejected", code: "invalid_credentials", parameter: "unknown"});
  reply = () => Response.json({code: privateText, parameter: marker, description: "receipt " + privateText}, {status: 400});
  await failure({operation: "create", http: 400, reason: "api_rejected", code: "unknown", parameter: "unknown", hint: "receipt"});
  reply = () => new Response(privateText, {status: 503});
  await failure({operation: "create", http: 503, reason: "invalid_json"});
  reply = () => { throw new DOMException(privateText, "TimeoutError"); };
  await failure({operation: "create", reason: "network", code: "timeout"});
  reply = () => { throw new Error(privateText, {cause: {code: "ENOTFOUND"}}); };
  await failure({operation: "create", reason: "network", code: "ENOTFOUND"});
  reply = () => Response.json({...payment, amount: {currency: "RUB", value: marker}});
  await failure({operation: "webhook", http: 200, reason: "amount_mismatch"}, attempt, payment.id);
  reply = () => Response.json({...payment, test: false});
  await failure({operation: "status", http: 200, reason: "test_mode_not_confirmed"}, {...attempt, payment_id: payment.id});
  reply = () => Response.json({...payment, confirmation: {type: "redirect", confirmation_url: origin + "/" + marker}});
  await failure({operation: "create", http: 200, reason: "invalid_confirmation_url"});
  reply = () => Response.json({...payment, status: "canceled", cancellation_details: {reason: "general_decline", party: marker}});
  assert.equal((await exchange(attempt, 100)).status, "canceled");
  check({operation: "create", http: 200, reason: "canceled", code: "general_decline"});
  reply = () => Response.json({...payment, status: "succeeded", paid: true});
  assert.equal((await exchange(attempt, 100)).status, "succeeded");
  assert.equal(logs.length, 0);
});
