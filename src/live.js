// Pushes small notices to open pages over server-sent events. A page that hears one fetches what changed.
// TODO(techdebt): Live updates and limits live in one server's memory
const streams = new Map();

export function openStream(req, res) {
  // The page can be gone by now, and then nothing would ever tell us to stop.
  if (res.destroyed) return;
  res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache", "X-Accel-Buffering": "no" });
  res.write("retry: 2000\n\n");
  const heartbeat = setInterval(() => res.write(": still here\n\n"), 25_000);
  streams.set(res, req.user?.id);
  res.on("close", () => {
    clearInterval(heartbeat);
    streams.delete(res);
  });
}

function send(type, data, wants) {
  const message = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const [res, uid] of streams) if (wants(uid)) res.write(message);
}

export const notify = (uid, type, data) => send(type, data, (listener) => listener === uid);
export const notifyMembers = (type, data) => send(type, data, (listener) => listener !== undefined);
export const notifyEveryone = (type, data) => send(type, data, () => true);

export function closeStreams() {
  for (const res of streams.keys()) res.end();
}
