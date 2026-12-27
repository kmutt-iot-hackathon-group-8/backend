import assert from "node:assert/strict";
import { test } from "node:test";
import { db } from "../src/db.js";
import { boxAt, browser, createdEvent, day, DEVICE_KEY, eventDetails, newBox, signedUp, useServer } from "./helpers.js";

useServer();

const CARD = "04:A1:B2:C3";
const OTHER_CARD = "04:FF:EE:DD";

async function ongoingEvent(owner, title = "Open day") {
  return createdEvent(owner, { title, startDate: day(-1), endDate: day(1) });
}

async function withCard(person, cardId) {
  const { status } = await person.put("/api/me/card", { cardId });
  assert.equal(status, 200);
}

test("a known card checks in once", async () => {
  const owner = await signedUp();
  const mali = await signedUp({ firstName: "Mali" });
  const event = await ongoingEvent(owner);
  const box = await boxAt(owner, event);
  await withCard(mali, CARD);
  const first = await box.scan(CARD);
  assert.deepEqual([first.data.result, first.data.name], ["checked_in", "Mali"]);
  assert.equal((await box.scan(CARD.toLowerCase())).data.result, "already_checked_in");
  assert.equal(await db.history.count({ where: { eventid: event.id } }), 1);
  assert.equal((await mali.get(`/api/events/${event.id}`)).data.event.myStatus, "present");
});

test("two taps at the same moment still count once", async () => {
  const owner = await signedUp();
  const mali = await signedUp();
  const event = await ongoingEvent(owner);
  const box = await boxAt(owner, event);
  await withCard(mali, CARD);
  const results = await Promise.all([1, 2, 3, 4].map(() => box.scan(CARD)));
  assert.deepEqual(results.map((r) => r.data.result).sort(), ["already_checked_in", "already_checked_in", "already_checked_in", "checked_in"]);
  assert.equal(await db.history.count({ where: { eventid: event.id } }), 1);
});

test("a new card gives a link, and signing up through it links the card and checks in", async () => {
  const owner = await signedUp();
  const event = await ongoingEvent(owner);
  const box = await boxAt(owner, event);
  const { data } = await box.scan(CARD);
  assert.equal(data.result, "new_card");
  assert.ok(data.url.endsWith(`/register?claim=${data.token}`));
  assert.ok(!data.url.includes(CARD));
  assert.equal((await box.claim(data.token)).data.done, false);

  const info = await browser().get(`/api/claims/${data.token}`);
  assert.equal(info.data.event.title, "Open day");

  const mali = browser();
  const signup = await mali.post("/api/auth/signup", {
    firstName: "Mali", lastName: "T", email: "mali@example.com", password: "correct horse", claim: data.token,
  });
  assert.equal(signup.status, 201);
  assert.equal(signup.data.claimed.event.title, "Open day");
  assert.equal(signup.data.user.cardId, CARD);
  assert.deepEqual((await box.claim(data.token)).data, { done: true, name: "Mali" });
  assert.equal((await mali.get(`/api/events/${event.id}`)).data.event.myStatus, "present");
});

test("someone with an account links a new card by logging in", async () => {
  const owner = await signedUp();
  const mali = await signedUp();
  const box = await boxAt(owner, await ongoingEvent(owner));
  const { data } = await box.scan(CARD);
  const login = await browser().post("/api/auth/login", { email: mali.email, password: mali.password, claim: data.token });
  assert.equal(login.data.user.cardId, CARD);
  assert.equal((await box.scan(CARD)).data.result, "already_checked_in");
});

test("a link from the box works once and runs out", async () => {
  const owner = await signedUp();
  const mali = await signedUp();
  const niran = await signedUp();
  const box = await boxAt(owner, await ongoingEvent(owner));
  const { data } = await box.scan(CARD);
  assert.equal((await mali.post(`/api/claims/${data.token}`)).status, 200);
  assert.equal((await niran.post(`/api/claims/${data.token}`)).status, 410);

  const second = (await box.scan(OTHER_CARD)).data;
  await db.cardClaim.updateMany({ where: { token: second.token }, data: { expiresat: new Date(Date.now() - 1000) } });
  assert.equal((await niran.post(`/api/claims/${second.token}`)).status, 410);
});

test("a failed claim doesn't leave a half-made account", async () => {
  const signup = await browser().post("/api/auth/signup", {
    firstName: "A", lastName: "B", email: "half@example.com", password: "correct horse", claim: "no-such-claim",
  });
  assert.equal(signup.status, 410);
  assert.equal(await db.user.count(), 0);
});

test("one card can't belong to two people", async () => {
  const mali = await signedUp();
  const niran = await signedUp();
  await withCard(mali, CARD);
  assert.equal((await niran.put("/api/me/card", { cardId: CARD })).status, 409);
  assert.equal((await niran.put("/api/me/card", { cardId: "hello" })).status, 400);
  assert.equal((await mali.delete("/api/me/card")).status, 200);
  assert.equal((await niran.put("/api/me/card", { cardId: CARD })).status, 200);
});

test("the owner hears about a check-in straight away", async () => {
  const owner = await signedUp();
  const mali = await signedUp();
  const event = await ongoingEvent(owner);
  const box = await boxAt(owner, event);
  await withCard(mali, CARD);
  const heard = owner.listen("attendance");
  await heard.ready;
  await box.scan(CARD);
  assert.deepEqual(await heard.message, { eventId: event.id });
});

test("a box that only says hello leaves the database alone, so it can sleep", async () => {
  const owner = await signedUp();
  const box = await boxAt(owner, await ongoingEvent(owner));
  await box.state();
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`LOCK TABLE boxes, box_setups, events, users IN ACCESS EXCLUSIVE MODE`;
    const answer = await Promise.race([box.state(), new Promise((resolve) => setTimeout(resolve, 1500, "waited for the database"))]);
    assert.equal(answer.data?.event.title, "Open day", String(answer));
  });
});

test("the box hears about a renamed or deleted event", async () => {
  const owner = await signedUp();
  const event = await ongoingEvent(owner);
  const box = await boxAt(owner, event);
  const title = async () => (await box.state()).data.event?.title;
  assert.equal(await title(), "Open day");
  await owner.put(`/api/events/${event.id}`, eventDetails({ title: "Open night" }));
  assert.equal(await title(), "Open night");
  await owner.delete(`/api/events/${event.id}`);
  assert.equal(await title(), undefined);
});

test("a guest without a card checks in with the code on the box, and gets no card linked", async () => {
  const owner = await signedUp();
  const event = await ongoingEvent(owner);
  const box = await boxAt(owner, event);
  const { data } = await box.scan();
  assert.equal(data.result, "phone");
  const mali = await signedUp({ firstName: "Mali", claim: data.token });
  assert.equal((await mali.get("/api/auth/me")).data.user.cardId, null);
  assert.equal((await mali.get(`/api/events/${event.id}`)).data.event.myStatus, "present");
  assert.deepEqual((await box.claim(data.token)).data, { done: true, name: "Mali" });
});

test("checking in by phone keeps the card you already have", async () => {
  const owner = await signedUp();
  const box = await boxAt(owner, await ongoingEvent(owner));
  const mali = await signedUp();
  await withCard(mali, CARD);
  await mali.post(`/api/claims/${(await box.scan()).data.token}`);
  assert.equal((await mali.get("/api/auth/me")).data.user.cardId, CARD);
});

test("a phone or card whose number changes every time gets the phone code instead of being linked", async () => {
  // Four-byte numbers starting with 08 are made up on the spot (ISO 14443-3).
  const owner = await signedUp();
  const box = await boxAt(owner, await ongoingEvent(owner));
  assert.equal((await box.scan("08:12:34:56")).data.result, "phone");
  assert.equal((await box.setup("08:12:34:56")).data.result, "phone");
  assert.equal((await owner.put("/api/me/card", { cardId: "08:12:34:56" })).status, 400);
  assert.equal((await box.scan("08:12:34:56:78:9A:BC")).data.result, "new_card");
});
