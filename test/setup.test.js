import assert from "node:assert/strict";
import { test } from "node:test";
import { db } from "../src/db.js";
import { boxAt, browser, createdEvent, day, DEVICE_KEY, newBox, share, signedUp, useServer } from "./helpers.js";

useServer();

const CARD = "04:A1:B2:C3";
const OTHER_CARD = "04:FF:EE:DD";

const onNow = (owner, title = "On now") => createdEvent(owner, { title, startDate: day(-1), endDate: day(1) });
const nextWeek = (owner, title = "Next week") => createdEvent(owner, { title, startDate: day(7), endDate: day(7), registrationCloses: day(7) });

async function withCard(cardId, details) {
  const person = await signedUp(details);
  assert.equal((await person.post("/api/me/cards", { cardId })).status, 201);
  return person;
}

test("a box gets its own key with the factory key, and only its own key works after that", async () => {
  assert.equal((await browser().post("/api/device/register")).status, 401);
  assert.equal((await browser().post("/api/device/register", {}, { "x-factory-key": "wrong" })).status, 401);
  const [first, second] = [await newBox(), await newBox()];
  assert.notEqual(first.key, second.key);
  assert.notEqual(first.name, second.name);
  assert.equal((await first.state()).status, 200);
  assert.equal((await browser().get("/api/device/state")).status, 401);
  assert.equal((await browser().get("/api/device/state", { "x-box-key": DEVICE_KEY })).status, 401);
  const { keyhash } = await db.box.findUnique({ where: { boxid: first.id } });
  assert.notEqual(keyhash, first.key);
});

test("a new box belongs to no event until someone picks one, even when an event is on", async () => {
  const owner = await withCard(CARD);
  await onNow(owner);
  const box = await newBox();
  assert.equal((await box.state()).data.event, null);
  assert.equal((await box.scan(CARD)).data.result, "no_event");
  assert.equal(await db.history.count(), 0);
});

test("an organiser taps their card, sees their own events and picks one", async () => {
  const owner = await withCard(CARD, { firstName: "Mali" });
  const other = await signedUp();
  await onNow(other, "Someone else's");
  const later = await nextWeek(owner);
  const now = await onNow(owner);
  await createdEvent(owner, { title: "Over", startDate: day(-3), endDate: day(-3), registrationOpens: day(-5), registrationCloses: day(-3) });

  const box = await newBox();
  const { data } = await box.setup(CARD);
  assert.deepEqual([data.result, data.name], ["events", "Mali"]);
  assert.deepEqual(data.events.map((event) => event.title), ["On now", "Next week"]);
  assert.deepEqual(data.events[0], {
    id: now.id, title: "On now", status: "ongoing",
    startDate: day(-1), endDate: day(1), startTime: "18:00", endTime: "21:00",
  });

  assert.equal((await box.pick(data.token, later.id)).status, 200);
  assert.deepEqual((await box.state()).data.event, { id: later.id, title: "Next week" });
});

test("a setup tap checks nobody in", async () => {
  const owner = await withCard(CARD);
  const event = await onNow(owner);
  const box = await boxAt(owner, event);
  await box.setup(CARD);
  assert.equal(await db.attendee.count({ where: { eventid: event.id } }), 0);
});

test("a pick only counts for your own event, on that box, once, and before the pass runs out", async () => {
  const owner = await withCard(CARD);
  const mine = await onNow(owner);
  const theirs = await onNow(await signedUp(), "Theirs");
  const [box, elsewhere] = [await newBox(), await newBox()];
  const pass = async () => (await box.setup(CARD)).data.token;

  assert.equal((await box.pick(await pass(), theirs.id)).status, 403);
  assert.equal((await elsewhere.pick(await pass(), mine.id)).status, 410);
  assert.equal((await box.pick("made-up", mine.id)).status, 410);
  assert.equal((await box.pick(await pass(), 999)).status, 404);

  const old = await pass();
  await db.boxSetup.updateMany({ data: { expiresat: new Date(Date.now() - 1000) } });
  assert.equal((await box.pick(old, mine.id)).status, 410);

  const good = await pass();
  assert.equal((await box.pick(good, mine.id)).status, 200);
  assert.equal((await box.pick(good, mine.id)).status, 410);
  assert.equal((await elsewhere.state()).data.event, null);
});

test("an ended event can't be picked, and a box whose event is over is free again", async () => {
  const owner = await withCard(CARD);
  const event = await onNow(owner);
  const box = await boxAt(owner, event);
  const { token } = (await box.setup(CARD)).data;
  const over = { startDate: day(-3), endDate: day(-3), registrationOpens: day(-5), registrationCloses: day(-3) };
  await owner.put(`/api/events/${event.id}`, { title: "Over", startTime: "10:00", endTime: "11:00", ...over });
  assert.equal((await box.pick(token, event.id)).status, 409);
  assert.equal((await box.state()).data.event, null);
  assert.equal((await box.scan(CARD)).data.result, "no_event");
});

test("two boxes take attendance for two events at the same time", async () => {
  const [mali, niran] = [await signedUp(), await signedUp()];
  const guest = await withCard(CARD);
  const [concert, fair] = [await onNow(mali, "Concert"), await onNow(niran, "Fair")];
  const [atConcert, atFair] = [await boxAt(mali, concert), await boxAt(niran, fair)];
  assert.equal((await atConcert.scan(CARD)).data.event.title, "Concert");
  assert.equal((await atFair.scan(CARD)).data.event.title, "Fair");
  for (const event of [concert, fair]) {
    assert.equal((await guest.get(`/api/events/${event.id}`)).data.event.myStatus, "present");
  }
  const rows = await db.history.findMany({ orderBy: { historyid: "asc" } });
  assert.deepEqual(rows.map((row) => row.boxid), [atConcert.id, atFair.id]);
});

test("one event can have a box at each door, and a guest counts once", async () => {
  const owner = await signedUp();
  await withCard(CARD);
  const event = await onNow(owner);
  const [front, back] = [await boxAt(owner, event), await boxAt(owner, event)];
  assert.equal((await front.scan(CARD)).data.result, "checked_in");
  assert.equal((await back.scan(CARD)).data.result, "already_checked_in");
});

test("nobody else can take a box while its event is on", async () => {
  const owner = await withCard(CARD);
  const event = await onNow(owner);
  const other = await withCard(OTHER_CARD);
  const theirs = await onNow(other, "Theirs");
  const box = await boxAt(owner, event);
  await share(owner, box);

  const { data } = await box.setup(OTHER_CARD);
  assert.deepEqual([data.result, data.event.title, data.token], ["in_use", "On now", undefined]);
  const byPhone = (await box.setup()).data.token;
  assert.equal((await other.post(`/api/setups/${byPhone}`, { eventId: theirs.id })).status, 409);
  assert.equal((await other.post(`/api/setups/${byPhone}`, { eventId: null })).status, 409);
  assert.equal((await box.state()).data.event.title, "On now");
  assert.equal((await box.setup(CARD)).data.result, "events");
});

test("a box left on next week's event can be used by someone else today", async () => {
  const owner = await signedUp();
  const box = await boxAt(owner, await nextWeek(owner));
  await share(owner, box);
  const other = await withCard(OTHER_CARD);
  const today = await onNow(other, "Today");
  const { data } = await box.setup(OTHER_CARD);
  assert.equal(data.result, "events");
  assert.equal((await box.pick(data.token, today.id)).status, 200);
  assert.equal((await box.state()).data.event.title, "Today");
});

test("the organiser can stop using the box at the box", async () => {
  const owner = await withCard(CARD);
  const event = await onNow(owner);
  const box = await boxAt(owner, event);
  const { data } = await box.setup(CARD);
  assert.equal(data.current, event.id);
  assert.equal((await box.pick(data.token, null)).status, 200);
  assert.equal((await box.state()).data.event, null);
});

test("someone with no events gets a code that lets them make one and use it", async () => {
  const mali = await withCard(CARD);
  const box = await newBox();
  const { data } = await box.setup(CARD);
  assert.deepEqual([data.result, data.events], ["events", []]);
  assert.ok(data.url.endsWith(`/setup/${data.token}`));
  assert.deepEqual((await mali.get(`/api/setups/${data.token}`)).data.events, []);
  const event = await onNow(mali, "My first");
  const page = (await mali.get(`/api/setups/${data.token}`)).data;
  assert.deepEqual([page.box.name, page.events.map((row) => row.title)], [box.name, ["My first"]]);
  assert.equal((await mali.post(`/api/setups/${data.token}`, { eventId: event.id })).status, 200);
  assert.equal((await box.state()).data.event.title, "My first");
});

test("tapping the same card again keeps the setup code, so a page already open on a phone still works", async () => {
  const mali = await withCard(CARD);
  const box = await newBox();
  const first = (await box.setup(CARD)).data;
  const event = await onNow(mali, "My first");
  const again = (await box.setup(CARD)).data;
  assert.deepEqual([again.token, again.events.length], [first.token, 1]);
  const { expiresat } = await db.boxSetup.findUnique({ where: { token: first.token } });
  assert.ok(expiresat - Date.now() > 14 * 60_000, "the phone keeps the time it was given");
  assert.equal(await db.boxSetup.count(), 1);
  assert.equal((await mali.post(`/api/setups/${first.token}`, { eventId: event.id })).status, 200);
  assert.notEqual((await box.setup()).data.token, (await box.setup()).data.token);
});

test("the phone page needs a login and only takes your own events", async () => {
  const owner = await signedUp();
  const theirs = await onNow(await signedUp(), "Theirs");
  const box = await newBox();
  const { token } = (await box.setup()).data;
  assert.equal((await browser().get(`/api/setups/${token}`)).status, 401);
  assert.equal((await owner.get("/api/setups/made-up")).status, 410);
  assert.equal((await owner.post(`/api/setups/${token}`, { eventId: theirs.id })).status, 403);
});

test("a new card at setup gives a sign-up code, and works for setup straight after", async () => {
  const box = await newBox();
  const { data } = await box.setup(CARD);
  assert.equal(data.result, "new_card");
  const mali = browser();
  const signup = await mali.post("/api/auth/signup", {
    firstName: "Mali", lastName: "T", email: "mali@example.com", password: "correct horse", claim: data.token,
  });
  assert.deepEqual([signup.status, signup.data.user.cards[0].number, signup.data.claimed.event], [201, CARD, null]);
  assert.equal((await box.claim(data.token)).data.done, true);
  assert.deepEqual((await box.setup(CARD)).data.events, []);
});

test("the owner sees the boxes at their event, names them and removes them", async () => {
  const owner = await signedUp();
  const other = await signedUp();
  const event = await onNow(owner);
  const box = await boxAt(owner, event);
  await box.state();
  const path = `/api/events/${event.id}/boxes`;
  assert.deepEqual((await owner.get(path)).data.boxes, [{ id: box.id, name: box.name, online: true }]);
  assert.equal((await other.get(path)).status, 403);
  assert.equal((await other.delete(`${path}/${box.id}`)).status, 403);

  assert.equal((await owner.patch(`${path}/${box.id}`, { name: "Front door" })).status, 200);
  assert.equal((await owner.get(path)).data.boxes[0].name, "Front door");
  assert.equal((await owner.patch(`${path}/${box.id}`, { name: " " })).status, 400);

  assert.equal((await owner.delete(`${path}/${box.id}`)).status, 204);
  assert.deepEqual((await owner.get(path)).data.boxes, []);
  assert.equal((await box.state()).data.event, null);
});

test("nobody can rename or remove a box that's at another event", async () => {
  const owner = await signedUp();
  const other = await signedUp();
  const box = await boxAt(owner, await onNow(owner));
  const mine = await onNow(other, "Mine");
  const path = `/api/events/${mine.id}/boxes/${box.id}`;
  assert.equal((await other.patch(path, { name: "Mine now" })).status, 404);
  assert.equal((await other.delete(path)).status, 404);
  assert.equal((await box.state()).data.event.title, "On now");
});

test("a name given by one organiser doesn't follow the box to the next one", async () => {
  const owner = await signedUp();
  const event = await onNow(owner);
  const box = await boxAt(owner, event);
  await share(owner, box);
  await owner.patch(`/api/events/${event.id}/boxes/${box.id}`, { name: "Mali's front door" });
  await owner.delete(`/api/events/${event.id}/boxes/${box.id}`);
  const other = await withCard(OTHER_CARD);
  const theirs = await onNow(other, "Theirs");
  await box.pick((await box.setup(OTHER_CARD)).data.token, theirs.id);
  assert.equal((await other.get(`/api/events/${theirs.id}/boxes`)).data.boxes[0].name, box.name);
});

test("a blocked box can't do anything, and is told so", async () => {
  // 401 means "register again", so a blocked box has to hear something else.
  const box = await newBox();
  await box.state();
  await db.box.update({ where: { boxid: box.id }, data: { blocked: true } });
  const { forgetBoxes } = await import("../src/boxes.js");
  forgetBoxes();
  assert.equal((await box.state()).status, 403);
  assert.equal((await box.scan(CARD)).status, 403);
  assert.equal((await box.setup(CARD)).status, 403);
});

test("the first person to set up a box owns it, and nobody else can set it up", async () => {
  const owner = await withCard(CARD);
  const box = await boxAt(owner, await nextWeek(owner));
  const other = await withCard(OTHER_CARD);
  const theirs = await onNow(other, "Theirs");
  const { data } = await box.setup(OTHER_CARD);
  assert.deepEqual([data.result, data.token, data.events], ["not_yours", undefined, undefined]);
  const { token } = (await box.setup()).data;
  assert.equal((await other.get(`/api/setups/${token}`)).status, 403);
  assert.equal((await other.post(`/api/setups/${token}`, { eventId: theirs.id })).status, 403);
  assert.equal((await box.state()).data.event.title, "Next week");
  assert.equal((await box.setup(CARD)).data.result, "events");
});

test("an owner sees their boxes and can give one up, which frees it for the next person", async () => {
  const owner = await signedUp();
  const other = await withCard(OTHER_CARD);
  const event = await onNow(owner);
  const box = await boxAt(owner, event);
  assert.deepEqual((await owner.get("/api/me/boxes")).data.boxes, [
    { id: box.id, name: box.name, online: true, shared: false, event: { id: event.id, title: "On now" } },
  ]);
  assert.deepEqual((await other.get("/api/me/boxes")).data.boxes, []);
  assert.equal((await other.patch(`/api/me/boxes/${box.id}`, { shared: true })).status, 404);
  assert.equal((await other.delete(`/api/me/boxes/${box.id}`)).status, 404);

  assert.equal((await owner.delete(`/api/me/boxes/${box.id}`)).status, 204);
  assert.equal((await box.state()).data.event, null);
  const theirs = await onNow(other, "Theirs");
  assert.equal((await box.pick((await box.setup(OTHER_CARD)).data.token, theirs.id)).status, 200);
  assert.equal((await other.get("/api/me/boxes")).data.boxes.length, 1);
});

test("borrowing a shared box doesn't make it yours, and its owner can always take it back", async () => {
  const owner = await withCard(CARD);
  const mine = await onNow(owner, "Mine");
  const box = await boxAt(owner, mine);
  await share(owner, box);
  await owner.delete(`/api/events/${mine.id}/boxes/${box.id}`);
  const borrower = await withCard(OTHER_CARD);
  const theirs = await onNow(borrower, "Theirs");
  await box.pick((await box.setup(OTHER_CARD)).data.token, theirs.id);
  assert.deepEqual((await borrower.get("/api/me/boxes")).data.boxes, []);
  const { data } = await box.setup(CARD);
  assert.equal(data.result, "events");
  assert.equal((await box.pick(data.token, mine.id)).status, 200);
});

test("looking at a new box without picking anything doesn't make it yours", async () => {
  const owner = await withCard(CARD);
  const box = await newBox();
  await box.setup(CARD);
  assert.deepEqual((await owner.get("/api/me/boxes")).data.boxes, []);
});
