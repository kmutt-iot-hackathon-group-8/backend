import assert from "node:assert/strict";
import { test } from "node:test";
import { boxAt, createdEvent, day, newBox, share, signedUp, useServer } from "./helpers.js";

useServer();

const card = (n) => `04:A1:B2:0${n}`;
const onNow = (owner, title = "On now") => createdEvent(owner, { title, startDate: day(-1), endDate: day(1) });
const cardsOf = async (person) => (await person.get("/api/auth/me")).data.user.cards;
const add = (person, cardId, name) => person.post("/api/me/cards", { cardId, name });

test("every card of a person checks them in, and together they count once", async () => {
  const owner = await signedUp();
  const mali = await signedUp({ firstName: "Mali" });
  const box = await boxAt(owner, await onNow(owner));
  await add(mali, card(1));
  assert.equal((await add(mali, card(2))).status, 201);
  assert.deepEqual((await box.scan(card(2))).data.result, "checked_in");
  assert.deepEqual((await box.scan(card(1))).data.result, "already_checked_in");
});

test("a card can be named, renamed and left without a name", async () => {
  const mali = await signedUp();
  const { data } = await add(mali, card(1), "  Student ID ");
  assert.deepEqual(data.user.cards.map(({ number, name }) => [number, name]), [[card(1), "Student ID"]]);
  await add(mali, card(2));
  const [first, second] = await cardsOf(mali);
  assert.equal(second.name, null);
  const renamed = await mali.patch(`/api/me/cards/${second.id}`, { name: "Bus card" });
  assert.deepEqual([renamed.status, renamed.data.user.cards[1].name], [200, "Bus card"]);
  assert.equal((await mali.patch(`/api/me/cards/${first.id}`, { name: "" })).data.user.cards[0].name, null);
  assert.equal((await mali.patch(`/api/me/cards/${first.id}`, { name: "x".repeat(41) })).status, 400);
});

test("nobody can rename or remove someone else's card", async () => {
  const mali = await signedUp();
  const niran = await signedUp();
  await add(mali, card(1));
  const [{ id }] = await cardsOf(mali);
  assert.equal((await niran.patch(`/api/me/cards/${id}`, { name: "Mine" })).status, 404);
  assert.equal((await niran.delete(`/api/me/cards/${id}`)).status, 404);
  assert.deepEqual((await cardsOf(mali)).map((row) => row.name), [null]);
});

test("adding a card you already have changes nothing", async () => {
  const mali = await signedUp();
  await add(mali, card(1), "Student ID");
  assert.equal((await add(mali, card(1).toLowerCase())).status, 201);
  assert.deepEqual((await cardsOf(mali)).map((row) => row.name), ["Student ID"]);
});

test("five cards is the most, also through a box, and the box's code isn't used up by that", async () => {
  const mali = await signedUp();
  for (let n = 1; n <= 5; n++) assert.equal((await add(mali, card(n))).status, 201);
  assert.equal((await add(mali, card(6))).status, 409);
  const { token } = (await (await newBox()).setup(card(6))).data;
  assert.equal((await mali.post(`/api/claims/${token}`)).status, 409);
  const [{ id }] = await cardsOf(mali);
  await mali.delete(`/api/me/cards/${id}`);
  assert.equal((await mali.post(`/api/claims/${token}`)).status, 200);
  assert.equal((await cardsOf(mali)).length, 5);
});

test("a box's code adds a card and keeps the ones you have", async () => {
  const mali = await signedUp();
  await add(mali, card(1));
  const { token } = (await (await newBox()).setup(card(2))).data;
  await mali.post(`/api/claims/${token}`);
  assert.deepEqual((await cardsOf(mali)).map((row) => row.number), [card(1), card(2)]);
});

test("linking a card at a free box lets you put the box on your event with that same code", async () => {
  const mali = await signedUp();
  const event = await onNow(mali);
  const box = await newBox();
  const { claimed } = (await mali.post(`/api/claims/${(await box.setup(card(1))).data.token}`)).data;
  assert.deepEqual([claimed.hasCard, claimed.event], [true, null]);
  // The box asks again with the card by itself, and has to go on with the same code.
  assert.equal((await box.setup(card(1))).data.token, claimed.setup);
  assert.equal((await mali.post(`/api/setups/${claimed.setup}`, { eventId: event.id })).status, 200);
  assert.equal((await box.state()).data.event.title, "On now");
});

test("a card linked at a door, or at someone else's box, doesn't open that box's setup", async () => {
  const owner = await signedUp();
  const mali = await signedUp();
  const event = await onNow(owner);
  const box = await boxAt(owner, event);
  const atDoor = (await mali.post(`/api/claims/${(await box.scan(card(1))).data.token}`)).data.claimed;
  assert.deepEqual([atDoor.event.title, atDoor.setup], ["On now", null]);
  await owner.delete(`/api/events/${event.id}/boxes/${box.id}`);
  const { token } = (await box.setup(card(2))).data;
  assert.equal((await mali.post(`/api/claims/${token}`)).data.claimed.setup, null);
  await share(owner, box);
  const again = (await box.setup(card(3))).data.token;
  assert.ok((await mali.post(`/api/claims/${again}`)).data.claimed.setup);
});

test("your own free box goes on your event without a code", async () => {
  const mali = await signedUp();
  const niran = await signedUp();
  const [first, second] = [await onNow(mali, "First"), await onNow(mali, "Second")];
  const box = await boxAt(mali, first);
  const put = (person, event) => person.post(`/api/events/${event.id}/boxes`, { boxId: box.id });
  assert.equal((await put(mali, second)).status, 409, "it's still in use for another event");
  await mali.delete(`/api/events/${first.id}/boxes/${box.id}`);
  assert.equal((await put(niran, await onNow(niran))).status, 404, "it belongs to someone else");
  assert.equal((await put(niran, second)).status, 403);
  const { status, data } = await put(mali, second);
  assert.deepEqual([status, data.event.title], [200, "Second"]);
  assert.equal((await box.state()).data.event.title, "Second");
  const over = await createdEvent(mali, { startDate: day(-3), endDate: day(-3), registrationOpens: day(-5), registrationCloses: day(-3) });
  await mali.delete(`/api/events/${second.id}/boxes/${box.id}`);
  assert.equal((await put(mali, over)).status, 409);
});

test("any card of the organiser sets up the box and opens its settings, and a removed one doesn't", async () => {
  const mali = await signedUp({ firstName: "Mali" });
  const event = await onNow(mali);
  await add(mali, card(1));
  await add(mali, card(2));
  const box = await newBox();
  await box.pick((await box.setup(card(1))).data.token, event.id);
  const settings = (await box.setup(card(2))).data;
  assert.deepEqual([settings.result, settings.name, settings.current], ["events", "Mali", event.id]);
  const [first] = await cardsOf(mali);
  await mali.delete(`/api/me/cards/${first.id}`);
  assert.equal((await box.scan(card(1))).data.result, "new_card");
  assert.equal((await box.scan(card(2))).data.result, "checked_in");
});
