/** Reads a spreadsheet saved as CSV, or cells pasted straight from one. Works out whether commas, semicolons or tabs separate the columns. */
export function parseCsv(text: string): string[][] {
  const source = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n"), head = source.split("\n", 1)[0];
  const mark = ["\t", ";", ","].map((c) => [c, head.split(c).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = []; let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < source.length; i += 1) {
    const c = source[i];
    if (quoted) { if (c === '"' && source[i + 1] === '"') { cell += '"'; i += 1; } else if (c === '"') quoted = false; else cell += c; }
    else if (c === '"' && !cell.trim()) { quoted = true; cell = ""; }
    else if (c === mark) { row.push(cell.trim()); cell = ""; }
    else if (c === "\n") { row.push(cell.trim()); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  row.push(cell.trim()); rows.push(row);
  return rows.filter((r) => r.some(Boolean));
}
/** 31/01/2027, 31-1-27 or 2027-01-31. Always day first, as in the UK. Null if it is not a real date. */
export function readDate(value: string): string | null {
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(value), uk = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(value.trim());
  const [y, m, d] = iso ? [+iso[1], +iso[2], +iso[3]] : uk ? [uk[3].length === 2 ? 2000 + +uk[3] : +uk[3], +uk[2], +uk[1]] : [0, 0, 0];
  const t = new Date(Date.UTC(y, m - 1, d));
  return y > 1900 && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null;
}
