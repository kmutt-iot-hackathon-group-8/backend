// Resend, as far as the server can tell. Import this before anything that starts the server.
process.env.RESEND_API_KEY = "test-mail-key";
const realFetch = globalThis.fetch;
export const mails = [];
let broken = false;

globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.hostname === "127.0.0.1") return realFetch(input, init);
  if (url.href !== "https://api.resend.com/emails") throw new Error(`The tests don't expect a call to ${url}`);
  if (new Headers(init.headers).get("authorization") !== "Bearer test-mail-key") return Response.json({ message: "no key" }, { status: 401 });
  if (broken) return Response.json({ message: "down" }, { status: 500 });
  const { to, subject, text, html } = JSON.parse(init.body);
  mails.push({ to: [to].flat()[0], subject, text, html });
  return Response.json({ id: "1" });
};

export async function withMailDown(run) {
  broken = true;
  try {
    return await run();
  } finally {
    broken = false;
  }
}

// The newest mail to this address, and the token in its link.
export function mailTo(address) {
  const mail = mails.findLast(({ to }) => to === address);
  return mail && { ...mail, token: mail.text.match(/token=([\w-]+)/)?.[1] };
}
