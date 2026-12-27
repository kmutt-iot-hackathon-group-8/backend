import { toInstant } from "./time.js";

const LONGEST_LINE = 75; // bytes, from RFC 5545

const escape = (text) => text.replace(/[\\;,]/g, "\\$&").replace(/\r?\n/g, "\\n").replace(/\p{Cc}/gu, "");
const stamp = (moment) => moment.toISOString().replace(/[-:]|\.\d+/g, "");

function fold(line) {
  const lines = [];
  let current = "";
  let size = 0;
  for (const letter of line) {
    const bytes = Buffer.byteLength(letter);
    if (size + bytes > LONGEST_LINE) {
      lines.push(current);
      current = " ";
      size = 1;
    }
    current += letter;
    size += bytes;
  }
  return [...lines, current].join("\r\n");
}

export function calendarFile(event, siteUrl) {
  const url = `${siteUrl}/event/${event.id}`;
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//ModTap//Events//EN",
    "BEGIN:VEVENT",
    `UID:event-${event.id}@${new URL(siteUrl).hostname}`,
    `DTSTAMP:${stamp(new Date())}`,
    `DTSTART:${stamp(toInstant(event.startDate, event.startTime))}`,
    `DTEND:${stamp(toInstant(event.endDate, event.endTime))}`,
    `SUMMARY:${escape(event.title)}`,
    ...(event.location ? [`LOCATION:${escape(event.location)}`] : []),
    `DESCRIPTION:${escape([event.description, url].filter(Boolean).join("\n\n"))}`,
    `URL:${url}`,
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ].map(fold).join("\r\n");
}
