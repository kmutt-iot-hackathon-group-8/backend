// Says whether RESEND_API_KEY works. An empty mail is refused, but only after the key was accepted.
// With --send, a real test mail goes from MAIL_FROM to ALERT_EMAIL.
const real = process.argv.includes("--send");
const mail = { from: process.env.MAIL_FROM || "ModTap <noreply@oakar.dev>", to: [process.env.ALERT_EMAIL], subject: "ModTap test email", text: "ModTap can send email.\n" };
if (real && !process.env.ALERT_EMAIL) throw new Error("Set ALERT_EMAIL to send a test mail");
const { status } = await fetch("https://api.resend.com/emails", {
  method: "POST",
  headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
  body: JSON.stringify(real ? mail : {}),
});
const works = real ? status === 200 : status === 400 || status === 422;
console.log(works ? "pass" : `fail (${status})`);
process.exitCode = works ? 0 : 1;
