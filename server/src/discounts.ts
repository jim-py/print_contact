import { randomBytes } from "node:crypto";
import type { Express, Request, RequestHandler, Response } from "express";
import type { PoolClient } from "pg";
import { pool } from "./storage.js";
import { CheckoutError } from "./delivery.js";

const today = "(now() AT TIME ZONE 'Europe/Moscow')::date";
const columns = 'claim_key AS id,code,kind,amount,starts::text AS starts,ends::text AS ends,single_use AS "singleUse"';
const fields = `${columns}, (SELECT status FROM shop_orders
  WHERE single_use_code=shop_discounts.claim_key AND status <> 'canceled') AS usage`;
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

export async function discountFor(value: unknown, gross: number, ownerHash?: string, db?: PoolClient) {
  if (!Number.isSafeInteger(gross) || gross < 1) throw new CheckoutError(400, "invalid");
  const code = normalize(value);
  const {rows: [rule]} = await (db ?? pool).query(`SELECT kind,amount,single_use,claim_key FROM shop_discounts WHERE code=$1
    AND (starts IS NULL OR starts <= ${today}) AND (ends IS NULL OR ends >= ${today})
    AND (NOT single_use OR NOT EXISTS (SELECT 1 FROM shop_orders WHERE single_use_code=shop_discounts.claim_key
      AND status <> 'canceled' AND owner_hash IS DISTINCT FROM $2))
    ${db ? "FOR SHARE" : ""}`, [code, ownerHash ?? null]);
  if (!rule) throw new CheckoutError(409, "discount");
  const saving = rule.kind === "percent" ? Number((BigInt(gross) * BigInt(rule.amount) + 50n) / 100n) : rule.amount;
  if (saving < 1 || saving >= gross) throw new CheckoutError(409, "discount_size");
  return {discount: {code, saving, ...(rule.single_use ? {singleUse: true} : {})},
    claimKey: rule.single_use ? rule.claim_key as string : null};
}

export function installDiscounts(app: Express, auth: RequestHandler, limit: RequestHandler, owner: (req: Request) => string,
  handle: (fn: (req: Request, res: Response) => Promise<void>) => RequestHandler) {
  app.post("/checkout/discount", limit, handle(async (req, res) => {
    const {discount} = await discountFor(req.body?.code, req.body?.gross, req.get("X-Checkout-Key") ? owner(req) : undefined);
    res.json(discount);
  }));
  app.get("/admin/discounts", auth, handle(async (_req, res) => {
    res.json((await pool.query(`SELECT ${fields} FROM shop_discounts ORDER BY created_at DESC`)).rows);
  }));
  const save = handle(async (req, res) => {
    const {code, kind, amount, starts, ends, singleUse = false} = req.body ?? {};
    const start = date(starts), end = date(ends);
    if (typeof singleUse !== "boolean" || (kind !== "fixed" && kind !== "percent") || !Number.isSafeInteger(amount) ||
        amount < 1 || amount > (kind === "percent" ? 99 : 2147483647) || (start && end && start > end))
      throw new CheckoutError(400, "invalid");
    const editing = req.method === "PUT";
    const name = !editing && (code === "" || code === undefined) ? randomBytes(5).toString("hex").toUpperCase() : normalize(code);
    if (editing) {
      try {
        const {rows: [updated]} = await pool.query(`UPDATE shop_discounts SET code=$1,kind=$2,amount=$3,
          starts=$4,ends=$5,single_use=$6 WHERE claim_key=$7 RETURNING ${fields}`,
          [name, kind, amount, start, end, singleUse, req.params.id]);
        if (!updated) throw new CheckoutError(404, "missing");
        res.json(updated);
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "23505") throw new CheckoutError(409, "duplicate");
        throw error;
      }
      return;
    }
    const {rows: [created]} = await pool.query(`INSERT INTO shop_discounts(code,kind,amount,starts,ends,single_use)
      VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING ${columns}`, [name, kind, amount, start, end, singleUse]);
    if (!created) throw new CheckoutError(409, "duplicate");
    res.status(201).json(created);
  });
  app.post("/admin/discounts", auth, save);
  app.put("/admin/discounts/:id", auth, save);
  app.delete("/admin/discounts/:id", auth, handle(async (req, res) => {
    const result = await pool.query("DELETE FROM shop_discounts WHERE claim_key=$1", [req.params.id]);
    res.sendStatus(result.rowCount ? 204 : 404);
  }));
}
