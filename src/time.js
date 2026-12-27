import { config } from "./config.js";

// Events keep the date and time as written on the poster, so "now" is turned
// into that same form and compared as text.
const clock = new Intl.DateTimeFormat("sv-SE", {
  timeZone: config.EVENT_TIMEZONE,
  dateStyle: "short",
  timeStyle: "short",
});

export function now(minutesAhead = 0) {
  const [date, time] = clock.format(new Date(Date.now() + minutesAhead * 60_000)).split(" ");
  return { date, time, stamp: `${date} ${time}` };
}

export const toDate = (text) => new Date(`${text}T00:00:00Z`);
export const toTime = (text) => new Date(`1970-01-01T${text}:00Z`);
export const dateText = (value) => value.toISOString().slice(0, 10);
export const timeText = (value) => value.toISOString().slice(11, 16);
