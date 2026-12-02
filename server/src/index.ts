import "dotenv/config";
import express, { type Request, type Response } from "express";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { initializeDatabase, pool, visitFields } from "./storage.js";

const app = express();
const port = Number(process.env.PORT ?? 3001);
const host = process.env.PRINT_CONTACT_HOST;
const logIp = process.env.LOG_IP !== "false";
const adminKey = process.env.ADMIN_KEY;
const adminKeyHash = adminKey ? createHash("sha256").update(adminKey).digest() : null;
const sessionMaxAge = 8 * 60 * 60 * 1000;
const sessionCookie = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "strict" as const,
  path: "/api/admin"
};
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

function hashSession(key: string, token: string) {
  return createHmac("sha256", key).update(token).digest("hex");
}

function sessionToken(req: Request) {
  return req.headers.cookie?.match(/(?:^|;\s*)admin_session=([\w-]{43})(?=;|$)/)?.[1];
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

app.use("/admin", (_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

app.post("/admin/session", async (req, res) => {
  const key: unknown = req.body?.key;
  if (!adminKey || !adminKeyHash || typeof key !== "string" ||
      !timingSafeEqual(adminKeyHash, createHash("sha256").update(key).digest())) {
    res.status(401).json({ ok: false });
    return;
  }

  try {
    await prepareDatabase();
    const token = randomBytes(32).toString("base64url");
    await pool.query(
      `WITH expired_or_replaced AS (
         DELETE FROM admin_sessions WHERE expires_at <= now() OR token_hash = $1
       )
       INSERT INTO admin_sessions (token_hash, expires_at) VALUES ($2, $3)`,
      [hashSession(adminKey, sessionToken(req) ?? ""), hashSession(adminKey, token),
        new Date(Date.now() + sessionMaxAge)]
    );
    res.cookie("admin_session", token, { ...sessionCookie, maxAge: sessionMaxAge }).status(204).end();
  } catch (error) {
    serverError(res, "Could not create admin session:", error);
  }
});

app.delete("/admin/session", async (req, res) => {
  try {
    const token = sessionToken(req);
    if (adminKey && token) {
      await prepareDatabase();
      await pool.query("DELETE FROM admin_sessions WHERE token_hash = $1", [hashSession(adminKey, token)]);
    }
    res.clearCookie("admin_session", sessionCookie).status(204).end();
  } catch (error) {
    serverError(res, "Could not end admin session:", error);
  }
});

app.get("/admin/visits", async (req, res) => {
  const token = sessionToken(req);
  if (!adminKey || !token) {
    res.status(401).json({ ok: false });
    return;
  }

  try {
    await prepareDatabase();
    const session = await pool.query(
      "SELECT 1 FROM admin_sessions WHERE token_hash = $1 AND expires_at > now()",
      [hashSession(adminKey, token)]
    );
    if (!session.rowCount) {
      res.status(401).json({ ok: false });
      return;
    }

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
