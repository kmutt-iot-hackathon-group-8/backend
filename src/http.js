import { z } from "zod";
import { config } from "./config.js";
import { alertOwner } from "./alerts.js";

// Without a fixed address (on the laptop), boxes and phones use the same one, so it works in links and QR codes too.
export const siteUrl = (req) => config.PUBLIC_URL ?? `${req.protocol}://${req.get("host")}`;

export class HttpError extends Error {
  constructor(status, message, fields) {
    super(message);
    this.status = status;
    this.fields = fields;
  }
}

export function validate(schema, input) {
  const result = schema.safeParse(input ?? {});
  if (result.success) return result.data;
  const fields = Object.fromEntries(
    Object.entries(z.flattenError(result.error).fieldErrors).map(([name, messages]) => [name, messages[0]]),
  );
  throw new HttpError(400, "Please check the highlighted fields.", fields);
}

export function idParam(value, message = "Not found") {
  const id = Number(value);
  if (!Number.isInteger(id) || id < 1 || id > 2_147_483_647) throw new HttpError(404, message);
  return id;
}

export function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);
  if (error instanceof HttpError) {
    return res.status(error.status).json({ message: error.message, fields: error.fields });
  }
  if (error.type === "entity.too.large") {
    return res.status(413).json({ message: "That file is too big. The limit is 5 MB." });
  }
  if (error.status >= 400 && error.status < 500) {
    return res.status(error.status).json({ message: "The request couldn't be read." });
  }
  console.error(`${req.method} ${req.path}`, error);
  alertOwner(req, error);
  res.status(500).json({ message: "Something went wrong on our side. Please try again." });
}
