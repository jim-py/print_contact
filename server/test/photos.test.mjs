// Run with node --import tsx --test test/photos.test.mjs against a disposable PostgreSQL database.
import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import express from "express";
import sharp from "sharp";
import { readFile } from "node:fs/promises";
import { pool, initializeDatabase } from "../src/storage.ts";
import { galleryAdmin, photos } from "../src/photos.ts";

test("gallery lifecycle with PostgreSQL and a WebDAV double", async t => {
  assert.equal(process.env.PGDATABASE, "litera_photos_test");
  assert.equal(process.env.PGHOST, "127.0.0.1");
  const files = new Map();
  process.env.NC_USER = "test";
  process.env.NC_APP_PASSWORD = "test";
  const request = global.fetch;
  let offline = false;
  t.mock.method(global, "fetch", async (url, opts) => {
    assert.match(url, /^https:\/\/cloud\.productivumtesting\.ru\/remote.php\/dav\/files\/test\//);
    if (offline) return new Response(null, { status: 507 });
    if (opts.method === "PROPFIND") {
      assert.equal(opts.headers.Depth, "1");
      const entries = [...files].map(([key, data]) =>
        `<d:response><d:href>${key}</d:href><d:propstat><d:prop><d:getcontentlength>${data.length}</d:getcontentlength></d:prop></d:propstat></d:response>`);
      return new Response('<d:multistatus xmlns:d="DAV:">' + entries.join("") + '</d:multistatus>', { status: 207 });
    }
    if (opts.method === "GET") return new Response(files.get(url));
    if (opts.method === "PUT") {
      assert(!files.has(url));
      files.set(url, Buffer.from(await opts.body.arrayBuffer()));
    }
    if (opts.method === "DELETE") {
      assert(files.delete(url));
      return new Response(null, { status: 204 });
    }
    return new Response(null, { status: 201 });
  });
  t.after(() => pool.end());
  await initializeDatabase("unused-test-legacy.log");
  const app = express();
  app.use(express.json());
  app.use("/admin", galleryAdmin);
  app.use("/photos", photos(async () => {}));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const call = (path, token, method = "GET", body, headers) => request("http://127.0.0.1:" + server.address().port + path,
    { method, body, headers: { Authorization: "Bearer " + token, ...headers } });
  const create = async () => {
    const res = await call("/admin", "", "POST", JSON.stringify({ customer: "Анна / К." }), { "Content-Type": "application/json" });
    assert.equal(res.status, 201);
    return (await res.json()).token;
  };
  const token = await create();
  const other = await create();
  const list = async () => (await call("/photos", token)).json();
  const photo = await sharp({ create: { width: 40, height: 50, channels: 3, background: "red" } }).jpeg().toBuffer();
  const upload = (keep = false, body = photo) => call("/photos/upload", token, "POST", body,
    { "X-File-Name": encodeURIComponent("Я.jpg"), "Content-Type": "application/octet-stream", "X-Keep-Duplicate": keep ? "yes" : "no" });
  assert.equal((await call("/photos", "bad")).status, 404);
  assert.equal((await upload(false, Buffer.from("invalid"))).status, 415);
  offline = true;
  assert.equal((await upload()).status, 502);
  assert.deepEqual(await list(), []);
  offline = false;
  const results = await Promise.all([upload(), upload()]);
  assert.deepEqual(results.map(r => r.status).sort(), [201, 409]);
  assert.equal(files.size, 1);
  assert.equal((await upload(true)).status, 201);
  assert.equal(files.size, 2);
  const rows = await list();
  assert.equal(rows.length, 2);
  assert.equal(rows[0].bytes, photo.length);
  await pool.query("UPDATE photo_files SET bytes=NULL WHERE id=$1", [rows[0].id]);
  assert.equal((await list())[0].bytes, photo.length);
  const path = "/photos/" + rows[0].id;
  assert.equal((await call(path, other)).status, 404);
  assert.equal((await call(path, token)).headers.get("content-type"), "image/webp");
  assert.deepEqual(Buffer.from(await (await call(path + "?original=1", token)).arrayBuffer()), photo);
  assert.equal((await call(path, other, "DELETE")).status, 204);
  assert.equal(files.size, 2);
  assert.equal((await call(path, token, "DELETE")).status, 204);
  assert.equal(files.size, 1);
  const galleries = await (await call("/admin")).json();
  const gallery = galleries.find(g => g.token === token);
  assert.equal(gallery.count, 1);
  for (const format of ["avif", "tiff", "gif", "webp", "png"]) {
    const data = await sharp(photo).toFormat(format).toBuffer();
    assert.equal((await upload(false, data)).status, 201, format);
  }
  if (process.env.TEST_HEIC) {
    const data = await readFile(process.env.TEST_HEIC);
    const result = await upload(false, data);
    assert.equal(result.status, 201);
    const view = await call("/photos/" + (await result.json()).id + "?original=1", token);
    assert.equal(view.headers.get("content-type"), "image/webp");
    assert.deepEqual([...files.values()].at(-1), data);
  }
  const count = files.size;
  const archive = async () => {
    const res = await call("/admin/" + gallery.id + "/archive");
    assert.equal(res.status, 200);
    const zip = Buffer.from(await res.arrayBuffer());
    assert.equal(zip.readUInt32LE(0), 0x04034b50);
    assert.equal(zip.readUInt16LE(zip.length - 12), count);
    for (const data of files.values()) assert.ok(zip.includes(data));
  };
  await archive();
  assert.equal((await call("/admin/" + gallery.id, "", "DELETE")).status, 204);
  assert.equal((await call("/photos", token)).status, 404);
  assert.equal(files.size, count);
  await archive();
});
