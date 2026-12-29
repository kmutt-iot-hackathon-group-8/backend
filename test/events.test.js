import sharp from "sharp";
import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, createdEvent, day, eventDetails, signedUp, useServer } from "./helpers.js";

useServer();

const PNG = new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));

test("dates and times come back exactly as entered", async () => {
  const owner = await signedUp();
  const event = await createdEvent(owner, { startTime: "00:30", endTime: "23:45" });
  const { data } = await browser().get(`/api/events/${event.id}`);
  const sent = eventDetails({ startTime: "00:30", endTime: "23:45" });
  for (const key of ["startDate", "endDate", "startTime", "endTime", "registrationOpens", "registrationCloses", "title", "location"]) {
    assert.equal(data.event[key], sent[key], key);
  }
});

test("status follows the clock", async () => {
  const owner = await signedUp();
  const status = async (overrides) => (await createdEvent(owner, overrides)).status;
  assert.equal(await status({}), "upcoming");
  assert.equal(await status({ startDate: day(-1), endDate: day(1) }), "ongoing");
  assert.equal(await status({ startDate: day(-3), endDate: day(-1), registrationOpens: day(-9), registrationCloses: day(-4) }), "ended");
});

test("an event needs a title and an end after its start", async () => {
  const owner = await signedUp();
  const { status, data } = await owner.post("/api/events", eventDetails({ title: "", endTime: "17:00" }));
  assert.equal(status, 400);
  assert.ok(data.fields.title);
  assert.ok(data.fields.endTime);
  const badDate = await owner.post("/api/events", eventDetails({ startDate: "2026-02-31" }));
  assert.ok(badDate.data.fields.startDate);
});

test("only the owner can change or delete an event", async () => {
  const owner = await signedUp();
  const other = await signedUp();
  const event = await createdEvent(owner);
  for (const stranger of [other, browser()]) {
    const expected = stranger === other ? 403 : 401;
    assert.equal((await stranger.put(`/api/events/${event.id}`, eventDetails({ title: "Mine now" }))).status, expected);
    assert.equal((await stranger.delete(`/api/events/${event.id}`)).status, expected);
    assert.equal((await stranger.get(`/api/events/${event.id}/attendees`)).status, expected);
    assert.equal((await stranger.put(`/api/events/${event.id}/image`, PNG, { "content-type": "image/png" })).status, expected);
  }
  assert.equal((await owner.put(`/api/events/${event.id}`, eventDetails({ title: "Renamed" }))).data.event.title, "Renamed");
  assert.equal((await owner.delete(`/api/events/${event.id}`)).status, 204);
  assert.equal((await owner.get(`/api/events/${event.id}`)).status, 404);
});

test("you can't create an event without logging in", async () => {
  assert.equal((await browser().post("/api/events", eventDetails())).status, 401);
});

test("registering shows up in your list, in the count and on the event", async () => {
  const owner = await signedUp();
  const mali = await signedUp();
  const event = await createdEvent(owner);
  assert.equal((await mali.post(`/api/events/${event.id}/registration`)).status, 201);
  assert.equal((await mali.post(`/api/events/${event.id}/registration`)).status, 409);
  const { data } = await mali.get(`/api/events/${event.id}`);
  assert.equal(data.event.myStatus, "registered");
  assert.equal(data.event.attendeeCount, 1);
  assert.equal((await mali.get("/api/me/events/registered")).data.events[0].id, event.id);
  assert.equal((await owner.get("/api/me/events/created")).data.events[0].isOwner, true);
});

test("registration respects its dates, the event's end and ownership", async () => {
  const owner = await signedUp();
  const mali = await signedUp();
  const early = await createdEvent(owner, { startDate: day(9), endDate: day(9), registrationOpens: day(2), registrationCloses: day(5) });
  const late = await createdEvent(owner, { registrationOpens: day(-5), registrationCloses: day(-1) });
  const lastDay = await createdEvent(owner, { registrationCloses: day(0) });
  assert.equal(early.registration, "not_open");
  assert.equal(late.registration, "closed");
  assert.equal(lastDay.registration, "open");
  assert.equal((await mali.post(`/api/events/${early.id}/registration`)).status, 409);
  assert.equal((await mali.post(`/api/events/${late.id}/registration`)).status, 409);
  assert.equal((await mali.post(`/api/events/${lastDay.id}/registration`)).status, 201);
  assert.equal((await owner.post(`/api/events/${lastDay.id}/registration`)).status, 403);
});

test("the owner manages attendees and the changes are saved", async () => {
  const owner = await signedUp();
  const mali = await signedUp();
  const event = await createdEvent(owner);
  const path = `/api/events/${event.id}/attendees`;
  assert.equal((await owner.post(path, { email: "nobody@example.com" })).status, 404);
  assert.equal((await owner.post(path, { email: mali.email.toUpperCase() })).status, 201);
  assert.equal((await owner.post(path, { email: mali.email })).status, 409);
  assert.equal((await owner.patch(`${path}/${mali.id}`, { status: "absent" })).status, 200);
  assert.equal((await owner.get(path)).data.attendees[0].status, "absent");
  assert.equal((await owner.patch(`${path}/${mali.id}`, { status: "asleep" })).status, 400);
  assert.equal((await mali.patch(`${path}/${mali.id}`, { status: "present" })).status, 403);
  assert.equal((await owner.delete(`${path}/${mali.id}`)).status, 204);
  assert.equal((await owner.get(path)).data.attendees.length, 0);
});

test("an event picture has to be a real image", async () => {
  const owner = await signedUp();
  const event = await createdEvent(owner);
  const path = `/api/events/${event.id}/image`;
  const saved = await owner.put(path, PNG, { "content-type": "image/png" });
  assert.equal(saved.status, 200);
  assert.ok(saved.data.event.image);
  const picture = await browser().get(saved.data.event.image);
  assert.equal(picture.headers.get("content-type"), "image/png");
  const fake = new Uint8Array(Buffer.from("<script>alert(1)</script>"));
  assert.equal((await owner.put(path, fake, { "content-type": "image/png" })).status, 400);
});

// 4 by 2 pixels, saved the way a phone held upright does it: lying down, with a note to turn it.
const JPEG = Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/2wBDAQMDAwQDBAgEBAgQCwkLEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBD/wAARCAACAAQDAREAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAACP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAVAQEBAAAAAAAAAAAAAAAAAAAHCf/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/ADoDFU3/2Q==", "base64");
const TURNED = new Uint8Array(Buffer.concat([
  JPEG.subarray(0, 2),
  Buffer.from("ffe1002245786966000049492a00080000000100120103000100000006000000" + "00000000", "hex"),
  JPEG.subarray(2),
]));

test("an event knows the shape of its picture, the way people see it", async () => {
  const owner = await signedUp();
  const event = await createdEvent(owner);
  assert.equal(event.imageRatio, null);
  const shape = async (bytes) => (await owner.put(`/api/events/${event.id}/image`, bytes, { "content-type": "image/jpeg" })).data.event.imageRatio;
  assert.equal(await shape(new Uint8Array(JPEG)), 2);
  assert.equal(await shape(TURNED), 0.5);
  assert.equal(await shape(PNG), 1);
  assert.equal((await browser().get(`/api/events/${event.id}`)).data.event.imageRatio, 1);
});

test("a picture that stops after its first bytes is refused", async () => {
  const owner = await signedUp();
  const event = await createdEvent(owner);
  assert.equal((await owner.put(`/api/events/${event.id}/image`, PNG.slice(0, 12), { "content-type": "image/png" })).status, 400);
});

test("pictures are kept in the database, one per event, and go away with it", async () => {
  const owner = await signedUp();
  const event = await createdEvent(owner);
  const send = () => owner.put(`/api/events/${event.id}/image`, PNG, { "content-type": "image/png" });
  const first = (await send()).data.event.image;
  const second = (await send()).data.event.image;
  assert.notEqual(first, second);
  assert.equal((await browser().get(first)).status, 404);
  assert.equal((await browser().get(second)).status, 200);
  await owner.delete(`/api/events/${event.id}`);
  assert.equal((await browser().get(second)).status, 404);
});

test("a picture is sent at the width it's shown at, as a much smaller file", async () => {
  const owner = await signedUp();
  const event = await createdEvent(owner);
  const big = await sharp({ create: { width: 1600, height: 1000, channels: 3, noise: { type: "gaussian", mean: 128, sigma: 40 } } }).png().toBuffer();
  const saved = await owner.put(`/api/events/${event.id}/image`, new Uint8Array(big), { "content-type": "image/png" });
  const small = await browser().get(`${saved.data.event.image}?w=360`);
  assert.equal(small.headers.get("content-type"), "image/webp");
  assert.equal(small.headers.get("cache-control"), "public, max-age=31536000, immutable");
  assert.equal((await sharp(small.bytes).metadata()).width, 360);
  assert.ok(small.bytes.length < big.length / 10);
});

test("only the widths the site uses are made, and nothing is blown up", async () => {
  const owner = await signedUp();
  const event = await createdEvent(owner);
  const saved = await owner.put(`/api/events/${event.id}/image`, PNG, { "content-type": "image/png" });
  const path = saved.data.event.image;
  for (const query of ["?w=361", "?w=100000", "?w=abc", "?w=360&w=800"]) {
    const sent = await browser().get(path + query);
    assert.equal(sent.status, 200, query);
    assert.equal(sent.headers.get("content-type"), "image/png", query);
  }
  assert.equal((await sharp((await browser().get(`${path}?w=800`)).bytes).metadata()).width, 1);
});

test("a smaller copy of a photo taken upright stays upright", async () => {
  const owner = await signedUp();
  const event = await createdEvent(owner);
  const saved = await owner.put(`/api/events/${event.id}/image`, TURNED, { "content-type": "image/jpeg" });
  const { width, height } = await sharp((await browser().get(`${saved.data.event.image}?w=360`)).bytes).metadata();
  assert.ok(height > width);
});

test("search finds events by title or place", async () => {
  const owner = await signedUp();
  await createdEvent(owner, { title: "Robotics night" });
  await createdEvent(owner, { title: "Art fair", location: "Gallery" });
  const titles = async (q) => (await browser().get(`/api/events?q=${q}`)).data.events.map((event) => event.title);
  assert.deepEqual(await titles("robot"), ["Robotics night"]);
  assert.deepEqual(await titles("GALLERY"), ["Art fair"]);
  assert.equal((await titles("")).length, 2);
});

test("bad ids and unknown API paths answer 404 as JSON", async () => {
  assert.equal((await browser().get("/api/events/abc")).status, 404);
  const { status, data } = await browser().get("/api/nothing-here");
  assert.equal(status, 404);
  assert.ok(data.message);
});
