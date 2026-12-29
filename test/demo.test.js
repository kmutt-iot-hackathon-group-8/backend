import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";
import { addDemo, redrawDemo, removeDemo } from "../scripts/demo-data.js";
import { db } from "../src/db.js";
import { browser, createdEvent, signedUp, useServer } from "./helpers.js";

useServer();

const counts = async () => ({ users: await db.user.count(), events: await db.event.count(), attendees: await db.attendee.count() });

test("demo data gives a used-looking site with past, current and coming events", async () => {
  const added = await addDemo(db);
  assert.deepEqual(await counts(), { users: added.people, events: added.events, attendees: added.attendees });
  assert.ok(added.events >= 6 && added.people >= 15 && added.attendees >= 40);
  const { data } = await browser().get("/api/events");
  assert.deepEqual([...new Set(data.events.map((event) => event.status))].sort(), ["ended", "ongoing", "upcoming"]);
  for (const event of data.events) assert.match(event.description, /made-up/i);
});

test("demo people are invented and nobody can log in as one", async () => {
  await addDemo(db);
  for (const user of await db.user.findMany({ include: { cards: true, logins: true } })) {
    assert.match(user.email, /^demo\.[a-z]+@example\.com$/);
    assert.equal(user.userpassword, null);
    assert.equal(user.cards.length + user.logins.length, 0);
  }
});

test("running it again adds nothing", async () => {
  await addDemo(db);
  const before = await counts();
  assert.deepEqual(await addDemo(db), { people: 0, events: 0, attendees: 0 });
  assert.deepEqual(await counts(), before);
});

test("removing it leaves real people and their events as they were", async () => {
  const owner = await signedUp();
  await createdEvent(owner);
  const before = await counts();
  const added = await addDemo(db);
  assert.equal((await removeDemo(db)).events, added.events);
  assert.deepEqual(await counts(), before);
});

test("a real account that uses a demo address is left alone", async () => {
  const real = await signedUp({ email: "demo.arun@example.com" });
  await createdEvent(real);
  await assert.rejects(addDemo(db), /demo\.arun@example\.com/);
  await removeDemo(db);
  assert.deepEqual(await counts(), { users: 1, events: 1, attendees: 0 });
});

test("every demo event has its own small picture, and removing takes the pictures too", async () => {
  await addDemo(db);
  const { data } = await browser().get("/api/events");
  const bytes = new Set();
  for (const event of data.events) {
    const picture = await browser().get(event.image);
    assert.equal(picture.headers.get("content-type"), "image/webp");
    assert.ok(picture.bytes.length < 60_000, `${event.title} is ${picture.bytes.length} bytes`);
    assert.ok(Math.abs(event.imageRatio - 16 / 9) < 0.01);
    const { width, height } = await sharp(picture.bytes).metadata();
    assert.deepEqual([width, height], [960, 540]);
    bytes.add(picture.bytes.toString("base64"));
  }
  assert.equal(bytes.size, data.events.length);
  await removeDemo(db);
  assert.equal(await db.eventPicture.count(), 0);
});

test("demo events added before they had pictures get them on the next run", async () => {
  await addDemo(db);
  await db.eventPicture.deleteMany();
  await db.event.updateMany({ data: { eventimg: null, imageRatio: null } });
  const before = await counts();
  await addDemo(db);
  assert.equal(await db.eventPicture.count(), before.events);
  assert.deepEqual(await counts(), before);
});

test("a picture someone chose for a demo event stays", async () => {
  await addDemo(db);
  await db.event.updateMany({ data: { eventimg: "/api/images/chosen" } });
  await addDemo(db);
  assert.equal(await db.event.count({ where: { eventimg: "/api/images/chosen" } }), await db.event.count());
});

test("redrawing replaces demo pictures at new addresses and leaves real ones alone", async () => {
  const owner = await signedUp();
  const real = await createdEvent(owner);
  await db.event.update({ where: { eventid: real.id }, data: { eventimg: "/api/images/mine" } });
  await addDemo(db);
  const addresses = async () => (await db.event.findMany({ orderBy: { eventid: "asc" }, select: { eventimg: true } })).map((event) => event.eventimg);
  const before = await addresses();
  const { pictures } = await redrawDemo(db);
  const after = await addresses();
  assert.equal(after[0], "/api/images/mine");
  assert.equal(pictures, before.length - 1);
  for (let i = 1; i < after.length; i++) assert.notEqual(after[i], before[i]);
  assert.equal(await db.eventPicture.count(), pictures);
});

test("every demo event says it's a demo in its title", async () => {
  await addDemo(db);
  const { data } = await browser().get("/api/events");
  for (const event of data.events) assert.match(event.title, /^Demo: /);
});

test("demo events added without the label get it, with their pictures kept, and a real event keeps its name", async () => {
  const owner = await signedUp();
  const real = await createdEvent(owner, { title: "Sunday sketch walk" });
  await addDemo(db);
  const demo = { eventid: { not: real.id } };
  for (const { eventid, eventtitle } of await db.event.findMany({ where: demo })) await db.event.update({ where: { eventid }, data: { eventtitle: eventtitle.replace("Demo: ", "") } });
  const pictures = async () => (await db.event.findMany({ where: demo, orderBy: { eventid: "asc" }, select: { eventimg: true } })).map((event) => event.eventimg);
  const before = await pictures();
  await addDemo(db);
  await addDemo(db);
  for (const { eventtitle } of await db.event.findMany({ where: demo })) assert.match(eventtitle, /^Demo: (?!Demo)/);
  assert.equal((await db.event.findUnique({ where: { eventid: real.id } })).eventtitle, "Sunday sketch walk");
  assert.deepEqual(await pictures(), before);
});
