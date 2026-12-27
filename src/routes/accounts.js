import bcrypt from "bcrypt";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { changeOwnBox, giveUpBox, ownBoxes, shareInput } from "../boxes.js";
import { cardIdInput, setCard, shareClaim, useClaim } from "../cards.js";
import { db, isDuplicate } from "../db.js";
import { byRelevance, toEvent, withCounts } from "../events.js";
import { HttpError, idParam, validate } from "../http.js";
import { notify } from "../live.js";
import { endOtherSessions, endSession, requireUser, startSession } from "../sessions.js";

const name = (label) => z.string({ error: `Enter your ${label}` }).trim().min(1, `Enter your ${label}`).max(100, "That's too long");
const email = z.string({ error: "Enter your email" }).trim().toLowerCase().max(254).pipe(z.email("That doesn't look like an email"));
// bcrypt ignores everything past 72 bytes.
const newPassword = z.string({ error: "Enter a password" }).min(8, "Use at least 8 characters").max(72, "Use at most 72 characters");
const claim = z.string().max(32).optional();

const signupInput = z.object({ firstName: name("first name"), lastName: name("last name"), email, password: newPassword, claim });
const loginInput = z.object({
  email: z.string({ error: "Enter your email" }).trim().toLowerCase().min(1, "Enter your email"),
  password: z.string({ error: "Enter your password" }).min(1, "Enter your password"),
  claim,
});
const profileInput = z.object({
  firstName: name("first name").optional(),
  lastName: name("last name").optional(),
  email: email.optional(),
  newPassword: newPassword.optional(),
  currentPassword: z.string().optional(),
});

const SALT_ROUNDS = 10;
const emailTaken = () => new HttpError(409, "This email already has an account.", { email: "This email already has an account" });

const toUser = (row) => ({ id: row.uid, firstName: row.fname, lastName: row.lname, email: row.email, cardId: row.cardid });

const tooMany = (req, res) => res.status(429).json({ message: "Too many tries. Wait 15 minutes, then try again." });

// A whole event can share one address, so failed logins are counted per account.
const loginLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => String(req.body?.email ?? "").trim().toLowerCase(),
  handler: tooMany,
});
const signupLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, handler: tooMany });

export const accounts = Router();

accounts.post("/auth/signup", signupLimit, async (req, res) => {
  const input = validate(signupInput, req.body);
  const userpassword = await bcrypt.hash(input.password, SALT_ROUNDS);
  const { user, claim } = await db.$transaction(async (tx) => {
    let created;
    try {
      created = await tx.user.create({
        data: { fname: input.firstName, lname: input.lastName, email: input.email, userpassword },
      });
    } catch (error) {
      throw isDuplicate(error) ? emailTaken() : error;
    }
    if (!input.claim) return { user: created };
    const claim = await useClaim(tx, created.uid, input.claim);
    return { user: claim.user, claim };
  });
  await startSession(req, res, user.uid);
  if (claim) await shareClaim(claim);
  res.status(201).json({ user: toUser(user), claimed: claim?.claimed });
});

const NOBODY = bcrypt.hashSync("no account has this password", SALT_ROUNDS);

accounts.post("/auth/login", loginLimit, async (req, res) => {
  const input = validate(loginInput, req.body);
  let user = await db.user.findFirst({ where: { email: { equals: input.email, mode: "insensitive" } } });
  const matches = await bcrypt.compare(input.password, user?.userpassword ?? NOBODY);
  if (!user || !matches) throw new HttpError(401, "Wrong email or password.");
  const claim = input.claim && (await db.$transaction((tx) => useClaim(tx, user.uid, input.claim)));
  if (claim) user = claim.user;
  await startSession(req, res, user.uid);
  if (claim) await shareClaim(claim);
  res.json({ user: toUser(user), claimed: claim?.claimed });
});

accounts.post("/auth/logout", async (req, res) => {
  await endSession(req, res);
  res.sendStatus(204);
});

accounts.get("/auth/me", (req, res) => {
  res.json({ user: req.user ? toUser(req.user) : null });
});

accounts.use("/me", requireUser);

accounts.patch("/me", async (req, res) => {
  const input = validate(profileInput, req.body);
  const data = { fname: input.firstName, lname: input.lastName, email: input.email };
  if (input.newPassword) {
    const { userpassword } = await db.user.findUniqueOrThrow({ where: { uid: req.user.uid } });
    if (!(await bcrypt.compare(input.currentPassword ?? "", userpassword))) {
      throw new HttpError(400, "Your current password isn't right.", { currentPassword: "This isn't your current password" });
    }
    data.userpassword = await bcrypt.hash(input.newPassword, SALT_ROUNDS);
  }
  let user;
  try {
    user = await db.user.update({ where: { uid: req.user.uid }, data });
  } catch (error) {
    throw isDuplicate(error) ? emailTaken() : error;
  }
  if (input.newPassword) await endOtherSessions(req, user.uid);
  res.json({ user: toUser(user) });
});

accounts.put("/me/card", async (req, res) => {
  const { cardId } = validate(cardIdInput, req.body);
  const user = await setCard(db, req.user.uid, cardId);
  notify(user.uid, "card-linked", { cardId });
  res.json({ user: toUser(user) });
});

accounts.delete("/me/card", async (req, res) => {
  res.json({ user: toUser(await setCard(db, req.user.uid, null)) });
});

accounts.get("/me/boxes", async (req, res) => {
  res.json({ boxes: await ownBoxes(req.user.uid) });
});

accounts.patch("/me/boxes/:boxid", async (req, res) => {
  await changeOwnBox(req.user.uid, idParam(req.params.boxid), validate(shareInput, req.body));
  res.json({ boxes: await ownBoxes(req.user.uid) });
});

accounts.delete("/me/boxes/:boxid", async (req, res) => {
  await giveUpBox(req.user.uid, idParam(req.params.boxid));
  res.sendStatus(204);
});

async function eventsWhere(where, viewer) {
  // TODO(techdebt): The event list stops at 200
  const rows = await db.event.findMany({ where, include: withCounts(viewer), orderBy: { eventstartdate: "desc" }, take: 200 });
  return rows.map((row) => toEvent(row, viewer)).sort(byRelevance);
}

accounts.get("/me/events/created", async (req, res) => {
  res.json({ events: await eventsWhere({ eventowner: req.user.uid }, req.user) });
});

accounts.get("/me/events/registered", async (req, res) => {
  res.json({ events: await eventsWhere({ attendees: { some: { uid: req.user.uid } } }, req.user) });
});
