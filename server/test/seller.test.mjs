import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import express from "express";
import { pool, initializeDatabase } from "../src/storage.ts";
import { installSeller } from "../src/seller.ts";

test("only authenticated admins publish complete public seller details", async t => {
  assert.equal(process.env.PGHOST, "127.0.0.1");
  assert.equal(process.env.PGDATABASE, "litera_seller_test");
  await initializeDatabase("unused-test-log");
  await pool.query("TRUNCATE seller_profile");
  const app = express();
  app.use(express.json({limit: "10kb"}));
  installSeller(app, async () => {}, (req, res, next) => req.headers.test ? next() : res.sendStatus(401));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.close();
    await pool.end();
  });
  const base = "http://127.0.0.1:" + server.address().port;
  const read = async () => (await fetch(base + "/seller")).json();
  const publish = (data, test = "1") => fetch(base + "/admin/seller", {
    method: "PUT", headers: {"Content-Type": "application/json", test}, body: JSON.stringify(data)
  });
  const profile = { name: "Тест", inn: "012345678901", email: "test@example.org",
    address: "Тестовый адрес", ordering: "Порядок заказа", delivery: "Получение" };
  assert.equal((await publish(profile, "")).status, 401);
  assert.equal((await publish({...profile, inn: "12"})).status, 400);
  assert.equal((await publish({...profile, email: "invalid"})).status, 400);
  assert.equal((await publish({...profile, delivery: "  "})).status, 400);
  assert.equal(await read(), null);
  assert.equal((await publish({...profile, privateField: "never publish"})).status, 200);
  assert.deepEqual(await read(), profile);
  profile.delivery = "Обновление";
  assert.equal((await publish(profile)).status, 200);
  assert.deepEqual(await read(), profile);
});
