import { previewOf, wantsPreview, withPreview } from "./preview.js";

async function eventPage(request, url, env) {
  const page = await env.ASSETS.fetch(request);
  const id = url.pathname.match(/^\/event\/(\d+)$/)?.[1];
  if (!id || !wantsPreview(request)) return page;
  try {
    const answer = await fetch(new URL(`/api/events/${id}`, env.API_ORIGIN));
    return answer.ok ? withPreview(page, previewOf((await answer.json()).event, url.origin)) : page;
  } catch {
    return page;
  }
}

// Cloudflare answers with the website's own files before this runs. Only /api and event pages get here.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return eventPage(request, url, env);
    const target = new URL(url.pathname + url.search, env.API_ORIGIN);
    try {
      return await fetch(new Request(target, request));
    } catch {
      return Response.json({ message: "The server is starting. Try again in a moment." }, { status: 503 });
    }
  },
};
