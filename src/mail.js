import { createHash, randomBytes } from "node:crypto";
import { config } from "./config.js";
import { db } from "./db.js";
import { HttpError } from "./http.js";

const HOUR = 60 * 60 * 1000;
const LIFETIME = { reset: HOUR, confirm: 7 * 24 * HOUR };
const hash = (token) => createHash("sha256").update(token).digest("hex");
const gone = () => new HttpError(410, "This link has run out or was already used. Ask for a new one.");

export const hasMail = Boolean(config.RESEND_API_KEY);

export async function send(to, subject, text) {
  if (!hasMail) {
    if (!config.PUBLIC_URL) console.log(`Mail to ${to}: ${subject}\n${text}`);
    return;
  }
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${config.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: config.MAIL_FROM, reply_to: config.MAIL_REPLY_TO, to: [to], subject, text }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Resend answered ${response.status}`);
}

// For mails that go along with something else, which has to work without them.
async function trySend(...mail) {
  try {
    await send(...mail);
  } catch (error) {
    console.error("A mail wasn't sent:", error.message);
  }
}

async function makeLink(user, purpose, siteUrl, page) {
  const token = randomBytes(32).toString("base64url");
  await db.mailLink.deleteMany({ where: { OR: [{ expiresat: { lt: new Date() } }, { uid: user.id, purpose, ...(purpose === "confirm" && { email: { not: user.email } }) }] } });
  await db.mailLink.create({ data: { hash: hash(token), uid: user.id, purpose, email: user.email, expiresat: new Date(Date.now() + LIFETIME[purpose]) } });
  return `${siteUrl}/${page}?token=${token}`;
}

export async function sendReset(user, siteUrl) {
  const link = await makeLink(user, "reset", siteUrl, "reset-password");
  try {
    await send(user.email, "Set a new ModTap password", `Hi ${user.fname},\n\nOpen this link to set a new password. It works once, for the next hour:\n${link}\n\nIf you didn't ask for this, ignore this mail. Your password stays the same.\n`);
  } catch (error) {
    console.error("A mail wasn't sent:", error.message);
    throw new HttpError(502, "The email couldn't be sent. Please try again in a few minutes.");
  }
}

export async function sendConfirm(user, siteUrl) {
  if (!hasMail && config.PUBLIC_URL) return;
  const link = await makeLink(user, "confirm", siteUrl, "confirm-email");
  await trySend(user.email, "Confirm your email for ModTap", `Hi ${user.fname},\n\nOpen this link to confirm that this is your email. It works for a week:\n${link}\n\nIf you didn't make a ModTap account, ignore this mail.\n`);
}

export const tellPasswordChanged = (user, siteUrl) =>
  trySend(user.email, "Your ModTap password was changed", `Hi ${user.fname},\n\nThe password of your ModTap account was just changed, and other devices were logged out.\n\nIf that wasn't you, set a new one here:\n${siteUrl}/forgot-password\n`);

export const tellEmailChanged = (user, newEmail) =>
  trySend(user.email, "Your ModTap email was changed", `Hi ${user.fname},\n\nYour ModTap account now uses ${newEmail} instead of this address.\n\nIf that wasn't you, answer this mail.\n`);

// A link belongs to the address it was sent to, so it stops working when the account moves to another one.
export async function openLink(token, purpose) {
  const link = await db.mailLink.findUnique({ where: { hash: hash(token) }, include: { user: { omit: { userpassword: true } } } });
  if (!link || link.purpose !== purpose || link.expiresat < new Date() || link.email !== link.user.email) throw gone();
  return link.user;
}

export async function useUpLink(tx, token) {
  const { count } = await tx.mailLink.deleteMany({ where: { hash: hash(token) } });
  if (count === 0) throw gone();
}
