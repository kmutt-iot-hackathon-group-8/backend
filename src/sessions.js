import { fromNodeHeaders } from "better-auth/node";
import { auth } from "./auth.js";
import { db } from "./db.js";
import { HttpError } from "./http.js";

function passOn(res, headers) {
  for (const cookie of headers.getSetCookie()) res.append("Set-Cookie", cookie);
}

export async function startSession(req, res, uid) {
  await db.session.deleteMany({ where: { userId: uid, expiresAt: { lt: new Date() } } });
  const { headers } = await auth.api.startSession({ body: { userId: String(uid) }, headers: fromNodeHeaders(req.headers), returnHeaders: true });
  passOn(res, headers);
}

export async function endSession(req, res) {
  const { headers } = await auth.api.signOut({ headers: fromNodeHeaders(req.headers), returnHeaders: true });
  passOn(res, headers);
}

export const endOtherSessions = (req) => auth.api.revokeOtherSessions({ headers: fromNodeHeaders(req.headers) });

export async function loadUser(req, res, next) {
  const session = req.headers.cookie && (await auth.api.getSession({ headers: fromNodeHeaders(req.headers) }));
  if (session) req.user = (await db.user.findUnique({ where: { id: Number(session.user.id) }, omit: { userpassword: true } })) ?? undefined;
  next();
}

export function requireUser(req, res, next) {
  if (!req.user) throw new HttpError(401, "Please log in first.");
  next();
}
