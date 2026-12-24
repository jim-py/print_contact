import { createHash, randomUUID } from "node:crypto";
import type { Express, RequestHandler, Response } from "express";
import { pool } from "./storage.js";
import { configured, downloadImage, readCatalog, sitePrice, SyncError, type Product } from "./ozon-api.js";

const history = `SELECT max(finished) FILTER (WHERE error IS NULL) AS updated,
  max(finished) FILTER (WHERE error IS NULL AND full_sync) AS complete,
  max(finished) AS attempted FROM ozon_runs`;

export async function sync(manual: boolean) {
  const db = await pool.connect();
  let locked = false;
  let full = manual;
  try {
    locked = (await db.query("SELECT pg_try_advisory_lock(hashtext('ozon_sync')) AS ok")).rows[0].ok;
    if (!locked) return;
    const {complete, attempted} = (await db.query(history)).rows[0];
    if (!manual && attempted && Date.now() - attempted.getTime() < 15 * 60000) return;
    full ||= !complete || Date.now() - complete.getTime() >= 6 * 3600000;
    const existing = await db.query<{data: Product}>("SELECT data - ARRAY['stock','oldPrice'] AS data FROM ozon_products WHERE active");
    const previous = new Map(existing.rows.map(({data}) => [data.id, data]));
    const products = await readCatalog(previous, full, async source => {
      const hash = createHash("sha256").update(source).digest("hex");
      const hit = await db.query("UPDATE ozon_images SET used_at=now() WHERE hash=$1", [hash]);
      if (!hit.rowCount) {
        const { type, data } = await downloadImage(source);
        await db.query("INSERT INTO ozon_images(hash,mime,content) VALUES ($1,$2,$3)", [hash, type, data]);
      }
      return hash;
    });
    await db.query("BEGIN");
    await db.query("UPDATE ozon_products SET active=false WHERE active");
    // Keep the price from the locked row, including edits made while downloading the catalog.
    await db.query(`INSERT INTO ozon_products(id,data)
      SELECT value->>'id',value FROM jsonb_array_elements($1::jsonb)
      ON CONFLICT(id) DO UPDATE SET
        data=excluded.data || jsonb_build_object('price', ozon_products.data->'price'),
        active=true`, [JSON.stringify(products)]);
    await db.query("INSERT INTO ozon_runs(full_sync,count) VALUES ($1,$2)", [full, products.length]);
    if (full) {
      await db.query(`DELETE FROM ozon_images WHERE used_at < now() - interval '7 days'
        AND hash NOT IN (SELECT jsonb_array_elements_text(data->'photos') FROM ozon_products WHERE active)`);
      await db.query("DELETE FROM ozon_runs WHERE finished < now() - interval '90 days'");
    }
    await db.query("COMMIT");
  } catch (error) {
    await db.query("ROLLBACK");
    const message = error instanceof SyncError ? error.message : "Ошибка обработки данных Ozon или базы данных";
    console.error("Ozon:", message);
    await db.query("INSERT INTO ozon_runs(full_sync,error) VALUES ($1,$2)", [full, message]);
  } finally {
    // Destroy the connection if releasing the session lock fails.
    let destroy = false;
    if (locked) await db.query("SELECT pg_advisory_unlock(hashtext('ozon_sync'))").catch(() => { destroy = true; });
    db.release(destroy);
  }
}

export function installOzon(app: Express, prepare: () => Promise<void>, auth: RequestHandler) {
  let running = false;
  function launch(manual = false) {
    if (!configured() || running) return false;
    running = true;
    void prepare().then(() => sync(manual)).catch(() => console.error("Ozon: PostgreSQL недоступен"))
      .finally(() => { running = false; });
    return true;
  }
  if (configured()) {
    launch();
    setInterval(() => launch(), 60000).unref();
  }

  function unavailable(res: Response) {
    res.status(503).json({ok: false});
  }

  app.get("/products", async (_req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      await prepare();
      if (!(await pool.query(history)).rows[0].updated) return void res.sendStatus(204);
      // Rank before filtering so hiding a variant never shifts its card on the storefront.
      const {rows} = await pool.query(`WITH ranked AS (
          SELECT data,variant,hidden,id,comment_label,
            first_value(display_order) OVER card AS rank,
            first_value(id) OVER card AS anchor
          FROM ozon_products WHERE active
          WINDOW card AS (PARTITION BY coalesce(variant->>'id',id) ORDER BY display_order NULLS LAST,id DESC)
        )
        SELECT data - ARRAY['attributes','complexAttributes','id','stock','oldPrice'] AS product,variant,comment_label
        FROM ranked WHERE NOT hidden AND (data->>'price')::numeric > 0
        ORDER BY rank NULLS LAST,anchor DESC,id DESC`);
      res.json(rows.map(({product, variant, comment_label}) => ({
        ...product, ...(variant && {variant, title: variant.title + " · " + variant.label}),
        ...(comment_label && {commentLabel: comment_label})
      })));
    } catch { unavailable(res); }
  });

  app.get("/products/images/:hash", async (req, res) => {
    if (!/^[a-f0-9]{64}$/.test(req.params.hash)) return void res.sendStatus(404);
    try {
      await prepare();
      const {rows} = await pool.query("SELECT mime,content FROM ozon_images WHERE hash=$1", [req.params.hash]);
      if (!rows.length) return void res.sendStatus(404);
      res.set("Cache-Control", "public, max-age=604800, immutable").type(rows[0].mime).send(rows[0].content);
    } catch { unavailable(res); }
  });

  app.use("/admin/ozon", auth);
  app.get("/admin/ozon", async (_req, res) => {
    try {
      const state = (await pool.query(history)).rows[0];
      const runs = (await pool.query("SELECT * FROM ozon_runs ORDER BY finished DESC LIMIT 20")).rows;
      const products = (await pool.query(`SELECT id,hidden,variant,comment_label AS "commentLabel",data->>'sku' AS sku,data->>'offer' AS offer,
        data->>'title' AS title,data->'price' AS price,data->'photos'->>0 AS photo
        FROM ozon_products WHERE active ORDER BY display_order NULLS LAST, id DESC`)).rows;
      res.set("Cache-Control", "no-store").json({...state, configured: configured(), running, products, runs});
    } catch { unavailable(res); }
  });
  app.post("/admin/ozon/order", async (req, res) => {
    const {group = null, ids} = req.body ?? {};
    if ((group !== null && (typeof group !== "string" || !/^[a-f0-9-]{36}$/.test(group))) ||
        !Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length ||
        ids.some(id => typeof id !== "string" || !/^(?:\d{1,19}|[a-f0-9-]{36})$/.test(id)))
      return void res.sendStatus(400);
    try {
      // Only accept a permutation of the whole current list at the requested level.
      const result = await pool.query(`WITH locked AS (
          SELECT id, CASE WHEN $2::text IS NULL THEN coalesce(variant->>'id',id) ELSE id END AS item
          FROM ozon_products WHERE active AND ($2 IS NULL OR variant->>'id'=$2)
          ORDER BY id FOR UPDATE
        ), requested AS (
          SELECT item,(n-1)::integer AS pos FROM unnest($1::text[]) WITH ORDINALITY AS r(item,n)
        ), valid AS (
          SELECT count(DISTINCT item)=cardinality($1) AND bool_and(item=ANY($1)) AS ok FROM locked
        )
        UPDATE ozon_products p SET
          display_order=CASE WHEN $2 IS NULL THEN r.pos ELSE p.display_order END,
          variant=CASE WHEN $2 IS NULL THEN p.variant ELSE jsonb_set(p.variant,'{position}',to_jsonb(r.pos)) END
        FROM locked l JOIN requested r ON l.item=r.item CROSS JOIN valid
        WHERE valid.ok AND p.id=l.id`, [ids, group]);
      res.sendStatus(result.rowCount ? 204 : 409);
    } catch { unavailable(res); }
  });
  app.post("/admin/ozon/group", async (req, res) => {
    const {group = null, title, members} = req.body ?? {};
    if (group !== null && (typeof group !== "string" || !/^[a-f0-9-]{36}$/.test(group)))
      return void res.sendStatus(400);
    if (!Array.isArray(members) || (members.length < 2 && !(group && !members.length)) ||
        typeof title !== "string" || title.length > 180 || (members.length && !title.trim()) ||
        members.some(m => typeof m?.id !== "string" || !/^\d{1,19}$/.test(m.id) ||
          typeof m.label !== "string" || m.label.length > 60 || !m.label.trim()) ||
        new Set(members.map(m => m.id)).size !== members.length ||
        new Set(members.map(m => m.label.trim().toLowerCase())).size !== members.length)
      return void res.sendStatus(400);
    // Each edit replaces the group ID. A stale editor cannot take another group's products.
    const id = randomUUID();
    const ids = members.map(m => m.id);
    const variants = members.map((m, position) => ({id, title: title.trim(), label: m.label.trim(), position}));
    try {
      const result = await pool.query(`WITH locked AS (
          SELECT id, active, variant FROM ozon_products
          WHERE id=ANY($1::text[]) OR variant->>'id'=$2 ORDER BY id FOR UPDATE
        ), allowed AS (
          SELECT count(*) FILTER (WHERE active AND id=ANY($1)
            AND (variant IS NULL OR variant->>'id'=$2)) = cardinality($1)
            AND ($2 IS NULL OR bool_or(variant->>'id'=$2)) AS ok FROM locked
        )
        UPDATE ozon_products p SET variant=$3::jsonb -> (array_position($1,p.id)-1)
        FROM locked,allowed WHERE allowed.ok AND p.id=locked.id`, [ids, group, JSON.stringify(variants)]);
      res.sendStatus(result.rowCount ? 204 : 409);
    } catch { unavailable(res); }
  });
  app.post("/admin/ozon/sync", (req, res) => {
    if (!req.is("application/json")) return void res.sendStatus(415);
    res.sendStatus(launch(true) ? 202 : 409);
  });
  app.patch("/admin/ozon/:id", async (req, res) => {
    const {hidden, price, commentLabel} = req.body ?? {};
    if ([hidden, price, commentLabel].filter(v => v !== undefined).length !== 1)
      return void res.sendStatus(400);
    const value = sitePrice(price);
    if ((hidden !== undefined && typeof hidden !== "boolean") || (price !== undefined && value === null) ||
        (commentLabel != null && (typeof commentLabel !== "string" || !commentLabel.trim() ||
          commentLabel.length > 120 || /[\u0000-\u001f]/.test(commentLabel))))
      return void res.sendStatus(400);
    try {
      const result = commentLabel !== undefined
        ? await pool.query("UPDATE ozon_products SET comment_label=$2 WHERE id=$1 AND active",
          [req.params.id, commentLabel?.trim() ?? null])
        : value === null
        ? await pool.query("UPDATE ozon_products SET hidden=$2 WHERE id=$1 AND active", [req.params.id, hidden])
        : await pool.query("UPDATE ozon_products SET data=jsonb_set(data,'{price}',to_jsonb($2::numeric)) WHERE id=$1 AND active",
          [req.params.id, value]);
      res.sendStatus(result.rowCount ? 204 : 404);
    } catch { unavailable(res); }
  });
}
