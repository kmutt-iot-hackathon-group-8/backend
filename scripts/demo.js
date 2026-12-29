// Adds the made-up demo events, or takes them away again:
//   node --env-file=.env.production scripts/demo.js add
//   node --env-file=.env.production scripts/demo.js remove
import { PrismaClient } from "@prisma/client";
import { addDemo, removeDemo } from "./demo-data.js";

const action = { add: addDemo, remove: removeDemo }[process.argv[2]];
if (!action) {
  console.error("Say add or remove");
  process.exit(1);
}
const db = new PrismaClient();
try {
  const { people, events, attendees } = await action(db);
  console.log(`${process.argv[2]}: ${events} events, ${people} people, ${attendees} sign-ups`);
} finally {
  await db.$disconnect();
}
