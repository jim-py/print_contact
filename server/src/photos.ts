import { Router, type Request, type Response, type RequestHandler } from "express";
import { randomBytes, createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable, PassThrough } from "node:stream";
import { Worker } from "node:worker_threads";
import { ZipFile } from "yazl";
import { pipeline } from "node:stream/promises";
import type { PoolClient } from "pg";
import sharp from "sharp";
import { pool } from "./storage.js";
import { cloud, folderFiles, makeFolder, PhotoError, putPhoto, readPhoto, removePhoto } from "./nextcloud.js";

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

galleryAdmin.get("/:id/archive", route(async (req, res) => {
  const id = String(req.params.id);
  if (!/^\d{1,18}$/.test(id)) throw unavailable();
  const { rows: [gallery] } = await pool.query("SELECT folder FROM photo_galleries WHERE id=$1", [id]);
  if (!gallery) throw unavailable();
  const files = await folderFiles(gallery.folder);
  if (!files.size) throw new PhotoError(404, "В папке нет фотографий.");
  const zip = new ZipFile();
  const output = zip.outputStream as PassThrough;
  zip.on("error", err => output.destroy(err));
  res.attachment("Litera-" + id + ".zip").set("X-Accel-Buffering", "no");
  let current: Readable | undefined;
  res.once("close", () => current?.destroy());
  const done = pipeline(output, res);
  let number = 0;
  for (const [file, size] of files) {
    const name = file.replace(/-[\da-f-]{36}(?=\.[^.]+$)/i, "").replace(/[<>:"|?*\x00-\x1f]/g, "_");
    const entry = String(++number).padStart(4, "0") + "_" + name;
    zip.addReadStreamLazy(entry, { compress: false, size }, callback => {
      if (output.destroyed) return;
      void readPhoto(gallery.folder + "/" + file).then(response => {
        if (!response.body) throw unavailable();
        if (output.destroyed) return response.body.cancel();
        current = Readable.fromWeb(response.body as import("node:stream/web").ReadableStream);
        current.on("error", error => output.destroy(error));
        callback(null, current);
      }).catch(error => output.destroy(error));
    });
  }
  zip.end();
  await done;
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
let heifQueue = Promise.resolve();
function decodeHeif(file: string) {
  const result = heifQueue.then(() => new Promise<Buffer>((resolve, reject) => {
    const worker = new Worker(new URL("./heif.mjs", import.meta.url), { workerData: file });
    const timer = setTimeout(() => void worker.terminate(), 45000);
    worker.once("message", data => resolve(Buffer.from(data)));
    worker.once("error", reject);
    worker.once("exit", () => { clearTimeout(timer); reject(new Error("HEIF decode failed")); });
  }));
  heifQueue = result.then(() => {}, () => {});
  return result;
}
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
    const meta = await image.metadata();
    let format: string = meta.format;
    let view: Buffer | null = null;
    if (format === "heif" && meta.compression !== "av1") {
      format = req.get("X-File-Name")?.toLowerCase().endsWith(".heif") ? "heif" : "heic";
      view = await decodeHeif(file);
    } else {
      if (format === "heif") format = "avif";
      if (!["jpeg", "png", "webp", "avif", "tiff", "gif"].includes(format) || (meta.pages ?? 1) > 1) throw new Error();
      if (format === "tiff" || format === "avif") {
        view = await image.rotate().resize(2560, 2560, { fit: "inside", withoutEnlargement: true }).webp({quality: 90}).toBuffer();
      }
    }
    const preview = await (view ? sharp(view) : image.rotate()).resize(360, 360, { fit: "inside", withoutEnlargement: true }).webp().toBuffer();
    return { format, preview, view, bytes: length, digest: hash.digest("hex") };
  } catch {
    throw new PhotoError(415, "Не удалось прочитать фото. Выберите одиночное изображение до 120 Мп.");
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
    const { format, preview, digest, view, bytes } = await receive(req, file);
    const stored = safeName(name.replace(/\.[^.]*$/, "")) + "-" + id + "." + (format === "jpeg" ? "jpg" : format);
    const result = await transaction(async db => {
      await lockGallery(db, g);
      const { rows: [match] } = await db.query("SELECT name FROM photo_files WHERE gallery_id=$1 AND digest=$2 LIMIT 1", [g.id, digest]);
      if (match && req.get("X-Keep-Duplicate") !== "yes") return { duplicate: match.name };
      const { rows: [saved] } = await db.query(`INSERT INTO photo_files(id,gallery_id,name,stored,digest,preview,browser_view,bytes)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,name,bytes,created_at`,
        [id, g.id, name, stored, digest, preview, view, bytes]);
      await putPhoto(g.folder + "/" + stored, file, "image/" + format);
      return saved;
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
    const { rows } = await pool.query("SELECT id,name,bytes,stored,created_at FROM photo_files WHERE gallery_id=$1 ORDER BY created_at,id", [g.id]);
    if (rows.some(row => row.bytes == null)) {
      try {
        const sizes = await folderFiles(g.folder);
        const updates = rows.filter(r => r.bytes == null && sizes.has(r.stored));
        for (const row of updates) row.bytes = sizes.get(row.stored);
        await pool.query(`UPDATE photo_files f SET bytes=u.size FROM unnest($1::uuid[], $2::integer[]) AS u(id,size)
          WHERE f.id=u.id AND f.gallery_id=$3`, [updates.map(r => r.id), updates.map(r => r.bytes), g.id]);
      } catch { console.warn("Could not retrieve legacy photo sizes"); }
    }
    res.json(rows.map(({ id, name, bytes, created_at }) => ({ id, name, bytes, created_at })));
  }));
  router.post("/upload", authorized(upload));
  router.get("/:id", authorized(async (req, res, g) => {
    const { rows: [photo] } = await pool.query("SELECT CASE WHEN $3 THEN browser_view ELSE preview END AS preview,stored FROM photo_files WHERE gallery_id=$1 AND id=$2", [g.id, req.params.id, req.query.original === "1"]);
    if (!photo) throw unavailable();
    if (photo.preview) {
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
