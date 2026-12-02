import "dotenv/config";
import express, { type Request, type Response } from "express";
import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createAdminAuth } from "./admin-auth.js";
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

function serverError(res: Response, message: string, error: unknown) {
  console.error(message, error);
  res.status(500).json({ ok: false });
}

app.post("/visit", async (req, res) => {
  const fields = requestFields(req);
  try {
    await prepareDatabase();
    await pool.query(
      "INSERT INTO visits (ip, path, referrer, user_agent) VALUES ($1, $2, $3, $4)",
      [fields.ip, fields.path, fields.referrer, fields.user_agent]
    );
    res.status(204).end();
  } catch (error) {
    serverError(res, "Could not record visit:", error);
  }
});

app.post("/contact-click", async (req, res) => {
  const contact: unknown = req.body?.contact;
  if (contact !== "phone" && contact !== "telegram" && contact !== "vk" && contact !== "max") {
    res.status(400).json({ ok: false, error: "Invalid contact" });
    return;
  }

  const fields = requestFields(req);
  const target: unknown = req.body?.target;
  try {
    await mkdir(logDir, { recursive: true });
    await appendFile(clickLog, JSON.stringify({
      event: "contact_click",
      timestamp: new Date().toISOString(),
      ip: fields.ip,
      userAgent: fields.user_agent,
      contact,
      path: fields.path,
      referrer: fields.referrer,
      target: typeof target === "string" ? target.slice(0, 1000) : null
    }) + "\n", "utf8");
    res.status(204).end();
  } catch (error) {
    serverError(res, "Could not record contact click:", error);
  }
});

const adminAuth = createAdminAuth(prepareDatabase, process.env.ADMIN_KEY);
app.use("/admin", adminAuth.router);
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
    const { rows } = await pool.query<{ id: string; ip: string | null; timestamp: Date; path: string | null }>(
      `SELECT id, ip, visited_at AS timestamp, path FROM visits
       WHERE ${visitsInMonth}
         AND ($2::bigint IS NULL OR (visited_at, id) < (SELECT visited_at, id FROM visits WHERE id = $2))
       ORDER BY visited_at DESC, id DESC LIMIT $3`,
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
    res.json({ visits, next: rows.length > pageSize ? visits.at(-1)?.id : null, summary: summary?.rows[0] ?? null });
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
