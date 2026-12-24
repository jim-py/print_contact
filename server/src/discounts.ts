import { randomBytes } from "node:crypto";
import type { Express, Request, RequestHandler, Response } from "express";
import { pool } from "./storage.js";
import { CheckoutError } from "./delivery.js";

const today = "(now() AT TIME ZONE 'Europe/Moscow')::date";
const columns = "code,kind,amount,starts::text AS starts,ends::text AS ends";
function normalize(value: unknown) {
  if (typeof value !== "string" || !/^[a-zа-яё0-9_-]{1,32}$/i.test(value.trim()))
    throw new CheckoutError(400, "discount");
  return value.trim().toUpperCase();
}

function date(value: unknown) {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || !/^[1-9]\d{3}-\d\d-\d\d$/.test(value) ||
    !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value)
    throw new CheckoutError(400, "invalid");
  return value;
}

export async function discountFor(value: unknown, gross: number) {
  if (!Number.isSafeInteger(gross) || gross < 1) throw new CheckoutError(400, "invalid");
  const code = normalize(value);
  const {rows: [rule]} = await pool.query(`SELECT kind,amount FROM shop_discounts WHERE code=$1
    AND (starts IS NULL OR starts <= ${today}) AND (ends IS NULL OR ends >= ${today})`, [code]);
  if (!rule) throw new CheckoutError(409, "discount");
  const saving = rule.kind === "percent" ? Number((BigInt(gross) * BigInt(rule.amount) + 50n) / 100n) : rule.amount;
  if (saving < 1 || saving >= gross) throw new CheckoutError(409, "discount_size");
  return {code, saving};
}

export function installDiscounts(app: Express, auth: RequestHandler, limit: RequestHandler,
  handle: (fn: (req: Request, res: Response) => Promise<void>) => RequestHandler) {
  app.post("/checkout/discount", limit, handle(async (req, res) => {
    res.json(await discountFor(req.body?.code, req.body?.gross));
  }));
  app.get("/admin/discounts", auth, handle(async (_req, res) => {
    res.json((await pool.query(`SELECT ${columns} FROM shop_discounts ORDER BY created_at DESC`)).rows);
  }));
  app.post("/admin/discounts", auth, handle(async (req, res) => {
    const {code, kind, amount, starts, ends} = req.body ?? {};
    const start = date(starts), end = date(ends);
    if ((kind !== "fixed" && kind !== "percent") || !Number.isSafeInteger(amount) ||
        amount < 1 || amount > (kind === "percent" ? 99 : 2147483647) || (start && end && start > end))
      throw new CheckoutError(400, "invalid");
    const name = code === "" || code === undefined ? randomBytes(5).toString("hex").toUpperCase() : normalize(code);
    const {rows: [created]} = await pool.query(`INSERT INTO shop_discounts(code,kind,amount,starts,ends)
      VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING ${columns}`, [name, kind, amount, start, end]);
    if (!created) throw new CheckoutError(409, "duplicate");
    res.status(201).json(created);
  }));
}
