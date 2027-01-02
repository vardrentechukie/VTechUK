import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
/** The share card: black, Vardren yellow with black text, white type. Drawn with the bundled font, so nothing is fetched. */
export const alt = "Vardren: UK security and facilities management software";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export default async function Image() {
  // Poppins from the installed font package, read from disk at build time: no network.
  const font = (w: number) => readFile(join(process.cwd(), `node_modules/@fontsource/poppins/files/poppins-latin-${w}-normal.woff`));
  const [bold, semi] = await Promise.all([font(700), font(600)]);
  return new ImageResponse(
    <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", background: "#000000", padding: "72px 80px", color: "#ffffff", fontFamily: "Poppins" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
        <div style={{ width: 64, height: 64, borderRadius: 16, background: "#FAF101", display: "flex", alignItems: "center", justifyContent: "center", color: "#000000", fontSize: 44, fontWeight: 700 }}>V</div>
        <div style={{ fontSize: 56, fontWeight: 700, letterSpacing: -1 }}>Vardren</div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
        <div style={{ fontSize: 68, fontWeight: 700, lineHeight: 1.08, letterSpacing: -1.5, maxWidth: 980 }}>UK Security & Facilities Management Software</div>
        <div style={{ display: "flex" }}><div style={{ background: "#FAF101", color: "#000000", fontSize: 30, fontWeight: 600, padding: "12px 24px", borderRadius: 999 }}>BS 7858 · SIA ACS · Martyn&apos;s Law · Statutory PPM</div></div>
      </div>
      <div style={{ display: "flex", height: 10, width: 220, background: "#FAF101", borderRadius: 5 }} />
    </div>,
    { ...size, fonts: [{ name: "Poppins", data: bold, weight: 700, style: "normal" }, { name: "Poppins", data: semi, weight: 600, style: "normal" }] },
  );
}
