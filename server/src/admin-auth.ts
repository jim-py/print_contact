import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { Router, type Request, type RequestHandler, type Response } from "express";
import { pool } from "./storage.js";

const entryCookie = "admin_entry";
const sessionCookie = "admin_session";
const entryAge = 15 * 60 * 1000;
const sessionAge = 8 * 60 * 60 * 1000;
const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "strict" as const,
  path: "/api/admin"
};

function handle(message: string, handler: (req: Request, res: Response) => Promise<void>): RequestHandler {
  return (req, res) => {
    void handler(req, res).catch((error: unknown) => {
      console.error(message, error);
      res.status(500).json({ ok: false });
    });
  };
}

function credentials(req: Request) {
  const username: unknown = req.body?.username;
  const password: unknown = req.body?.password;
  if (typeof username !== "string" || typeof password !== "string") return null;
  const login = username.trim();
  if (!login || login.length > 64 || login.includes("\0") || password.length < 12 || password.length > 128) {
    return null;
  }
  return { login, password };
}

function passwordDigest(password: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, (error, digest) => {
      if (error) reject(error);
      else resolve(digest);
    });
  });
}

async function tokenExists(hash: string | null) {
  if (!hash) return false;
  const result = await pool.query(
    "SELECT 1 FROM admin_sessions WHERE token_hash = $1 AND expires_at > now()",
    [hash]
  );
  return Boolean(result.rowCount);
}

export function createAdminAuth(prepareDatabase: () => Promise<void>, key: string | undefined) {
  const router = Router();
  const keyHash = key ? createHash("sha256").update(key).digest() : null;

  function hashToken(name: string, token: string) {
    // Namespace the hashes so an entry token or an old key-only session can't authorize visits.
    return createHmac("sha256", key ?? "").update(name).update(":").update(token).digest("hex");
  }

  function readToken(req: Request, name: string) {
    const prefix = `${name}=`;
    const token = req.headers.cookie?.split(/;\s*/).find((cookie) => cookie.startsWith(prefix))?.slice(prefix.length);
    return key && token && /^[\w-]{43}$/.test(token) ? hashToken(name, token) : null;
  }

  router.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  router.post("/access", handle("Could not verify admin key:", async (req, res) => {
    const submittedKey: unknown = req.body?.key;
    if (!keyHash || typeof submittedKey !== "string" ||
        !timingSafeEqual(keyHash, createHash("sha256").update(submittedKey).digest())) {
      res.status(401).json({ ok: false });
      return;
    }

    await prepareDatabase();
    const token = randomBytes(32).toString("base64url");
    await pool.query(
      `WITH expired AS (
         DELETE FROM admin_sessions WHERE expires_at <= now() OR token_hash = $1
       )
       INSERT INTO admin_sessions (token_hash, expires_at) VALUES ($2, $3)`,
      [readToken(req, entryCookie), hashToken(entryCookie, token), new Date(Date.now() + entryAge)]
    );
    res.cookie(entryCookie, token, { ...cookieOptions, maxAge: entryAge }).status(204).end();
  }));

  router.get("/access", handle("Could not check admin access:", async (req, res) => {
    const session = readToken(req, sessionCookie);
    const entry = readToken(req, entryCookie);
    if (session || entry) {
      await prepareDatabase();
      if (await tokenExists(session)) {
        res.json({ mode: "authenticated" });
        return;
      }

      if (await tokenExists(entry)) {
        const { rows: [account] } = await pool.query<{ exists: boolean }>(
          "SELECT EXISTS (SELECT 1 FROM admin_account)"
        );
        res.json({ mode: account.exists ? "login" : "setup" });
        return;
      }
    }
    res.status(401).json({ ok: false });
  }));

  router.post("/account", handle("Could not create admin account:", async (req, res) => {
    const entry = readToken(req, entryCookie);
    if (!entry) {
      res.status(403).json({ ok: false });
      return;
    }
    await prepareDatabase();
    if (!await tokenExists(entry)) {
      res.status(403).json({ ok: false });
      return;
    }

    const input = credentials(req);
    if (!input) {
      res.status(400).json({ ok: false });
      return;
    }

    const existing = await pool.query("SELECT 1 FROM admin_account");
    if (existing.rowCount) {
      res.status(409).json({ ok: false });
      return;
    }

    const salt = randomBytes(16);
    const digest = await passwordDigest(input.password, salt);
    const { rows: [result] } = await pool.query<{ active: boolean; created: boolean }>(
      `WITH entry AS (
         SELECT 1 FROM admin_sessions WHERE token_hash = $1 AND expires_at > now()
       ), account AS (
         INSERT INTO admin_account (username, password_salt, password_digest)
         SELECT $2::text, $3::bytea, $4::bytea FROM entry
         ON CONFLICT (singleton) DO NOTHING RETURNING 1
       )
       SELECT EXISTS (SELECT 1 FROM entry) AS active, EXISTS (SELECT 1 FROM account) AS created`,
      [entry, input.login, salt, digest]
    );
    const status = result.created ? 201 : result.active ? 409 : 403;
    res.status(status).end();
  }));

  router.post("/session", handle("Could not create admin session:", async (req, res) => {
    const entry = readToken(req, entryCookie);
    if (!entry) {
      res.status(403).json({ ok: false });
      return;
    }
    await prepareDatabase();
    if (!await tokenExists(entry)) {
      res.status(403).json({ ok: false });
      return;
    }

    const input = credentials(req);
    if (!input) {
      res.status(401).json({ ok: false });
      return;
    }
    const { rows: [account] } = await pool.query<{ username: string; password_salt: Buffer; password_digest: Buffer }>(
      "SELECT username, password_salt, password_digest FROM admin_account"
    );
    if (!account) {
      res.status(409).json({ ok: false });
      return;
    }
    const digest = await passwordDigest(input.password, account.password_salt);
    if (!timingSafeEqual(digest, account.password_digest) || input.login !== account.username) {
      res.status(401).json({ ok: false });
      return;
    }

    const token = randomBytes(32).toString("base64url");
    const result = await pool.query(
      `WITH entry AS (
         DELETE FROM admin_sessions WHERE token_hash = $1 AND expires_at > now() RETURNING 1
       ), replaced AS (
         DELETE FROM admin_sessions WHERE token_hash = $2 AND EXISTS (SELECT 1 FROM entry)
       )
       INSERT INTO admin_sessions (token_hash, expires_at) SELECT $3::text, $4::timestamptz FROM entry`,
      [entry, readToken(req, sessionCookie), hashToken(sessionCookie, token), new Date(Date.now() + sessionAge)]
    );
    if (!result.rowCount) {
      res.status(403).json({ ok: false });
      return;
    }
    res.clearCookie(entryCookie, cookieOptions)
      .cookie(sessionCookie, token, { ...cookieOptions, maxAge: sessionAge }).status(204).end();
  }));

  router.delete("/session", handle("Could not end admin session:", async (req, res) => {
    const session = readToken(req, sessionCookie);
    const entry = readToken(req, entryCookie);
    if (session || entry) {
      await prepareDatabase();
      await pool.query("DELETE FROM admin_sessions WHERE token_hash IN ($1, $2)", [session, entry]);
    }
    res.clearCookie(sessionCookie, cookieOptions).clearCookie(entryCookie, cookieOptions).status(204).end();
  }));

  const requireSession: RequestHandler = (req, res, next) => {
    void (async () => {
      const session = readToken(req, sessionCookie);
      if (session) {
        await prepareDatabase();
        if (await tokenExists(session)) {
          next();
          return;
        }
      }
      res.status(401).json({ ok: false });
    })().catch((error: unknown) => {
      console.error("Could not verify admin session:", error);
      res.status(500).json({ ok: false });
    });
  };

  return { router, requireSession };
}
