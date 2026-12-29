import { timingSafeEqual } from "node:crypto";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { boxEvent, boxSeen, boxState, findBox, finishClaim, pickEvent, registerBox, setupPage, startSetup } from "../boxes.js";
import { cardLink, claimProgress, readCardLink, readClaim, scanCard, tapInput, useCardLink, useClaim } from "../cards.js";
import { config } from "../config.js";
import { db } from "../db.js";
import { HttpError, validate, siteUrl } from "../http.js";
import { requireUser } from "../sessions.js";

const factoryKey = Buffer.from(config.DEVICE_KEY);
const pickInput = z.object({ eventId: z.number().int().positive().nullable() });

function requireFactoryKey(req, res, next) {
  const key = Buffer.from(req.get("x-factory-key") ?? "");
  if (key.length !== factoryKey.length || !timingSafeEqual(key, factoryKey)) throw new HttpError(401, "Unknown device.");
  next();
}

async function requireBox(req, res, next) {
  const key = req.get("x-box-key");
  req.box = key ? await findBox(key) : null;
  if (!req.box) throw new HttpError(401, "Unknown box.");
  if (req.box.blocked) throw new HttpError(403, "This box has been turned off.");
  boxSeen(req.box);
  next();
}

// Called by the check-in boxes.
export const device = Router();

const registerLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  handler: () => {
    throw new HttpError(429, "Too many new boxes. Try again later.");
  },
});

device.post("/register", registerLimit, requireFactoryKey, async (req, res) => {
  res.status(201).json(await registerBox());
});

device.use(requireBox);

device.get("/state", (req, res) => {
  res.json(boxState(req.box));
});

device.post("/scans", async (req, res) => {
  const { cardId } = validate(tapInput, req.body);
  res.json(await scanCard(cardId, siteUrl(req), req.box.boxid, boxEvent(req.box)));
});

device.get("/claims/:token", async (req, res) => {
  res.json(await claimProgress(req.params.token));
});

device.post("/card-links", async (req, res) => {
  const { cardId } = validate(tapInput, req.body);
  res.json(await cardLink(cardId, siteUrl(req)));
});

device.post("/setups", async (req, res) => {
  const { cardId } = validate(tapInput, req.body);
  res.json(await startSetup(req.box, cardId, siteUrl(req)));
});

device.post("/setups/:token", async (req, res) => {
  const { eventId } = validate(pickInput, req.body);
  res.json(await pickEvent(req.params.token, eventId, { boxid: req.box.boxid }));
});

// Called by the website.
export const setups = Router();
setups.use(requireUser);

setups.get("/:token", async (req, res) => {
  res.json(await setupPage(req.params.token, req.user));
});

setups.post("/:token", async (req, res) => {
  const { eventId } = validate(pickInput, req.body);
  res.json(await pickEvent(req.params.token, eventId, { user: req.user }));
});

export const claims = Router();

claims.get("/:token", async (req, res) => {
  res.json(await readClaim(req.params.token));
});

claims.post("/:token", requireUser, async (req, res) => {
  const claim = await db.$transaction((tx) => useClaim(tx, req.user.id, req.params.token));
  res.json({ claimed: await finishClaim(claim) });
});

export const cardLinks = Router();

cardLinks.get("/:code", async (req, res) => {
  res.json(await readCardLink(req.params.code, req.user));
});

cardLinks.post("/:code", requireUser, async (req, res) => {
  res.json(await useCardLink(req.params.code, req.user.id));
});
