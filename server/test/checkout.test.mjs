import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import express from "express";
import { initializeDatabase, pool } from "../src/storage.ts";
import { contacts, installCheckout, kopecks } from "../src/checkout.ts";
import { settings } from "../src/yookassa.ts";
import { points, resolveDelivery } from "../src/delivery.ts";

const person = {name: " Тестов Тест ", phone: "8 (900) 000-00-00"};
test("contacts and amounts", () => {
  for (const phone of ["89000000000", "+7 900 000 00 00", person.phone]) {
    assert.equal(contacts({...person, phone}).phone, "+79000000000");
  }
  for (const telegram of ["tester", "@tester"])
    assert.equal(contacts({...person, telegram}).nickname, "tester");
  for (const network of ["telegram", "vk", "max"]) {
    const contact = contacts({...person, network, nickname:"@example_1"});
    assert.equal(contact.network, network);
    assert.equal(contact.nickname, "example_1");
  }
  for (const bad of [{name:" "}, {name:"Тест"}, {network:"other"}, {nickname:"@"},
    {phone:""}, {phone:"8888"}, {phone:"abc89000000000"},
    {email:"test@"}, {telegram:"@"}, {name:"A".repeat(101)}, {comment:"!".repeat(1001)}])
    assert.throws(() => contacts({...person, ...bad}));
  assert.equal(contacts({...person, comment:"<>&'"}).comment, "<>&'");
  assert.equal(kopecks(1.15), 115);
  assert.throws(() => kopecks(12.345));
});

test("legacy carrier city codes override the nationwide directory", async t => {
  process.env.DELIVERY_POINTS = JSON.stringify([
    {service:"yandex", city:"Test", cityCode:1}, {service:"cdek", city:"Test", cityCode:2}
  ]);
  process.env.YANDEX_DELIVERY_TOKEN = randomBytes(8).toString("hex");
  process.env.CDEK_CLIENT_ID = "test";
  process.env.CDEK_CLIENT_SECRET = randomBytes(8).toString("hex");
  t.mock.method(global, "fetch", async (url, init) => {
    if (url.endsWith("/pickup-points/list")) {
      assert.equal(JSON.parse(init.body).geo_id, 1);
      return Response.json({points:[{id:"office", type:"pickup_point", address:{full_address:"Test"}}]});
    }
    if (url.endsWith("/oauth/token")) return Response.json({access_token:randomBytes(8).toString("hex")});
    assert.ok(url.endsWith("type=PVZ&city_code=2"));
    return Response.json([{code:"office", location:{city_code:2, address_full:"Test"}},
      {code:"other", location:{city_code:3, address_full:"Other"}}]);
  });
  for (const service of ["yandex","cdek"]) {
    assert.deepEqual(await points(service, "Test"), [{id:"office", address:"Test"}]);
    await assert.rejects(points(service, "Other"));
  }
});

test("Russian city lookup, map details and server-side point verification", async t => {
  process.env.DELIVERY_POINTS = "[]";
  process.env.YANDEX_DELIVERY_TOKEN = randomBytes(8).toString("hex");
  process.env.CDEK_CLIENT_ID = "test";
  process.env.CDEK_CLIENT_SECRET = randomBytes(8).toString("hex");
  const city = "Ярославль";
  const location = {latitude: 57.62, longitude: 39.86};
  const codes = new Set();
  t.mock.method(global, "fetch", async (url, init) => {
    if (url.endsWith("/oauth/token")) return Response.json({access_token: randomBytes(8).toString("hex")});
    const yandex = url.endsWith("/pickup-points/list");
    const guid = yandex ? JSON.parse(init.body).fias_guid : new URL(url).searchParams.get("fias_guid");
    assert.match(guid, /^[\da-f-]{36}$/);
    codes.add(guid);
    if (yandex) return Response.json({points: [
      {id:"ya", type:"pickup_point", position:location, address:{full_address:"Test", fias_guid:guid},
        schedule:{restrictions:[{days:[1,2,3,4,5], time_from:{hours:9,minutes:0}, time_to:{hours:19,minutes:30}}]}},
      {id:"other", type:"pickup_point", address:{full_address:"Other", fias_guid:"other"}},
      {id:"terminal", type:"terminal"}
    ]});
    return Response.json([
      {code:"office", work_time:"Daily", location:{...location, postal_code:"000000", address_full:"Test", fias_guid:guid}},
      {code:"closed", is_handout:false}, {code:"other", location:{fias_guid:"other"}}
    ]);
  });
  assert.deepEqual(await points("cdek", city), [
    {id:"office", address:"Test", postcode:"000000", lat:57.62, lon:39.86, hours:"Daily"}
  ]);
  assert.deepEqual(await points("yandex", city), [
    {id:"ya", address:"Test", lat:57.62, lon:39.86, hours:"Пн–Пт 09:00–19:30"}
  ]);
  assert.equal(codes.size, 1);
  const delivery = {service:"yandex", city, id:"ya", address:"Test", cost:0};
  t.mock.method(pool, "query", async sql => {
    assert.match(sql, /FROM shop_delivery/);
    return {rows:[{yandex:37550, cdek:45000, ozon:0, freeFrom:200000}]};
  });
  assert.deepEqual(await resolveDelivery(delivery, 199999), {...delivery, cost:37550});
  assert.equal((await resolveDelivery(delivery, 200000)).cost, 0);
  const manual = {service:"cdek", address:"Город, дом 1", cost:0};
  assert.equal((await resolveDelivery(manual, 199999)).cost, 45000);
  assert.equal((await resolveDelivery(manual, 200001)).cost, 0);
  assert.equal((await resolveDelivery({...manual, service:"ozon"}, 1000)).cost, 0);
  await assert.rejects(resolveDelivery({...delivery, address:"Forged"}, 200000));
  await assert.rejects(resolveDelivery({...delivery, service:"cdek"}, 200000));
  await assert.rejects(points("cdek", "Советск"));
  await points("cdek", "Советск, Тульская область");
  await points("yandex", "Советск, Кировская область");
  assert.equal(codes.size, 3);
  delete process.env.YANDEX_DELIVERY_TOKEN;
  delete process.env.CDEK_CLIENT_SECRET;
  await assert.rejects(points("yandex", city));
  await assert.rejects(points("cdek", city));
  process.env.DELIVERY_POINTS = JSON.stringify([{service:"yandex", city, points:[
    {id:"manual", address:"Manual", lat:57, lon:39, hours:"Daily", secret:"omit"}
  ]}]);
  assert.deepEqual(await points("yandex", city), [{id:"manual", address:"Manual", lat:57, lon:39, hours:"Daily"}]);
});

test("checkout, retry, verified notifications and guest isolation", async t => {
  assert.equal(process.env.PGHOST, "127.0.0.1");
  assert.equal(process.env.PGDATABASE, "litera_checkout_test");
  await initializeDatabase("");
  await initializeDatabase("");
  await pool.query("TRUNCATE shop_orders,payment_attempts,ozon_products,ozon_runs,seller_profile");
  await pool.query("INSERT INTO seller_profile(profile) VALUES ($1)", [{address:"Test pickup"}]);
  const app = express();
  app.set("trust proxy", "loopback");
  app.use(express.json());
  installCheckout(app, async () => {}, (req, res, next) => req.headers.test === "1" ? next() : res.sendStatus(401));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => { server.close(); await pool.end(); });
  const base = "http://127.0.0.1:" + server.address().port;
  const http = global.fetch;
  const key = () => randomBytes(32).toString("hex");
  const guest = key();
  let address = "192.0.2.1";
  const api = (path, body, token = guest) => http(base + "/checkout/" + path, {
    method: body ? "POST" : "GET",
    headers: {"X-Checkout-Key": token, "Content-Type":"application/json", "X-Forwarded-For":address},
    body: body && JSON.stringify(body)
  });
  const delivery = {service:"pickup", address:"Test pickup"};
  const options = await (await api("delivery")).json();
  assert.ok(options.locations.length > 1100);
  assert.ok(options.locations.some(r => r.city === "Ярославль"));
  const item = {sku:"6693823206", quantity:2, expectedPrice:30000};
  const order = {items:[item], delivery, contact:person, expectedTotal:60000};
  const pay = (changes = {}, token) => api("pay", {...order, ...changes}, token);
  const point = {id:"test-office", address:"Test street"};
  process.env.DELIVERY_POINTS = JSON.stringify(["yandex","ozon","cdek"].map(service =>
    ({service, city:"Test", points:[{...point, id:service}]})));
  process.env.APP_URL = "https://example.org";
  process.env.YOOKASSA_SHOP_ID = "1";
  delete process.env.YOOKASSA_SECRET_KEY;
  assert.equal((await pay()).status, 503);
  process.env.YOOKASSA_SECRET_KEY = "live" + "_" + key();
  assert.throws(settings);
  process.env.YOOKASSA_SECRET_KEY = "test" + "_" + key();

  let mode = "pending", bad = {}, last;
  const posts = [];
  t.mock.method(global, "fetch", async (url, init) => {
    assert.ok(url.startsWith("https://api.yookassa.ru/v3/payments"));
    if (init.method === "POST") {
      const body = JSON.parse(init.body);
      const id = init.headers["Idempotence-Key"];
      posts.push({id, body});
      assert.equal(body.capture, true);
      assert.equal(body.metadata.attempt_id, id);
      assert.equal(body.confirmation.return_url, process.env.APP_URL + "/checkout/result?order=" + body.metadata.order_id);
      assert.ok(!init.body.includes("phone"));
      last = {id, test:true, amount:body.amount, metadata:body.metadata};
    } else assert.ok(url.endsWith("/" + last.id));
    if (mode === "timeout") throw new DOMException("timeout","TimeoutError");
    if (mode === "error") return new Response(null, {status:500});
    return Response.json({...last, status:mode, paid:mode === "succeeded",
      confirmation:{type:"redirect", confirmation_url:"https://yoomoney.ru/test"}, ...bad});
  });
  for (const changes of [{items:[]}, {items:[item,item]}, {items:[{...item, quantity:-1}]},
    {items:[{...item, sku:"999"}]}, {items:[{...item, expectedPrice:1}]}, {expectedTotal:1},
    {delivery:{service:"ozon", city:"Test", ...point, id:"cdek"}}, {delivery:{...delivery,address:"other"}}])
    assert.ok((await pay(changes)).status >= 400);
  assert.equal(posts.length, 0);
  address = "192.0.2.2";
  mode = "timeout";
  assert.equal((await pay()).status, 502);
  mode = "error";
  assert.equal((await pay()).status, 502);
  mode = "pending";
  const [a,b] = await Promise.all([pay(), pay()]);
  const first = await a.json();
  assert.deepEqual(first, await b.json());
  assert.equal(first.status, "pending");
  assert.equal(first.redirect, "https://yoomoney.ru/test");
  assert.equal(first.contact, undefined);
  assert.equal(posts.length, 3);
  assert.deepEqual(posts[0], posts[2]);
  assert.equal(posts[0].body.amount.value, "600.00");
  assert.equal((await api("status", undefined, key())).status, 404);
  assert.equal((await http(base + "/admin/orders")).status, 401);
  assert.equal((await pool.query("SELECT * FROM shop_orders")).rowCount, 1);
  const notify = (event, id = last.id) => api("webhook", {event,object:{id,status:"succeeded"}});
  assert.equal((await notify("payment.succeeded", "unknown")).status, 200);
  assert.equal((await notify("payment.succeeded")).status, 200);
  assert.equal((await (await api("status")).json()).status, "pending");
  mode = "canceled";
  const canceled = await (await api("status")).json();
  assert.equal(canceled.status, "canceled");
  mode = "pending";
  const second = await (await pay({retry:canceled.retry})).json();
  assert.equal(second.order, first.order);
  assert.notEqual(last.id, canceled.retry);
  assert.equal(posts.length, 4);
  await notify("payment.canceled", canceled.retry);
  mode = "waiting_for_capture";
  assert.equal((await (await api("status")).json()).status, mode);
  mode = "succeeded";
  for (bad of [{test:false}, {amount:{currency:"USD",value:"600.00"}}, {amount:{currency:"RUB",value:"1.00"}},
    {metadata:{}}, {paid:false}, {id:"other"}]) {
    assert.equal((await notify("payment.succeeded")).status, 502);
  }
  bad = {};
  await Promise.all([notify("payment.succeeded"), notify("payment.succeeded")]);
  assert.equal((await pool.query("SELECT status FROM shop_orders")).rows[0].status, "paid");
  mode = "canceled";
  await notify("payment.canceled");
  assert.equal((await (await api("status")).json()).status, "succeeded");
  assert.equal((await (await pay()).json()).status, "succeeded");
  assert.equal(posts.length, 4);

  mode = "pending";
  address = "192.0.2.3";
  for (const service of ["ozon","cdek","yandex"]) {
    const data = await (await api("points?service=" + service + "&city=Test")).json();
    assert.equal(data[0].id, service);
    const shipment = {service, city:"Test", ...data[0], cost:0};
    assert.equal((await pay({delivery:shipment}, key())).status, 409);
    assert.equal((await pay({delivery:shipment, expectedTotal:110000}, key())).status, 200);
    assert.equal(posts.at(-1).body.amount.value, "1100.00");
  }
  const interrupted = key();
  mode = "timeout";
  assert.equal((await pay({}, interrupted)).status, 502);
  mode = "succeeded";
  assert.equal((await api("webhook", {event:"payment.succeeded", object:last})).status, 200);
  assert.equal((await (await api("status", undefined, interrupted)).json()).status, "succeeded");
  const expired = key();
  mode = "timeout";
  assert.equal((await pay({}, expired)).status, 502);
  await pool.query("UPDATE payment_attempts SET created_at=now()-interval '25 hours' WHERE id=$1", [last.id]);
  assert.equal((await api("status", undefined, expired)).status, 409);
  await pool.query("INSERT INTO ozon_runs(full_sync) VALUES(true)");
  await pool.query("INSERT INTO ozon_products(id,data) VALUES ('1',$1)", [{sku:item.sku,title:"Test",price:300,stock:0}]);
  address = "192.0.2.4";
  mode = "pending";
  assert.equal((await pay({}, key())).status, 200);
  assert.equal(posts.at(-1).body.amount.value, "600.00");
  await pool.query("UPDATE ozon_products SET data=jsonb_set(data,'{price}','212.35')");
  assert.equal((await (await pay({}, key())).json()).error, "price");
  assert.equal((await pay({items:[{...item, expectedPrice:21235}], expectedTotal:42470}, key())).status, 200);
  assert.equal(posts.at(-1).body.amount.value, "424.70");
  const headers = {test: "1"};
  const list = async () => (await http(base + "/admin/orders", {headers})).json();
  const commentLabel = "Для какого тома?";
  await pool.query("UPDATE ozon_products SET comment_label=$1 WHERE id='1'", [commentLabel]);
  const sticker = {...item, expectedPrice:21235};
  const buy = extras => pay({items:[{...sticker, ...extras}], expectedTotal:42470}, key());
  for (const invalid of [{}, {commentLabel, comment:"   "}, {commentLabel:"Old", comment:"2"}]) {
    assert.equal((await (await buy(invalid)).json()).error, "item_comment");
  }
  assert.equal((await buy({commentLabel, comment:" Том 2 "})).status, 200);
  const saved = (await list())[0].details.items[0];
  assert.equal(saved.commentLabel, commentLabel);
  assert.equal(saved.comment, "Том 2");
  assert.ok(!JSON.stringify(posts.at(-1).body).includes("Том 2"));
  const remove = number => http(base + "/admin/orders/" + number, {method: "DELETE", headers});
  const before = await list();
  assert.equal((await http(base + "/admin/orders/" + first.number, {method:"DELETE"})).status, 401);
  assert.equal((await remove("abc")).status, 400);
  assert.equal((await remove(first.number)).status, 204);
  assert.equal((await remove(first.number)).status, 404);
  assert.deepEqual(await list(), before.filter(o => o.number !== first.number));
  assert.equal((await (await api("status")).json()).status, "succeeded");
  await pool.query("UPDATE ozon_products SET hidden=true");
  assert.equal((await pay({}, key())).status, 409);
});
