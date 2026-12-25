import "server-only";
import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import { lineTotal, quantityText, vatRates } from "@/domain/invoice";
import { dateText } from "@/domain/time";
import type { Invoice, Seller } from "./invoices";

const money = (pence: number) => new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(pence / 100);
const clean = (font: PDFFont, text: string) => Array.from(text.replace(/\t/g, " "), (c) => { try { font.encodeText(c); return c; } catch { return "?"; } }).join("");
/** The invoice or credit note as the client receives it. It carries the company's name, not Vardren's: it is their document. */
export async function invoicePdf(i: Invoice, now: Seller): Promise<Uint8Array> {
  const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold), grey = rgb(0.38, 0.38, 0.42), left = 50, right = 545;
  const s = i.party.seller ?? now, b = i.party.buyer ?? { name: i.client, address: "", email: "" }, credit = i.status === "credited", title = credit ? "Credit note" : i.status === "draft" ? "Draft invoice" : i.party.vat === "none" ? "Invoice" : "VAT invoice";
  pdf.setTitle(`${title} ${i.credit_number ?? i.number ?? ""}`.trim());
  let page = pdf.addPage([595, 842]), y = 785;
  const wrap = (text: string, f: PDFFont, size: number, width: number) => text.split("\n").flatMap((raw) => { const out: string[] = []; let line = ""; for (const w of clean(f, raw).split(" ").flatMap((x) => x.match(/.{1,60}/g) ?? [""])) { if (line && f.widthOfTextAtSize(`${line} ${w}`, size) > width) { out.push(line); line = w; } else line = line ? `${line} ${w}` : w; } return [...out, line]; });
  const put = (text: string, x: number, at: number, size = 10, f = font, color = rgb(0, 0, 0)) => page.drawText(clean(f, text), { x, y: at, size, font: f, color });
  const end = (text: string, x: number, at: number, size = 10, f = font) => put(text, x - f.widthOfTextAtSize(clean(f, text), size), at, size, f);
  const block = (lines: string[], x: number, from: number) => { let at = from; for (const l of lines) { put(l, x, at); at -= 14; } return at; };
  put(title, left, y, 22, bold); y -= 34;
  const from = wrap(`${s.address}${s.companyNumber ? `\nCompany number ${s.companyNumber}` : ""}${s.vatNumber ? `\nVAT number ${s.vatNumber}` : ""}${s.email ? `\n${s.email}` : ""}`, font, 10, 230), to = wrap(b.address, font, 10, 230);
  put("From", left, y, 9, font, grey); put("To", 315, y, 9, font, grey); y -= 15; put(wrap(s.name, bold, 11, 240)[0], left, y, 11, bold); put(wrap(b.name, bold, 11, 230)[0], 315, y, 11, bold);
  y = Math.min(block(from, left, y - 16), block(to, 315, y - 16)) - 12;
  const facts: [string, string][] = credit ? [["Credit note", i.credit_number!], ["Date", dateText(i.credited_on!)], ["Credits invoice", `${i.number}, ${dateText(i.issued_on!)}`]] : [["Invoice number", i.number ?? "Given when issued"], ["Invoice date", i.issued_on ? dateText(i.issued_on) : "Not issued"], ["Payment due", i.due_on ? dateText(i.due_on) : `${i.party.days} days after issue`]];
  facts.push(["Supplied", `${dateText(i.period_from)} to ${dateText(i.period_to)}`]); if (i.po) facts.push(["Your order number", i.po]);
  for (const [k, v] of facts) { put(k, left, y, 10, font, grey); put(v, 170, y, 10, bold); y -= 15; }
  if (credit) for (const l of wrap(`Reason: ${i.credit_reason}`, font, 10, 480)) { put(l, left, y); y -= 14; }
  y -= 12;
  const head = () => { page.drawRectangle({ x: left - 8, y: y - 7, width: right - left + 16, height: 22, color: rgb(0.93, 0.93, 0.95) }); put("What for", left, y, 9, bold); end("Quantity", 375, y, 9, bold); end("Price", 455, y, 9, bold); end("Amount", right, y, 9, bold); y -= 24; };
  head();
  for (const l of i.lines) {
    const words = wrap(l.text, font, 10, 260);
    if (y - words.length * 14 < 90) { page = pdf.addPage([595, 842]); y = 785; head(); }
    end(`${quantityText(l)}${l.unit === "hours" ? " hours" : ""}`, 375, y); end(money(l.pence), 455, y); end(money(credit ? -lineTotal(l) : lineTotal(l)), right, y);
    for (const w of words) { put(w, left, y); y -= 14; }
    page.drawLine({ start: { x: left, y: y + 4 }, end: { x: right, y: y + 4 }, thickness: 0.5, color: rgb(0.85, 0.85, 0.88) }); y -= 10;
  }
  if (y < 210) { page = pdf.addPage([595, 842]); y = 785; }
  const sign = credit ? -1 : 1, rate = vatRates.find(([v]) => v === i.party.vat)![1];
  for (const [k, v] of [["Total before VAT", i.net_pence], ...(i.party.vat === "none" ? [] : [[`VAT at ${rate}`, i.vat_pence]])] as [string, number][]) { end(k, 455, y); end(money(sign * v), right, y); y -= 16; }
  y -= 4; end(credit ? "Total credited" : "Total to pay", 455, y, 13, bold); end(money(sign * i.total_pence), right, y, 13, bold); y -= 34;
  const more: [string, string][] = [...(!credit && s.payment ? [["How to pay", s.payment] as [string, string]] : []), ...(i.note ? [["Notes", i.note] as [string, string]] : [])];
  for (const [k, v] of more) { const lines = wrap(v, font, 10, 480); if (y - lines.length * 14 < 60) { page = pdf.addPage([595, 842]); y = 785; } put(k, left, y, 11, bold); y = block(lines, left, y - 16) - 10; }
  pdf.getPages().forEach((pg, n, all) => pg.drawText(clean(font, `${s.name}   ${i.credit_number ?? i.number ?? "Draft"}   Page ${n + 1} of ${all.length}`), { x: left, y: 32, size: 8, font, color: grey }));
  return pdf.save();
}
