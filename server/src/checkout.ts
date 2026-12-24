import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import type { Express, Request, RequestHandler, Response } from "express";
import type { PoolClient } from "pg";
import { pool } from "./storage.js";
import { CheckoutError, deliveryRates, deliveryOptions, field, points, resolveDelivery, suggestAddress } from "./delivery.js";
import { exchange, paymentBody, paymentMode, settings, validPaymentId, type Attempt } from "./yookassa.js";
import { discountFor, installDiscounts } from "./discounts.js";

function invalid(): never { throw new CheckoutError(400, "invalid"); }

export function contacts(input: Record<string, unknown>) {
  const name = field(input.name, 100);
  const raw = field(input.phone, 32);
  const digits = raw.replace(/[ ()-]/g, "");
  const phone = digits.replace(/^(?:\+7|7|8)(\d{10})$/, "+7$1");
  const email = field(input.email ?? "", 254);
  const network = input.network ?? "telegram";
  const nick = field(input.nickname ?? input.telegram ?? "", 65);
  const nickname = nick.replace(/^@/, "");
  const comment = field(input.comment ?? "", 1000);
  if (name.split(/\s+/).filter(part => /\p{L}/u.test(part)).length < 2 || !/^\+7[3489]\d{9}$/.test(phone) ||
      (email && !/^[^\s@?#]+@[^\s@?#]+\.[^\s@?#]+$/.test(email)) ||
      (network !== "telegram" && network !== "max" && network !== "vk") ||
      (nick && !/^[\p{L}\p{N}_.-]{1,64}$/u.test(nickname))) invalid();
  return {name, phone, email, comment, ...(nickname ? {network, nickname} : {})};
}

type Product = {sku: number | string; title: string; price: number; offer?: string; commentLabel?: string};
async function catalog(skus: string[]) {
  const {rows} = await pool.query(
    "SELECT EXISTS(SELECT 1 FROM ozon_runs WHERE error IS NULL AND finished IS NOT NULL) AS published");
  if (!rows[0].published) {
    const file = new URL("../../client/src/products.json", import.meta.url);
    return JSON.parse(await readFile(file, "utf8")) as Product[];
  }
  const result = await pool.query(`SELECT data,variant,comment_label FROM ozon_products WHERE active AND NOT hidden
    AND (data->>'price')::numeric > 0 AND data->>'sku'=ANY($1)`, [skus]);
  return result.rows.map(({data, variant, comment_label}): Product => ({
    ...data, commentLabel: comment_label, title: variant ? variant.title + " · " + variant.label : data.title
  }));
}

export function kopecks(price: number) {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(price));
  if (!match) invalid();
  const amount = Number(match[1] + (match[2] ?? "").padEnd(2, "0"));
  if (!Number.isSafeInteger(amount) || amount < 1) invalid();
  return amount;
}

async function prepareOrder(input: Request["body"]) {
  const contact = contacts(input.contact ?? {});
  if (!Array.isArray(input.items) || !input.items.length || input.items.length > 100) invalid();
  const skus = input.items.map((item: {sku?: unknown}) => field(item?.sku, 19)) as string[];
  if (new Set(skus).size !== skus.length || skus.some(s => !/^[1-9]\d*$/.test(s))) invalid();
  const products = await catalog(skus);
  let subtotal = 0;
  const items = skus.map((sku, index) => {
    const quantity = input.items[index].quantity;
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 999) invalid();
    const product = products.find(p => String(p.sku) === sku);
    if (!product) throw new CheckoutError(409, "stock");
    const price = kopecks(product.price);
    subtotal += price * quantity;
    const commentLabel = product.commentLabel;
    const item = input.items[index];
    const comment = field(item.comment ?? "", 300);
    if ((commentLabel ?? "") !== (item.commentLabel ?? "") || (commentLabel && !comment))
      throw new CheckoutError(409, "item_comment");
    return {sku, quantity, title: product.title, offer: product.offer ?? "", price,
      ...(commentLabel && {commentLabel, comment})};
  });
  const delivery = await resolveDelivery(input.delivery ?? {}, subtotal);
  if (input.expectedDelivery !== undefined && input.expectedDelivery !== delivery.cost)
    throw new CheckoutError(409, "delivery_price");
  return {contact, delivery, items, subtotal};
}

async function quote(input: Request["body"], ownerHash: string, db: PoolClient,
  prepared: Awaited<ReturnType<typeof prepareOrder>>) {
  const {contact, delivery, items, subtotal} = prepared;
  const gross = subtotal + delivery.cost;
  const applied = input.code ? await discountFor(input.code, gross, ownerHash, db) : null;
  const discount = applied?.discount;
  const total = gross - (discount?.saving ?? 0);
  if (discount && input.expectedDiscount !== discount.saving) throw new CheckoutError(409, "discount");
  if (!Number.isSafeInteger(total)) invalid();
  if (total !== input.expectedTotal || items.some((item, i) => item.price !== input.items[i].expectedPrice))
    throw new CheckoutError(409, "price");
  return {details: {contact, delivery, items, ...(discount && {discount})}, subtotal, total, claimKey: applied?.claimKey};
}

type Order = {
  id: string; number: string; status: string; total: string;
  details: Awaited<ReturnType<typeof quote>>["details"];
};

async function transaction<T>(work: (db: PoolClient) => Promise<T>) {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const result = await work(db);
    await db.query("COMMIT");
    return result;
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally { db.release(); }
}

function owner(req: Request) {
  const token = req.get("X-Checkout-Key") ?? "";
  if (!/^[a-f0-9]{64}$/.test(token)) invalid();
  return createHash("sha256").update(token).digest("hex");
}

async function latest(db: PoolClient, order: string) {
  return (await db.query<Attempt>(
    "SELECT * FROM payment_attempts WHERE order_id=$1 ORDER BY created_at DESC LIMIT 1", [order])).rows[0];
}

// Commit the exact request and its key before any external side effect.
async function reserve(req: Request) {
  const hash = owner(req);
  const config = settings(paymentMode(req.ip));
  const prepared = await prepareOrder(req.body);
  return transaction(async db => {
    const {details, subtotal, total, claimKey} = await quote(req.body, hash, db, prepared);
    await db.query("INSERT INTO shop_orders(id,owner_hash,details,subtotal,total) VALUES ($1,$2,$3,$4,$5) ON CONFLICT(owner_hash) DO NOTHING",
      [randomUUID(), hash, details, subtotal, total]);
    const order = (await db.query<Order>("SELECT * FROM shop_orders WHERE owner_hash=$1 FOR UPDATE", [hash])).rows[0];
    const previous = await latest(db, order.id);
    if (previous && previous.test_mode !== config.test) throw new CheckoutError(409, "changed");
    if (!isDeepStrictEqual(details, order.details)) throw new CheckoutError(409, "changed");
    if (previous && (previous.status !== "canceled" || previous.id !== req.body.retry)) return order.id;
    const id = randomUUID();
    await db.query("INSERT INTO payment_attempts(id,order_id,shop_id,payload,test_mode) VALUES ($1,$2,$3,$4,$5)",
      [id, order.id, config.shop, paymentBody(order.id, id, total, config.origin), config.test]);
    // The unique index arbitrates concurrent claims, including retries of canceled payments.
    try {
      await db.query("UPDATE shop_orders SET status='awaiting_payment',single_use_code=$2,updated_at=now() WHERE id=$1",
        [order.id, claimKey ?? null]);
    } catch (error) {
      if (error instanceof Error && "constraint" in error && error.constraint === "one_order_per_discount")
        throw new CheckoutError(409, "discount");
      throw error;
    }
    return order.id;
  });
}

function summary(order: Order, attempt: Attempt, redirect?: string) {
  return {order: order.id, number: order.number, status: attempt.status, redirect,
    retry: attempt.status === "canceled" ? attempt.id : undefined,
    items: order.status === "paid" ? order.details.items.map(({sku, quantity}) => ({sku, quantity})) : undefined};
}

async function synchronize(id: string, notice?: {id: string; attempt: string}) {
  return transaction(async db => {
    const order = (await db.query<Order>("SELECT * FROM shop_orders WHERE id=$1 FOR UPDATE", [id])).rows[0];
    const attempt = await latest(db, id);
    if (order.status === "paid" || attempt.status === "canceled" ||
      (notice && (notice.attempt !== attempt.id || (attempt.payment_id && attempt.payment_id !== notice.id))))
      return summary(order, attempt);
    const result = await exchange(attempt, Number(order.total), notice?.id);
    const status = result.status;
    await db.query("UPDATE payment_attempts SET payment_id=$1,status=$2,updated_at=now() WHERE id=$3",
      [result.paymentId, status, attempt.id]);
    order.status = status === "succeeded" ? "paid" : status === "canceled" ? "canceled" : "awaiting_payment";
    await db.query("UPDATE shop_orders SET status=$1,updated_at=now() WHERE id=$2", [order.status, id]);
    return summary(order, {...attempt, status}, result.redirect);
  });
}

function throttle(limit: number): RequestHandler {
  const hits = new Map<string, number>();
  let until = 0;
  return (req, res, next) => {
    if (Date.now() >= until) { hits.clear(); until = Date.now() + 60000; }
    const key = req.ip ?? "";
    const count = (hits.get(key) ?? 0) + 1;
    if (count > limit) return void res.status(429).json({error: "limit"});
    hits.set(key, count);
    next();
  };
}

export function installCheckout(app: Express, prepare: () => Promise<void>, auth: RequestHandler) {
  function handle(fn: (req: Request, res: Response) => Promise<void>): RequestHandler {
    return (req, res) => {
      res.set("Cache-Control", "no-store");
      void prepare().then(() => fn(req, res)).catch(error => {
        if (error instanceof CheckoutError) res.status(error.status).json({error: error.code});
        else res.status(503).json({error: "unavailable"});
      });
    };
  }
  installDiscounts(app, auth, throttle(25), owner, handle);
  app.get("/delivery-cost", handle(async (_req, res) => {
    res.json(await deliveryRates());
  }));
  app.put("/admin/delivery-cost", auth, handle(async (req, res) => {
    const {yandex, cdek, ozon, freeFrom} = req.body ?? {};
    const amount = (n: unknown) => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 2147483647;
    if (![yandex, cdek, ozon].every(amount) || (freeFrom !== null && (!amount(freeFrom) || freeFrom === 0))) invalid();
    await pool.query(`INSERT INTO shop_delivery(cost,yandex,cdek,ozon,free_from) VALUES ($1,$1,$2,$3,$4)
      ON CONFLICT(singleton) DO UPDATE SET yandex=excluded.yandex, cdek=excluded.cdek,
        ozon=excluded.ozon, free_from=excluded.free_from`, [yandex, cdek, ozon, freeFrom]);
    res.json({yandex, cdek, ozon, freeFrom});
  }));
  app.post("/checkout/address", throttle(80), handle(async (req, res) => {
    res.json(await suggestAddress(req.body?.query));
  }));
  app.get("/checkout/delivery", handle(async (_req, res) => { res.json(await deliveryOptions()); }));
  app.get("/checkout/points", throttle(40), handle(async (req, res) => {
    res.json(await points(req.query.service, req.query.city));
  }));
  app.post("/checkout/pay", throttle(12), handle(async (req, res) => {
    const order = await reserve(req);
    res.json(await synchronize(order));
  }));
  app.get("/checkout/status", throttle(60), handle(async (req, res) => {
    const row = (await pool.query("SELECT id FROM shop_orders WHERE owner_hash=$1", [owner(req)])).rows[0];
    if (!row) throw new CheckoutError(404, "missing");
    res.json(await synchronize(row.id));
  }));
  app.post("/checkout/webhook", handle(async (req, res) => {
    const {event, object} = req.body ?? {};
    if (!["payment.succeeded", "payment.canceled", "payment.waiting_for_capture"].includes(event) ||
        !validPaymentId(object?.id)) return void res.sendStatus(200);
    // Metadata can locate an early notification, but only a verified GET can change state.
    const {rows} = await pool.query(
      "SELECT id,order_id FROM payment_attempts WHERE payment_id=$1 OR (payment_id IS NULL AND id::text=$2)",
      [object.id, typeof object.metadata?.attempt_id === "string" ? object.metadata.attempt_id : ""]);
    if (rows.length === 1) await synchronize(rows[0].order_id, {id: object.id, attempt: rows[0].id});
    res.sendStatus(200);
  }));
  app.get("/admin/orders", auth, handle(async (_req, res) => {
    res.json((await pool.query(`SELECT number,created_at,status,total,details,
      (SELECT test_mode FROM payment_attempts WHERE order_id=shop_orders.id ORDER BY created_at DESC LIMIT 1) AS test
      FROM shop_orders
      WHERE deleted_at IS NULL ORDER BY number DESC LIMIT 100`)).rows);
  }));
  app.delete("/admin/orders/:number", auth, handle(async (req, res) => {
    const number = req.params.number;
    if (typeof number !== "string" || !/^[1-9]\d{0,18}$/.test(number) || BigInt(number) > 9223372036854775807n) invalid();
    // Keep ownership and payment attempts intact for retries and late notifications.
    const result = await pool.query("UPDATE shop_orders SET deleted_at=now() WHERE number=$1 AND deleted_at IS NULL", [number]);
    res.sendStatus(result.rowCount ? 204 : 404);
  }));
}
