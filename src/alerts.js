import { config } from "./config.js";
import { hasMail, send } from "./mail.js";

// One email, then quiet for a while: a broken database would otherwise send one for every visit.
const QUIET_MS = 10 * 60_000;
let quietUntil = 0;

// Says where the server failed. Never the address asked for or the error's words, which can name people.
export function alertOwner(req, error) {
  if (!config.ALERT_EMAIL || !hasMail || Date.now() < quietUntil) return;
  quietUntil = Date.now() + QUIET_MS;
  const where = `${req.method} ${req.baseUrl ?? ""}${req.route?.path ?? ""}`;
  send(config.ALERT_EMAIL, "ModTap: a request failed", `${where}\n${error.name}${error.code ? ` ${error.code}` : ""}\n\nThe full error is in the server's log in Google Cloud (Cloud Run, modtap, Logs). More failures in the next ten minutes are only logged.\n`)
    .catch((failure) => console.error("An alert wasn't sent:", failure.message));
}
