import { randomBytes } from "node:crypto";
import { z } from "zod";
import { db, isDuplicate } from "./db.js";
import { HttpError } from "./http.js";
import { notify } from "./live.js";

const CLAIM_LIFETIME_MS = 10 * 60 * 1000;
const MOST_CARDS = 5;

const cardId = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[0-9A-F]{2}(:[0-9A-F]{2}){3,9}$/, "That isn't a card number");

// Phones and some cards make up a new four-byte number starting with 08 for every tap (ISO 14443-3).
const changesEveryTap = (id) => /^08(:[0-9A-F]{2}){3}$/.test(id);

const cardName = z.string().trim().max(40, "Keep the name under 40 characters").transform((name) => name || null);

export const cardNameInput = z.object({ name: cardName });

export const cardInput = z.object({
  name: cardName.optional(),
  cardId: cardId.refine((id) => !changesEveryTap(id), "This card changes its number every time, so it can't be linked. Use another card."),
});

// What a box sends. Without a card it can know again, the person uses the code on the screen.
export const tapInput = z.object({
  cardId: cardId.optional().transform((id) => (id && !changesEveryTap(id) ? id : undefined)),
});

// Safe when the same card is tapped twice at once: only one of the writes counts.
async function checkIn(tx, uid, eventid, boxid) {
  let { count } = await tx.attendee.createMany({ data: { uid, eventid, status: "present", checkedInAt: new Date() }, skipDuplicates: true });
  if (count === 0) {
    ({ count } = await tx.attendee.updateMany({
      where: { uid, eventid, status: { not: "present" } },
      data: { status: "present", checkedInAt: new Date() },
    }));
  }
  if (count > 0) await tx.history.create({ data: { uid, eventid, boxid } });
  return count > 0;
}

// The attendee list changed: the organiser and the person it's about get to know.
export async function shareAttendance(eventid, uid) {
  const event = await db.event.findUnique({ where: { eventid }, select: { eventowner: true } });
  for (const listener of new Set([event?.eventowner, uid])) {
    if (listener) notify(listener, "attendance", { eventId: eventid });
  }
}

export async function shareCheckIn(eventid, uid) {
  const [event, user] = await Promise.all([
    db.event.findUnique({ where: { eventid }, select: { eventowner: true, eventtitle: true } }),
    db.user.findUnique({ where: { id: uid }, select: { fname: true, lname: true } }),
  ]);
  if (!event || !user) return;
  const about = { eventId: eventid, eventTitle: event.eventtitle };
  if (event.eventowner) notify(event.eventowner, "check-in", { ...about, name: `${user.fname} ${user.lname}`.trim() });
  notify(uid, "checked-in", about);
  await shareAttendance(eventid, uid);
}

const withCards = { cards: { orderBy: { id: "asc" } } };

export const findUser = (tx, uid) => tx.user.findUnique({ where: { id: uid }, include: withCards, omit: { userpassword: true } });

export async function findCardOwner(cardid) {
  if (!cardid) return null;
  const card = await db.card.findUnique({ where: { cardid }, select: { user: { select: { id: true, fname: true } } } });
  return card?.user ?? null;
}

export async function addCard(tx, uid, cardid, name = null) {
  const cardTaken = () => new HttpError(409, "This card is already linked to another account. Remove it there first.");
  const known = await tx.card.findUnique({ where: { cardid } });
  if (known?.uid === uid) return;
  if (known) throw cardTaken();
  if ((await tx.card.count({ where: { uid } })) >= MOST_CARDS) throw new HttpError(409, `You can link up to ${MOST_CARDS} cards. Remove one first.`);
  try {
    await tx.card.create({ data: { cardid, uid, name } });
  } catch (error) {
    throw isDuplicate(error) ? cardTaken() : error;
  }
}

function refuseIfNotTheirs({ count }) {
  if (count === 0) throw new HttpError(404, "That card isn't on your account any more.");
}

export const renameCard = async (uid, id, name) => refuseIfNotTheirs(await db.card.updateMany({ where: { id, uid }, data: { name } }));
export const removeCard = async (uid, id) => refuseIfNotTheirs(await db.card.deleteMany({ where: { id, uid } }));

// The same card on the same box keeps its code, so a phone that already scanned it isn't left with a dead link.
export async function newClaim(cardid, siteUrl, boxid, eventid = null) {
  const expiresat = new Date(Date.now() + CLAIM_LIFETIME_MS);
  await db.cardClaim.deleteMany({ where: { expiresat: { lt: new Date() } } });
  const open = cardid && (await db.cardClaim.findFirst({ where: { cardid, boxid, eventid, claimedby: null }, select: { token: true } }));
  const token = open ? open.token : randomBytes(9).toString("base64url");
  await db.cardClaim.upsert({ where: { token }, create: { token, cardid: cardid ?? null, boxid, eventid, expiresat }, update: { expiresat } });
  return { result: cardid ? "new_card" : "phone", token, url: `${siteUrl}/register?claim=${token}` };
}

export async function scanCard(cardid, siteUrl, boxid, event) {
  if (!event) return { result: "no_event" };
  const user = await findCardOwner(cardid);
  if (!user) return { ...(await newClaim(cardid, siteUrl, boxid, event.id)), event };
  const isNew = await db.$transaction((tx) => checkIn(tx, user.id, event.id, boxid));
  if (isNew) await shareCheckIn(event.id, user.id);
  return { result: isNew ? "checked_in" : "already_checked_in", name: user.fname, event };
}

// The link a box writes onto a card that's handed out. It holds a code, never the card's number,
// and the same card keeps its code.
export async function cardLink(cardid, siteUrl) {
  if (!cardid) throw new HttpError(400, "This card can't be linked.");
  if (await findCardOwner(cardid)) return { result: "linked" };
  const code = randomBytes(9).toString("base64url");
  const link = await db.cardLink.upsert({ where: { cardid }, create: { code, cardid }, update: {} });
  return { result: "link", url: `${siteUrl}/card/${link.code}` };
}

async function linkedCard(code) {
  const link = await db.cardLink.findUnique({ where: { code } });
  if (!link) throw new HttpError(404, "This link isn't from a ModTap card.");
  return link.cardid;
}

export async function readCardLink(code, user) {
  const owner = await findCardOwner(await linkedCard(code));
  return { state: !owner ? "open" : owner.id === user?.id ? "yours" : "linked" };
}

// Opening the link does nothing. Only this does, and only for the person who is logged in.
export async function useCardLink(code, uid) {
  await addCard(db, uid, await linkedCard(code));
  notify(uid, "card-linked", {});
  return { state: "yours" };
}

const isOpen = (claim) => claim !== null && claim.claimedby === null && claim.expiresat >= new Date();
const closed = (claim) =>
  new HttpError(410, claim && claim.claimedby !== null ? "This link has already been used." : "This link has run out. Start again on the box to get a new one.");

export async function readClaim(token) {
  const claim = await db.cardClaim.findUnique({ where: { token }, include: { event: true } });
  if (!isOpen(claim)) throw closed(claim);
  if (await findCardOwner(claim.cardid)) {
    throw new HttpError(410, "This card is already linked to an account. Tap it on the box to check in.");
  }
  return { hasCard: claim.cardid !== null, event: claim.event ? { id: claim.event.eventid, title: claim.event.eventtitle } : null };
}

export async function claimProgress(token) {
  const claim = await db.cardClaim.findUnique({ where: { token } });
  if (!claim) throw new HttpError(410, "This link has run out.");
  return claim.claimedby === null ? { done: false } : { done: true, name: claim.claimedby };
}

// Runs inside the caller's transaction, so a signup with a bad link leaves nothing behind.
export async function useClaim(tx, uid, token) {
  const { count } = await tx.cardClaim.updateMany({
    where: { token, claimedby: null, expiresat: { gte: new Date() } },
    data: { claimedby: "" },
  });
  if (count === 0) throw closed(await tx.cardClaim.findUnique({ where: { token } }));
  const claim = await tx.cardClaim.findUnique({ where: { token }, include: { event: true } });
  if (claim.cardid) await addCard(tx, uid, claim.cardid);
  const user = await findUser(tx, uid);
  await tx.cardClaim.update({ where: { token }, data: { claimedby: user.fname } });
  const isNew = claim.eventid !== null && (await checkIn(tx, uid, claim.eventid, claim.boxid));
  return { user, boxid: claim.boxid, isNew, claimed: { hasCard: claim.cardid !== null, event: claim.event && { id: claim.event.eventid, title: claim.event.eventtitle } } };
}

export async function shareClaim({ user, isNew, claimed }) {
  if (claimed.hasCard) notify(user.id, "card-linked", {});
  if (isNew) await shareCheckIn(claimed.event.id, user.id);
}
