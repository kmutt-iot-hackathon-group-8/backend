// TODO(techdebt): Every box is built with the same factory key
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { findCardOwner, newClaim, shareClaim } from "./cards.js";
import { config } from "./config.js";
import { db } from "./db.js";
import { byRelevance, findOwnEvent, toEvent } from "./events.js";
import { HttpError } from "./http.js";
import { notify } from "./live.js";
import { now, toDate } from "./time.js";

const BOX_TIMEOUT_MS = config.BOX_TIMEOUT_SECONDS * 1000;
const REMEMBER_MS = 60 * 60 * 1000;
const PASS_LIFETIME_MS = 2 * 60 * 1000;
// Long enough to sign up and make an event on a phone.
const PHONE_PASS_LIFETIME_MS = 15 * 60 * 1000;
const RESERVED_MINUTES = 60;

export const shareInput = z.object({ shared: z.boolean() });
export const ownBoxInput = z.object({ boxId: z.number().int().positive() });

export const boxName = z.object({
  name: z.string({ error: "Give the box a name" }).trim().min(1, "Give the box a name").max(40, "Keep the name under 40 characters"),
});

const hash = (key) => createHash("sha256").update(key).digest("hex");
const nameOf = (box) => box.label ?? `Box ${box.boxid}`;
const summary = (event) => event && { id: event.id, title: event.title };

export async function registerBox() {
  const key = randomBytes(32).toString("base64url");
  const box = await db.box.create({ data: { keyhash: hash(key) } });
  return { id: box.boxid, name: nameOf(box), key };
}

// Every box says hello every few seconds. Answering from memory lets an online database go to sleep.
const remembered = new Map();
const lastSeen = new Map();
const timeouts = new Map();

export function forgetBoxes() {
  remembered.clear();
  lastSeen.clear();
  for (const timeout of timeouts.values()) clearTimeout(timeout);
  timeouts.clear();
}

// Called after an event changed, because boxes show its title and dates.
export const forgetBoxEvents = () => remembered.clear();

export async function findBox(key) {
  const keyhash = hash(key);
  let known = remembered.get(keyhash);
  if (!known || known.readAt < Date.now() - REMEMBER_MS) {
    known = { readAt: Date.now(), box: db.box.findUnique({ where: { keyhash }, include: { event: true } }) };
    remembered.set(keyhash, known);
  }
  try {
    const box = await known.box;
    if (!box) remembered.delete(keyhash);
    return box;
  } catch (error) {
    remembered.delete(keyhash);
    throw error;
  }
}

function currentEvent(box) {
  const event = box.event && toEvent(box.event);
  return event && event.status !== "ended" ? event : null;
}

export const boxEvent = (box) => summary(currentEvent(box));
export const boxState = (box) => ({ name: nameOf(box), event: boxEvent(box) });

const isOnline = (boxid) => Date.now() - (lastSeen.get(boxid) ?? 0) < BOX_TIMEOUT_MS;

function tellOwner(box, type = "boxes", data = {}) {
  if (box.event?.eventowner) notify(box.event.eventowner, type, { eventId: box.event.eventid, ...data });
}

export function boxSeen(box) {
  const wasOnline = isOnline(box.boxid);
  lastSeen.set(box.boxid, Date.now());
  clearTimeout(timeouts.get(box.boxid));
  const tellOffline = () =>
    db.box
      .findUnique({ where: { boxid: box.boxid }, include: { event: true } })
      .then((row) => row && tellOwner(row))
      .catch(console.error);
  timeouts.set(box.boxid, setTimeout(tellOffline, BOX_TIMEOUT_MS + 100).unref());
  if (!wasOnline) tellOwner(box);
}

// From an hour before an event until it ends, its box stays with that organiser.
function reservedFor(box) {
  const event = currentEvent(box);
  const starting = event && `${event.startDate} ${event.startTime}` <= now(RESERVED_MINUTES).stamp;
  return starting ? { uid: box.event.eventowner, event } : null;
}

// Whoever sets up a new box first owns it. Others can use it only when the owner shares it.
const isClosedTo = (box, uid) => box.ownerid !== null && box.ownerid !== uid && !box.shared;
const isInTheWay = (box, uid, reserved) => reserved && reserved.uid !== uid && box.ownerid !== uid;

function refuseIfTaken(box, uid) {
  if (isClosedTo(box, uid)) throw new HttpError(403, "This box belongs to someone else. Ask them to share it.");
  const reserved = reservedFor(box);
  if (isInTheWay(box, uid, reserved)) {
    throw new HttpError(409, `This box is in use for "${reserved.event.title}" until that event ends.`);
  }
}

async function eventsToPick(uid) {
  const rows = await db.event.findMany({
    where: { eventowner: uid, eventenddate: { gte: toDate(now().date) } },
    orderBy: [{ eventstartdate: "asc" }, { eventstarttime: "asc" }],
    take: 30,
  });
  return rows
    .map((row) => toEvent(row))
    .filter((event) => event.status !== "ended")
    .sort((a, b) => (b.status === "ongoing") - (a.status === "ongoing") || byRelevance(a, b))
    .map(({ id, title, status, startDate, endDate, startTime, endTime }) => ({ id, title, status, startDate, endDate, startTime, endTime }));
}

// The same person on the same box keeps their code, so a phone that already has it open can go on.
async function newPass({ boxid }, uid, lifetime, siteUrl) {
  let expiresat = new Date(Date.now() + lifetime);
  await db.boxSetup.deleteMany({ where: { expiresat: { lt: new Date() } } });
  const open = uid !== null && (await db.boxSetup.findFirst({ where: { boxid, uid }, orderBy: { expiresat: "desc" } }));
  if (open && open.expiresat > expiresat) ({ expiresat } = open);
  const token = open ? open.token : randomBytes(9).toString("base64url");
  await db.boxSetup.upsert({ where: { token }, create: { token, boxid, uid, expiresat }, update: { expiresat } });
  return { token, url: `${siteUrl}/setup/${token}` };
}

// A card tap shows that person's events on the box. Without a card, the code on the screen opens the same list on a phone.
export async function startSetup(box, cardid, siteUrl) {
  if (!cardid) return { result: "phone", ...(await newPass(box, null, PHONE_PASS_LIFETIME_MS, siteUrl)) };
  const user = await findCardOwner(cardid);
  if (!user) return newClaim(cardid, siteUrl, box.boxid);
  if (isClosedTo(box, user.id)) return { result: "not_yours" };
  const reserved = reservedFor(box);
  if (isInTheWay(box, user.id, reserved)) {
    const { id, title, endDate, endTime } = reserved.event;
    return { result: "in_use", event: { id, title, endDate, endTime } };
  }
  const events = await eventsToPick(user.id);
  const pass = await newPass(box, user.id, events.length ? PASS_LIFETIME_MS : PHONE_PASS_LIFETIME_MS, siteUrl);
  const current = box.event?.eventowner === user.id ? (boxEvent(box)?.id ?? null) : null;
  return { result: "events", name: user.fname, events, current, ...pass };
}

// Whoever links a card at a free box may set that box up too: the code was on its screen.
export async function finishClaim(claim) {
  await shareClaim(claim);
  const { user, boxid, claimed } = claim;
  const box = claimed.hasCard && !claimed.event && boxid && (await db.box.findUnique({ where: { boxid }, include: { event: true } }));
  const isOpen = box && !box.blocked && !currentEvent(box) && !isClosedTo(box, user.id);
  return { ...claimed, setup: isOpen ? (await newPass(box, user.id, PHONE_PASS_LIFETIME_MS)).token : null };
}

const RUN_OUT = "This setup has run out. Start again on the box.";

function refuseIfOver(event) {
  if (event && toEvent(event).status === "ended") throw new HttpError(409, "This event is over. Pick another one.");
}

async function readPass(token) {
  const pass = await db.boxSetup.findUnique({ where: { token }, include: { box: { include: { event: true } }, user: true } });
  if (!pass || pass.expiresat < new Date() || pass.box.blocked) throw new HttpError(410, RUN_OUT);
  return pass;
}

export async function setupPage(token, user) {
  const { box } = await readPass(token);
  refuseIfTaken(box, user.id);
  const current = box.event?.eventowner === user.id ? (boxEvent(box)?.id ?? null) : null;
  return { box: { name: nameOf(box) }, current, events: await eventsToPick(user.id) };
}

export async function pickEvent(token, eventid, { user, boxid }) {
  const pass = await readPass(token);
  if (boxid !== undefined && pass.boxid !== boxid) throw new HttpError(410, RUN_OUT);
  const picker = user ?? pass.user;
  if (!picker) throw new HttpError(410, RUN_OUT);
  refuseIfTaken(pass.box, picker.id);
  const event = eventid === null ? null : await findOwnEvent(eventid, picker);
  refuseIfOver(event);

  const { count } = await db.boxSetup.deleteMany({ where: { token } });
  if (count === 0) throw new HttpError(410, RUN_OUT);
  return useFor(pass.box, event, picker.id);
}

async function useFor(before, event, uid) {
  const box = await db.box.update({
    where: { boxid: before.boxid },
    data: {
      ownerid: before.ownerid ?? uid,
      eventid: event?.eventid ?? null,
      setupby: uid,
      setupat: new Date(),
      ...(before.setupby !== uid && { label: null }),
    },
    include: { event: true },
  });
  forgetBoxEvents();
  if (before.eventid !== box.eventid) tellOwner(before);
  tellOwner(box);
  if (event) tellOwner(box, "box-added", { eventTitle: event.eventtitle, name: nameOf(box) });
  return boxState(box);
}

// For a box you own there's no need to stand next to it.
export async function useOwnBox(event, boxid) {
  const box = await db.box.findFirst({ where: { boxid, ownerid: event.eventowner, blocked: false }, include: { event: true } });
  if (!box) throw new HttpError(404, "That box isn't yours any more.");
  refuseIfOver(event);
  const current = currentEvent(box);
  if (current && current.id !== event.eventid) throw new HttpError(409, `This box is in use for "${current.title}". Stop using it there first.`);
  return useFor(box, event, event.eventowner);
}

export async function boxesAt(eventid) {
  const boxes = await db.box.findMany({ where: { eventid }, orderBy: { boxid: "asc" } });
  return boxes.map((box) => ({ id: box.boxid, name: nameOf(box), online: isOnline(box.boxid) }));
}

export async function changeBox(event, boxid, data) {
  const { count } = await db.box.updateMany({ where: { boxid, eventid: event.eventid }, data });
  if (count === 0) throw new HttpError(404, "That box isn't at this event any more.");
  forgetBoxEvents();
  tellOwner({ event });
}

export async function ownBoxes(uid) {
  const boxes = await db.box.findMany({ where: { ownerid: uid }, include: { event: true }, orderBy: { boxid: "asc" } });
  return boxes.map((box) => ({ id: box.boxid, ...boxState(box), online: isOnline(box.boxid), shared: box.shared }));
}

export async function changeOwnBox(uid, boxid, data) {
  const box = await db.box.findFirst({ where: { boxid, ownerid: uid }, include: { event: true } });
  if (!box) throw new HttpError(404, "That box isn't yours any more.");
  await db.box.update({ where: { boxid }, data });
  forgetBoxEvents();
  tellOwner(box);
}

const FREE = { ownerid: null, eventid: null, label: null, shared: false };
export const giveUpBox = (uid, boxid) => changeOwnBox(uid, boxid, FREE);

export async function giveUpAllBoxes(tx, uid) {
  await tx.box.updateMany({ where: { ownerid: uid }, data: FREE });
}
