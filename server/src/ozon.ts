import { createHash } from "node:crypto";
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
      const {rows} = await pool.query(`SELECT data - ARRAY['attributes','complexAttributes','id','stock','oldPrice'] AS product
        FROM ozon_products WHERE active AND NOT hidden AND (data->>'price')::numeric > 0 ORDER BY id DESC`);
      res.json(rows.map(row => row.product));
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
      const products = (await pool.query(`SELECT id,hidden,data->>'sku' AS sku,data->>'offer' AS offer,
        data->>'title' AS title,data->'price' AS price,data->'photos'->>0 AS photo
        FROM ozon_products WHERE active ORDER BY id DESC`)).rows;
      res.set("Cache-Control", "no-store").json({...state, configured: configured(), running, products, runs});
    } catch { unavailable(res); }
  });
  app.post("/admin/ozon/sync", (req, res) => {
    if (!req.is("application/json")) return void res.sendStatus(415);
    res.sendStatus(launch(true) ? 202 : 409);
  });
  app.patch("/admin/ozon/:id", async (req, res) => {
    const {hidden, price} = req.body ?? {};
    const value = sitePrice(price);
    if (price === undefined ? typeof hidden !== "boolean" : hidden !== undefined || value === null)
      return void res.sendStatus(400);
    try {
      const result = value === null
        ? await pool.query("UPDATE ozon_products SET hidden=$2 WHERE id=$1 AND active", [req.params.id, hidden])
        : await pool.query("UPDATE ozon_products SET data=jsonb_set(data,'{price}',to_jsonb($2::numeric)) WHERE id=$1 AND active",
          [req.params.id, value]);
      res.sendStatus(result.rowCount ? 204 : 404);
    } catch { unavailable(res); }
  });
}
