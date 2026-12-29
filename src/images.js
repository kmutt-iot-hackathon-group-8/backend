import { randomUUID } from "node:crypto";
import { imageSize } from "image-size";
import sharp from "sharp";
import { z } from "zod";
import { db } from "./db.js";
import { HttpError } from "./http.js";

const notPicture = () => new HttpError(400, "Use a JPG, PNG or WebP picture.", { image: "Use a JPG, PNG or WebP picture." });

// Looks at the first bytes, because the type a browser sends can be anything.
function typeOf(bytes) {
  if (bytes.subarray(0, 4).toString("hex") === "89504e47") return "image/png";
  if (bytes.subarray(0, 3).toString("hex") === "ffd8ff") return "image/jpeg";
  if (bytes.subarray(0, 4).toString() === "RIFF" && bytes.subarray(8, 12).toString() === "WEBP") return "image/webp";
  throw notPicture();
}

// Phones save upright photos lying down, with a note to turn them. Notes 5 to 8 swap the sides.
function ratioOf(bytes) {
  try {
    const { width, height, orientation = 1 } = imageSize(bytes);
    const ratio = orientation >= 5 ? height / width : width / height;
    if (ratio > 0 && Number.isFinite(ratio)) return ratio;
  } catch {
    // The file is broken, so it's refused below.
  }
  throw notPicture();
}

// A new picture gets a new address, so browsers can keep the old one forever.
export async function savePicture(eventid, body) {
  const bytes = Buffer.isBuffer(body) ? body : Buffer.alloc(0);
  const picture = { id: randomUUID(), type: typeOf(bytes), bytes };
  const imageRatio = ratioOf(bytes);
  await db.eventPicture.upsert({ where: { eventid }, create: { eventid, ...picture }, update: picture });
  return { eventimg: `/api/images/${picture.id}`, imageRatio };
}

// The widths the website asks for. Any other width gets the picture as it was uploaded.
const WIDTHS = new Set(["96", "360", "800", "1200"]);
const KEEP_BYTES = 20 * 1024 * 1024;
const made = new Map();
const making = new Map();
let kept = 0;

// One at a time is enough for this server, and keeps a burst of requests from filling its memory.
sharp.concurrency(1);

// TODO(techdebt): Smaller pictures are made while someone waits
async function smaller({ id, bytes }, width) {
  const key = `${id}:${width}`;
  if (made.has(key)) return made.get(key);
  // Visitors arriving together wait for one copy instead of each making their own.
  if (!making.has(key)) {
    const job = sharp(bytes, { limitInputPixels: 40_000_000 }).rotate().resize({ width, withoutEnlargement: true }).webp({ quality: 78 }).toBuffer();
    making.set(key, job.finally(() => making.delete(key)));
  }
  const copy = await making.get(key);
  if (!made.has(key)) kept += copy.length;
  made.set(key, copy);
  for (const [oldest, buffer] of made) {
    if (kept <= KEEP_BYTES) break;
    made.delete(oldest);
    kept -= buffer.length;
  }
  return copy;
}

export async function sendPicture(req, res) {
  const { success, data: id } = z.uuid().safeParse(req.params.id);
  const picture = success && (await db.eventPicture.findUnique({ where: { id } }));
  if (!picture) throw new HttpError(404, "Not found");
  const copy = WIDTHS.has(req.query.w) && (await smaller(picture, Number(req.query.w)).catch((error) => console.error("[picture]", id, error.message)));
  res.set({ "Content-Type": copy ? "image/webp" : picture.type, "Cache-Control": "public, max-age=31536000, immutable" });
  res.end(copy || picture.bytes);
}
