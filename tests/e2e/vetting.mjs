// The workforce passport end to end: templates, the candidate's own page, referees, virus-checked documents, exceptions and their
// decisions, conditional deployment, two-person approval, restrictions on the rota, the assistant, and who may see what.
// Needs the development server started with SCANNER=test and STORAGE=local, on freshly seeded data.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import pg from "pg";
import { base, finish, login, no, ok, step } from "./roles.mjs";
const db = new pg.Client({ connectionString: process.env.OWNER_DATABASE_URL }); await db.connect();
const one = async (sql, p = []) => (await db.query(sql, p)).rows[0], n = async (sql, p = []) => (await one(`select count(*)::int as n from ${sql}`, p)).n;
await db.query("delete from rate_limits");
const org = (await one("select id from organisations where slug = 'harbour'")).id; await db.query("select set_config('app.org_id', $1, false)", [org]);
const site = async (x) => (await one("select id from sites where name = $1", [x])).id, day = (k) => new Date(Date.now() + k * 86_400_000).toISOString().slice(0, 10);
const plant = await site("Fenner Plant"), dock = await site("Eastgate Dock");
const [ruth, priya, marcus, alan] = await Promise.all([login("harbour", "ruth@harbour.example"), login("harbour", "priya@harbour.example"), login("harbour", "marcus@harbour.example"), login("northfield", "alan@northfield.example")]);
const page = async (path, who = priya) => { const r = await fetch(base + path, { headers: { cookie: who.cookie } }); return { status: r.status, html: await r.text() }; };
const portal = async (token, action, data = {}) => { const r = await fetch(`${base}/api/vetting`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify({ token, action, data }) }); return { status: r.status, data: await r.json().catch(() => ({})) }; };
const sha = (b) => createHash("sha256").update(b).digest("hex");
const person = { id: randomUUID(), stage: "onboarding", firstName: "Jade", lastName: "Okafor", email: `jade${randomUUID().slice(0, 6)}@harbour.example`, role: "officer", siteIds: [plant, dock], jobTitle: "Door supervisor" };
let token = "", doorT = "";

await step("templates: suggested ones are added once, for people who manage compliance only", async () => {
  no(await marcus.act("screening_template.suggested", {}), 403);
  assert.equal(ok(await priya.act("screening_template.suggested", {})).added, 11); assert.equal(ok(await priya.act("screening_template.suggested", {})).added, 0);
  doorT = (await one("select id from screening_templates where name = 'Door supervisor'")).id;
  no(await priya.act("screening_template.save", { name: "Door supervisor" }), 409, /already/);
});
await step("a person gets a template, the passport says what is missing, and the rota agrees", async () => {
  ok(await ruth.act("person.create", person));
  no(await alan.act("screening_template.assign", { personIds: [person.id], templateId: doorT }), 404);
  ok(await priya.act("screening_template.assign", { personIds: [person.id], templateId: doorT }));
  const v = await page(`/office/people/${person.id}?tab=passport`); assert.equal(v.status, 200); assert.match(v.html, /Blocked from deployment/); assert.match(v.html, /No right-to-work check is on file/);
  assert.equal((await page(`/office/people/${person.id}?tab=vetting`, marcus)).status !== 200 || !(await page(`/office/people/${person.id}?tab=vetting`, marcus)).html.includes("Vetting case"), true, "officers never see someone's vetting");
  assert.match((await page("/office/passports")).html, /Workforce passport/);
});
await step("the vetting page: a secure link, saved as they go, and only their own case", async () => {
  const r = ok(await priya.act("vetting.link", { personId: person.id })); token = decodeURIComponent(r.url.split("/vetting/")[1]);
  assert.equal(await n("outbox where payload->>'to' = $1 and payload->>'kind' = 'Vetting'", [person.email]), 1);
  assert.equal(await n("vetting_links where person_id = $1 and token_hash = $2", [person.id, sha(token.split(".")[1])]), 1, "only the hash is kept");
  const p = await fetch(`${base}/vetting/${token}`); assert.equal(p.status, 200); const html = await p.text(); assert.match(html, /Hello (<!-- -->)?Jade/);
  no(await portal(`${org}.${"x".repeat(32)}`, "details", {}), 410);
  no(await portal(token, "details", { legalName: "J" }), 400);
  ok(await portal(token, "details", { legalName: "Jade Amara Okafor", otherNames: "", dateOfBirth: "1995-04-02", phone: "07700 900555" }));
  ok(await portal(token, "address.add", { from: day(-400), to: "", address: "4 Quay Street, Eastgate", postcode: "ea1 2bc" }));
  ok(await portal(token, "history.add", { from: day(-1900), to: day(-900), activity: "Employment", detail: "Northgate Security, door supervisor" }));
  ok(await portal(token, "history.add", { from: day(-800), to: day(0), activity: "Employment", detail: "Quayside Venues" }));
  assert.equal(await n("vetting_events where person_id = $1 and by_candidate", [person.id]), 4);
  assert.equal(await n("items where person_id = $1 and kind = 'screening' and status = 'open'", [person.id]), 1, "their history starts a screening file");
});
await step("referees: the request goes at once, and problems are flagged for a person to decide", async () => {
  ok(await portal(token, "referee.add", { name: "Sam Okafor", email: "sam.okafor@gmail.com", organisation: "Quayside Venues", relationship: "Manager", from: day(-800), to: "" }));
  const ref = await one("select id, status from items where person_id = $1 and kind = 'reference'", [person.id]);
  assert.equal(ref.status, "requested"); assert.equal(await n("reference_requests where item_id = $1", [ref.id]), 1); assert.equal(await n("outbox where payload->>'to' = 'sam.okafor@gmail.com'"), 1);
  const codes = (await db.query("select code from vetting_exceptions where person_id = $1 and status = 'open'", [person.id])).rows.map((r) => r.code);
  for (const c of ["employment-gap", "address-gap", "name-mismatch", "referee-relative", "referee-freemail"]) assert.ok(codes.includes(c), `${c} in ${codes}`);
  ok(await priya.act("reference.send", { id: ref.id }), "sending again stops the old link");
  no(await priya.act("item.move", { id: ref.id, to: "failed" }), 400, /Say why/);
});
await step("exceptions: decided by someone else, with a reason, and kept when the checks run again", async () => {
  const e = await one("select id from vetting_exceptions where person_id = $1 and code = 'name-mismatch'", [person.id]);
  no(await priya.act("vetting.decide", { id: e.id, to: "resolved", reason: "" }), 400);
  no(await alan.act("vetting.decide", { id: e.id, to: "resolved", reason: "Passport checked" }), 404);
  ok(await priya.act("vetting.decide", { id: e.id, to: "resolved", reason: "Passport shows her middle name" }));
  no(await priya.act("vetting.decide", { id: e.id, to: "dismissed", reason: "Again and again" }), 409);
  ok(await priya.act("vetting.recheck", { personId: person.id })); assert.equal((await one("select status from vetting_exceptions where id = $1", [e.id])).status, "resolved");
  assert.ok(!(await (await fetch(`${base}/vetting/${token}`)).text()).includes("middle name"), "the person never sees what the office decided about them");
});
await step("documents: checked for viruses, reviewed with a reason, and opening one is recorded", async () => {
  const send = async (bytes, docType, mime = "application/pdf") => { const id = randomUUID(), b = Buffer.from(bytes); const begun = ok(await portal(token, "file.begin", { id, filename: "doc.pdf", mime, size: b.length, sha256: sha(b), docType })); const put = await fetch(base + begun.upload.url, { method: "PUT", headers: { ...begun.upload.headers, "x-vetting-token": token, origin: base }, body: b }); assert.equal(put.status, 200); return { id, done: await portal(token, "file.done", { id }) }; };
  const bad = await send("%PDF-1.4\nX5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*\n%%EOF", "Identity document");
  no(bad.done, 409, /virus/); assert.equal((await one("select status from vetting_files where id = $1", [bad.id])).status, "blocked");
  const good = await send("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF", "Identity document"); ok(good.done); assert.equal((await one("select status from vetting_files where id = $1", [good.id])).status, "clean");
  no(await priya.act("vetting.file_review", { id: good.id, to: "rejected", note: "" }), 400);
  ok(await priya.act("vetting.file_review", { id: good.id, to: "rejected", note: "The photo is blurred" }));
  assert.match(await (await fetch(`${base}/vetting/${token}`)).text(), /The photo is blurred/);
  const open = (reason, who = priya) => fetch(`${base}/api/files/vetting/${good.id}`, { method: "POST", headers: { cookie: who.cookie, origin: base, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ reason }) });
  assert.equal((await open("no")).status, 400); assert.equal((await open("Checking the name", marcus)).status, 403);
  assert.equal((await open("Checking the name against her profile")).status, 200); assert.equal(await n("sensitive_views where person_id = $1 and viewer_id = (select id from people where email = 'priya@harbour.example')", [person.id]), 1);
});
await step("declaration and finishing: signed first, then the office is told", async () => {
  no(await portal(token, "submit"), 409, /declaration/);
  no(await portal(token, "declare", { signedAs: "Jade Okafor", truthful: true, consent: false }), 400);
  ok(await portal(token, "declare", { signedAs: "Jade Okafor", truthful: true, consent: true })); ok(await portal(token, "message", { body: "Do you need my old licence too?" })); ok(await portal(token, "submit"));
  ok(await priya.act("vetting.reply", { personId: person.id, body: "No, only the current one." }));
  assert.match(await (await fetch(`${base}/vetting/${token}`)).text(), /only the current one/);
  ok(await priya.act("vetting.link_close", { personId: person.id })); no(await portal(token, "message", { body: "hello" }), 410);
});
await step("conditional deployment: an end date and conditions, refused where a site does not take it", async () => {
  const scr = (await one("select id from items where person_id = $1 and kind = 'screening'", [person.id])).id;
  ok(await ruth.act("item.create", { kind: "right-to-work", personId: person.id, data: { method: "Original document", checkedOn: day(-1) } })); await db.query("update items set status = 'valid' where person_id = $1 and kind = 'right-to-work'", [person.id]);
  ok(await ruth.act("item.create", { kind: "licence", personId: person.id, data: { licenceType: "SIA Door Supervision", number: "1111 2222 3333 4444" }, expiresOn: day(700) })); await db.query("update items set status = 'valid' where person_id = $1 and kind = 'licence'", [person.id]);
  no(await ruth.act("item.create", { kind: "right-to-work", personId: person.id, data: { method: "Time-limited permission document", checkedOn: day(-1) } }), 400, /follow-up/);
  no(await priya.act("item.move", { id: scr, to: "conditional", note: "Works with a supervisor" }), 409, /Screen again by/);
  const item = await one("select data, version from items where id = $1", [scr]); ok(await priya.act("item.update", { id: scr, data: item.data, expiresOn: day(40), reason: "End of conditional period" }));
  no(await priya.act("item.move", { id: scr, to: "conditional" }), 400, /conditions/);
  ok(await priya.act("item.move", { id: scr, to: "conditional", note: "Works with a supervisor" }));
  assert.match((await page(`/office/people/${person.id}?tab=passport`)).html, /Conditionally deployable/);
  const shift = (siteId, date) => ruth.act("shift.create", { siteId, personId: person.id, date, start: "09:00", end: "17:00", reason: "Agreed with her by phone" });
  ok(await ruth.act("site.save", { id: dock, name: "Eastgate Dock", noConditional: true }));
  no(await shift(dock, day(30)), 409, /conditional deployment/);
  ok(await ruth.act("site.save", { id: dock, name: "Eastgate Dock" }));
});
await step("restrictions: typed, dated and approved, and the rota applies them by kind", async () => {
  no(await ruth.act("item.create", { kind: "restriction", personId: person.id, data: { type: "Cannot hold keys", askedBy: "Company" } }), 400);
  ok(await ruth.act("item.create", { kind: "restriction", personId: person.id, data: { type: "Cannot hold keys", askedBy: "Company", startDate: day(0), approvedBy: "Ruth Adeyemi", notes: "Until references are in" } }));
  ok(await ruth.act("site.save", { id: plant, name: "Fenner Plant", keyholding: true, licenceType: "SIA Door Supervision" }));
  no(await ruth.act("shift.create", { siteId: plant, personId: person.id, date: day(31), start: "09:00", end: "17:00", reason: "Agreed with her by phone" }), 409, /hold keys/);
  ok(await ruth.act("site.save", { id: plant, name: "Fenner Plant" }));
});
await step("two-person approval: the template asks for it, and nobody approves their own file", async () => {
  const t = await one("select * from screening_templates where id = $1", [doorT]);
  ok(await priya.act("screening_template.save", { id: doorT, name: t.name, licenceType: t.licence_type, documents: t.documents, approval: "two", conditional: true }));
  const scr = (await one("select id from items where person_id = $1 and kind = 'screening'", [person.id])).id;
  no(await priya.act("item.move", { id: scr, to: "cleared" }), 409, /two people/);
  ok(await ruth.act("vetting.approve", { personId: person.id }));
  const r = await priya.act("item.move", { id: scr, to: "cleared" }); assert.doesNotMatch(JSON.stringify(r.data), /two people/);
});
await step("the assistant: rules answers work without AI, AI answers wait for Theo, and every answer is decided by a person", async () => {
  for (const kind of ["explain", "outstanding", "chaser", "template"]) assert.ok(ok(await priya.act("assist.run", { personId: person.id, kind })).output.title);
  no(await priya.act("assist.run", { personId: person.id, kind: "summary" }), 503, /Theo/);
  no(await marcus.act("assist.run", { personId: person.id, kind: "explain" }), 403);
  const a = (await one("select id from vetting_assists where person_id = $1 order by created_at limit 1", [person.id])).id;
  no(await priya.act("assist.decide", { id: a, decision: "rejected" }), 400); ok(await priya.act("assist.decide", { id: a, decision: "accepted" })); no(await priya.act("assist.decide", { id: a, decision: "rejected", reason: "Changed my mind" }), 409);
  assert.ok(await n("vetting_events where person_id = $1 and what like 'assistant%'", [person.id]) >= 5);
});
await step("the case timeline, the command centre, the audit report, and the officer's own view", async () => {
  ok(await priya.act("vetting.step", { personId: person.id, step: "identity", ownerId: (await one("select id from people where email = 'priya@harbour.example'")).id, dueOn: day(-1), delay: "Waiting for a clear photo" }));
  no(await priya.act("vetting.step", { personId: person.id, step: "right-to-work", state: "done", note: "Seen it myself" }), 409);
  const board = (await page("/office/passports")).html; assert.match(board, /Vetting steps past their due date/); assert.match(board, /Jade Okafor/);
  const report = await page(`/office/people/${person.id}/passport-report`); assert.equal(report.status, 200); assert.match(report.html, /Vetting audit report/); assert.match(report.html, /Passport shows her middle name/);
  assert.equal(report.html.includes("4 Quay Street"), false, "addresses are shortened in the report");
  assert.match((await page("/field/me", marcus)).html, /Your workforce passport/);
  ok(await priya.act("vetting.bulk", { personIds: [person.id], what: "start-recheck", dueOn: day(20) }));
  const jobs = await fetch(`${base}/api/jobs/daily`, { method: "POST", headers: { "x-job-secret": process.env.CRON_SECRET } }); assert.equal(jobs.status, 200);
});
await step("sharing officers' checks with clients is a setting, off until an administrator turns it on", async () => {
  assert.notEqual((await one("select settings->>'clientSeesCompliance' as v from organisations where id = $1", [org])).v, "true");
  assert.match((await page("/office/settings", ruth)).html, /Clients see their officers/);
});
// Leave the sign-in allowance as it was found, for the suites that follow.
await db.query("delete from rate_limits");
await db.end();
finish();
