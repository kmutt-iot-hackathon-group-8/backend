import assert from "node:assert/strict";
import { test } from "node:test";
import { boxAt, browser, createdEvent, day, eventDetails, leaveAtOnce, newBox, signedUp, useServer } from "./helpers.js";

useServer();

const CARD = "04:A1:B2:C3";
const soon = (message) => Promise.race([message, new Promise((_, reject) => setTimeout(() => reject(new Error("nothing arrived")), 4000))]);

async function hears(person, type) {
  const stream = person.listen(type);
  stream.message.catch(() => undefined);
  await stream.ready;
  return stream;
}

const ongoing = (owner) => createdEvent(owner, { title: "Open day", startDate: day(-1), endDate: day(1) });

test("a tap tells the organiser who came, and tells that person too", async () => {
  const owner = await signedUp();
  const mali = await signedUp({ firstName: "Mali", lastName: "Suk" });
  const event = await ongoing(owner);
  const box = await boxAt(owner, event);
  await mali.put("/api/me/card", { cardId: CARD });
  const door = await hears(owner, "check-in");
  const phone = await hears(mali, "checked-in");
  await box.scan(CARD);
  assert.deepEqual(await soon(door.message), { eventId: event.id, eventTitle: "Open day", name: "Mali Suk" });
  assert.deepEqual(await soon(phone.message), { eventId: event.id, eventTitle: "Open day" });
});

test("signing up through the code on the box tells the organiser", async () => {
  const owner = await signedUp();
  const box = await boxAt(owner, await ongoing(owner));
  const door = await hears(owner, "check-in");
  const { data } = await box.scan(CARD);
  await signedUp({ firstName: "Niran", lastName: "Dee", claim: data.token });
  assert.equal((await soon(door.message)).name, "Niran Dee");
});

test("nobody else hears who checked in", async () => {
  const owner = await signedUp();
  const mali = await signedUp();
  const stranger = await signedUp();
  const event = await ongoing(owner);
  const box = await boxAt(owner, event);
  await mali.put("/api/me/card", { cardId: CARD });
  const others = await Promise.all([hears(stranger, "check-in"), hears(browser(), "check-in"), hears(stranger, "attendance")]);
  const door = await hears(owner, "check-in");
  await box.scan(CARD);
  assert.equal((await soon(door.message)).eventId, event.id);
  const heard = await Promise.race([...others.map((stream) => stream.message), new Promise((resolve) => setTimeout(resolve, 300, "nothing"))]);
  assert.equal(heard, "nothing");
});

test("the person hears when the organiser changes their status or removes them", async () => {
  const owner = await signedUp();
  const mali = await signedUp();
  const event = await createdEvent(owner);
  await mali.post(`/api/events/${event.id}/registration`);
  const changed = await hears(mali, "attendance");
  await owner.patch(`/api/events/${event.id}/attendees/${mali.id}`, { status: "absent" });
  assert.deepEqual(await soon(changed.message), { eventId: event.id });
  const removed = await hears(mali, "attendance");
  await owner.delete(`/api/events/${event.id}/attendees/${mali.id}`);
  assert.deepEqual(await soon(removed.message), { eventId: event.id });
});

test("everyone, logged in or not, hears that events changed", async () => {
  const owner = await signedUp();
  const guest = browser();
  const created = await hears(guest, "events");
  const event = await createdEvent(owner);
  await soon(created.message);
  const edited = await hears(guest, "events");
  await owner.put(`/api/events/${event.id}`, eventDetails({ title: "New name" }));
  await soon(edited.message);
  const deleted = await hears(guest, "events");
  await owner.delete(`/api/events/${event.id}`);
  await soon(deleted.message);
});

test("an organiser hears when a box joins their event, goes off, comes back and leaves, and nobody else does", async () => {
  const owner = await signedUp();
  const other = await signedUp();
  const event = await ongoing(owner);
  const [added, outsider] = [await hears(owner, "box-added"), await hears(other, "boxes")];
  let leaked = false;
  outsider.message.then(() => (leaked = true), () => undefined);
  const box = await boxAt(owner, event);
  assert.deepEqual(await soon(added.message), { eventId: event.id, eventTitle: "Open day", name: box.name });

  const online = async () => (await owner.get(`/api/events/${event.id}/boxes`)).data.boxes[0].online;

  const off = await hears(owner, "boxes");
  assert.equal(await online(), true);
  assert.deepEqual(await soon(off.message), { eventId: event.id });
  assert.equal(await online(), false);

  const back = await hears(owner, "boxes");
  await box.state();
  await soon(back.message);
  assert.equal(await online(), true);

  const left = await hears(owner, "boxes");
  await owner.delete(`/api/events/${event.id}/boxes/${box.id}`);
  await soon(left.message);
  assert.equal(leaked, false);
});

test("a page waiting for a new card hears when it's linked", async () => {
  const mali = await signedUp();
  const box = await newBox();
  const { token } = (await box.setup(CARD)).data;
  const linked = await hears(mali, "card-linked");
  await mali.post(`/api/claims/${token}`);
  assert.deepEqual(await soon(linked.message), { cardId: CARD });
});

test("a page that leaves before its live stream opens isn't kept", async () => {
  const timers = () => process.getActiveResourcesInfo().filter((name) => name === "Timeout").length;
  const person = await signedUp();
  const before = timers();
  await Promise.all(Array.from({ length: 20 }, () => leaveAtOnce(person)));
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.ok(timers() <= before + 1, `${timers() - before} timers left`);
});
