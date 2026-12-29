import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

process.env.RESEND_API_KEY = "re_test";
process.env.ALERT_EMAIL = "owner@example.test";
const { errorHandler, HttpError } = await import("../src/http.js");

let sent;
let clock = Date.UTC(2030, 0, 1);

beforeEach((t) => {
  sent = [];
  clock += 3_600_000;
  t.mock.method(Date, "now", () => clock);
  t.mock.method(console, "error", () => {});
  t.mock.method(globalThis, "fetch", async (url, { body }) => {
    sent.push({ url, ...JSON.parse(body) });
    return new Response("{}");
  });
});

async function fail(error) {
  const req = { method: "GET", path: "/abc123secret", baseUrl: "/api/setups", route: { path: "/:token" } };
  const res = { headersSent: false, status: () => res, json: () => res };
  errorHandler(error, req, res, () => {});
  await new Promise((resolve) => setImmediate(resolve));
}

test("a server error sends the owner one email that says where, without anything private", async () => {
  await fail(new TypeError("secret detail about arun@example.test"));
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].to, ["owner@example.test"]);
  assert.match(sent[0].text, /GET \/api\/setups\/:token/);
  assert.match(sent[0].text, /TypeError/);
  assert.doesNotMatch(sent[0].subject + sent[0].text, /abc123secret|arun@|secret detail/);
});

test("a burst of errors is one email, and a later one is told again", async () => {
  await fail(new Error("one"));
  await fail(new Error("two"));
  assert.equal(sent.length, 1);
  clock += 11 * 60_000;
  await fail(new Error("three"));
  assert.equal(sent.length, 2);
});

test("a mistake by a visitor isn't an alert", async () => {
  await fail(new HttpError(404, "Not found"));
  assert.equal(sent.length, 0);
});
