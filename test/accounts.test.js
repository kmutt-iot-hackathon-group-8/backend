import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, signedUp, useServer } from "./helpers.js";

useServer();

test("signing up logs you in and never returns the password", async () => {
  const mali = await signedUp({ email: "Mali@Example.com" });
  const { status, data } = await mali.get("/api/auth/me");
  assert.equal(status, 200);
  assert.equal(data.user.email, "mali@example.com");
  assert.deepEqual(data.user.cards, []);
  assert.doesNotMatch(JSON.stringify(data), /password/i);
});

test("an email can only be used once, whatever its capitals", async () => {
  await signedUp({ email: "same@example.com" });
  const { status, data } = await browser().post("/api/auth/signup", {
    firstName: "B", lastName: "B", email: "SAME@example.com", password: "another one",
  });
  assert.equal(status, 409);
  assert.ok(data.fields.email);
});

test("signup says which fields are wrong", async () => {
  const { status, data } = await browser().post("/api/auth/signup", {
    firstName: " ", lastName: "B", email: "nope", password: "short",
  });
  assert.equal(status, 400);
  assert.deepEqual(Object.keys(data.fields).sort(), ["email", "firstName", "password"]);
});

test("a wrong password and an unknown email get the same answer", async () => {
  const mali = await signedUp();
  const wrong = await browser().post("/api/auth/login", { email: mali.email, password: "not it at all" });
  const unknown = await browser().post("/api/auth/login", { email: "nobody@example.com", password: "not it at all" });
  assert.equal(wrong.status, 401);
  assert.equal(unknown.status, 401);
  assert.equal(wrong.data.message, unknown.data.message);
});

test("logging out ends the session on the server", async () => {
  const mali = await signedUp();
  await mali.post("/api/auth/logout");
  assert.equal((await mali.get("/api/me/events/registered")).status, 401);
});

test("the session cookie can't be read by scripts", async () => {
  const response = await browser().post("/api/auth/signup", {
    firstName: "A", lastName: "B", email: "cookie@example.com", password: "correct horse",
  });
  assert.match(response.headers.get("set-cookie"), /HttpOnly/i);
  assert.match(response.headers.get("set-cookie"), /SameSite=Lax/i);
});

test("changing the password needs the current one and signs out other devices", async () => {
  const mali = await signedUp();
  const phone = browser();
  await phone.post("/api/auth/login", { email: mali.email, password: mali.password });

  const refused = await mali.patch("/api/me", { newPassword: "a new password" });
  assert.equal(refused.status, 400);
  assert.ok(refused.data.fields.currentPassword);

  const changed = await mali.patch("/api/me", { newPassword: "a new password", currentPassword: mali.password });
  assert.equal(changed.status, 200);
  assert.equal((await mali.get("/api/auth/me")).data.user.id, mali.id);
  assert.equal((await phone.get("/api/auth/me")).data.user, null);
  assert.equal((await browser().post("/api/auth/login", { email: mali.email, password: "a new password" })).status, 200);
});

test("you can change your name and email, but not to someone else's email", async () => {
  const mali = await signedUp();
  const niran = await signedUp();
  const { data } = await mali.patch("/api/me", { firstName: "Malee" });
  assert.equal(data.user.firstName, "Malee");
  assert.equal(data.user.lastName, mali.lastName);
  assert.equal((await mali.patch("/api/me", { email: niran.email })).status, 409);
});

test("guessing a password gets blocked, without locking out anyone else", async () => {
  const mali = await signedUp();
  const niran = await signedUp();
  const guess = () => browser().post("/api/auth/login", { email: mali.email, password: "guess guess" });
  for (let i = 0; i < 10; i++) assert.equal((await guess()).status, 401);
  assert.equal((await guess()).status, 429);
  assert.equal((await browser().post("/api/auth/login", { email: niran.email, password: niran.password })).status, 200);
});
