import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { brand } from "../src/config/brand.ts";
import { renderTemplate } from "../src/server/email-templates.ts";
import { samples } from "../src/server/email-samples.ts";

const root = new URL("..", import.meta.url).pathname;
const read = (file) => readFileSync(join(root, file), "utf8");
const walk = (dir) => readdirSync(join(root, dir)).flatMap((name) => {
  const path = join(dir, name);
  return statSync(join(root, path)).isDirectory() ? walk(path) : [path];
});

test("the one brand configuration matches the design tokens exactly", () => {
  const tokens = read("src/styles/tokens.css").toLowerCase();
  const surfaces = read("src/styles/brand-surfaces.css").toLowerCase();
  const expect = {
    "--vardren-yellow": brand.colours.yellow, "--vardren-black": brand.colours.black, "--vardren-white": brand.colours.white, "--vardren-grey": brand.colours.grey,
    "--pastel-lavender": brand.colours.pastel.lavender, "--pastel-peach": brand.colours.pastel.peach, "--pastel-mint": brand.colours.pastel.mint,
    "--pastel-ice": brand.colours.pastel.ice, "--pastel-lilac": brand.colours.pastel.lilac,
    "--vardren-success": brand.colours.status.success, "--vardren-warning": brand.colours.status.warning, "--vardren-critical": brand.colours.status.critical,
  };
  for (const [name, value] of Object.entries(expect)) assert.match(tokens, new RegExp(`${name}:\\s*${value.toLowerCase()}`), `${name} should be ${value}`);
  assert.match(surfaces, new RegExp(`--mk-yellow:\\s*${brand.colours.yellow.toLowerCase()}`));
});

test("brand artwork named in the configuration exists", () => {
  for (const path of Object.values(brand.assets)) assert.ok(statSync(join(root, "public", path)).size > 0, path);
});

test("the application manifest is the single Vardren manifest", () => {
  const manifest = JSON.parse(read("public/manifest.webmanifest"));
  assert.equal(manifest.name, brand.name); assert.equal(manifest.short_name, brand.name);
  assert.equal(manifest.theme_color.toLowerCase(), brand.chrome.manifestThemeColour.toLowerCase());
  assert.equal(manifest.background_color.toLowerCase(), brand.chrome.backgroundColour.toLowerCase());
  assert.deepEqual(manifest.icons.map((icon) => icon.src), [brand.assets.icon192, brand.assets.icon512, brand.assets.iconMaskable]);
  assert.ok(!readdirSync(join(root, "src/app")).includes("manifest.webmanifest"), "no generated per-organisation manifest");
});

test("every email wears the Vardren identity; the organisation appears by name only", () => {
  for (const [id, data] of Object.entries(samples)) {
    const mail = renderTemplate(id, data, { organizationName: "Acme Security", origin: "https://vardren.example" });
    assert.ok(mail.html.includes("https://vardren.example/brand/vardren-email-logo.png"), `${id}: Vardren logo`);
    assert.ok(mail.html.includes("Acme Security"), `${id}: organisation named`);
    assert.ok(!/Powered by|api\/brand/.test(mail.html), `${id}: no co-branding`);
  }
});

test("white-label functionality is gone from active code", () => {
  const forbidden = /white[-_ ]?label|tenant_brand|brand-store|brandCss|useBrand\b|useLabel\b|api\/brand|PublicBrand|brandConfigSchema|enforceEntitlements|brand_save_draft|brand_publish|showPoweredByVardren|Powered by Vardren|BrandRuntime|tenant[- ]domain|customer[- ]domain/i;
  const files = [...walk("src"), "public/sw.js", "public/manifest.webmanifest"].filter((file) => /\.(ts|tsx|js|css|json|webmanifest)$/.test(file));
  for (const file of files) assert.doesNotMatch(read(file), forbidden, `${file} still refers to white labelling`);
});

test("the archive migration is additive, keeps customer data and exposes nothing to browsers", () => {
  const name = readdirSync(join(root, "supabase/migrations")).find((file) => /white_label_archive/.test(file));
  assert.ok(name, "archive migration exists");
  const sql = read(`supabase/migrations/${name}`);
  assert.match(sql, /create table if not exists public\.white_label_archive/);
  assert.match(sql, /enable row level security/);
  assert.doesNotMatch(sql, /grant [^;]*to (anon|authenticated)/i);
  assert.doesNotMatch(sql, /drop\s+(table|column)|truncate|delete\s+from/i);
  const original = read("supabase/migrations/20261214010000_white_label.sql");
  assert.match(original, /create table public\.tenant_brand_versions/, "the applied migration is untouched");
});
