// Google, as far as the server can tell: only the call it makes there is replaced.
const realFetch = globalThis.fetch;
const waiting = new Map();

const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");

globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.hostname === "127.0.0.1") return realFetch(input, init);
  if (url.href !== "https://oauth2.googleapis.com/token") throw new Error(`The tests don't expect a call to ${url}`);
  const body = new URLSearchParams(await new Request(url, { ...init, duplex: "half" }).text());
  const claims = waiting.get(body.get("code"));
  if (!claims) return Response.json({ error: "invalid_grant" }, { status: 400 });
  waiting.delete(body.get("code"));
  return Response.json({ token_type: "Bearer", access_token: "secret-access", refresh_token: "secret-refresh", expires_in: 3600, id_token: `${part({ alg: "RS256", kid: "test" })}.${part(claims)}.c2ln` });
};

const SITE = `http://localhost:${process.env.PORT ?? 3000}`;
let codes = 0;

// What Google says about a person after they've logged in there.
function codeFor(clientId, { id, ...profile }) {
  const now = Math.floor(Date.now() / 1000);
  const code = `code-${++codes}`;
  waiting.set(code, {
    iss: "https://accounts.google.com", aud: clientId, sub: id, iat: now, exp: now + 3600, ...profile,
  });
  return code;
}

const comeBack = (url, code) => {
  const back = new URL(url.searchParams.get("redirect_uri"));
  return `${back.pathname}?${new URLSearchParams({ code, state: url.searchParams.get("state") })}`;
};

// Presses the button, logs in at Google and comes back.
export async function through(person, profile, { path = "/api/auth/sign-in/social", callbackURL = "/", errorCallbackURL = "/login", returningIn = person, origin = SITE } = {}) {
  const { status, data } = await person.post(path, { provider: "google", callbackURL, errorCallbackURL }, { origin });
  if (status !== 200) return { status, data };
  const url = new URL(data.url);
  const { status: after, headers } = await returningIn.get(comeBack(url, codeFor(url.searchParams.get("client_id"), profile)));
  return { status: after, url, location: headers.get("location") };
}
