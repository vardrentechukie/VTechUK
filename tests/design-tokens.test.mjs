import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { brand } from "../src/config/brand.ts";
import { resolveTheme, isMarketingPath, themeBootScript, isThemePreference } from "../src/lib/theme.ts";

const css = readFileSync(new URL("../src/styles/tokens.css", import.meta.url), "utf8");

/** Custom properties declared in the block whose selector starts with `selector` (colour hex values only). */
function block(selector) {
  const start = css.indexOf(selector);
  assert.ok(start >= 0, `${selector} block exists`);
  const open = css.indexOf("{", start), close = css.indexOf("\n}", open);
  const out = {};
  for (const [, name, value] of css.slice(open, close).matchAll(/(--[a-z0-9-]+):\s*(#[0-9a-fA-F]{6}|var\(--[a-z0-9-]+\))\s*;/g)) out[name] = value.toLowerCase();
  return out;
}
/** Replaces var(--x) references with the hex they point to. */
const resolve = (map) => { const out = { ...map }; for (let pass = 0; pass < 4; pass += 1) for (const [name, value] of Object.entries(out)) { const ref = value.match(/^var\((--[a-z0-9-]+)\)$/); if (ref && out[ref[1]]) out[name] = out[ref[1]]; } return out; };
const channel = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const lum = (hex) => { const n = parseInt(hex.slice(1), 16); return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255); };
const ratio = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

const light = resolve({ ...block(":root {"), ...block(":root,\n[data-theme=\"light\"]") });
const dark = resolve({ ...light, ...block("[data-theme=\"dark\"],\n[data-theme=\"control\"]") });
const control = resolve({ ...dark, ...block("[data-theme=\"control\"] {\n  --background") });

// [foreground, background, minimum ratio]. 4.5 for text, 3 for UI components and large text (WCAG 2.2 AA).
const pairs = [
  ["--text-primary", "--background", 4.5], ["--text-primary", "--surface", 4.5], ["--text-primary", "--surface-raised", 4.5],
  ["--text-secondary", "--surface", 4.5], ["--text-muted", "--surface", 4.5], ["--text-muted", "--background", 4.5],
  ["--text-link", "--surface", 4.5], ["--primary-foreground", "--primary", 4.5], ["--primary-subtle-foreground", "--primary-subtle", 4.5],
  ["--success-text", "--surface", 4.5], ["--success-subtle-foreground", "--success-subtle", 4.5],
  ["--warning-text", "--surface", 4.5], ["--warning-subtle-foreground", "--warning-subtle", 4.5],
  ["--critical-text", "--surface", 4.5], ["--critical-subtle-foreground", "--critical-subtle", 4.5],
  ["--nav-foreground", "--nav", 4.5], ["--nav-muted", "--nav", 4.5],
  ["--border-focus", "--surface", 3], ["--border-focus", "--background", 3],
  ["--action-foreground", "--action", 4.5], ["--action-foreground", "--action-hover", 4.5], ["--action-text", "--background", 4.5], ["--action-text", "--surface-raised", 4.5],
  ["--rail-foreground", "--rail", 4.5], ["--rail-muted", "--rail", 4.5], ["--rail-foreground", "--rail-hover", 4.5],
  ...["amber", "mint", "peach", "lavender", "sky", "blush"].map((tint) => [`--tint-${tint}-ink`, `--tint-${tint}`, 4.5]),
];
for (const [name, theme] of [["light", light], ["dark", dark], ["control", control]]) {
  test(`${name} appearance meets WCAG AA contrast for the key token pairs`, () => {
    for (const [fg, bg, min] of pairs) {
      assert.ok(theme[fg] && theme[bg], `${name}: ${fg} and ${bg} are defined as hex`);
      assert.ok(ratio(theme[fg], theme[bg]) >= min, `${name}: ${fg} ${theme[fg]} on ${bg} ${theme[bg]} is ${ratio(theme[fg], theme[bg]).toFixed(2)}, needs ${min}`);
    }
  });
}

test("filled critical buttons keep white text at AA in every appearance", () => {
  for (const [name, theme] of [["light", light], ["dark", dark], ["control", control]]) assert.ok(ratio("#ffffff", theme["--critical"]) >= 4.5, `${name} critical`);
});

test("dark and control define every semantic colour the light theme defines", () => {
  const missing = Object.keys(light).filter((name) => /^--(background|surface|text|border|primary|success|warning|critical|nav|info|neutral|chart|wash|brand|action|rail|tint)/.test(name) && !(name in dark));
  assert.deepEqual(missing, []);
});

test("every module colour comes from the one brand configuration", () => {
  const names = { dashboard: "--vardren-yellow", workforce: "--pastel-lavender", incidents: "--pastel-peach", hr: "--pastel-mint", scheduling: "--pastel-ice", theo: "--pastel-lilac", command: "--vardren-black" };
  for (const [module, variable] of Object.entries(names)) {
    assert.match(css, new RegExp(`--module-${module}:\\s*var\\(${variable}\\)`));
    assert.equal(light[variable], brand.colours.modules[module].toLowerCase());
  }
});

test("brand identity colours are unchanged by the dark appearance", () => {
  assert.equal(light["--vardren-black"], brand.colours.black.toLowerCase());
  assert.equal(light["--vardren-yellow"], brand.colours.yellow.toLowerCase());
});

test("system preference resolves from the device; explicit choices win", () => {
  assert.equal(resolveTheme("system", true), "dark");
  assert.equal(resolveTheme("system", false), "light");
  assert.equal(resolveTheme("light", true), "light");
  assert.equal(resolveTheme("dark", false), "dark");
  assert.equal(resolveTheme("nonsense", true), "dark");
  assert.equal(resolveTheme(null, false), "light");
  assert.ok(isThemePreference("dark") && !isThemePreference("control"));
});

test("the public website stays light; signed-in paths follow the preference", () => {
  for (const path of ["/", "/platform", "/modules/incidents", "/pricing", "/security", "/contact"]) assert.ok(isMarketingPath(path), path);
  for (const path of ["/login", "/company", "/company/people", "/officer", "/command", "/theo", "/launchpad", "/account"]) assert.ok(!isMarketingPath(path), path);
});

test("the boot script is self-contained and never throws", () => {
  assert.doesNotThrow(() => new Function("document", "localStorage", "matchMedia", "location", themeBootScript)({ documentElement: { dataset: {}, style: {} } }, { getItem: () => "dark" }, () => ({ matches: false }), { pathname: "/company" }));
  const doc = { documentElement: { dataset: {}, style: {} } };
  new Function("document", "localStorage", "matchMedia", "location", themeBootScript)(doc, { getItem: () => "dark" }, () => ({ matches: false }), { pathname: "/company" });
  assert.equal(doc.documentElement.dataset.theme, "dark");
  new Function("document", "localStorage", "matchMedia", "location", themeBootScript)(doc, { getItem: () => "dark" }, () => ({ matches: false }), { pathname: "/pricing" });
  assert.equal(doc.documentElement.dataset.theme, "light");
  assert.doesNotThrow(() => new Function("document", "localStorage", "matchMedia", "location", themeBootScript)({ documentElement: { dataset: {}, style: {} } }, { getItem: () => { throw new Error("blocked"); } }, () => ({ matches: false }), { pathname: "/" }));
});
