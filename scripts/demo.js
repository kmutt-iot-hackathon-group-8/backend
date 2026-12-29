// Adds the made-up demo events, draws their pictures again, or takes them away:
//   node --env-file=.env.production scripts/demo.js add
//   node --env-file=.env.production scripts/demo.js redraw
//   node --env-file=.env.production scripts/demo.js remove
import { PrismaClient } from "@prisma/client";
import { addDemo, redrawDemo, removeDemo } from "./demo-data.js";

const action = { add: addDemo, redraw: redrawDemo, remove: removeDemo }[process.argv[2]];
if (!action) {
  console.error("Say add, redraw or remove");
  process.exit(1);
}
const db = new PrismaClient();
try {
  const done = await action(db);
  console.log(`${process.argv[2]}: ${Object.entries(done).map(([what, count]) => `${count} ${what}`).join(", ")}`);
} finally {
  await db.$disconnect();
}
