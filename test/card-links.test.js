import assert from "node:assert/strict";
import { test } from "node:test";
import { boxAt, browser, createdEvent, day, newBox, signedUp, useServer } from "./helpers.js";

useServer();

const CARD = "04:A1:B2:C3:D4:E5:F6";
const onNow = (owner) => createdEvent(owner, { title: "Open day", startDate: day(-1), endDate: day(1) });
const numbers = async (person) => (await person.get("/api/auth/me")).data.user.cards.map((card) => card.number);
const codeOf = (url) => url.split("/card/")[1];

test("the box gets a lasting link for a card, without the card's number in it", async () => {
  const box = await newBox();
  const first = await box.cardLink(CARD);
  assert.equal(first.status, 200);
  assert.equal(first.data.result, "link");
  assert.match(first.data.url, /\/card\/[A-Za-z0-9_-]{12}$/);
  for (const part of CARD.split(":")) assert.ok(!codeOf(first.data.url).includes(part));
  assert.ok(!first.data.url.replaceAll(":", "").toUpperCase().includes(CARD.replaceAll(":", "")));

  assert.equal((await box.cardLink(CARD.toLowerCase())).data.url, first.data.url);
  assert.equal((await (await newBox()).cardLink(CARD)).data.url, first.data.url);
  assert.notEqual((await box.cardLink("04:11:22:33:44:55:66")).data.url, first.data.url);
});

test("the link alone logs nobody in and links nothing", async () => {
  const owner = await signedUp();
  const box = await boxAt(owner, await onNow(owner));
  const code = codeOf((await box.cardLink(CARD)).data.url);

  const visitor = browser();
  const look = await visitor.get(`/api/card-links/${code}`);
  assert.deepEqual([look.status, look.data], [200, { state: "open" }]);
  assert.equal(visitor.cookie(), "");
  assert.equal((await visitor.get("/api/auth/me")).data.user, null);
  assert.equal((await visitor.post(`/api/card-links/${code}`)).status, 401);

  const mali = await signedUp();
  assert.deepEqual((await mali.get(`/api/card-links/${code}`)).data, { state: "open" });
  assert.deepEqual(await numbers(mali), []);
  assert.equal((await box.scan(CARD)).data.result, "new_card");
});

test("a logged-in person confirms, the card is theirs, and it checks in on the box", async () => {
  const owner = await signedUp();
  const event = await onNow(owner);
  const box = await boxAt(owner, event);
  const code = codeOf((await box.cardLink(CARD)).data.url);
  const mali = await signedUp({ firstName: "Mali" });

  const linked = await mali.post(`/api/card-links/${code}`);
  assert.deepEqual([linked.status, linked.data], [200, { state: "yours" }]);
  assert.deepEqual(await numbers(mali), [CARD]);
  assert.deepEqual((await mali.get(`/api/card-links/${code}`)).data, { state: "yours" });
  assert.equal((await mali.post(`/api/card-links/${code}`)).status, 200);
  assert.deepEqual(await numbers(mali), [CARD]);

  const tap = await box.scan(CARD);
  assert.deepEqual([tap.data.result, tap.data.name], ["checked_in", "Mali"]);
  assert.equal((await mali.get(`/api/events/${event.id}`)).data.event.myStatus, "present");
});

test("nobody else can take a card through its link once it has an owner", async () => {
  const box = await newBox();
  const code = codeOf((await box.cardLink(CARD)).data.url);
  const mali = await signedUp();
  await mali.post(`/api/card-links/${code}`);

  const other = await signedUp();
  assert.deepEqual((await other.get(`/api/card-links/${code}`)).data, { state: "linked" });
  assert.deepEqual((await browser().get(`/api/card-links/${code}`)).data, { state: "linked" });
  const tried = await other.post(`/api/card-links/${code}`);
  assert.equal(tried.status, 409);
  assert.deepEqual(await numbers(other), []);
  assert.deepEqual(await numbers(mali), [CARD]);
});

test("a card that already has an owner gets no link from the box", async () => {
  const mali = await signedUp();
  assert.equal((await mali.post("/api/me/cards", { cardId: CARD })).status, 201);
  const { status, data } = await (await newBox()).cardLink(CARD);
  assert.deepEqual([status, data], [200, { result: "linked" }]);
});

test("the link works again for the next person after the owner removes the card", async () => {
  const box = await newBox();
  const code = codeOf((await box.cardLink(CARD)).data.url);
  const mali = await signedUp();
  await mali.post(`/api/card-links/${code}`);
  const [card] = (await mali.get("/api/auth/me")).data.user.cards;
  assert.equal((await mali.delete(`/api/me/cards/${card.id}`)).status, 200);

  const next = await signedUp();
  assert.deepEqual((await next.get(`/api/card-links/${code}`)).data, { state: "open" });
  assert.equal((await next.post(`/api/card-links/${code}`)).status, 200);
  assert.deepEqual(await numbers(next), [CARD]);
});

test("a made-up code opens nothing", async () => {
  const mali = await signedUp();
  assert.equal((await mali.get("/api/card-links/AAAAAAAAAAAA")).status, 404);
  assert.equal((await mali.post("/api/card-links/AAAAAAAAAAAA")).status, 404);
  assert.deepEqual(await numbers(mali), []);
});

test("only a box can ask for a link, and only for a card it can know again", async () => {
  const mali = await signedUp();
  assert.equal((await mali.post("/api/device/card-links", { cardId: CARD })).status, 401);
  const box = await newBox();
  assert.equal((await box.cardLink("08:12:34:56")).status, 400);
  assert.equal((await box.cardLink(undefined)).status, 400);
  assert.equal((await box.cardLink("not a card")).status, 400);
});

test("the five-card limit also holds through a link", async () => {
  const box = await newBox();
  const mali = await signedUp();
  for (let n = 1; n <= 5; n++) assert.equal((await mali.post("/api/me/cards", { cardId: `04:A1:B2:0${n}` })).status, 201);
  const code = codeOf((await box.cardLink(CARD)).data.url);
  assert.equal((await mali.post(`/api/card-links/${code}`)).status, 409);
  assert.equal((await numbers(mali)).length, 5);
});
