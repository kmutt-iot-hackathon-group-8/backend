// One look for every mail to an account, in the website's colours. Mail apps drop stylesheets and remote fonts,
// so the styles sit on the elements. The stylesheet only adds the dark colours, for the apps that read it.

const FONT = "Anuphan, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const escape = (value) => String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

const DARK = `@media (prefers-color-scheme: dark) {
  .page { background: #241517 !important; }
  .card { background: #322022 !important; border-color: #57393b !important; }
  .ink { color: #fff1e3 !important; }
  .soft { color: #d9bcb9 !important; }
  .link { color: #a9e2d4 !important; }
}`;

const paragraph = (text, tone = "ink", size = 16) => `<p class="${tone}" style="margin:0 0 16px;font:${size}px/1.55 ${FONT};color:${tone === "ink" ? "#4a272b" : "#79504f"}">${escape(text)}</p>`;

export function renderMail({ site, name, heading, line, button, after }) {
  const text = [`Hi ${name},`, line, button && `${button.label}:\n${button.url}`, after, "ModTap"].filter(Boolean).join("\n\n") + "\n";
  const mod = site ? `<td style="padding-right:12px"><img src="${escape(site)}/icon.png" width="44" height="44" alt="" style="display:block;border:0;border-radius:22px"></td>` : "";
  const action = button
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 24px"><tr><td style="background:#1f6b70;border-radius:999px">
<a href="${escape(button.url)}" style="display:inline-block;padding:14px 28px;font:600 16px/1.2 ${FONT};color:#ffffff;text-decoration:none">${escape(button.label)}</a></td></tr></table>`
    : "";
  const fallback = button
    ? `<p class="soft" style="margin:24px 0 0;font:13px/1.5 ${FONT};color:#79504f">If the button doesn't work, paste this into your browser:<br><span class="link" style="color:#1f6b70;word-break:break-all">${escape(button.url)}</span></p>`
    : "";
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${escape(heading)}</title><style>${DARK}</style></head>
<body class="page" style="margin:0;padding:0;background:#fff1e3">
<table role="presentation" class="page" width="100%" cellpadding="0" cellspacing="0" style="background:#fff1e3"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" class="card" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#fffaf5;border:1px solid #f1d8cd;border-radius:20px;border-collapse:separate;overflow:hidden">
<tr><td style="background:#f7ab9f;padding:16px 24px"><table role="presentation" cellpadding="0" cellspacing="0"><tr>${mod}<td style="font:600 22px/1.2 Mitr, ${FONT};color:#4a272b">ModTap</td></tr></table></td></tr>
<tr><td style="padding:28px 24px">
<h1 class="ink" style="margin:0 0 16px;font:600 24px/1.3 Mitr, ${FONT};color:#4a272b">${escape(heading)}</h1>
${paragraph(`Hi ${name},`)}${paragraph(line)}${action}${after ? paragraph(after, "soft", 14) : ""}${fallback}
</td></tr></table>
</td></tr></table>
</body></html>`;
  return { text, html };
}
