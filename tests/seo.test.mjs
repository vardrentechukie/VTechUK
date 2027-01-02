import test from "node:test";
import assert from "node:assert/strict";
import { allPages, breadcrumbLd, faqLd, featurePages, guidePages, guidesIndex, home, isPrivate, jsonLdText, privateRoutes, robotsFor, sitemapFor, softwareLd, trailFor } from "../src/domain/seo.ts";
import { price } from "../src/config/plans.ts";
import { brand } from "../src/config/brand.ts";

const pages = [home, guidesIndex, ...allPages];
test("every public page has a 30 to 60 character title and a 120 to 160 character description, all different", () => {
  for (const p of pages) {
    assert.ok(p.title.length >= 30 && p.title.length <= 60, `${p.path} title is ${p.title.length}: ${p.title}`);
    assert.ok(p.description.length >= 120 && p.description.length <= 160, `${p.path} description is ${p.description.length}`);
  }
  assert.equal(new Set(pages.map((p) => p.title)).size, pages.length); assert.equal(new Set(pages.map((p) => p.description)).size, pages.length);
  assert.ok(brand.seoTitle.length <= 60); assert.ok(brand.seoDescription.length >= 120 && brand.seoDescription.length <= 160);
});

test("five feature pages and four guides, each with three or four FAQs, related links that exist, and a call to book a demo", () => {
  assert.equal(featurePages.length, 5); assert.equal(guidePages.length, 4);
  const paths = new Set(allPages.map((p) => p.path));
  for (const p of allPages) {
    assert.ok(p.faqs.length >= 3 && p.faqs.length <= 4, p.path);
    for (const r of p.related) assert.ok(paths.has(r), `${p.path} links to ${r}`);
    if (p.kind === "feature") assert.match(p.description, /Book a demo/);
    if (p.kind === "guide") assert.ok(p.related.some((r) => featurePages.some((f) => f.path === r)), `${p.path} links to a feature page`);
  }
});

test("robots keep every private and token route out, and block everything on the platform console", () => {
  const r = robotsFor({ PUBLIC_URL: "https://vardren.co.uk" }), dis = r.rules[0].disallow;
  for (const p of ["/office", "/field", "/control", "/client", "/platform", "/login", "/api", "/share", "/vetting", "/reference", "/messages", "/records"]) assert.ok(dis.includes(p), p);
  assert.equal(r.sitemap, "https://vardren.co.uk/sitemap.xml");
  assert.deepEqual(robotsFor({ SURFACE: "platform" }).rules, [{ userAgent: "*", disallow: "/" }]);
});

test("the sitemap lists only public pages, leaves out legal pages until they are published, and is empty on the platform console", () => {
  const s = sitemapFor({}, false), urls = s.map((x) => new URL(x.url).pathname);
  assert.ok(urls.every((u) => !isPrivate(u)));
  for (const u of ["/privacy", "/terms", "/data-processing", "/start"]) assert.ok(!urls.includes(u), u);
  assert.ok(urls.includes("/martyns-law-software") && urls.includes("/guides/martyns-law-readiness-checklist"));
  assert.ok(sitemapFor({}, true).some((x) => x.url.endsWith("/privacy")));
  assert.deepEqual(sitemapFor({ SURFACE: "platform" }, true), []);
  for (const p of privateRoutes) assert.equal(isPrivate(`${p}/x`), true);
});

test("structured data cannot break out of its script, and shows no price while none is set", () => {
  const t = jsonLdText({ a: "</script><script>alert(1)</script>" });
  assert.ok(!t.includes("<")); assert.equal(JSON.parse(t).a, "</script><script>alert(1)</script>");
  assert.equal(price, null);
  assert.equal(softwareLd("https://vardren.co.uk", "x", price).offers, undefined);
  assert.equal(softwareLd("https://vardren.co.uk", "x", { perOfficerPence: 500, minimumPence: 0, trialDays: 0 }).offers.priceCurrency, "GBP");
  assert.doesNotMatch(JSON.stringify(softwareLd("https://vardren.co.uk", "x", null)), /aggregateRating|review/i);
  const f = faqLd(featurePages[0].faqs); assert.equal(f.mainEntity.length, featurePages[0].faqs.length);
  assert.equal(breadcrumbLd("https://vardren.co.uk", trailFor(guidePages[0])).itemListElement.length, 3);
});
