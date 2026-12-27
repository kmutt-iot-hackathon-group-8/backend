import { createApp } from "./app.js";
import { config } from "./config.js";
import { db } from "./db.js";
import { closeStreams } from "./live.js";

const server = createApp().listen(config.PORT, (error) => {
  if (error) throw error;
  console.log(`Listening on port ${config.PORT}`);
});

// Longer than the gap between the box's calls, so it can keep one connection open.
server.keepAliveTimeout = 65_000;

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => {
    closeStreams();
    server.close(() => db.$disconnect());
    server.closeIdleConnections();
  });
}
