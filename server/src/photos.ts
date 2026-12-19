import { Router, type Request, type Response, type RequestHandler } from "express";
import { randomBytes, createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { PoolClient } from "pg";
import sharp from "sharp";
import { pool } from "./storage.js";
import { cloud, makeFolder, PhotoError, putPhoto, readPhoto, removePhoto } from "./nextcloud.js";

type Gallery = { id: string; folder: string };
const unavailable = () => new PhotoError(404, "Ссылка закрыта или недействительна.");
function route(handler: (req: Request, res: Response) => Promise<void>): RequestHandler {
  return (req, res) => {
    res.set({ "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
    handler(req, res).catch(error => {
      if (res.headersSent) return res.destroy();
      if (error instanceof PhotoError) return res.status(error.status).json({ error: error.message });
      console.error("Gallery request failed", error.code ?? error.cause?.code ?? error.name);
      res.status(503).json({ error: "Не удалось выполнить операцию. Обновите страницу и проверьте результат." });
    });
  };
}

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

function safeName(name: string) {
  return name.normalize("NFC").replace(/[^\p{L}\p{N} _()-]/gu, "_").trim().slice(0, 48) || "Фото";
}

export const galleryAdmin = Router();

galleryAdmin.get("/", route(async (_req, res) => {
  const { rows } = await pool.query(`
    SELECT g.*, count(f.id)::int AS count FROM photo_galleries g
    LEFT JOIN photo_files f ON g.id=f.gallery_id GROUP BY g.id ORDER BY g.id DESC`);
  res.json(rows.map(g => ({ ...g, url: cloud + "/apps/files/?dir=" + encodeURIComponent("/" + g.folder) })));
}));

galleryAdmin.post("/", route(async (req, res) => {
  const customer = typeof req.body?.customer === "string" ? req.body.customer.trim() : "";
  const order = typeof req.body?.order === "string" ? req.body.order.trim() : "";
  if (!customer || customer.length > 80 || order.length > 80) throw new PhotoError(400, "Проверьте имя и номер заказа.");
  const token = randomBytes(32).toString("base64url");
  await transaction(async db => {
    const { rows: [g] } = await db.query(`
      INSERT INTO photo_galleries(customer, order_number, token, folder) VALUES ($1,$2,$3,'')
      RETURNING id, to_char(created_at AT TIME ZONE 'Europe/Moscow','YYYY-MM-DD') AS day`, [customer, order, token]);
    const folder = "Литера/Фотографии/" + g.day + "/" + g.id + " — " + safeName(customer);
    await makeFolder(folder);
    await db.query("UPDATE photo_galleries SET folder=$1 WHERE id=$2", [folder, g.id]);
  });
  res.status(201).json({ token });
}));

// Closing revokes the link and removes previews. The owner manages originals in Nextcloud.
galleryAdmin.delete("/:id", route(async (req, res) => {
  if (!/^\d{1,18}$/.test(String(req.params.id))) throw unavailable();
  await transaction(async db => {
    await db.query("UPDATE photo_galleries SET token=NULL WHERE id=$1", [req.params.id]);
    await db.query("DELETE FROM photo_files WHERE gallery_id=$1", [req.params.id]);
  });
  res.sendStatus(204);
}));

const maxBytes = 100 * 1024 * 1024;
let active = 0;
async function receive(req: Request, file: string) {
  if (!req.is("application/octet-stream")) throw new PhotoError(415, "Ожидается файл фотографии.");
  const length = Number(req.get("content-length"));
  if (!Number.isSafeInteger(length) || length < 1 || length > maxBytes) {
    throw new PhotoError(413, "Один файл должен быть от 1 байта до 100 МБ.");
  }
  const hash = createHash("sha256");
  req.on("data", chunk => hash.update(chunk));
  await pipeline(req, createWriteStream(file, { flags: "wx", mode: 0o600 }));
  try {
    const image = sharp(file, { limitInputPixels: 120000000, failOn: "error" });
    const { format, pages } = await image.metadata();
    if (!["jpeg", "png", "webp"].includes(format ?? "") || (pages ?? 1) > 1) throw new Error();
    const preview = await image.rotate().resize(360, 360, { fit: "inside", withoutEnlargement: true }).webp().toBuffer();
    return { format, preview, digest: hash.digest("hex") };
  } catch {
    throw new PhotoError(415, "Не удалось прочитать фото. Поддерживаются JPEG, PNG и WebP до 120 Мп.");
  }
}

async function lockGallery(db: PoolClient, g: Gallery) {
  const result = await db.query("SELECT id FROM photo_galleries WHERE id=$1 AND token IS NOT NULL FOR UPDATE", [g.id]);
  if (!result.rowCount) throw unavailable();
}

async function upload(req: Request, res: Response, g: Gallery) {
  let name: string;
  try { name = decodeURIComponent(req.get("X-File-Name") ?? ""); }
  catch { throw new PhotoError(400, "Некорректное имя файла."); }
  if (!name || name.length > 255 || /[\x00-\x1f]/.test(name)) throw new PhotoError(400, "Проверьте имя файла.");
  if (active >= 6) throw new PhotoError(429, "Сервер занят. Повторите попытку.");
  const id = randomUUID();
  const file = join(tmpdir(), "litera-" + id);
  active++;
  try {
    const { format, preview, digest } = await receive(req, file);
    const stored = safeName(name.replace(/\.[^.]*$/, "")) + "-" + id + "." + (format === "jpeg" ? "jpg" : format);
    const result = await transaction(async db => {
      await lockGallery(db, g);
      const { rows: [match] } = await db.query("SELECT name FROM photo_files WHERE gallery_id=$1 AND digest=$2 LIMIT 1", [g.id, digest]);
      if (match && req.get("X-Keep-Duplicate") !== "yes") return { duplicate: match.name };
      await db.query("INSERT INTO photo_files(id,gallery_id,name,stored,digest,preview) VALUES ($1,$2,$3,$4,$5,$6)",
        [id, g.id, name, stored, digest, preview]);
      await putPhoto(g.folder + "/" + stored, file, "image/" + format);
      return { id, name };
    });
    res.status("duplicate" in result ? 409 : 201).json(result);
  } finally {
    active--;
    await unlink(file).catch(() => {});
  }
}

export function photos(prepare: () => Promise<void>) {
  const router = Router();
  function authorized(handler: (req: Request, res: Response, g: Gallery) => Promise<void>) {
    return route(async (req, res) => {
      const token = /^Bearer ([\w-]{43})$/.exec(req.get("Authorization") ?? "")?.[1];
      if (!token) throw unavailable();
      await prepare();
      const { rows: [g] } = await pool.query<Gallery>("SELECT id,folder FROM photo_galleries WHERE token=$1", [token]);
      if (!g) throw unavailable();
      if (req.params.id && !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(String(req.params.id))) throw unavailable();
      await handler(req, res, g);
    });
  }
  router.get("/", authorized(async (_req, res, g) => {
    const { rows } = await pool.query("SELECT id,name FROM photo_files WHERE gallery_id=$1 ORDER BY created_at,id", [g.id]);
    res.json(rows);
  }));
  router.post("/upload", authorized(upload));
  router.get("/:id", authorized(async (req, res, g) => {
    const { rows: [photo] } = await pool.query("SELECT preview,stored FROM photo_files WHERE gallery_id=$1 AND id=$2", [g.id, req.params.id]);
    if (!photo) throw unavailable();
    if (req.query.original !== "1") {
      res.type("image/webp").send(photo.preview);
      return;
    }
    const original = await readPhoto(g.folder + "/" + photo.stored);
    if (!original.body) throw unavailable();
    res.type(photo.stored.split(".").pop());
    await pipeline(Readable.fromWeb(original.body as import("node:stream/web").ReadableStream), res);
  }));
  router.delete("/:id", authorized(async (req, res, g) => {
    await transaction(async db => {
      await lockGallery(db, g);
      const { rows: [photo] } = await db.query("DELETE FROM photo_files WHERE gallery_id=$1 AND id=$2 RETURNING stored", [g.id, req.params.id]);
      if (photo) await removePhoto(g.folder + "/" + photo.stored);
    });
    res.sendStatus(204);
  }));
  return router;
}
