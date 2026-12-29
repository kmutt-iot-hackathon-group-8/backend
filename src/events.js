import { z } from "zod";
import { db } from "./db.js";
import { HttpError, idParam } from "./http.js";
import { dateText, now, timeText, toDate, toTime } from "./time.js";

const date = z.string({ error: "Pick a date" }).refine((text) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const parsed = toDate(text);
  return !Number.isNaN(parsed.getTime()) && dateText(parsed) === text;
}, "Pick a date");
const time = z.string({ error: "Pick a time" }).regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Pick a time");
const text = (max) => z.string().trim().max(max, `Keep this under ${max} characters`).default("");

const shape = {
  title: z.string({ error: "Give your event a title" }).trim().min(1, "Give your event a title").max(120, "Keep the title under 120 characters"),
  description: text(5000),
  location: text(200),
  contact: text(200),
  startDate: date,
  endDate: date,
  startTime: time,
  endTime: time,
  registrationOpens: date,
  registrationCloses: date,
  places: z.preprocess((value) => (value === "" || value === null ? undefined : value), z.coerce.number({ error: "Use a whole number" }).int("Use a whole number").min(1, "Use at least 1, or leave it empty").max(100_000, "That's too many").optional()),
};

// Checked with plain comparisons next to the field checks, so one answer lists every problem.
export const eventInput = z.object(shape).partial().superRefine((event, ctx) => {
  const problem = (path, message) => ctx.addIssue({ code: "custom", path: [path], message });
  for (const name of ["title", "startDate", "endDate", "startTime", "endTime", "registrationOpens", "registrationCloses"]) {
    if (event[name] === undefined) problem(name, shape[name].safeParse(undefined).error.issues[0].message);
  }
  if (event.endDate < event.startDate) problem("endDate", "This is before the start date");
  if (event.endDate === event.startDate && event.endTime <= event.startTime) problem("endTime", "This has to be after the start time");
  if (event.registrationCloses < event.registrationOpens) problem("registrationCloses", "This is before registration opens");
  if (event.registrationCloses > event.endDate) problem("registrationCloses", "This is after the event ends");
}).transform((event) => ({ description: "", location: "", contact: "", places: null, ...event }));

export function toRow(event) {
  return {
    eventtitle: event.title,
    eventdetail: event.description,
    eventlocation: event.location,
    contact: event.contact,
    eventstartdate: toDate(event.startDate),
    eventenddate: toDate(event.endDate),
    eventstarttime: toTime(event.startTime),
    eventendtime: toTime(event.endTime),
    regisstart: toDate(event.registrationOpens),
    regisend: toDate(event.registrationCloses),
    places: event.places ?? null,
  };
}

export const withCounts = (viewer) => ({
  _count: { select: { attendees: true } },
  ...(viewer && { attendees: { where: { uid: viewer.id }, select: { status: true } } }),
});

export function toEvent(row, viewer) {
  const today = now();
  const attendeeCount = row._count?.attendees ?? 0;
  const placesLeft = row.places === null ? null : Math.max(0, row.places - attendeeCount);
  const event = {
    id: row.eventid,
    title: row.eventtitle || "Untitled event",
    description: row.eventdetail ?? "",
    image: row.eventimg || null,
    imageRatio: row.imageRatio,
    location: row.eventlocation ?? "",
    contact: row.contact ?? "",
    startDate: dateText(row.eventstartdate),
    endDate: dateText(row.eventenddate),
    startTime: timeText(row.eventstarttime),
    endTime: timeText(row.eventendtime),
    registrationOpens: dateText(row.regisstart),
    registrationCloses: dateText(row.regisend),
    places: row.places,
    placesLeft,
  };
  const ended = today.stamp > `${event.endDate} ${event.endTime}`;
  const started = today.stamp >= `${event.startDate} ${event.startTime}`;
  return {
    ...event,
    status: ended ? "ended" : started ? "ongoing" : "upcoming",
    registration:
      ended || today.date > event.registrationCloses ? "closed" : today.date < event.registrationOpens ? "not_open" : placesLeft === 0 ? "full" : "open",
    attendeeCount,
    isOwner: viewer !== undefined && row.eventowner === viewer.id,
    myStatus: row.attendees?.[0]?.status ?? null,
  };
}

// What's on or coming up first (soonest at the top), then past events, newest first.
export function byRelevance(a, b) {
  const past = (event) => event.status === "ended";
  if (past(a) !== past(b)) return past(a) ? 1 : -1;
  const [x, y] = [a, b].map((event) => `${event.startDate} ${event.startTime}`);
  return (past(a) ? -1 : 1) * (x < y ? -1 : x > y ? 1 : a.id - b.id);
}

const NOT_FOUND = "This event doesn't exist, or it was deleted.";

export async function findEvent(idText, viewer) {
  const row = await db.event.findUnique({
    where: { eventid: idParam(idText, NOT_FOUND) },
    include: withCounts(viewer),
  });
  if (!row) throw new HttpError(404, NOT_FOUND);
  return row;
}

export async function findOwnEvent(idText, user) {
  const row = await findEvent(idText, user);
  if (row.eventowner !== user.id) throw new HttpError(403, "Only the person who made this event can do that.");
  return row;
}

const PAGE = 200;

// One page of a list, newest first. `next` goes back in as `after` to get the one that follows.
export async function eventPage(where, viewer, after) {
  const from = after === undefined ? undefined : Number(after);
  if (from !== undefined && !(Number.isInteger(from) && from > 0 && from <= 2_147_483_647)) throw new HttpError(400, "That isn't a place in the list.");
  const rows = await db.event.findMany({
    where,
    include: withCounts(viewer),
    orderBy: [{ eventstartdate: "desc" }, { eventid: "desc" }],
    take: PAGE + 1,
    ...(from && { cursor: { eventid: from }, skip: 1 }),
  });
  const page = rows.slice(0, PAGE);
  return { events: page.map((row) => toEvent(row, viewer)).sort(byRelevance), next: rows.length > PAGE ? page.at(-1).eventid : null };
}
