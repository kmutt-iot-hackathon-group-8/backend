import assert from "node:assert/strict";
import { test } from "node:test";
import { db } from "../src/db.js";
import { boxAt, browser, createdEvent, day, DEVICE_KEY, eventDetails, newBox, signedUp, useServer } from "./helpers.js";

useServer();

const CARD = "04:A1:B2:C3";
const OTHER_CARD = "04:FF:EE:DD";
const numbers = (user) => user.cards.map((card) => card.number);

async function ongoingEvent(owner, title = "Open day") {
  return createdEvent(owner, { title, startDate: day(-1), endDate: day(1) });
}

async function withCard(person, cardId) {
  const { status } = await person.post("/api/me/cards", { cardId });
  assert.equal(status, 201);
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
  assert.deepEqual(numbers(signup.data.user), [CARD]);
  assert.deepEqual((await box.claim(data.token)).data, { done: true, name: "Mali" });
  assert.equal((await mali.get(`/api/events/${event.id}`)).data.event.myStatus, "present");
});

test("someone with an account links a new card by logging in", async () => {
  const owner = await signedUp();
  const mali = await signedUp();
  const box = await boxAt(owner, await ongoingEvent(owner));
  const { data } = await box.scan(CARD);
  const login = await browser().post("/api/auth/login", { email: mali.email, password: mali.password, claim: data.token });
  assert.deepEqual(numbers(login.data.user), [CARD]);
  assert.equal((await box.scan(CARD)).data.result, "already_checked_in");
});

const minutesLeft = async (table, token) => ((await db[table].findUnique({ where: { token } })).expiresat - Date.now()) / 60_000;

test("the same new card again keeps its code, with the full time to use it", async () => {
  const owner = await signedUp();
  const event = await ongoingEvent(owner);
  const [box, other] = [await boxAt(owner, event), await boxAt(owner, event)];
  const first = (await box.scan(CARD)).data;
  await db.cardClaim.updateMany({ data: { expiresat: new Date(Date.now() + 5000) } });
  const again = (await box.scan(CARD)).data;
  assert.deepEqual([again.result, again.token, again.url], ["new_card", first.token, first.url]);
  assert.ok((await minutesLeft("cardClaim", first.token)) > 9);

  assert.notEqual((await box.scan(OTHER_CARD)).data.token, first.token);
  assert.notEqual((await other.scan(CARD)).data.token, first.token);
  assert.notEqual((await box.scan()).data.token, (await box.scan()).data.token);
});

test("a code that ran out isn't shown again", async () => {
  const owner = await signedUp();
  const box = await boxAt(owner, await ongoingEvent(owner));
  const first = (await box.scan(CARD)).data;
  await db.cardClaim.updateMany({ data: { expiresat: new Date(Date.now() - 1000) } });
  const { token } = (await box.scan(CARD)).data;
  assert.notEqual(token, first.token);
  assert.equal((await browser().get(`/api/claims/${token}`)).status, 200);
});

test("the wrong person can log out and the link still works for someone new or another account", async () => {
  const owner = await signedUp();
  const event = await ongoingEvent(owner);
  const box = await boxAt(owner, event);
  const phone = await signedUp();
  const friend = await signedUp();

  const first = (await box.scan(CARD)).data;
  await phone.post("/api/auth/logout");
  assert.equal((await phone.get(`/api/claims/${first.token}`)).status, 200);
  const signup = await phone.post("/api/auth/signup", {
    firstName: "Niran", lastName: "New", email: "niran@example.com", password: "correct horse", claim: first.token,
  });
  assert.deepEqual([signup.status, numbers(signup.data.user), signup.data.claimed.event.id], [201, [CARD], event.id]);

  const second = (await box.scan(OTHER_CARD)).data;
  await phone.post("/api/auth/logout");
  const login = await phone.post("/api/auth/login", { email: friend.email, password: friend.password, claim: second.token });
  assert.deepEqual([login.status, login.data.user.id, numbers(login.data.user)], [200, friend.id, [OTHER_CARD]]);
  assert.equal((await box.scan(OTHER_CARD)).data.result, "already_checked_in");
});

test("a link says whether it was used, ran out, or its card has an owner by now", async () => {
  const owner = await signedUp();
  const event = await ongoingEvent(owner);
  const [box, other] = [await boxAt(owner, event), await boxAt(owner, event)];
  const mali = await signedUp();
  const says = async (token) => (await browser().get(`/api/claims/${token}`)).data.message;
  const [used, taken, old] = [(await box.scan(CARD)).data.token, (await other.scan(CARD)).data.token, (await box.scan(OTHER_CARD)).data.token];
  assert.equal((await mali.post(`/api/claims/${used}`)).status, 200);
  await db.cardClaim.update({ where: { token: old }, data: { expiresat: new Date(Date.now() - 1000) } });
  assert.match(await says(used), /already been used/);
  assert.match(await says(taken), /already linked to an account/);
  assert.match(await says(old), /run out/);
  assert.match(await says("made-up"), /run out/);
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
  assert.equal((await niran.post("/api/me/cards", { cardId: CARD })).status, 409);
  assert.equal((await niran.post("/api/me/cards", { cardId: "hello" })).status, 400);
  const [card] = (await mali.get("/api/auth/me")).data.user.cards;
  assert.equal((await mali.delete(`/api/me/cards/${card.id}`)).status, 200);
  assert.equal((await niran.post("/api/me/cards", { cardId: CARD })).status, 201);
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
    await tx.$executeRaw`LOCK TABLE boxes, box_setups, events, users, cards IN ACCESS EXCLUSIVE MODE`;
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
  assert.deepEqual((await mali.get("/api/auth/me")).data.user.cards, []);
  assert.equal((await mali.get(`/api/events/${event.id}`)).data.event.myStatus, "present");
  assert.deepEqual((await box.claim(data.token)).data, { done: true, name: "Mali" });
});

test("checking in by phone keeps the card you already have", async () => {
  const owner = await signedUp();
  const box = await boxAt(owner, await ongoingEvent(owner));
  const mali = await signedUp();
  await withCard(mali, CARD);
  await mali.post(`/api/claims/${(await box.scan()).data.token}`);
  assert.deepEqual(numbers((await mali.get("/api/auth/me")).data.user), [CARD]);
});

test("a phone or card whose number changes every time gets the phone code instead of being linked", async () => {
  // Four-byte numbers starting with 08 are made up on the spot (ISO 14443-3).
  const owner = await signedUp();
  const box = await boxAt(owner, await ongoingEvent(owner));
  assert.equal((await box.scan("08:12:34:56")).data.result, "phone");
  assert.equal((await box.setup("08:12:34:56")).data.result, "phone");
  assert.equal((await owner.post("/api/me/cards", { cardId: "08:12:34:56" })).status, 400);
  assert.equal((await box.scan("08:12:34:56:78:9A:BC")).data.result, "new_card");
});
