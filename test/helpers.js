import { connect } from "node:net";
import { after, before, beforeEach } from "node:test";
import { createApp } from "../src/app.js";
import { forgetBoxes } from "../src/boxes.js";
import { db } from "../src/db.js";

export const DEVICE_KEY = "test-device-key";

if (!/_test(\?|$)/.test(process.env.DATABASE_URL ?? "")) {
  throw new Error("Tests wipe the database, so DATABASE_URL must point at one whose name ends in _test");
}

let server;
let baseUrl;

export function useServer() {
  before(async () => {
    server = createApp().listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });
  beforeEach(async () => {
    await db.$executeRaw`TRUNCATE users, cards, events, attendees, history, sessions, logins, mail_links, card_claims, card_links, boxes, box_setups RESTART IDENTITY CASCADE`;
    forgetBoxes();
  });
  after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await db.$disconnect();
  });
}

// A page that opens the live stream and is gone before the server knows who it is.
export function leaveAtOnce(person) {
  const { hostname, port } = new URL(baseUrl);
  return new Promise((resolve) => {
    const socket = connect(port, hostname, () => {
      socket.write(`GET /api/live HTTP/1.1\r\nHost: x\r\nCookie: ${person.cookie()}\r\n\r\n`, () => socket.destroy());
    });
    socket.on("close", resolve);
  });
}

// A browser: keeps its own cookie between calls.
export function browser() {
  const jar = new Map();
  const cookies = () => [...jar].map((pair) => pair.join("=")).join("; ");
  async function send(method, path, body, headers = {}) {
    const cookie = cookies();
    const isBytes = body instanceof Uint8Array;
    const response = await fetch(baseUrl + path, {
      method,
      redirect: "manual",
      headers: {
        ...(cookie && { cookie }),
        ...(body !== undefined && !isBytes && { "content-type": "application/json" }),
        ...headers,
      },
      body: body === undefined || isBytes ? body : JSON.stringify(body),
    });
    for (const set of response.headers.getSetCookie()) {
      const [name, value] = set.split(";")[0].split(/=(.*)/s);
      if (/max-age=0|expires=thu, 01 jan 1970/i.test(set)) jar.delete(name);
      else jar.set(name, value);
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    const text = bytes.toString();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
    return { status: response.status, data, bytes, headers: response.headers };
  }
  return {
    cookie: cookies,
    get: (path, headers) => send("GET", path, undefined, headers),
    post: (path, body = {}, headers) => send("POST", path, body, headers),
    put: (path, body, headers) => send("PUT", path, body, headers),
    patch: (path, body) => send("PATCH", path, body),
    delete: (path) => send("DELETE", path),
    listen(type) {
      const abort = new AbortController();
      let ready;
      const isReady = new Promise((resolve) => (ready = resolve));
      const message = (async () => {
        const response = await fetch(`${baseUrl}/api/live`, { headers: { cookie: cookies() }, signal: abort.signal });
        let text = "";
        for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
          text += chunk;
          ready();
          const match = text.match(new RegExp(`event: ${type}\\ndata: (.*)\\n`));
          if (match) {
            abort.abort();
            return JSON.parse(match[1]);
          }
        }
        throw new Error("stream ended");
      })();
      return { ready: isReady, message };
    },
  };
}

export async function share(owner, box) {
  const { status } = await owner.patch(`/api/me/boxes/${box.id}`, { shared: true });
  if (status !== 200) throw new Error("share failed");
}

let people = 0;
export async function signedUp(overrides = {}) {
  const person = browser();
  const details = {
    firstName: "Mali",
    lastName: "Test",
    email: `person${++people}@example.com`,
    password: "correct horse",
    ...overrides,
  };
  const { status, data } = await person.post("/api/auth/signup", details);
  if (status !== 201) throw new Error(`signup failed: ${JSON.stringify(data)}`);
  return Object.assign(person, { ...details, id: data.user.id });
}

// A check-in box fresh from the factory: it gets its own key on first contact.
export async function newBox() {
  const device = browser();
  const { status, data } = await device.post("/api/device/register", {}, { "x-factory-key": DEVICE_KEY });
  if (status !== 201) throw new Error(`register failed: ${JSON.stringify(data)}`);
  const key = { "x-box-key": data.key };
  return {
    id: data.id,
    name: data.name,
    key: data.key,
    state: () => device.get("/api/device/state", key),
    scan: (cardId) => device.post("/api/device/scans", { cardId }, key),
    claim: (token) => device.get(`/api/device/claims/${token}`, key),
    cardLink: (cardId) => device.post("/api/device/card-links", { cardId }, key),
    setup: (cardId) => device.post("/api/device/setups", { cardId }, key),
    pick: (token, eventId) => device.post(`/api/device/setups/${token}`, { eventId }, key),
  };
}

// The way in for someone without a card: the code on the box opens a page on their phone.
export async function boxAt(owner, event) {
  const box = await newBox();
  const { data } = await box.setup();
  const { status, data: answer } = await owner.post(`/api/setups/${data.token}`, { eventId: event.id });
  if (status !== 200) throw new Error(`setup failed: ${JSON.stringify(answer)}`);
  return box;
}

export function day(offset) {
  return new Date(Date.now() + offset * 86_400_000).toLocaleDateString("sv-SE", { timeZone: "Asia/Bangkok" });
}

export function eventDetails(overrides = {}) {
  return {
    title: "Robotics night",
    description: "Bring your robot",
    location: "Room 1201",
    contact: "robots@example.com",
    startDate: day(1),
    endDate: day(1),
    startTime: "18:00",
    endTime: "21:00",
    registrationOpens: day(-2),
    registrationCloses: day(1),
    ...overrides,
  };
}

export async function createdEvent(owner, overrides) {
  const { status, data } = await owner.post("/api/events", eventDetails(overrides));
  if (status !== 201) throw new Error(`create event failed: ${JSON.stringify(data)}`);
  return data.event;
}
