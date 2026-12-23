import "server-only";
import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont } from "pdf-lib";

const clean = (font: PDFFont, text: string) => Array.from(text.replace(/\t/g, "  "), (c) => { try { font.encodeText(c); return c; } catch { return "?"; } }).join("");
/** A plain document from headings and paragraphs, wrapped and paged. */
export async function textPdf(title: string, sections: readonly { heading?: string; lines: readonly string[] }[], footer: string): Promise<Uint8Array> {
  const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  pdf.setTitle(title);
  let page = pdf.addPage([595, 842]), y = 780;
  const write = (text: string, size: number, f: PDFFont, gap: number) => {
    for (const raw of text.split("\n")) {
      let line = "";
      const put = () => { if (y < 60) { page = pdf.addPage([595, 842]); y = 790; } page.drawText(line, { x: 50, y, size, font: f }); y -= size * 1.4; line = ""; };
      for (const word of clean(f, raw).split(" ")) for (const piece of word.match(/.{1,80}/g) ?? [""]) { if (line && f.widthOfTextAtSize(`${line} ${piece}`, size) > 495) put(); line = line ? `${line} ${piece}` : piece; }
      put();
    }
    y -= gap;
  };
  write(title, 17, bold, 8);
  for (const s of sections) { if (s.heading) { y -= 6; write(s.heading, 12, bold, 2); } for (const l of s.lines) write(l, 10, font, 3); }
  pdf.getPages().forEach((p, i, all) => p.drawText(clean(font, `${footer}   Page ${i + 1} of ${all.length}`), { x: 50, y: 32, size: 8, font }));
  return pdf.save();
}
export const canWatermark = (mime: string, size: number) => ["application/pdf", "image/png", "image/jpeg"].includes(mime) && size <= 40 * 1024 * 1024;
/** Marks every page with who it was given to and when. Pictures become a one-page PDF. */
export async function watermark(bytes: Uint8Array, mime: string, text: string): Promise<Uint8Array> {
  let pdf: PDFDocument;
  if (mime === "application/pdf") pdf = await PDFDocument.load(bytes);
  else {
    pdf = await PDFDocument.create();
    const image = mime === "image/png" ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes), scale = Math.min(1, 1400 / Math.max(image.width, image.height));
    pdf.addPage([Math.max(200, image.width * scale), Math.max(200, image.height * scale)]).drawImage(image, { x: 0, y: 0, width: image.width * scale, height: image.height * scale });
  }
  const font = await pdf.embedFont(StandardFonts.HelveticaBold), mark = clean(font, text);
  for (const page of pdf.getPages()) {
    const { width, height } = page.getSize(), size = Math.max(8, Math.min(22, (width / mark.length) * 1.7));
    for (const at of [0.2, 0.5, 0.8]) page.drawText(mark, { x: width * 0.08, y: height * at, size, font, color: rgb(0.35, 0.35, 0.35), opacity: 0.38, rotate: degrees(14) });
  }
  return pdf.save();
}
