import assert from "node:assert/strict";
import { test } from "node:test";
import { db } from "../src/db.js";
import { browser, signedUp, useServer } from "./helpers.js";

useServer();

// 205 events, several on each day, so a page ends in the middle of a day.
async function manyEvents() {
  const owner = await signedUp();
  const { id } = await db.user.findFirstOrThrow();
  const day = (n) => new Date(Date.UTC(2030, 0, 1 + n));
  const at = new Date("1970-01-01T10:00:00Z");
  await db.event.createMany({
    data: Array.from({ length: 205 }, (_, i) => ({ eventowner: id, eventtitle: `Talk ${i}`, eventstartdate: day(i % 40), eventenddate: day(i % 40), eventstarttime: at, eventendtime: at, regisstart: day(0), regisend: day(40) })),
  });
  for (const { eventid } of await db.event.findMany({ select: { eventid: true } })) await db.attendee.create({ data: { eventid, uid: id, status: "registered" } });
  return owner;
}

async function everyPage(person, path) {
  const pages = [];
  let after = "";
  do {
    const { status, data } = await person.get(`${path}${after}`);
    assert.equal(status, 200);
    pages.push(data.events.map((event) => event.id));
    after = data.next && pages.length < 5 ? `${path.includes("?") ? "&" : "?"}after=${data.next}` : null;
  } while (after !== null);
  return pages;
}

for (const [name, path] of [["all events", "/api/events"], ["a search", "/api/events?q=talk"], ["events you host", "/api/me/events/created"], ["events you're going to", "/api/me/events/registered"]]) {
  test(`${name} come 200 at a time, each exactly once`, async () => {
    const owner = await manyEvents();
    const pages = await everyPage(owner, path);
    assert.deepEqual(pages.map((page) => page.length), [200, 5]);
    assert.equal(new Set(pages.flat()).size, 205);
  });
}

test("a place in the list that doesn't exist is refused", async () => {
  assert.equal((await browser().get("/api/events?after=nonsense")).status, 400);
});
