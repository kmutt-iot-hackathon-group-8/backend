// Fills an empty database with sample data. Pass --reset to clear it first.
import bcrypt from "bcrypt";
import { db } from "../src/db.js";
import { toRow } from "../src/events.js";

const PASSWORD = "password123";
const day = (offset) => new Date(Date.now() + offset * 86_400_000).toLocaleDateString("sv-SE", { timeZone: "Asia/Bangkok" });

if (process.argv.includes("--reset")) {
  await db.$executeRaw`TRUNCATE users, cards, events, attendees, history, sessions, card_claims, boxes, box_setups RESTART IDENTITY CASCADE`;
} else if ((await db.user.count()) > 0) {
  console.error("The database already has people in it. Use --reset to delete everything and start again.");
  process.exit(1);
}

const userpassword = await bcrypt.hash(PASSWORD, 10);
const [owner, john, jane, alice] = await Promise.all(
  [
    ["Event", "Owner", "event.owner@example.com"],
    ["John", "Doe", "john.doe@example.com"],
    ["Jane", "Smith", "jane.smith@example.com"],
    ["Alice", "Johnson", "alice.johnson@example.com"],
  ].map(([fname, lname, email]) => db.user.create({ data: { fname, lname, email, userpassword } })),
);

const event = (details, attendees = []) =>
  db.event.create({
    data: {
      ...toRow({ contact: "events@example.com", ...details }),
      eventimg: details.image,
      eventowner: owner.id,
      attendees: { create: attendees.map(([user, status]) => ({ uid: user.id, status })) },
    },
  });

await event(
  {
    title: "Tech Conference",
    description: "Two days of talks and workshops on what's new in technology.",
    location: "Convention Center",
    image: "https://picsum.photos/id/1048/1200/800",
    startDate: day(0), endDate: day(1), startTime: "09:00", endTime: "17:00",
    registrationOpens: day(-14), registrationCloses: day(1),
  },
  [[john, "registered"], [jane, "present"]],
);
await event(
  {
    title: "Art Exhibition",
    description: "Paintings, prints and sculpture by local artists.",
    location: "Art Gallery, Downtown",
    image: "https://picsum.photos/id/1015/1200/800",
    startDate: day(12), endDate: day(13), startTime: "10:00", endTime: "18:00",
    registrationOpens: day(-3), registrationCloses: day(10),
  },
  [[alice, "registered"]],
);
await event({
  title: "Robotics Night",
  description: "Bring your robot, or come to watch.",
  location: "Room 1201",
  image: "https://picsum.photos/id/1/1200/800",
  startDate: day(-20), endDate: day(-20), startTime: "18:00", endTime: "21:00",
  registrationOpens: day(-40), registrationCloses: day(-21),
}, [[john, "present"], [alice, "absent"]]);

console.log(`Sample data is in. Log in with event.owner@example.com / ${PASSWORD}`);
await db.$disconnect();
