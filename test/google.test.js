import assert from "node:assert/strict";
import { test } from "node:test";
import { db } from "../src/db.js";
import { browser, newBox, signedUp, useServer } from "./helpers.js";
import { through } from "./google.js";

useServer();

const mali = { id: "g-1", email: "Mali@Gmail.com", email_verified: true, given_name: "Mali", family_name: "Suk", name: "Mali Suk", picture: "https://lh3.example/x.png" };
const me = async (person) => (await person.get("/api/auth/me")).data.user;
const connect = (person, profile, options) => through(person, profile, { path: "/api/auth/link-social", callbackURL: "/profile", errorCallbackURL: "/profile", ...options });

test("someone new gets an account from Google and is logged in", async () => {
  const person = browser();
  const { location, url } = await through(person, mali, { callbackURL: "/registered-events" });
  assert.equal(url.host, "accounts.google.com");
  assert.equal(location, "/registered-events");
  const user = await me(person);
  assert.deepEqual([user.firstName, user.lastName, user.email, user.cards], ["Mali", "Suk", "mali@gmail.com", []]);
  assert.equal((await person.get("/api/me/events/registered")).status, 200);
});

test("coming back opens the same account, even after the email changed at Google", async () => {
  const phone = browser();
  const laptop = browser();
  await through(phone, mali);
  await through(laptop, { ...mali, email: "new@gmail.com" });
  assert.equal((await me(laptop)).id, (await me(phone)).id);
  assert.equal(await db.user.count(), 1);
});

test("a one-word name works, and the account can still be saved", async () => {
  const person = browser();
  await through(person, { id: "g-2", email: "thiri@gmail.com", email_verified: true, name: "Thiri", given_name: "Thiri" });
  const user = await me(person);
  assert.deepEqual([user.firstName, user.lastName], ["Thiri", ""]);
  const { status } = await person.patch("/api/me", { firstName: "Thiri", lastName: "", email: user.email });
  assert.equal(status, 200);
});

test("the link on the box still works after logging in with Google", async () => {
  const box = await newBox();
  const { token } = (await box.setup()).data;
  const person = browser();
  const { location } = await through(person, mali, { callbackURL: `/setup/${token}` });
  assert.equal(location, `/setup/${token}`);
  assert.equal((await person.get(`/api/setups/${token}`)).status, 200);
});

test("Google never opens a password account that has the same email", async () => {
  const owner = await signedUp({ email: "same@example.com" });
  const stranger = browser();
  const { location } = await through(stranger, { ...mali, email: "Same@example.com" }, { errorCallbackURL: "/login?next=%2Fprofile" });
  const target = new URL(location, "http://site");
  assert.equal(target.pathname, "/login");
  assert.equal(target.searchParams.get("next"), "/profile");
  assert.equal(target.searchParams.get("error"), "account_not_linked");
  assert.equal(await me(stranger), null);
  assert.equal((await me(owner)).firstName, "Mali");
  assert.equal(await db.user.count(), 1);
});

test("connecting while logged in lets you log in that way later, whatever its email", async () => {
  const person = await signedUp();
  assert.deepEqual((await person.get("/api/me/logins")).data, { hasPassword: true, hasGoogle: false });
  const { location } = await connect(person, mali);
  assert.equal(location, "/profile");
  assert.deepEqual((await person.get("/api/me/logins")).data, { hasPassword: true, hasGoogle: true });
  assert.equal((await me(person)).email, person.email);
  const phone = browser();
  await through(phone, mali);
  assert.equal((await me(phone)).id, person.id);
});

test("one Google account can't be connected to two people", async () => {
  await connect(await signedUp(), mali);
  const second = await signedUp();
  const { location } = await connect(second, mali);
  assert.match(location, /^\/profile\?error=/);
  assert.equal((await second.get("/api/me/logins")).data.hasGoogle, false);
});

test("another site can't start connecting an account for someone who's logged in here", async () => {
  const person = await signedUp();
  assert.equal((await connect(person, mali, { origin: "https://evil.example" })).status, 403);
});

test("connecting needs a login", async () => {
  assert.equal((await connect(browser(), mali)).status, 401);
});

test("an account made with Google can get a password, and needs it for the next change", async () => {
  const person = browser();
  await through(person, mali);
  assert.equal((await browser().post("/api/auth/login", { email: mali.email, password: "" })).status, 400);
  assert.equal((await browser().post("/api/auth/login", { email: mali.email, password: "no account has this password" })).status, 401);
  assert.deepEqual((await person.get("/api/me/logins")).data, { hasPassword: false, hasGoogle: true });
  assert.equal((await person.patch("/api/me", { newPassword: "correct horse" })).status, 200);
  assert.equal((await browser().post("/api/auth/login", { email: mali.email, password: "correct horse" })).status, 200);
  assert.equal((await person.patch("/api/me", { newPassword: "another horse" })).status, 400);
});

test("an answer that belongs to someone else's browser is refused", async () => {
  const victim = browser();
  const { location } = await through(browser(), mali, { returningIn: victim });
  assert.match(location, /^\/login\?error=/);
  assert.equal(await me(victim), null);
});

test("cancelling at Google leads back to the page it started from", async () => {
  const person = browser();
  const { data } = await person.post("/api/auth/sign-in/social", { provider: "google", callbackURL: "/", errorCallbackURL: "/register?claim=abc" });
  const { headers } = await person.get(`/api/auth/callback/google?error=access_denied&state=${new URL(data.url).searchParams.get("state")}`);
  assert.equal(headers.get("location"), "/register?claim=abc&error=access_denied");
});

test("it can't be used to send people to another site", async () => {
  for (const wrong of [{ callbackURL: "https://evil.example/x" }, { callbackURL: "//evil.example" }, { errorCallbackURL: "https://evil.example/x" }]) {
    assert.equal((await through(browser(), mali, wrong)).status, 403);
  }
});

test("nothing Google hands over is kept, apart from who it is", async () => {
  await through(browser(), mali);
  const rows = JSON.stringify([await db.$queryRaw`SELECT * FROM logins`, await db.$queryRaw`SELECT * FROM users`]);
  assert.match(rows, /g-1/);
  assert.doesNotMatch(rows, /secret-|c2ln|lh3/);
});

test("only the parts of Better Auth the site uses can be reached", async () => {
  const person = await signedUp();
  for (const path of ["sign-up/email", "sign-in/email", "update-user", "change-email", "delete-user", "unlink-account", "revoke-sessions"]) {
    assert.equal((await person.post(`/api/auth/${path}`, {})).status, 404, path);
  }
  for (const path of ["get-session", "list-accounts", "list-sessions"]) assert.equal((await person.get(`/api/auth/${path}`)).status, 404, path);
});

test("the site can ask whether to show the button", async () => {
  assert.deepEqual((await browser().get("/api/auth/options")).data, { google: true, mail: false });
});
