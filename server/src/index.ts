import "dotenv/config";
import { installCheckout } from "./checkout.js";
import express, { type Request, type Response } from "express";
import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createAdminAuth } from "./admin-auth.js";
import { installOzon } from "./ozon.js";
import { installSeller } from "./seller.js";
import { galleryAdmin, photos } from "./photos.js";
import { promoCode, promos } from "./promos.js";
import { initializeDatabase, pool, visitFields } from "./storage.js";

const app = express();
const port = Number(process.env.PORT ?? 3001);
const host = process.env.PRINT_CONTACT_HOST;
const logIp = process.env.LOG_IP !== "false";
const pageSize = 100;
const visitsInMonth = `($1::date IS NULL OR (
  visited_at >= ($1::date::timestamp AT TIME ZONE 'Europe/Moscow') AND
  visited_at < (($1::date + interval '1 month') AT TIME ZONE 'Europe/Moscow')
))`;

if (process.env.TRUST_PROXY === "true") {
  app.set("trust proxy", 1);
}

app.disable("x-powered-by");
// Malformed checkout JSON must never reach Express's default error logger.
app.use("/checkout/pay", express.json({ limit: "256kb" }));
app.use("/checkout", express.json({ limit: "32kb" }));
const checkoutError: express.ErrorRequestHandler = (_error, _req, res, _next) => {
  res.status(400).json({error: "invalid"});
};
app.use("/checkout", checkoutError);
app.use(["/admin/ozon/group", "/admin/ozon/order"], express.json({ limit: "128kb" }));
app.use(express.json({ limit: "10kb" }));

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const logDir = path.join(projectRoot, "logs");
const legacyVisits = path.join(logDir, "visits.log");
const clickLog = path.join(logDir, "contact-clicks.log");
const distDir = path.join(projectRoot, "dist");
let databaseReady: Promise<void> | undefined;

function prepareDatabase() {
  databaseReady ??= initializeDatabase(legacyVisits).catch((error: unknown) => {
    databaseReady = undefined;
    throw error;
  });
  return databaseReady;
}

function requestFields(req: Request) {
  return visitFields({
    ip: logIp ? req.ip : undefined,
    path: req.body?.path,
    referrer: req.body?.referrer,
    userAgent: req.get("user-agent")
  });
}

function visitKey(value: unknown) {
  return typeof value === "string" && /^[a-f0-9]{32}$/.test(value) ? value : null;
}

function serverError(res: Response, message: string, error: unknown) {
  console.error(message, error);
  res.status(500).json({ ok: false });
}

app.post("/visit", async (req, res) => {
  const fields = requestFields(req);
  try {
    await prepareDatabase();
    await pool.query(
      `INSERT INTO visits (ip, path, referrer, user_agent, visit_key, promo_code)
       VALUES ($1, $2, $3, $4, $5, (SELECT code FROM promo_codes WHERE code = $6))
       ON CONFLICT (visit_key) DO NOTHING`,
      [fields.ip, fields.path, fields.referrer, fields.user_agent,
        visitKey(req.body?.visitKey), promoCode(req.body?.promo)]
    );
    res.status(204).end();
  } catch (error) {
    serverError(res, "Could not record visit:", error);
  }
});

function ozonTarget(target: unknown) {
  if (typeof target !== "string") return null;
  if (target === "https://www.ozon.ru/seller/litera-print/") return "shop";
  return /^https:\/\/www\.ozon\.ru\/product\/([1-9]\d{0,18})\/?$/.exec(target)?.[1] ?? null;
}

app.post("/contact-click", async (req, res) => {
  const contact: unknown = req.body?.contact;
  if (contact !== "phone" && contact !== "telegram" && contact !== "vk" && contact !== "max" && contact !== "ozon") {
    res.status(400).json({ ok: false, error: "Invalid contact" });
    return;
  }

  const fields = requestFields(req);
  const target: unknown = req.body?.target;
  const key = visitKey(req.body?.visitKey);
  const code = promoCode(req.body?.promo);
  try {
    if (key && (code || contact === "ozon")) {
      await prepareDatabase();
      // The beacon can reach the server before the page's visit request.
      const { rowCount } = await pool.query(
        `WITH visit AS (
           INSERT INTO visits (ip, path, referrer, user_agent, visit_key, promo_code)
           SELECT $1::text, $2::text, $3::text, $4::text, $5::uuid, promo.code
           FROM (SELECT (SELECT code FROM promo_codes WHERE code = $6) AS code) AS promo
           WHERE promo.code IS NOT NULL OR $7 = 'ozon'
           ON CONFLICT (visit_key) DO UPDATE SET promo_code = visits.promo_code
             WHERE EXCLUDED.promo_code IS NULL OR visits.promo_code = EXCLUDED.promo_code
           RETURNING id
         )
         INSERT INTO promo_contact_clicks (visit_id, contact, ozon_target)
         SELECT id, $7::text, $8::text FROM visit`,
        [fields.ip, fields.path, fields.referrer, fields.user_agent, key, code, contact,
          contact === "ozon" ? ozonTarget(target) : null]
      );
      if (rowCount) {
        res.status(204).end();
        return;
      }
    }

    await mkdir(logDir, { recursive: true });
    await appendFile(clickLog, JSON.stringify({
      event: "contact_click",
      timestamp: new Date().toISOString(),
      ip: fields.ip,
      userAgent: fields.user_agent,
      contact,
      path: fields.path,
      referrer: fields.referrer,
      target: contact === "ozon" ? ozonTarget(target) : null
    }) + "\n", "utf8");
    res.status(204).end();
  } catch (error) {
    serverError(res, "Could not record contact click:", error);
  }
});

const adminAuth = createAdminAuth(prepareDatabase, process.env.ADMIN_KEY);
app.use("/admin", adminAuth.router);
installOzon(app, prepareDatabase, adminAuth.requireSession);
installCheckout(app, prepareDatabase, adminAuth.requireSession);
installSeller(app, prepareDatabase, adminAuth.requireSession);
app.use("/admin/galleries", adminAuth.requireSession, galleryAdmin);
app.use("/photos", photos(prepareDatabase));
app.use("/admin/promos", adminAuth.requireSession, promos);
app.get("/admin/visits", adminAuth.requireSession, async (req, res) => {
  try {
    const before = req.query.before ?? null;
    const month = req.query.month ?? null;
    if (month !== null && (typeof month !== "string" || !/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(month))) {
      res.status(400).json({ ok: false });
      return;
    }
    if (before !== null && (typeof before !== "string" || !/^[1-9]\d{0,18}$/.test(before) ||
        BigInt(before) > 9223372036854775807n)) {
      res.status(400).json({ ok: false });
      return;
    }

    const monthStart = month ? `${month}-01` : null;
    const { rows } = await pool.query(
      `SELECT v.id, v.ip, v.visited_at AS timestamp, v.path, v.promo_code AS promo,
         COALESCE((
           SELECT jsonb_object_agg(contact, clicks)
           FROM (
             SELECT contact, count(*)::int AS clicks
             FROM promo_contact_clicks WHERE visit_id = v.id GROUP BY contact
           ) AS counts
         ), '{}'::jsonb) AS clicks,
         COALESCE((
           SELECT jsonb_object_agg(target, clicks)
           FROM (
             SELECT coalesce(ozon_target, 'unknown') AS target, count(*)::int AS clicks
             FROM promo_contact_clicks
             WHERE visit_id = v.id AND contact = 'ozon'
             GROUP BY ozon_target
           ) AS targets
         ), '{}'::jsonb) AS ozon
       FROM visits AS v
       WHERE ${visitsInMonth}
         AND ($2::bigint IS NULL OR (v.visited_at, v.id) < (SELECT visited_at, id FROM visits WHERE id = $2))
       ORDER BY v.visited_at DESC, v.id DESC LIMIT $3`,
      [monthStart, before, pageSize + 1]
    );
    const visits = rows.slice(0, pageSize);
    const summary = before === null ? await pool.query<{ total: string; earliest: string | null; latest: string | null }>(
      `SELECT (SELECT count(*) FROM visits WHERE ${visitsInMonth}) AS total,
        to_char(min(visited_at) AT TIME ZONE 'Europe/Moscow', 'YYYY-MM') AS earliest,
        to_char(max(visited_at) AT TIME ZONE 'Europe/Moscow', 'YYYY-MM') AS latest
       FROM visits`,
      [monthStart]
    ) : null;
    const targets = visits.flatMap(visit => Object.keys(visit.ozon ?? {}));
    const names = await pool.query(`SELECT data->>'sku' AS sku, data->>'title' AS title
      FROM ozon_products WHERE data->>'sku' = ANY($1::text[])`, [targets]);
    res.json({ visits, productNames: Object.fromEntries(names.rows.map(row => [row.sku, row.title])),
      next: rows.length > pageSize ? visits.at(-1)?.id : null, summary: summary?.rows[0] ?? null });
  } catch (error) {
    serverError(res, "Could not list visits:", error);
  }
});

app.use(express.static(distDir, { etag: true, maxAge: "1h" }));
app.get("*", (_req, res) => {
  res.sendFile(path.join(distDir, "index.html"));
});

app.listen({ port, host }, () => {
  console.log(`Server running at http://${host ?? "localhost"}:${port}`);
  if (process.env.PGHOST) {
    void prepareDatabase().catch((error: unknown) => console.error("Could not initialize PostgreSQL:", error));
  }
});
