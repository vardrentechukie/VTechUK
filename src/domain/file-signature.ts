/**
 * Checks that a file's first bytes match the type the browser declared, so a file cannot be stored as evidence under a false
 * type. It is a consistency check, not malware scanning.
 */
const ascii = (bytes: Uint8Array, from: number, to: number) => Array.from(bytes.slice(from, to), (b) => String.fromCharCode(b)).join("");
const starts = (bytes: Uint8Array, ...values: number[]) => values.every((value, index) => bytes[index] === value);
const isoBoxes = new Set(["ftyp", "moov", "mdat", "wide", "free", "skip"]);

function plainText(bytes: Uint8Array) {
  if (bytes.includes(0)) return false;
  try { new TextDecoder("utf-8", { fatal: true }).decode(bytes); return true; } catch { return false; }
}

export function matchesDeclaredType(bytes: Uint8Array, mime: string): boolean {
  if (bytes.length < 12 && mime !== "text/plain") return false;
  switch (mime) {
    case "image/jpeg": return starts(bytes, 0xff, 0xd8, 0xff);
    case "image/png": return starts(bytes, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    case "image/gif": return ascii(bytes, 0, 4) === "GIF8";
    case "image/webp": return ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP";
    case "image/bmp": return ascii(bytes, 0, 2) === "BM";
    case "application/pdf": return ascii(bytes, 0, 1024).includes("%PDF-");
    case "video/mp4":
    case "video/quicktime": return isoBoxes.has(ascii(bytes, 4, 8));
    case "video/webm":
    case "audio/webm": return starts(bytes, 0x1a, 0x45, 0xdf, 0xa3);
    case "audio/ogg": return ascii(bytes, 0, 4) === "OggS";
    case "audio/wav":
    case "audio/x-wav": return ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WAVE";
    case "audio/mpeg": return ascii(bytes, 0, 3) === "ID3" || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0);
    case "text/plain": return plainText(bytes);
    default: return false;
  }
}
