import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { mails, mailTo, withMailDown } from "./mail.js";
import { db } from "../src/db.js";
import { browser, signedUp, useServer } from "./helpers.js";

useServer();
beforeEach(() => { mails.length = 0; });

const me = async (person) => (await person.get("/api/auth/me")).data.user;
const forgot = (email) => browser().post("/api/auth/forgot", { email });
const reset = (token, password = "a brand new one", person = browser()) => person.post("/api/auth/reset", { token, password });
const login = (email, password) => browser().post("/api/auth/login", { email, password });

test("a forgotten password can be replaced with the link in the mail", async () => {
  const mali = await signedUp();
  assert.equal((await forgot(mali.email.toUpperCase())).status, 202);
  const { subject, token, text } = mailTo(mali.email);
  assert.match(subject, /password/i);
  assert.match(text, /\/reset-password\?token=/);
  const phone = browser();
  const { status, data } = await reset(token, "a brand new one", phone);
  assert.deepEqual([status, data.user.id], [200, mali.id]);
  assert.equal((await me(phone)).id, mali.id);
  assert.equal((await login(mali.email, mali.password)).status, 401);
  assert.equal((await login(mali.email, "a brand new one")).status, 200);
});

test("a new password logs everyone else out, and the owner hears about it", async () => {
  const mali = await signedUp();
  await forgot(mali.email);
  await reset(mailTo(mali.email).token);
  assert.equal(await me(mali), null);
  assert.match(mailTo(mali.email).subject, /password was changed/i);
});

test("asking for an address without an account looks the same and sends nothing", async () => {
  const mali = await signedUp();
  mails.length = 0;
  const [known, unknown] = [await forgot(mali.email), await forgot("nobody@example.com")];
  assert.deepEqual([known.status, known.data], [unknown.status, unknown.data]);
  assert.deepEqual(mails.map(({ to }) => to), [mali.email]);
});

test("a link works once, only the newest one works, and not after an hour", async () => {
  const mali = await signedUp();
  await forgot(mali.email);
  const first = mailTo(mali.email).token;
  await forgot(mali.email);
  const second = mailTo(mali.email).token;
  assert.equal((await reset(first)).status, 410);
  assert.equal((await reset(second)).status, 200);
  assert.equal((await reset(second, "yet another one")).status, 410);
  await forgot(mali.email);
  await db.mailLink.updateMany({ data: { expiresat: new Date(Date.now() - 1000) } });
  assert.equal((await reset(mailTo(mali.email).token)).status, 410);
  assert.equal((await reset("made-up")).status, 410);
});

test("a password that's too short keeps the link usable", async () => {
  const mali = await signedUp();
  await forgot(mali.email);
  const { token } = mailTo(mali.email);
  const { status, data } = await reset(token, "short");
  assert.deepEqual([status, Object.keys(data.fields)], [400, ["password"]]);
  assert.equal((await reset(token)).status, 200);
});

test("a link stops working when the account moves to another address", async () => {
  const mali = await signedUp();
  await forgot(mali.email);
  const { token } = mailTo(mali.email);
  await mali.patch("/api/me", { email: "new@example.com" });
  assert.equal((await reset(token)).status, 410);
});

test("the database never holds a link that works", async () => {
  const mali = await signedUp();
  await forgot(mali.email);
  assert.ok(!JSON.stringify(await db.mailLink.findMany()).includes(mailTo(mali.email).token));
});

test("signing up sends a link that confirms the address, and it works without being logged in", async () => {
  const mali = await signedUp();
  assert.equal((await me(mali)).emailConfirmed, false);
  const { token, text } = mailTo(mali.email);
  assert.match(text, /\/confirm-email\?token=/);
  assert.equal((await browser().post("/api/auth/confirm", { token })).status, 200);
  assert.equal((await me(mali)).emailConfirmed, true);
  assert.equal((await browser().post("/api/auth/reset", { token, password: "a brand new one" })).status, 410);
});

test("opening the confirm link twice is fine", async () => {
  const mali = await signedUp();
  const { token } = mailTo(mali.email);
  for (const _ of [1, 2]) assert.equal((await browser().post("/api/auth/confirm", { token })).status, 200);
});

test("a new address has to be confirmed again, and the old one hears about the change", async () => {
  const mali = await signedUp();
  await browser().post("/api/auth/confirm", { token: mailTo(mali.email).token });
  const old = mailTo(mali.email).token;
  await mali.patch("/api/me", { email: "new@example.com" });
  assert.equal((await me(mali)).emailConfirmed, false);
  assert.match(mailTo(mali.email).text, /new@example\.com/);
  assert.equal((await browser().post("/api/auth/confirm", { token: old })).status, 410);
  await browser().post("/api/auth/confirm", { token: mailTo("new@example.com").token });
  assert.equal((await me(mali)).emailConfirmed, true);
});

test("the confirm mail can be sent again, but not endlessly", async () => {
  const mali = await signedUp();
  mails.length = 0;
  const answers = [];
  for (let i = 0; i < 6; i++) answers.push((await mali.post("/api/me/confirm-email")).status);
  assert.deepEqual(answers, [202, 202, 202, 202, 202, 429]);
  assert.equal(mails.length, 5);
});

test("someone who made an account with your address is out once you reset it", async () => {
  const thief = await signedUp({ email: "mali@example.com" });
  await db.account.create({ data: { providerId: "google", accountId: "thief", userId: thief.id } });
  await forgot("mali@example.com");
  await reset(mailTo("mali@example.com").token);
  assert.equal(await db.account.count({ where: { userId: thief.id } }), 0);
  assert.equal(await me(thief), null);
});

test("signing up still works while no mail goes out, and a reset says so", async () => {
  await withMailDown(async () => {
    const mali = await signedUp();
    assert.equal((await forgot(mali.email)).status, 502);
  });
});

test("changing the password in the account sends a notice", async () => {
  const mali = await signedUp();
  await mali.patch("/api/me", { newPassword: "a brand new one", currentPassword: mali.password });
  assert.match(mailTo(mali.email).subject, /password was changed/i);
});
