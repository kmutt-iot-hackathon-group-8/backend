import assert from "node:assert/strict";
import { test } from "node:test";
import { previewOf, wantsPreview } from "../hosting/worker/preview.js";

const from = (agent) => wantsPreview(new Request("https://x.dev/event/1", { headers: { "user-agent": agent } }));
const event = { id: 5, title: "Robotics night", startDate: "2026-12-27", startTime: "18:00", location: "Room 1201", image: null };

test("chat apps get a preview, and people get the page straight away", () => {
  for (const agent of ["facebookexternalhit/1.1", "Mozilla/5.0 (compatible; Discordbot/2.0)", "WhatsApp/2.23", "facebookexternalhit/1.1;line-poker/1.0"]) assert.ok(from(agent), agent);
  assert.ok(!from("Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) Safari/605.1.15"));
});

test("a shared event shows its name, day, time and place, with its own picture when it has one", () => {
  const plain = previewOf(event, "https://x.dev");
  assert.equal(plain["og:title"], "Robotics night");
  assert.equal(plain["og:description"], "Sun, Dec 27, 2026, 18:00, Room 1201");
  assert.ok(!("og:image" in plain));
  assert.equal(previewOf({ ...event, image: "/api/images/5?v=2" }, "https://x.dev")["og:image"], "https://x.dev/api/images/5?v=2");
});
