// Cloudflare answers with the website's own files before this runs. Only /api gets here.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const target = new URL(url.pathname + url.search, env.API_ORIGIN);
    try {
      return await fetch(new Request(target, request));
    } catch {
      return Response.json({ message: "The server is starting. Try again in a moment." }, { status: 503 });
    }
  },
};
