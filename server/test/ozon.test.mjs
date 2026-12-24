import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import express from "express";
import { pool, initializeDatabase } from "../src/storage.ts";
import { installOzon, sync } from "../src/ozon.ts";

test("Ozon import, caching, admin visibility and recovery", async t => {
  assert.equal(process.env.PGHOST, "127.0.0.1");
  assert.equal(process.env.PGDATABASE, "litera_ozon_test");
  delete process.env.OZON_API_KEY;
  const app = express();
  app.use(express.json());
  await initializeDatabase("unused-test-log");
  await pool.query("TRUNCATE ozon_images, ozon_products, ozon_runs");
  installOzon(app, async () => {}, (req, res, next) => req.headers.test ? next() : res.sendStatus(401));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const http = globalThis.fetch;
  t.after(async () => {
    globalThis.fetch = http;
    server.close();
    await pool.end();
  });
  const call = (path, options) => http("http://127.0.0.1:" + server.address().port + path, options);
  const catalog = async () => (await call("/products")).json();
  assert.equal((await call("/products")).status, 204);
  assert.equal((await call("/admin/ozon")).status, 401);
  process.env.OZON_CLIENT_ID = "test";
  process.env.OZON_API_KEY = "test-key";
  let price = "425.00", broken = false, archived = false, downloads = 0;
  let duringImport;
  const edit = (price, id = 1, authorized = true) => call("/admin/ozon/" + id, {
    method: "PATCH", headers: {"Content-Type":"application/json", ...(authorized ? {test:"1"} : {})},
    body: JSON.stringify({price})
  });
  const image = "https://ir.ozone.ru/items/1.jpg";
  globalThis.fetch = async (url, options) => {
    if (url === image) {
      assert.equal(options.headers, undefined);
      downloads++;
      return new Response("photo", {headers: {"content-type": "image/jpeg"}});
    }
    assert.equal(options.headers["Api-Key"], "test-key");
    const path = new URL(url).pathname;
    const body = JSON.parse(options.body);
    if (path === "/v3/product/list") return Response.json({result: {
      items: [{product_id: body.last_id ? 2 : 1}], last_id: "next", total_items: "2"
    }});
    if (path === "/v3/product/info/list") return Response.json({items: broken ? [] : [
      {id: 1, sku: 123, name: "Печать " + price, offer_id: "A", price, old_price: "500", currency_code: "RUB",
        primary_image: [image], images: [image], is_autoarchived: archived, description_category_id: 3, type_id: 4},
      {id: 2, sku: 124, name: "Без цены", offer_id: "B", price: "0", currency_code: "RUB",
        primary_image: [image], images: [], description_category_id: 3, type_id: 4}
    ]});
    if (path === "/v4/product/info/attributes") {
      if (duringImport) await duringImport();
      return Response.json({result: [{id: 1, attributes: [{id: 9}]}, {id: 2}]});
    }
    if (path === "/v1/product/info/description") return Response.json({result: {description: "Описание"}});
    throw new Error(path);
  };
  await sync(true);
  const [product] = await catalog();
  assert.equal(product.stock, undefined);
  assert.equal(product.oldPrice, undefined);
  assert.equal(product.price, 425);
  assert.equal(product.description, "Описание");
  assert.equal(product.photos.length, 1);
  assert.equal(await (await call("/products/images/" + product.photos[0])).text(), "photo");
  assert.equal((await edit(1, 1, false)).status, 401);
  for (const value of [0, -5, "", "0,00", "1.999", "abc", null, true, [1]]) {
    assert.equal((await edit(value)).status, 400);
  }
  assert.equal((await edit(1, 999)).status, 404);
  const hide = hidden => call("/admin/ozon/1", {method:"PATCH", headers: {test:"1","Content-Type":"application/json"},
    body: JSON.stringify({hidden})});
  assert.equal((await hide(true)).status, 204);
  await sync(true);
  assert.equal(downloads, 1);
  assert.deepEqual(await catalog(), []);
  await hide(false);
  price = "199";
  await pool.query("UPDATE ozon_runs SET finished=now()-interval '16 minutes'");
  await sync(false);
  assert.equal((await catalog())[0].price, 425);
  assert.equal((await catalog())[0].title, "Печать 199");
  assert.equal((await edit("310,25")).status, 204);
  assert.equal((await catalog())[0].price, 310.25);
  price = "0";
  duringImport = async () => { assert.equal((await edit(230.05)).status, 204); };
  await sync(true);
  duringImport = undefined;
  assert.equal((await catalog())[0].price, 230.05);
  assert.equal((await catalog())[0].title, "Печать 0");
  broken = true;
  await sync(true);
  assert.equal((await catalog())[0].price, 230.05);
  const state = await (await call("/admin/ozon", {headers:{test:"1"}})).json();
  assert.match(state.runs[0].error, /Нет данных/);
  assert.equal(state.products.find(p => p.id === "1").price, 230.05);
  assert.equal(state.products.find(p => p.id === "1").photo, product.photos[0]);
  assert.equal(state.products.find(p => p.id === "2").price, null);
  broken = false;
  archived = true;
  await sync(true);
  assert.deepEqual(await catalog(), []);
  archived = false;
  price = "999";
  await sync(true);
  assert.equal((await catalog())[0].price, 230.05);
  assert.equal((await edit("0.01", 2)).status, 204);
  assert.equal((await catalog()).find(row => row.sku === "124").price, 0.01);
});
