import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { mails, mailTo } from "./mail.js";
import { browser, signedUp, useServer } from "./helpers.js";

useServer();
beforeEach(() => { mails.length = 0; });

const NAME = `<img src=x>&"Mo`;
const count = (text, part) => text.split(part).length - 1;
const visible = (html) => html.replace(/<(style|title|head)[\s\S]*?<\/\1>/g, "").replace(/<[^>]*>/g, " ").replaceAll("&amp;", "&");
// Only a confirmed address hears that the account moved away from it.
const confirmed = async (person) => {
  await browser().post("/api/auth/confirm", { token: mailTo(person.email).token });
  return person;
};
const linkIn = (text) => text.match(/^https?:\/\/\S+$/m)?.[0];

// Every mail an account can get, and how to make the server send it.
const MAILS = {
  confirm: { send: async () => {}, subject: /confirm your email/i, heading: "Confirm your email", link: /\/confirm-email\?token=/ },
  reset: { send: (person) => browser().post("/api/auth/forgot", { email: person.email }), subject: /new ModTap password/i, heading: "Set a new password", link: /\/reset-password\?token=/ },
  passwordChanged: { send: (person) => person.patch("/api/me", { newPassword: "a brand new one", currentPassword: person.password }), subject: /password was changed/i, heading: "Your password was changed", link: /\/forgot-password$/ },
  emailChanged: { send: async (person) => (await confirmed(person)).patch("/api/me", { email: "new@example.com" }), subject: /email was changed/i, heading: "Your email was changed" },
};

for (const [kind, { send, subject, heading, link }] of Object.entries(MAILS)) {
  test(`the ${kind} mail has a heading, a plain copy, and its link once as a button and once as text`, async () => {
    const person = await signedUp({ firstName: NAME });
    await send(person);
    const mail = mails.findLast((sent) => sent.to === person.email && subject.test(sent.subject));
    assert.ok(mail, "the mail was sent");
    assert.match(mail.html, new RegExp(`<h1[^>]*>${heading}</h1>`));
    assert.ok(mail.text.includes(`Hi ${NAME},`) && mail.text.includes("ModTap"));
    assert.ok(!mail.html.includes("<img src=x>"), "the name is escaped");
    assert.ok(mail.html.includes("Hi &lt;img src=x&gt;&amp;&quot;Mo,"));
    assert.doesNotMatch(mail.html, /<script|<link|@font-face|@import|url\(/i);
    for (const [, src] of mail.html.matchAll(/<img[^>]+src="([^"]+)"/g)) assert.match(src, /\/icon\.png$/);
    const hrefs = [...mail.html.matchAll(/href="([^"]+)"/g)].map((found) => found[1].replaceAll("&amp;", "&"));
    if (!link) return assert.deepEqual(hrefs, []);
    const address = linkIn(mail.text);
    assert.match(address, link);
    assert.equal(count(mail.text, address), 1);
    assert.deepEqual(hrefs, [address], "one button");
    assert.equal(count(visible(mail.html), address), 1, "one copy to read");
  });
}

test("the address in the email-changed mail is escaped too", async () => {
  const person = await signedUp();
  await (await confirmed(person)).patch("/api/me", { email: "o'neil@example.com" });
  assert.ok(mailTo(person.email).html.includes("o&#39;neil@example.com"));
});
