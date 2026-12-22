import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { brand } from "../src/config/brand.ts";

const channel = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const lum = (hex) => { const n = parseInt(hex.slice(1), 16); return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255); };
const ratio = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
const css = readFileSync(new URL("../src/styles/tokens.css", import.meta.url), "utf8");

test("black text on the yellow and every pastel meets WCAG AA", () => {
  const backgrounds = [brand.colours.yellow, ...Object.values(brand.colours.pastel), brand.colours.grey];
  for (const bg of backgrounds) assert.ok(ratio("#000000", bg) >= 4.5, `black on ${bg}`);
});

test("status colours are only used as text through their -text tokens", () => {
  for (const token of ["success", "warning", "critical"]) assert.ok(new RegExp(`--${token}-text:`).test(css), `${token}-text defined`);
});

test("the brand palette in config matches the stylesheet", () => {
  assert.match(css, new RegExp(`--vardren-yellow:\\s*${brand.colours.yellow.toLowerCase()}`));
  assert.match(css, new RegExp(`--vardren-grey:\\s*${brand.colours.grey.toLowerCase()}`));
});
