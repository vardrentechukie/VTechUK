/** What a checkpoint's QR code or tag holds. The code in it is what proves someone was there, so a printed tag needs no signal and no lookup. */
const mark = "VARDREN1";
export const tagText = (checkpointId: string, code: string) => `${mark}:${checkpointId}:${code}`;
export function readTag(text: string): { id: string; code: string } | null {
  const [m, id, ...code] = text.trim().split(":");
  return m === mark && /^[0-9a-f-]{36}$/.test(id ?? "") ? { id, code: code.join(":") } : null;
}
/** Questions are kept one to a line. */
export const questionsOf = (text: unknown): string[] => String(text ?? "").split("\n").map((q) => q.trim()).filter(Boolean).slice(0, 10);

/** Metres between two points on the ground. Worked out on the officer's phone, so their position never leaves it. */
export function metresBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return Math.round(12_742_000 * Math.asin(Math.min(1, Math.sqrt(h))));
}
export const distanceText = (m: number) => (m < 1000 ? `${m} m` : `${(m / 1000).toFixed(1)} km`);
