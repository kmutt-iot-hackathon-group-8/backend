// Says whether RESEND_API_KEY works. An empty mail is refused, but only after the key was accepted.
const { status } = await fetch("https://api.resend.com/emails", {
  method: "POST",
  headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
  body: "{}",
});
const works = status === 400 || status === 422;
console.log(works ? "pass" : `fail (${status})`);
process.exitCode = works ? 0 : 1;
