import assert from "node:assert/strict";
import { test } from "node:test";
import { db } from "../src/db.js";
import { boxAt, browser, createdEvent, day, signedUp, useServer } from "./helpers.js";

useServer();
const card = "04:11:22:33";
const onNow = (owner) => createdEvent(owner, { startDate: day(-1), endDate: day(1) });

test("deleting an account needs the password and takes everything of theirs along", async () => {
  const [mali, nok] = [await signedUp(), await signedUp({ firstName: "Nok" })];
  const [hers, his] = [await onNow(mali), await onNow(nok)];
  const box = await boxAt(mali, hers);
  await mali.post("/api/me/cards", { cardId: card });
  await mali.post(`/api/events/${his.id}/registration`);
  await nok.post(`/api/events/${hers.id}/registration`);

  const wrong = await mali.post("/api/me/delete", { password: "nope" });
  assert.deepEqual([wrong.status, Object.keys(wrong.data.fields)], [400, ["password"]]);
  assert.equal((await mali.post("/api/me/delete", {})).status, 400);
  assert.equal((await mali.post("/api/me/delete", { password: mali.password })).status, 204);

  assert.equal((await mali.get("/api/auth/me")).data.user, null);
  assert.equal((await browser().post("/api/auth/login", { email: mali.email, password: mali.password })).status, 401);
  assert.equal((await nok.get(`/api/events/${hers.id}`)).status, 404);
  assert.deepEqual((await nok.get(`/api/events/${his.id}/attendees`)).data.attendees, []);
  assert.equal((await nok.post("/api/me/cards", { cardId: card })).status, 201);
  assert.equal((await box.state()).data.event, null);
  const row = await db.box.findFirst();
  assert.deepEqual([row.ownerid, row.shared, row.label], [null, false, null]);
});

test("someone without a password confirms with their email", async () => {
  const mali = await signedUp();
  await db.user.update({ where: { id: mali.id }, data: { userpassword: null } });
  assert.equal((await mali.post("/api/me/delete", { email: "someone@example.com" })).status, 400);
  assert.equal((await mali.post("/api/me/delete", { email: mali.email.toUpperCase() })).status, 204);
});

test("the copy of your data has everything you gave, and nobody else's", async () => {
  const [mali, nok] = [await signedUp(), await signedUp({ firstName: "Nok" })];
  const event = await onNow(mali);
  const theirs = await onNow(nok);
  await mali.post("/api/me/cards", { cardId: card, name: "Student ID" });
  const box = await boxAt(nok, theirs);
  await box.scan(card);
  await nok.post(`/api/events/${event.id}/registration`);
  const { status, data, headers } = await mali.get("/api/me/data");
  assert.equal(status, 200);
  assert.match(headers.get("content-disposition"), /attachment; filename="modtap-data\.json"/);
  assert.equal(data.account.email, mali.email);
  assert.deepEqual(data.cards, [{ number: card, name: "Student ID" }]);
  assert.deepEqual(data.eventsYouMade.map(({ title }) => title), [event.title]);
  assert.equal(data.eventsYouJoined.length, 1);
  assert.equal(data.eventsYouJoined[0].status, "present");
  assert.ok(Date.now() - new Date(data.eventsYouJoined[0].checkedInAt) < 60_000);
  const text = JSON.stringify(data);
  assert.ok(!text.includes(nok.email) && !text.includes("password"));
  assert.equal((await browser().get("/api/me/data")).status, 401);
});
