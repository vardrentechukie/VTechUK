import { brand } from "../config/brand.ts";

/**
 * Every email Vardren sends. One letter, one design: who it is from, what happened, one thing to do, and why it came.
 * This is what waits in the outbox, so it is plain data. The layout is added at the moment of sending.
 */
export type Letter = {
  subject: string;
  /** Paragraphs, separated by a blank line. */
  text: string;
  link: string;
  /** What sort of email this is, shown opposite the logo. */
  kind?: string;
  /** Larger title. The subject is used if there is none. */
  heading?: string;
  /** Who it is to, for the greeting. */
  name?: string;
  facts?: [label: string, value: string][];
  code?: string;
  /** What the button says. */
  action?: string;
  /** What to do if it was not them. */
  warning?: string;
  /** Urgent work. Marked in red as well as in words. */
  urgent?: boolean;
  /** Someone outside the organisation, with no account. */
  guest?: boolean;
};

const escapes: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const e = (s: string) => s.replace(/[&<>"']/g, (c) => escapes[c]);
const webAddress = (s: string) => (/^https?:\/\/[^\s"'<>]+$/.test(s) ? s : "");
const never = "Vardren will never ask you for your password, an authenticator code or a recovery code, by email or by phone.";

/** `home` is where the logo is served from. `organisation` is the recipient's company, or the one sharing something with a guest. */
export function renderLetter(l: Letter, { home, organisation }: { home: string; organisation?: string | null }): { subject: string; text: string; html: string } {
  const subject = l.subject.replace(/[\r\n]+/g, " ").trim(), heading = l.heading ?? subject, link = webAddress(l.link), action = l.action ?? "Open Vardren", logo = webAddress(home);
  const paragraphs = l.text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean), greeting = l.name ? `Hello ${l.name},` : "";
  const why = l.guest ? `This was sent by Vardren for ${organisation ?? "a security company"}. You do not need a Vardren account.`
    : organisation ? `You received this because you have a Vardren account with ${organisation}.` : "You received this because you have a Vardren account.";
  const footer = [why, "Please do not reply. This mailbox is not monitored."];

  const text = [heading, greeting, ...paragraphs, l.code ? `Your code: ${l.code}` : "", l.facts?.map(([k, v]) => `${k}: ${v}`).join("\n") ?? "", link ? `${action}:\n${link}` : "", l.warning ?? "", `--\n${[...footer, never, `${brand.company}, ${brand.domain}`].join("\n")}`].filter(Boolean).join("\n\n") + "\n";

  // Email programs ignore most modern CSS, so this is tables with the style on each part. The head only adds what phones understand.
  const font = "font-family:Inter,'Segoe UI',Helvetica,Arial,sans-serif;", body = `${font}font-size:16px;line-height:25px;color:#2b2c33;`, small = `${font}font-size:13px;line-height:20px;color:#5f5f5f;`;
  const row = (html: string, top: number) => `<tr><td class="side" style="padding:${top}px 44px 0;">${html}</td></tr>`;
  const p = (s: string) => `<p style="margin:0 0 16px;${body}">${e(s)}</p>`;
  const facts = l.facts?.length ? row(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid #e4e4e4;">${l.facts.map(([k, v]) => `<tr><td width="38%" valign="top" style="padding:12px 12px 12px 0;border-bottom:1px solid #e4e4e4;${small}font-size:14px;">${e(k)}</td><td valign="top" style="padding:12px 0;border-bottom:1px solid #e4e4e4;${small}font-size:14px;color:#000000;font-weight:600;word-break:break-word;">${e(v)}</td></tr>`).join("")}</table>`, 8) : "";
  const code = l.code ? row(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" bgcolor="${brand.colours.yellow}" style="background:${brand.colours.yellow};border-radius:12px;padding:22px 12px;${font}font-size:34px;line-height:40px;font-weight:700;letter-spacing:8px;color:#000000;">${e(l.code)}</td></tr></table>`, 8) : "";
  const button = link ? row(`<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="#000000" style="background:#000000;border-radius:99px;"><a href="${e(link)}" style="display:inline-block;padding:14px 28px;${font}font-size:16px;line-height:20px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:99px;">${e(action)}</a></td></tr></table>
<p style="margin:18px 0 0;${small}">If the button does not work, copy this address into your browser:<br><a href="${e(link)}" style="color:#5f5f5f;word-break:break-all;">${e(link)}</a></p>`, l.facts?.length || l.code ? 28 : 12) : "";
  const warning = l.warning ? row(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="#f4f4f7" style="background:#f4f4f7;border-radius:12px;padding:16px 18px;${small}font-size:14px;line-height:21px;color:#2b2c33;">${e(l.warning)}</td></tr></table>`, 28) : "";
  const kind = l.kind ?? (l.urgent ? "Urgent alert" : "");
  const html = `<!DOCTYPE html>
<html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light only"><title>${e(subject)}</title>
<style>:root{color-scheme:light only}@media (max-width:620px){.side{padding-left:24px!important;padding-right:24px!important}.page{padding:0!important}.sheet{border-radius:0!important;border-left:0!important;border-right:0!important}.title{font-size:24px!important;line-height:30px!important}}</style></head>
<body style="margin:0;padding:0;background:#eeeef2;">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${e(paragraphs[0] ?? "")}${"&#847;&zwnj;&nbsp;".repeat(40)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#eeeef2" style="background:#eeeef2;"><tr><td class="page" align="center" style="padding:36px 12px;">
<table role="presentation" class="sheet" width="600" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="width:100%;max-width:600px;background:#ffffff;border:1px solid #e4e4e4;border-radius:16px;">
<tr><td class="side" style="padding:30px 44px 26px;border-bottom:1px solid #e4e4e4;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td align="left" valign="middle">${logo ? `<img src="${e(logo.replace(/\/$/, ""))}${brand.assets.emailLogo}" width="144" height="30" alt="${brand.name}" style="display:block;border:0;width:144px;height:30px;${font}font-size:24px;font-weight:700;color:#000000;">` : `<strong style="${font}font-size:24px;color:#000000;">${brand.name}</strong>`}</td>
<td align="right" valign="middle" style="${small}${l.urgent ? "color:#b91c1c;font-weight:700;" : ""}">${e(kind)}</td></tr></table></td></tr>
${row(`<h1 class="title" style="margin:0 0 20px;${font}font-size:27px;line-height:34px;font-weight:700;letter-spacing:-0.3px;color:#000000;">${e(heading)}</h1>${greeting ? p(greeting) : ""}${paragraphs.map(p).join("")}`, 36)}
${code}${facts}${button}${warning}
<tr><td class="side" style="padding:36px 44px 32px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="border-top:1px solid #e4e4e4;padding-top:22px;${small}">
<p style="margin:0 0 10px;">${footer.map(e).join(" ")}</p><p style="margin:0 0 10px;">${never}</p><p style="margin:0;"><strong style="color:#000000;">${e(brand.company)}</strong><br><a href="https://${brand.domain}" style="color:#5f5f5f;">${brand.domain}</a></p>
</td></tr></table></td></tr></table></td></tr></table></body></html>`;
  return { subject, text, html };
}
