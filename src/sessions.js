import { createHash, randomBytes } from "node:crypto";
import { db } from "./db.js";
import { HttpError } from "./http.js";

const COOKIE = "sid";
const LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

const hash = (token) => createHash("sha256").update(token).digest("hex");

function cookieToken(req) {
  const pair = req.headers.cookie?.split("; ").find((part) => part.startsWith(`${COOKIE}=`));
  return pair?.slice(COOKIE.length + 1);
}

const cookieOptions = (req) => ({ httpOnly: true, sameSite: "lax", secure: req.secure, path: "/" });

export async function startSession(req, res, uid) {
  const token = randomBytes(32).toString("base64url");
  await db.session.deleteMany({ where: { uid, expiresat: { lt: new Date() } } });
  await db.session.create({
    data: { tokenhash: hash(token), uid, expiresat: new Date(Date.now() + LIFETIME_MS) },
  });
  res.cookie(COOKIE, token, { ...cookieOptions(req), maxAge: LIFETIME_MS });
}

export async function endSession(req, res) {
  const token = cookieToken(req);
  if (token) await db.session.deleteMany({ where: { tokenhash: hash(token) } });
  res.clearCookie(COOKIE, cookieOptions(req));
}

export function endOtherSessions(req, uid) {
  return db.session.deleteMany({ where: { uid, NOT: { tokenhash: hash(cookieToken(req)) } } });
}

export async function loadUser(req, res, next) {
  const token = cookieToken(req);
  if (token) {
    const session = await db.session.findUnique({
      where: { tokenhash: hash(token) },
      include: { user: { omit: { userpassword: true } } },
    });
    if (session && session.expiresat > new Date()) req.user = session.user;
  }
  next();
}

export function requireUser(req, res, next) {
  if (!req.user) throw new HttpError(401, "Please log in first.");
  next();
}
