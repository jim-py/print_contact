import assert from "node:assert/strict";
import test from "node:test";
import { visitFields } from "../src/storage.ts";

test("visit records omit URL credentials, query strings and gallery fragments", () => {
  const fields = visitFields({
    path: "/admin?%6bey=demo&token=demo",
    referrer: "https://demo:demo@example.org/upload#demo"
  });
  assert.equal(fields.path, "/admin");
  assert.equal(fields.referrer, "https://example.org/upload");
  assert.equal(visitFields({ path: "/upload#demo" }).path, "/upload");
  assert.equal(visitFields({ path: "/catalog" }).path, "/catalog");
  assert.equal(visitFields({}).referrer, null);
});
