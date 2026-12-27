import assert from "node:assert/strict";
import { test } from "node:test";
import { boxAt, browser, createdEvent, day, signedUp, useServer } from "./helpers.js";

useServer();
const now = { startDate: day(-1), endDate: day(1) };
const join = (person, event) => person.post(`/api/events/${event.id}/registration`);
const leave = (person, event) => person.delete(`/api/events/${event.id}/registration`);
const list = async (owner, event) => (await owner.get(`/api/events/${event.id}/attendees`)).data.attendees;

test("a guest can take back their registration, and register again", async () => {
  const [owner, guest] = [await signedUp(), await signedUp()];
  const event = await createdEvent(owner);
  await join(guest, event);
  const { status, data } = await leave(guest, event);
  assert.deepEqual([status, data.event.myStatus, data.event.attendeeCount], [200, null, 0]);
  assert.equal((await leave(guest, event)).status, 200);
  assert.equal((await join(guest, event)).status, 201);
  assert.equal((await leave(browser(), event)).status, 401);
});

test("nobody can take back a check-in, or leave an event that's over", async () => {
  const [owner, guest] = [await signedUp(), await signedUp()];
  const event = await createdEvent(owner, now);
  await join(guest, event);
  await owner.patch(`/api/events/${event.id}/attendees/${guest.id}`, { status: "present" });
  assert.equal((await leave(guest, event)).status, 409);
  const other = await createdEvent(owner);
  await join(guest, other);
  await owner.put(`/api/events/${other.id}`, { ...other, startDate: day(-3), endDate: day(-2), registrationCloses: day(-2), registrationOpens: day(-4) });
  assert.equal((await leave(guest, other)).status, 409);
  assert.equal((await list(owner, other)).length, 1);
});

test("the last place goes to one person, also when several ask at once", async () => {
  const owner = await signedUp();
  const guests = await Promise.all([1, 2, 3, 4].map(() => signedUp()));
  const event = await createdEvent(owner, { places: 2 });
  assert.deepEqual([event.places, event.placesLeft, event.registration], [2, 2, "open"]);
  const answers = await Promise.all(guests.map((guest) => join(guest, event)));
  assert.deepEqual(answers.map(({ status }) => status).sort(), [201, 201, 409, 409]);
  const { data } = await browser().get(`/api/events/${event.id}`);
  assert.deepEqual([data.event.placesLeft, data.event.registration], [0, "full"]);
  await leave(guests[answers.findIndex(({ status }) => status === 201)], event);
  assert.equal((await browser().get(`/api/events/${event.id}`)).data.event.registration, "open");
});

test("a full event still lets in people at the door and people the organiser adds", async () => {
  const [owner, first, second, third] = [await signedUp(), await signedUp(), await signedUp(), await signedUp()];
  const event = await createdEvent(owner, { ...now, places: 1 });
  await join(first, event);
  await second.post("/api/me/cards", { cardId: "04:11:22:33" });
  assert.equal((await (await boxAt(owner, event)).scan("04:11:22:33")).data.result, "checked_in");
  assert.equal((await owner.post(`/api/events/${event.id}/attendees`, { email: third.email })).status, 201);
  assert.equal((await browser().get(`/api/events/${event.id}`)).data.event.placesLeft, 0);
});

test("places are a whole number above zero, or left empty", async () => {
  const owner = await signedUp();
  for (const places of ["", null, undefined]) assert.equal((await createdEvent(owner, { places })).places, null);
  assert.equal((await createdEvent(owner, { places: "40" })).places, 40);
  for (const places of [0, -1, 2.5, "many"]) {
    const { status, data } = await owner.post("/api/events", { ...(await createdEvent(owner)), places });
    assert.deepEqual([status, Object.keys(data.fields)], [400, ["places"]], String(places));
  }
});

test("the list says when someone checked in, and forgets it when that's undone", async () => {
  const [owner, guest] = [await signedUp(), await signedUp()];
  const event = await createdEvent(owner, now);
  await join(guest, event);
  const set = (status) => owner.patch(`/api/events/${event.id}/attendees/${guest.id}`, { status });
  assert.equal((await list(owner, event))[0].checkedInAt, null);
  await set("present");
  const [{ checkedInAt }] = await list(owner, event);
  assert.ok(Math.abs(Date.now() - new Date(checkedInAt)) < 60_000);
  assert.equal((await set("present")).status, 200);
  assert.equal((await list(owner, event))[0].checkedInAt, checkedInAt);
  await set("absent");
  assert.equal((await list(owner, event))[0].checkedInAt, null);
});

test("the calendar file has the time as it is in Bangkok, and text that can't break it", async () => {
  const owner = await signedUp();
  const event = await createdEvent(owner, { title: "Food, music; more", description: "Line one\nLine two", location: "Room 1201", startDate: "2027-03-05", endDate: "2027-03-06", startTime: "18:00", endTime: "01:30", registrationCloses: day(1) });
  const { status, data, headers } = await browser().get(`/api/events/${event.id}/calendar.ics`);
  assert.equal(status, 200);
  assert.match(headers.get("content-type"), /^text\/calendar; charset=utf-8/);
  const lines = data.replace(/\r\n /g, "").split("\r\n");
  for (const line of ["BEGIN:VCALENDAR", "DTSTART:20270305T110000Z", "DTEND:20270305T183000Z", "SUMMARY:Food\\, music\\; more", "LOCATION:Room 1201"]) assert.ok(lines.includes(line), line);
  assert.ok(lines.some((line) => line.startsWith("DESCRIPTION:Line one\\nLine two") && line.includes(`/event/${event.id}`)));
  assert.equal((await browser().get("/api/events/999/calendar.ics")).status, 404);
});

test("long and Thai text is folded without cutting a letter in half", async () => {
  const owner = await signedUp();
  const title = "งานหุ่นยนต์และการแข่งขันของนักศึกษา".repeat(3);
  const event = await createdEvent(owner, { title });
  const { data } = await browser().get(`/api/events/${event.id}/calendar.ics`);
  for (const line of data.split("\r\n")) assert.ok(Buffer.byteLength(line) <= 75, line);
  assert.ok(data.replace(/\r\n /g, "").includes(`SUMMARY:${title}`));
});
