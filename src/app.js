import path from "node:path";
import express from "express";
import helmet from "helmet";
import { config } from "./config.js";
import { db } from "./db.js";
import { errorHandler } from "./http.js";
import { sendPicture } from "./images.js";
import { openStream } from "./live.js";
import { accounts, googleLogin } from "./routes/accounts.js";
import { cardLinks, claims, device, setups } from "./routes/box.js";
import { events } from "./routes/events.js";
import { loadUser } from "./sessions.js";

export function createApp() {
  const app = express();
  app.set("trust proxy", config.TRUST_PROXY);
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          // Reading codes with the camera runs WebAssembly.
          "script-src": ["'self'", "'wasm-unsafe-eval'"],
          "img-src": ["'self'", "data:", "blob:", "https:"],
          // The local setup has no https, so browsers mustn't be told to switch to it.
          "upgrade-insecure-requests": null,
        },
      },
    }),
  );

  const api = express.Router();
  // Before the body is read, because Better Auth reads it itself.
  api.use("/auth", googleLogin);
  api.use(express.json({ limit: "100kb" }));
  api.get("/health", async (req, res) => {
    await db.$queryRaw`SELECT 1`;
    res.json({ ok: true });
  });
  api.use("/device", device);
  api.get("/images/:id", sendPicture);
  api.use(loadUser);
  api.get("/live", openStream);
  api.use("/events", events);
  api.use("/setups", setups);
  api.use("/claims", claims);
  api.use("/card-links", cardLinks);
  api.use(accounts);
  api.use((req, res) => res.status(404).json({ message: "Not found" }));
  app.use("/api", api);

  if (config.WEB_DIST) {
    const dist = path.resolve(config.WEB_DIST);
    app.use("/assets", express.static(path.join(dist, "assets"), { immutable: true, maxAge: "1y", fallthrough: false }));
    app.use(express.static(dist));
    app.get("/{*path}", (req, res) => res.sendFile(path.join(dist, "index.html")));
  }

  app.use(errorHandler);
  return app;
}
