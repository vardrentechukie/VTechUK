import { test } from "node:test";
import assert from "node:assert/strict";
import { covers, licencesFor, activityOf, needsLicence, siaProfile, siaAllows, renewalOpens, licenceOf, ldnTitle, firstAidKind } from "../src/domain/sia.ts";

const lic = (title, expires = "2028-06-01", extra = {}) => ({ title, status: "valid", number: "1234", expires, checked: "2026-12-01", ...extra });
const today = "2027-01-02";

test("what each licence covers", () => {
  assert.ok(covers("SIA Close Protection", "door_supervision"));
  assert.ok(covers("SIA Close Protection", "security_guarding"));
  assert.ok(covers("SIA Door Supervision", "security_guarding"));
  assert.ok(!covers("SIA Security Guarding", "door_supervision"));
  assert.ok(!covers("SIA Door Supervision", "close_protection"));
  assert.ok(covers("SIA CCTV", "cctv_guarding") && covers("SIA Security Guarding", "cctv_guarding"));
  assert.ok(!covers("SIA Security Guarding", "cctv_public_space"));
  assert.ok(!covers("SIA Cash and Valuables in Transit", "security_guarding"));
  assert.ok(covers("SIA Non-Front Line", "key_holding") && !covers("SIA Non-Front Line", "security_guarding"));
  for (const t of ["SIA Door Supervision", "SIA CCTV", "SIA Close Protection", "SIA Cash and Valuables in Transit"]) assert.ok(covers(t, "management"), t);
  assert.deepEqual(licencesFor("security_guarding").map((l) => l.id), ["security_guarding", "door_supervision", "close_protection"]);
});

test("older names and site settings still mean the same thing", () => {
  assert.equal(licenceOf("Public Space Surveillance (CCTV)")?.id, "cctv");
  assert.equal(licenceOf("Door Supervision")?.id, "door_supervision");
  assert.equal(activityOf("SIA Door Supervision"), "door_supervision");
  assert.equal(activityOf("SIA CCTV"), "cctv_public_space");
  assert.equal(activityOf(""), "any");
  assert.equal(activityOf("none"), "none");
  assert.equal(activityOf("security_guarding"), "security_guarding");
});

test("in-house staff need a licence only for door supervision and vehicle immobilising", () => {
  assert.ok(!needsLicence("security_guarding", true));
  assert.ok(needsLicence("door_supervision", true));
  assert.ok(needsLicence("security_guarding", false));
});

test("a door supervisor can work a guarding site, a guard cannot work a door", () => {
  const ds = siaProfile([lic("SIA Door Supervision")], [], today), sg = siaProfile([lic("SIA Security Guarding")], [], today);
  assert.ok(siaAllows(ds, "security_guarding").ok);
  assert.ok(!siaAllows(sg, "door_supervision").ok);
  assert.match(siaAllows(sg, "door_supervision").why, /Door Supervision licence/);
  assert.ok(siaAllows(sg, "door_supervision", { inHouse: false }).ok === false);
  assert.ok(siaAllows(siaProfile([], [], today), "security_guarding", { inHouse: true }).ok);
  assert.ok(!siaAllows(siaProfile([], [], today), "door_supervision", { inHouse: true }).ok);
  assert.ok(!siaAllows(siaProfile([lic("SIA Non-Front Line")], [], today), "any").ok);
});

test("expired and unchecked licences count for nothing", () => {
  const p = siaProfile([lic("SIA Security Guarding", "2026-12-01"), lic("SIA CCTV", "2028-01-01", { status: "unchecked" })], [], today);
  assert.equal(p.canDo.length, 0);
  assert.equal(p.licences[0].state, "bad");
  assert.match(p.licences[1].text, /Not checked/);
});

test("renewal opens four months before expiry, with refresher and first aid", () => {
  assert.equal(renewalOpens("2027-04-15"), "2026-12-15");
  const p = siaProfile([lic("SIA Door Supervision", "2027-04-15")], [{ title: "Emergency First Aid at Work", status: "valid", expires: "2027-06-01" }], today);
  assert.equal(p.renewal.length, 1);
  assert.ok(p.renewal[0].refresher);
  assert.ok(!p.renewal[0].firstAidOk, "first aid must last 12 more months");
  const cp = siaProfile([lic("SIA Close Protection", "2027-03-01")], [{ title: "Emergency First Aid at Work", status: "valid", expires: "2029-01-01" }], today);
  assert.ok(!cp.renewal[0].firstAidOk, "close protection needs level 3");
  const cp3 = siaProfile([lic("SIA Close Protection", "2027-03-01")], [{ title: "Level 3 First Aid at Work", status: "valid", expires: "2029-01-01" }], today);
  assert.ok(cp3.renewal[0].firstAidOk);
  assert.equal(siaProfile([lic("SIA CCTV", "2027-03-01")], [], today).renewal[0].refresher, false);
  assert.equal(firstAidKind("EFAW"), "efaw");
});

test("licence dispensation: only the licence applied for, not with vulnerable people", () => {
  const p = siaProfile([{ title: ldnTitle, status: "valid", expires: "2027-01-20", checked: null, ldnFor: "SIA Security Guarding" }], [], today);
  assert.ok(siaAllows(p, "security_guarding").ok);
  assert.equal(siaAllows(p, "security_guarding").via, "ldn");
  assert.ok(!siaAllows(p, "door_supervision").ok);
  assert.ok(!siaAllows(p, "security_guarding", { vulnerable: true }).ok);
  const ended = siaProfile([{ title: ldnTitle, status: "valid", expires: "2026-12-30", checked: null, ldnFor: "SIA Security Guarding" }], [], today);
  assert.ok(!siaAllows(ended, "security_guarding").ok);
});
