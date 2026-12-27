import bcrypt from "bcrypt";
import { toNodeHandler } from "better-auth/node";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { auth, hasGoogle } from "../auth.js";
import { changeOwnBox, finishClaim, forgetBoxEvents, giveUpAllBoxes, giveUpBox, ownBoxes, shareInput } from "../boxes.js";
import { addCard, cardInput, cardNameInput, findUser, removeCard, renameCard, shareAttendance, useClaim } from "../cards.js";
import { db, isDuplicate } from "../db.js";
import { byRelevance, toEvent, withCounts } from "../events.js";
import { HttpError, idParam, siteUrl, validate } from "../http.js";
import { notify, notifyEveryone } from "../live.js";
import { hasMail, openLink, sendConfirm, sendReset, tellEmailChanged, tellPasswordChanged, useUpLink } from "../mail.js";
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
  // Not everyone has one, and Google says so.
  lastName: z.string().trim().max(100, "That's too long").optional(),
  email: email.optional(),
  newPassword: newPassword.optional(),
  currentPassword: z.string().optional(),
});

const forgotInput = z.object({ email });
const token = z.string({ error: "This link isn't complete" }).max(100);
const resetInput = z.object({ token, password: newPassword });
const confirmInput = z.object({ token });
const deleteInput = z.object({ password: z.string().optional(), email: z.string().trim().toLowerCase().optional() });

const SALT_ROUNDS = 10;
const emailTaken = () => new HttpError(409, "This email already has an account.", { email: "This email already has an account" });

const toUser = (row) => ({ id: row.id, firstName: row.fname, lastName: row.lname, email: row.email, emailConfirmed: row.emailVerified, cards: row.cards.map(({ id, cardid, name }) => ({ id, number: cardid, name })) });
const sendUser = async (res, uid, status = 200) => res.status(status).json({ user: toUser(await findUser(db, uid)) });

const tooMany = (req, res) => res.status(429).json({ message: "Too many tries. Wait 15 minutes, then try again." });

// A whole event can share one address, so failed logins are counted per account.
const loginLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => String(req.body?.email ?? "").trim().toLowerCase(),
  handler: tooMany,
});
// Mails cost money and can bother someone, so one address only gets a few.
const mailLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  keyGenerator: (req) => `${req.path} ${req.user?.id ?? String(req.body?.email ?? "").trim().toLowerCase()}`,
  handler: (req, res) => res.status(429).json({ message: "We've sent a few already. Check your spam folder, or try again in an hour." }),
});
const signupLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, handler: tooMany });

// Logging in with Google. Better Auth has many more addresses, and none of them are open.
export const googleLogin = Router();
googleLogin.post(["/sign-in/social", "/link-social"], signupLimit, toNodeHandler(auth));
googleLogin.get("/callback/google", toNodeHandler(auth));

export const accounts = Router();

accounts.get("/auth/options", (req, res) => {
  res.json({ google: hasGoogle, mail: hasMail });
});

accounts.post("/auth/signup", signupLimit, async (req, res) => {
  const input = validate(signupInput, req.body);
  const userpassword = await bcrypt.hash(input.password, SALT_ROUNDS);
  const { user, claim } = await db.$transaction(async (tx) => {
    let created;
    try {
      created = await tx.user.create({
        data: { fname: input.firstName, lname: input.lastName, email: input.email, userpassword },
        include: { cards: true },
      });
    } catch (error) {
      throw isDuplicate(error) ? emailTaken() : error;
    }
    if (!input.claim) return { user: created };
    const claim = await useClaim(tx, created.id, input.claim);
    return { user: claim.user, claim };
  });
  await startSession(req, res, user.id);
  await sendConfirm(user, siteUrl(req));
  res.status(201).json({ user: toUser(user), claimed: claim && (await finishClaim(claim)) });
});

const NOBODY = bcrypt.hashSync("no account has this password", SALT_ROUNDS);

accounts.post("/auth/login", loginLimit, async (req, res) => {
  const input = validate(loginInput, req.body);
  let user = await db.user.findFirst({ where: { email: { equals: input.email, mode: "insensitive" } }, include: { cards: { orderBy: { id: "asc" } } } });
  const matches = await bcrypt.compare(input.password, user?.userpassword ?? NOBODY);
  // Without a password of its own, an account was compared with the one above, so a match means nothing.
  if (!user?.userpassword || !matches) throw new HttpError(401, "Wrong email or password.");
  const claim = input.claim && (await db.$transaction((tx) => useClaim(tx, user.id, input.claim)));
  if (claim) user = claim.user;
  await startSession(req, res, user.id);
  res.json({ user: toUser(user), claimed: claim && (await finishClaim(claim)) });
});

// The answer is the same with and without an account, so it doesn't tell who has one.
accounts.post("/auth/forgot", signupLimit, mailLimit, async (req, res) => {
  const { email } = validate(forgotInput, req.body);
  const user = await db.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } }, omit: { userpassword: true } });
  if (user) await sendReset(user, siteUrl(req));
  res.status(202).json({});
});

accounts.post("/auth/reset", signupLimit, async (req, res) => {
  const input = validate(resetInput, req.body);
  const user = await openLink(input.token, "reset");
  const userpassword = await bcrypt.hash(input.password, SALT_ROUNDS);
  await db.$transaction(async (tx) => {
    await useUpLink(tx, input.token);
    await tx.user.update({ where: { id: user.id }, data: { userpassword, emailVerified: true } });
    await tx.session.deleteMany({ where: { userId: user.id } });
    // Until now anyone could have made this account with an address that isn't theirs, and connected their own Google.
    if (!user.emailVerified) await tx.account.deleteMany({ where: { userId: user.id } });
  });
  await tellPasswordChanged(user, siteUrl(req));
  await startSession(req, res, user.id);
  await sendUser(res, user.id);
});

accounts.post("/auth/confirm", signupLimit, async (req, res) => {
  const user = await openLink(validate(confirmInput, req.body).token, "confirm");
  await db.user.update({ where: { id: user.id }, data: { emailVerified: true } });
  notify(user.id, "account", {});
  res.json({ email: user.email });
});

accounts.post("/auth/logout", async (req, res) => {
  await endSession(req, res);
  res.sendStatus(204);
});

accounts.get("/auth/me", (req, res) => {
  res.json({ user: req.user ? toUser(req.user) : null });
});

accounts.use("/me", requireUser);

accounts.get("/me/logins", async (req, res) => {
  const { userpassword, _count } = await db.user.findUniqueOrThrow({
    where: { id: req.user.id },
    select: { userpassword: true, _count: { select: { logins: true } } },
  });
  res.json({ hasPassword: userpassword !== null, hasGoogle: _count.logins > 0 });
});

accounts.patch("/me", async (req, res) => {
  const input = validate(profileInput, req.body);
  const data = { fname: input.firstName, lname: input.lastName, email: input.email };
  if (input.newPassword) {
    const { userpassword } = await db.user.findUniqueOrThrow({ where: { id: req.user.id } });
    if (userpassword !== null && !(await bcrypt.compare(input.currentPassword ?? "", userpassword))) {
      throw new HttpError(400, "Your current password isn't right.", { currentPassword: "This isn't your current password" });
    }
    data.userpassword = await bcrypt.hash(input.newPassword, SALT_ROUNDS);
  }
  if (input.email && input.email !== req.user.email) data.emailVerified = false;
  try {
    await db.user.update({ where: { id: req.user.id }, data });
  } catch (error) {
    throw isDuplicate(error) ? emailTaken() : error;
  }
  if (input.newPassword) {
    await endOtherSessions(req);
    await tellPasswordChanged(req.user, siteUrl(req));
  }
  if (data.emailVerified === false) {
    if (req.user.emailVerified) await tellEmailChanged(req.user, input.email);
    await sendConfirm({ ...req.user, email: input.email }, siteUrl(req));
  }
  await sendUser(res, req.user.id);
});

accounts.post("/me/confirm-email", mailLimit, async (req, res) => {
  if (!req.user.emailVerified) await sendConfirm(req.user, siteUrl(req));
  res.status(202).json({});
});

accounts.post("/me/delete", loginLimit, async (req, res) => {
  const { id } = req.user;
  const input = validate(deleteInput, req.body);
  const { userpassword, email } = await db.user.findUniqueOrThrow({ where: { id } });
  if (userpassword !== null && !(await bcrypt.compare(input.password ?? "", userpassword))) {
    throw new HttpError(400, "That isn't your password.", { password: "This isn't your password" });
  }
  if (userpassword === null && input.email !== email.toLowerCase()) {
    throw new HttpError(400, "That isn't your email.", { email: "Type the email of this account" });
  }
  const joined = await db.attendee.findMany({ where: { uid: id }, select: { eventid: true } });
  await endSession(req, res);
  await db.$transaction(async (tx) => {
    await giveUpAllBoxes(tx, id);
    await tx.user.delete({ where: { id } });
  });
  forgetBoxEvents();
  notifyEveryone("events", {});
  for (const { eventid } of joined) await shareAttendance(eventid, id);
  res.sendStatus(204);
});

accounts.get("/me/data", async (req, res) => {
  const { id } = req.user;
  const [user, made, joined, boxes] = await Promise.all([
    db.user.findUniqueOrThrow({ where: { id }, include: { cards: true, logins: true, sessions: true } }),
    db.event.findMany({ where: { eventowner: id }, include: withCounts(req.user), orderBy: { eventid: "asc" } }),
    db.attendee.findMany({ where: { uid: id }, include: { event: { include: withCounts() } }, orderBy: { eventid: "asc" } }),
    ownBoxes(id),
  ]);
  const about = (row) => {
    const { title, startDate, startTime, endDate, endTime, location } = toEvent(row);
    return { title, startDate, startTime, endDate, endTime, location };
  };
  res.set("Content-Disposition", 'attachment; filename="modtap-data.json"');
  res.type("json").send(JSON.stringify({
    account: { firstName: user.fname, lastName: user.lname, email: user.email, since: user.createdAt, connectedLogins: user.logins.map(({ providerId }) => providerId) },
    cards: user.cards.map(({ cardid, name }) => ({ number: cardid, name })),
    eventsYouMade: made.map((row) => ({ ...about(row), description: row.eventdetail, contact: row.contact })),
    eventsYouJoined: joined.map(({ status, checkedInAt, event }) => ({ ...about(event), status, checkedInAt })),
    boxes: boxes.map(({ name }) => name),
    loggedInOn: user.sessions.map(({ createdAt, userAgent }) => ({ since: createdAt, browser: userAgent })),
  }, null, 2));
});

accounts.post("/me/cards", async (req, res) => {
  const { cardId, name } = validate(cardInput, req.body);
  await addCard(db, req.user.id, cardId, name);
  notify(req.user.id, "card-linked", {});
  await sendUser(res, req.user.id, 201);
});

accounts.patch("/me/cards/:id", async (req, res) => {
  const { name } = validate(cardNameInput, req.body);
  await renameCard(req.user.id, idParam(req.params.id), name);
  await sendUser(res, req.user.id);
});

accounts.delete("/me/cards/:id", async (req, res) => {
  await removeCard(req.user.id, idParam(req.params.id));
  await sendUser(res, req.user.id);
});

accounts.get("/me/boxes", async (req, res) => {
  res.json({ boxes: await ownBoxes(req.user.id) });
});

accounts.patch("/me/boxes/:boxid", async (req, res) => {
  await changeOwnBox(req.user.id, idParam(req.params.boxid), validate(shareInput, req.body));
  res.json({ boxes: await ownBoxes(req.user.id) });
});

accounts.delete("/me/boxes/:boxid", async (req, res) => {
  await giveUpBox(req.user.id, idParam(req.params.boxid));
  res.sendStatus(204);
});

async function eventsWhere(where, viewer) {
  // TODO(techdebt): The event list stops at 200
  const rows = await db.event.findMany({ where, include: withCounts(viewer), orderBy: { eventstartdate: "desc" }, take: 200 });
  return rows.map((row) => toEvent(row, viewer)).sort(byRelevance);
}

accounts.get("/me/events/created", async (req, res) => {
  res.json({ events: await eventsWhere({ eventowner: req.user.id }, req.user) });
});

accounts.get("/me/events/registered", async (req, res) => {
  res.json({ events: await eventsWhere({ attendees: { some: { uid: req.user.id } } }, req.user) });
});
