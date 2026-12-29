// Made-up events, their pictures and people, so the site can be shown looking used. Everyone here has an example.com
// address and no password, card or Google login, so nobody can be them.
import { randomUUID } from "node:crypto";
import { drawing } from "./demo-art.js";

const PEOPLE = [
  "Arun", "Benja", "Chai", "Dao", "Ekkasit", "Fah", "Game", "Hana", "Isra", "Jin", "Kanya", "Lek",
  "Mint", "Nok", "Ohm", "Ploy", "Rin", "Som", "Tawan", "Una", "Vee", "Wan", "Yada", "Zen",
];
const addressOf = (name) => `demo.${name.toLowerCase()}@example.com`;
const EMAILS = PEOPLE.map(addressOf);
const NOTE = "A made-up event that shows how ModTap works.";

// from and to are days from today. came is how many of the people signed up have checked in.
const EVENTS = [
  { title: "Robot line-follower night", art: "robot", location: "Paper Lantern Hall, room 2", from: -13, to: -13, time: ["17:00", "20:00"], going: 18, came: 15, about: "Bring a robot or borrow one and race it round the tape track." },
  { title: "Sunday sketch walk", art: "sketch", location: "Blue Kettle Garden", from: -6, to: -6, time: ["09:00", "11:30"], going: 11, came: 9, about: "A slow walk with stops to draw whatever's there. Pencils provided." },
  { title: "Open build week", art: "tools", location: "The Tin Roof Workshop", from: -1, to: 1, time: ["10:00", "18:00"], going: 16, came: 10, about: "Three days of soldering, printing and fixing things. Drop in when you like." },
  { title: "Board game evening", art: "dice", location: "Mango Seed Cafe", from: 2, to: 2, time: ["18:00", "22:00"], going: 9, came: 0, places: 12, about: "Short games for people who've never played them." },
  { title: "First steps with sensors", art: "sensor", location: "Paper Lantern Hall, room 5", from: 5, to: 5, time: ["13:00", "16:00"], going: 20, came: 0, places: 24, about: "Wire up a sensor and read it on a screen. No experience needed." },
  { title: "Rooftop film night", art: "film", location: "Ninth Floor Terrace", from: 9, to: 9, time: ["19:00", "21:30"], going: 14, came: 0, about: "Short films picked by the people who come." },
  { title: "Charity fun run", art: "run", location: "Old Canal Path", from: 16, to: 16, time: ["06:00", "09:00"], going: 22, came: 0, about: "Five kilometres at any pace, then breakfast." },
];

const HOST = PEOPLE[0];
// Starts every demo title, so a visitor can tell these events from real ones.
const LABEL = "Demo: ";

// The date where the events are, this many days from today, as the database keeps dates.
function dayFromToday(days) {
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: process.env.EVENT_TIMEZONE || "Asia/Bangkok" }).format(new Date());
  return new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000);
}
const timeOf = (text) => new Date(`1970-01-01T${text}:00Z`);

// Only accounts this script could have made: one of its addresses and no way to log in.
const ours = { email: { in: EMAILS }, userpassword: null, logins: { none: {} } };

// Gives a picture to each demo event that has none.
async function addPictures(db) {
  const bare = await db.event.findMany({ where: { users: ours, eventimg: null }, select: { eventid: true, eventtitle: true } });
  for (const { eventid, eventtitle } of bare) {
    const art = EVENTS.find((event) => LABEL + event.title === eventtitle)?.art;
    if (!art) continue;
    const picture = { id: randomUUID(), type: "image/webp", bytes: await drawing(art) };
    await db.$transaction([
      db.eventPicture.upsert({ where: { eventid }, create: { eventid, ...picture }, update: picture }),
      db.event.update({ where: { eventid }, data: { eventimg: `/api/images/${picture.id}`, imageRatio: 16 / 9 } }),
    ]);
  }
}

// Demo events that were added without the label get it.
async function addLabels(db) {
  for (const { title } of EVENTS) await db.event.updateMany({ where: { users: ours, eventtitle: title }, data: { eventtitle: LABEL + title } });
}

// Draws the pictures again, at new addresses so browsers don't keep the old ones.
export async function redrawDemo(db) {
  await db.event.updateMany({ where: { users: ours }, data: { eventimg: null, imageRatio: null } });
  await addPictures(db);
  return { pictures: await db.eventPicture.count({ where: { event: { users: ours } } }) };
}

export async function addDemo(db) {
  const added = await addRows(db);
  await addLabels(db);
  await addPictures(db);
  return added;
}

async function addRows(db) {
  return db.$transaction(async (tx) => {
    const taken = await tx.user.findMany({ where: { email: { in: EMAILS } }, select: { email: true, userpassword: true, _count: { select: { logins: true } } } });
    const real = taken.filter((user) => user.userpassword !== null || user._count.logins > 0);
    if (real.length) throw new Error(`Someone signed up with ${real.map((user) => user.email).join(", ")}, so nothing was added`);
    if (taken.length) return { people: 0, events: 0, attendees: 0 };

    const ids = [];
    for (const name of PEOPLE) ids.push((await tx.user.create({ data: { fname: name, lname: "Demo", email: addressOf(name) } })).id);
    let attendees = 0;
    for (const [index, { title, location, from, to, time, going, came, places, about }] of EVENTS.entries()) {
      const { eventid } = await tx.event.create({
        data: {
          eventowner: ids[0], eventtitle: LABEL + title, eventlocation: location, eventdetail: `${about}\n\n${NOTE}`, contact: addressOf(HOST), places,
          eventstartdate: dayFromToday(from), eventenddate: dayFromToday(to), eventstarttime: timeOf(time[0]), eventendtime: timeOf(time[1]),
          regisstart: dayFromToday(from - 21), regisend: dayFromToday(to),
        },
      });
      // A different slice of people for each event.
      const signedUp = Array.from({ length: going }, (_, i) => ids[1 + ((index * 5 + i) % (ids.length - 1))]);
      await tx.attendee.createMany({
        data: signedUp.map((uid, i) => ({
          eventid, uid,
          status: i < came ? "present" : to < 0 ? "absent" : "registered",
          checkedInAt: i < came ? new Date(dayFromToday(from).getTime() + timeOf(time[0]).getTime() - 7 * 3_600_000 + i * 90_000) : null,
        })),
      });
      attendees += going;
    }
    return { people: ids.length, events: EVENTS.length, attendees };
  }, { timeout: 60_000 });
}

export async function removeDemo(db) {
  const where = { users: ours };
  const events = await db.event.count({ where });
  const attendees = await db.attendee.count({ where: { event: where } });
  // Their events and places in events go with them.
  const { count } = await db.user.deleteMany({ where: ours });
  return { people: count, events, attendees };
}
