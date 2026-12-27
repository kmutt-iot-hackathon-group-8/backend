import express, { Router } from "express";
import { z } from "zod";
import { boxesAt, boxName, changeBox, forgetBoxEvents, ownBoxInput, useOwnBox } from "../boxes.js";
import { shareAttendance } from "../cards.js";
import { db, isDuplicate } from "../db.js";
import { byRelevance, eventInput, findEvent, findOwnEvent, toEvent, toRow, withCounts } from "../events.js";
import { HttpError, idParam, validate } from "../http.js";
import { savePicture } from "../images.js";
import { notifyEveryone } from "../live.js";
import { requireUser } from "../sessions.js";

const statusInput = z.object({ status: z.enum(["registered", "present", "absent"]) });
const memberInput = z.object({ email: z.string({ error: "Enter their email" }).trim().min(1, "Enter their email") });

export const events = Router();

// The box shows the title of its event, so a change can reach its screen too.
function shareEventChange() {
  forgetBoxEvents();
  notifyEveryone("events", {});
}

events.get("/", async (req, res) => {
  const q = String(req.query.q ?? "").trim().slice(0, 100);
  const contains = { contains: q, mode: "insensitive" };
  const rows = await db.event.findMany({
    where: q ? { OR: [{ eventtitle: contains }, { eventlocation: contains }] } : undefined,
    include: withCounts(req.user),
    orderBy: { eventstartdate: "desc" },
    // TODO(techdebt): The event list stops at 200
    take: 200,
  });
  res.json({ events: rows.map((row) => toEvent(row, req.user)).sort(byRelevance) });
});

events.post("/", requireUser, async (req, res) => {
  const row = await db.event.create({
    data: { ...toRow(validate(eventInput, req.body)), eventowner: req.user.id },
    include: withCounts(req.user),
  });
  shareEventChange();
  res.status(201).json({ event: toEvent(row, req.user) });
});

events.get("/:id", async (req, res) => {
  res.json({ event: toEvent(await findEvent(req.params.id, req.user), req.user) });
});

events.put("/:id", requireUser, async (req, res) => {
  const { eventid } = await findOwnEvent(req.params.id, req.user);
  const row = await db.event.update({
    where: { eventid },
    data: toRow(validate(eventInput, req.body)),
    include: withCounts(req.user),
  });
  shareEventChange();
  res.json({ event: toEvent(row, req.user) });
});

events.delete("/:id", requireUser, async (req, res) => {
  const { eventid } = await findOwnEvent(req.params.id, req.user);
  await db.event.delete({ where: { eventid } });
  shareEventChange();
  res.sendStatus(204);
});

events.put("/:id/image", requireUser, express.raw({ type: "image/*", limit: "5mb" }), async (req, res) => {
  const { eventid } = await findOwnEvent(req.params.id, req.user);
  const row = await db.event.update({
    where: { eventid },
    data: await savePicture(eventid, req.body),
    include: withCounts(req.user),
  });
  shareEventChange();
  res.json({ event: toEvent(row, req.user) });
});

events.post("/:id/registration", requireUser, async (req, res) => {
  const event = toEvent(await findEvent(req.params.id, req.user), req.user);
  if (event.isOwner) throw new HttpError(403, "This is your own event, so you don't need to register.");
  if (event.registration === "not_open") throw new HttpError(409, "Registration hasn't opened yet.");
  if (event.registration === "closed") throw new HttpError(409, "Registration has closed.");
  await addAttendee(event.id, req.user.id, "You're already registered.");
  res.status(201).json({ event: toEvent(await findEvent(req.params.id, req.user), req.user) });
});

async function addAttendee(eventid, uid, already) {
  try {
    await db.attendee.create({ data: { eventid, uid, status: "registered" } });
  } catch (error) {
    if (isDuplicate(error)) throw new HttpError(409, already, { email: already });
    throw error;
  }
  await shareAttendance(eventid, uid);
}

events.get("/:id/attendees", requireUser, async (req, res) => {
  const { eventid } = await findOwnEvent(req.params.id, req.user);
  const rows = await db.attendee.findMany({
    where: { eventid },
    include: { user: { select: { fname: true, lname: true, email: true } } },
    orderBy: [{ user: { fname: "asc" } }, { uid: "asc" }],
  });
  res.json({
    attendees: rows.map(({ uid, status, user }) => ({
      id: uid,
      name: `${user.fname} ${user.lname}`.trim(),
      email: user.email,
      status,
    })),
  });
});

events.post("/:id/attendees", requireUser, async (req, res) => {
  const { eventid } = await findOwnEvent(req.params.id, req.user);
  const { email } = validate(memberInput, req.body);
  const user = await db.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } }, select: { id: true } });
  if (!user) {
    throw new HttpError(404, "Nobody has an account with this email.", { email: "Nobody has an account with this email" });
  }
  await addAttendee(eventid, user.id, "They're already on the list");
  res.sendStatus(201);
});

events.patch("/:id/attendees/:uid", requireUser, async (req, res) => {
  const { eventid } = await findOwnEvent(req.params.id, req.user);
  const { status } = validate(statusInput, req.body);
  const uid = idParam(req.params.uid);
  const { count } = await db.attendee.updateMany({ where: { eventid, uid }, data: { status } });
  if (count === 0) throw new HttpError(404, "They aren't on the list any more.");
  await shareAttendance(eventid, uid);
  res.json({ status });
});

events.delete("/:id/attendees/:uid", requireUser, async (req, res) => {
  const { eventid } = await findOwnEvent(req.params.id, req.user);
  const uid = idParam(req.params.uid);
  await db.attendee.deleteMany({ where: { eventid, uid } });
  await shareAttendance(eventid, uid);
  res.sendStatus(204);
});

events.get("/:id/boxes", requireUser, async (req, res) => {
  const { eventid } = await findOwnEvent(req.params.id, req.user);
  res.json({ boxes: await boxesAt(eventid) });
});

events.post("/:id/boxes", requireUser, async (req, res) => {
  const event = await findOwnEvent(req.params.id, req.user);
  const { boxId } = validate(ownBoxInput, req.body);
  res.json(await useOwnBox(event, boxId));
});

events.patch("/:id/boxes/:boxid", requireUser, async (req, res) => {
  const event = await findOwnEvent(req.params.id, req.user);
  const { name } = validate(boxName, req.body);
  await changeBox(event, idParam(req.params.boxid), { label: name });
  res.json({ name });
});

events.delete("/:id/boxes/:boxid", requireUser, async (req, res) => {
  const event = await findOwnEvent(req.params.id, req.user);
  await changeBox(event, idParam(req.params.boxid), { eventid: null });
  res.sendStatus(204);
});
