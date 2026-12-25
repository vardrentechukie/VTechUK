// The field app in a real browser, with the connection cut. Needs a running server with freshly seeded data, Chrome, BASE and OWNER_DATABASE_URL.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import pg from "pg";
import { codeFor, fromBase32, slotAt } from "../../src/domain/totp.ts";
const base = process.env.BASE ?? "http://localhost:3000";
const db = new pg.Client({ connectionString: process.env.OWNER_DATABASE_URL }); await db.connect();
await db.query("select set_config('app.org_id', (select id::text from organisations where slug = 'harbour'), false)");
const n = async (sql, p = []) => (await db.query(sql, p)).rows[0];
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const errors = []; let failed = 0;
const step = async (name, work) => { try { await work(); console.log("ok   ", name); } catch (e) { failed += 1; console.log("FAIL ", name, "\n      ", e.message.slice(0, 700)); } };
const signIn = async (email, viewport) => { const c = await browser.newContext({ viewport, baseURL: base, permissions: ["geolocation"], geolocation: { latitude: 51.5, longitude: -0.1 } }); const p = await c.newPage(); p.on("pageerror", (e) => errors.push(`${p.url()} ${e.message.slice(0, 200)}`));
  await p.goto("/login"); await p.fill("#org", "harbour"); await p.fill("#email", email); if (await p.locator("#password").count()) await p.fill("#password", process.env.PASSWORD); await p.click("button:has-text('Sign in')"); await p.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20000 }); return { c, p }; };
const phone = { width: 390, height: 844 };
const m = await signIn("marcus@harbour.example", phone);
const dean = await signIn("dean@harbour.example", { width: 1360, height: 860 });
await m.p.waitForTimeout(6000); // let the service worker keep the field pages

await step("offline: pages still open, and an incident with a photo is kept on the phone", async () => {
  await m.c.setOffline(true);
  await m.p.goto("/field/report/incident"); await m.p.waitForSelector("text=No signal");
  const next = () => m.p.click(".report .footer button:has-text('Next'), .report .footer button:has-text('Skip')");
  await m.p.click(".kinds >> text=Break-in"); if (await m.p.locator("#site").inputValue() === "") await m.p.selectOption("#site", { index: 1 }); await m.p.fill("#place", "Bay 6"); await next();
  await m.p.click("text=Add a person"); await next(); await m.p.waitForSelector("text=Say something about person 1"); await m.p.fill("#clothing0", "Grey coat"); await next(); await next(); await m.p.fill("#body", "Door found open at Bay 6."); await m.p.click("text=Police called"); await m.p.fill("#title", "Written with no signal");
  await m.p.reload(); await m.p.waitForSelector("#body"); assert.equal(await m.p.inputValue("#body"), "Door found open at Bay 6.", "the draft survives closing the page");
  await m.p.setInputFiles("#files", { name: "door.png", mimeType: "image/png", buffer: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("pretend picture")]) });
  await next(); await m.p.waitForSelector(".check-over >> text=Grey coat"); await m.p.click("button:has-text('Send report')"); await m.p.waitForSelector(".next >> text=Saved on this phone"); await m.p.waitForSelector("text=2 waiting to send"); assert.equal(await m.p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("vardren.incident")).length), 0, "the draft goes once it is sent");
  assert.equal((await n("select count(*)::int as n from records where title = 'Written with no signal'")).n, 0);
});
await step("offline: lone-worker check-ins start and restart, and say nobody can see them", async () => {
  await m.p.goto("/field"); await m.p.click("text=Start check-ins"); await m.p.fill("#where", "Tank farm"); await m.p.selectOption("#every", "15"); await m.p.click("button:has-text('Start'):not(:has-text('check'))");
  await m.p.waitForSelector("text=the control room cannot see this yet"); await m.p.waitForTimeout(300); { const s = m.p.locator(".lone .slide"), b = await s.boundingBox(); await m.p.mouse.move(b.x + 30, b.y + 30); await m.p.mouse.down(); await m.p.mouse.move(b.x + b.width - 20, b.y + 32, { steps: 8 }); await m.p.mouse.up(); } await m.p.waitForSelector("text=4 waiting to send");
  await m.p.reload(); await m.p.waitForSelector("text=Next check-in");
});
await step("offline: asking for help says clearly that it has not been sent", async () => { await m.p.click("text=I need assistance"); await m.p.click("text=Yes, send for help"); await m.p.waitForSelector("text=This has NOT been sent"); await m.p.click("dialog[open] >> text=Close"); });
await step("back online: everything sends itself, in order, once, and the control room updates without reloading", async () => {
  await dean.p.goto("/control"); await dean.p.waitForTimeout(1500);
  await m.c.setOffline(false); await dean.p.waitForSelector("text=Marcus Bell needs assistance", { timeout: 20000 });
  await m.p.waitForSelector("text=Online", { timeout: 20000 });
  assert.deepEqual((await n("select data->'details'->>'kind' as kind, data->'details'->'people'->0->>'clothing' as coat from records where title = 'Written with no signal'")), { kind: "burglary", coat: "Grey coat" });
  assert.equal((await n("select count(*)::int as n from evidence where filename = 'door.png' and status = 'verified'")).n, 1);
  const lw = await n("select status, version from records where title = 'Tank farm'"); assert.equal(lw.status, "active"); assert.equal(lw.version, 2);
  assert.match((await n("select body from records where type = 'assistance_request'")).body, /Location: 51\.5/);
});
await step("a controller can take it, close it with a reason, and it leaves the board", async () => { await dean.p.click("article:has-text('needs assistance') >> text=I am dealing with it"); await dean.p.waitForSelector("text=Dean Whitlock is dealing with it"); await dean.p.click("article:has-text('needs assistance') >> button:has-text('Close')"); await dean.p.fill("dialog[open] textarea", "Spoke to him, he is safe"); await dean.p.click("dialog[open] button:has-text('Close')"); await dean.p.waitForSelector("text=needs assistance", { state: "detached" }); });
await step("a refused entry is kept on the phone with the reason", async () => {
  await m.c.setOffline(true); await m.p.goto("/field/report/occurrence"); await m.p.fill("#title", "At a site I have left"); const site = await m.p.locator("#site option").nth(1).getAttribute("value"); await m.p.selectOption("#site", site); await m.p.click("button:has-text('Send')"); await m.p.waitForSelector(".next >> text=Saved on this phone");
  const who = await n("select id, site_ids from people where display_name = 'Marcus Bell'"); await db.query("update people set site_ids = '{}' where id = $1", [who.id]);
  await m.c.setOffline(false); await m.p.waitForSelector("text=1 needs attention", { timeout: 25000 }); await m.p.click("text=1 needs attention"); await m.p.waitForSelector("text=You are not assigned to that site");
  await db.query("update people set site_ids = $2 where id = $1", [who.id, who.site_ids]); await m.p.click("dialog[open] >> text=Try again"); await m.p.waitForSelector("text=Online", { timeout: 25000 });
});
await step("signing out removes the saved pages", async () => { await m.p.goto("/field/me"); await m.p.click("text=Sign out"); await m.p.waitForURL("**/login"); await m.p.waitForTimeout(500); assert.deepEqual(await m.p.evaluate(async () => (await caches.keys()).filter((k) => k.includes("pages"))), []); });
await step("messages appear for the other person without reloading", async () => { const a = await signIn("ewa@harbour.example", phone); await a.p.goto("/field/messages"); await a.p.click("text=Eastgate Dock"); await dean.p.goto("/office/messages"); await dean.p.click("nav >> text=Eastgate Dock"); await a.p.waitForSelector("[role=log]"); await dean.p.waitForSelector("[role=log]"); await dean.p.waitForTimeout(1500); await a.p.fill("textarea", "Fence walk done"); await a.p.click("text=Send"); await dean.p.waitForSelector("text=Fence walk done", { timeout: 8000 }); });
if (process.env.GOOGLE_CLIENT_ID) await step("Google sign-in: only people already invited, and only into their own organisation", async () => {
  // Google's button is replaced by one that answers at once, and the server is started with GOOGLE_STAND_IN=1.
  const enter = async (email, org = "harbour") => {
    const c = await browser.newContext({ viewport: phone, baseURL: base }), p = await c.newPage();
    await p.route("https://accounts.google.com/gsi/client", (r) => r.fulfill({ contentType: "text/javascript", body: `window.google={accounts:{id:{initialize(o){this.cb=o.callback},renderButton(at){const b=document.createElement("button");b.type="button";b.textContent="Google stand-in";b.onclick=()=>this.cb({credential:${JSON.stringify(JSON.stringify({ sub: `g-${email}`, email, email_verified: true, hd: "example", iss: "", aud: "", exp: 0, iat: 0 }))}});at.append(b)}}}}` }));
    await p.goto("/login"); if (org) await p.fill("#org", org); await p.click("text=Google stand-in"); return { c, p };
  };
  const none = await enter("ewa@harbour.example", ""); await none.p.waitForSelector("text=Enter your organisation code first"); await none.c.close();
  const stranger = await enter("stranger@gmail.example"); await stranger.p.waitForSelector(".note.bad"); assert.match(stranger.p.url(), /login/); await stranger.c.close();
  const wrong = await enter("ewa@harbour.example", "northfield"); await wrong.p.waitForSelector(".note.bad"); assert.match(wrong.p.url(), /login/); await wrong.c.close();
  const direct = async (x) => (await fetch(`${base}/api/session/google`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify({ org: "harbour", credential: JSON.stringify({ sub: "x", email: "ewa@harbour.example", email_verified: true, hd: "example", ...x }) }) })).status;
  assert.deepEqual([await direct({ email_verified: false }), await direct({ hd: undefined }), await direct({ email: "alan@northfield.example" }), await direct({ sub: "" })], [403, 403, 403, 401]);
  const ewa = await enter("ewa@harbour.example"); await ewa.p.waitForURL(/field/, { timeout: 15000 }); await ewa.p.waitForSelector("text=Hi Ewa"); await ewa.c.close();
});
await step("covering part of a picture: nothing can be marked before it has loaded, and the copy really is black there", async () => {
  const { p, c } = await signIn("priya@harbour.example", { width: 1360, height: 900 }), inc = (await n("select id from records where title like 'Refrigerated%'")).id;
  const png = Buffer.from(await p.evaluate(async () => { const k = document.createElement("canvas"); k.width = 400; k.height = 240; const g = k.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, 400, 240); return Array.from(new Uint8Array(await (await new Promise((d) => k.toBlob(d, "image/png"))).arrayBuffer())); }));
  await p.goto(`/office/records/${inc}`); await p.setInputFiles("input[type=file]", { name: "plate.png", mimeType: "image/png", buffer: png }); await p.waitForSelector("text=arrived and matches"); const id = (await n("select id from evidence where filename = 'plate.png'")).id;
  let go; const held = new Promise((r) => { go = r; }); await p.route(`**/api/files/evidence/${id}`, async (r) => { await held; await r.continue(); }); await p.goto(`/office/evidence/${id}`); await p.click("text=Cover parts on a copy");
  const drag = async () => { const b = await p.locator("canvas").boundingBox(); await p.mouse.move(b.x + b.width * 0.1, b.y + b.height * 0.1); await p.mouse.down(); await p.mouse.move(b.x + b.width * 0.5, b.y + b.height * 0.5, { steps: 4 }); await p.mouse.up(); };
  await drag(); const save = p.locator("button:has-text('Save the copy')"); assert.equal(await save.isDisabled(), true); go(); await p.waitForSelector("text=Opening the picture", { state: "detached" }); assert.equal(await save.isDisabled(), true); await drag(); await save.click(); await p.waitForSelector("text=plate redacted.png");
  const copy = (await n("select id from evidence where parent_id = $1", [id])).id, seen = await p.evaluate(async (at) => { const i = await createImageBitmap(await (await fetch(at)).blob()), k = document.createElement("canvas"); k.width = i.width; k.height = i.height; const g = k.getContext("2d"); g.drawImage(i, 0, 0); return [[...g.getImageData(120, 72, 1, 1).data], [...g.getImageData(380, 220, 1, 1).data]]; }, `/api/files/evidence/${copy}`);
  assert.deepEqual(seen, [[0, 0, 0, 255], [255, 255, 255, 255]]); await c.close();
});
await step("rota: a manager builds one from a pattern, gives a reason for the warnings, publishes it, and the officer confirms on their phone", async () => {
  const { p, c } = await signIn("ruth@harbour.example", { width: 1360, height: 900 }), on = "button:has-text('Continue')";
  await p.goto("/office/shifts/build"); await p.waitForSelector("text=Choose a pattern"); await p.waitForTimeout(500); const days = await p.locator(".strip .worked, .strip .on").count(); assert.equal(days, 16);
  await p.click(on); await p.click(on); await p.selectOption("#site", { label: "Fenner Plant" });
  // Siobhan and Tomasz only: going back must not lose what was chosen.
  for (const who of ["Siobhan Doyle", "Tomasz Zielinski"]) await p.locator(".crew label", { hasText: who }).locator("input[type=checkbox]").check();
  await p.click("button:has-text('Back')"); await p.click(on); assert.equal(await p.locator(".crew input[type=checkbox]:checked").count(), 2);
  await p.click("button:has-text('Check for problems')"); await p.waitForSelector(".figures"); if (await p.locator("text=Leave out the blocked shifts").count()) { await p.click("text=Leave out the blocked shifts"); await p.waitForTimeout(1500); }
  const before = (await n("select count(*)::int as n from shifts")).n; await p.click(on); await p.click("text=Publish now"); assert.equal(await p.locator("#why").count(), 1);
  await p.fill("#why", "Checked by phone with both"); await p.locator("button.btn:has-text('Publish ')").last().click(); await p.waitForSelector("text=/Rota (saved|published)/", { timeout: 20000 });
  const made = (await n("select count(*)::int as n from shifts")).n - before; assert.ok(made > 0);
  const run = await n("select id from roster_runs order by created_at desc limit 1"); assert.equal((await n("select count(*)::int as n from shifts where run_id = $1 and published_at is not null", [run.id])).n, made);
  assert.ok((await n("select count(*)::int as n from shift_exceptions e join shifts s on s.id = e.shift_id where s.run_id = $1 and e.reason = 'Checked by phone with both'", [run.id])).n > 0);
  await c.close();
  const siobhan = await signIn("siobhan@harbour.example", phone); await siobhan.p.goto("/field/shifts"); const mine = async () => (await n("select count(*)::int as n from shifts s join shift_assignments a on a.shift_id = s.id join people x on x.id = a.person_id where s.run_id = $1 and x.display_name = 'Siobhan Doyle' and a.status = 'accepted'", [run.id])).n;
  assert.equal(await mine(), 0); await siobhan.p.locator(".shiftcard", { hasText: "Fenner Plant" }).filter({ hasText: "07:00" }).first().locator("button:has-text('Confirm')").click(); await siobhan.p.waitForTimeout(2000); assert.equal(await mine(), 1); await siobhan.c.close();
});
await step("the session cookie is locked to this address, only its hash is kept, and signing out ends a copy of it", async () => {
  const { p, c } = await signIn("ruth@harbour.example", { width: 1360, height: 900 }), k = (await c.cookies()).find((x) => x.name.endsWith("vardren_session")), visit = async (v) => (await fetch(`${base}/office`, { redirect: "manual", headers: { cookie: `${k.name}=${v}` } })).status;
  assert.equal(k.name, "__Host-vardren_session"); assert.ok(k.httpOnly && k.secure && k.sameSite === "Lax" && k.path === "/"); assert.equal((await n("select count(*)::int as n from sessions s where s::text like $1", [`%${k.value.split(".")[1]}%`])).n, 0); assert.equal(await visit(k.value), 200); await p.evaluate(() => fetch("/api/session", { method: "DELETE" })); assert.equal((await c.cookies()).filter((x) => x.name.endsWith("vardren_session")).length, 0); assert.equal(await visit(k.value), 307); await c.close();
});
await step("phones: the header and menu are fixed to the edges of the screen, clear of the notch and home bar, and only the page moves", async () => {
  for (const [who, header, menu, paths] of [["marcus@harbour.example", ".field-top", ".tabs", ["/field", "/field/shifts", "/field/me"]], ["ruth@harbour.example", ".top", ".rail", ["/office", "/control", "/office/shifts/setup", "/office/settings"]]]) for (const [viewport, insets] of [[{ width: 393, height: 852 }, { top: 59, bottom: 34, left: 0, right: 0 }], [{ width: 360, height: 740 }, { top: 0, bottom: 24, left: 0, right: 0 }]]) {
    const c = await browser.newContext({ viewport, baseURL: base, isMobile: true, hasTouch: true }), p = await c.newPage(), cdp = await c.newCDPSession(p); await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets });
    await p.goto("/login"); await p.fill("#org", "harbour"); await p.fill("#email", who); await p.fill("#password", process.env.PASSWORD); await p.click("button:has-text('Sign in')"); await p.waitForURL((u) => !u.pathname.startsWith("/login"));
    const see = () => p.evaluate(([h, n]) => { const a = document.querySelector(h).getBoundingClientRect(), z = document.querySelector(n).getBoundingClientRect(); return { top: a.top, end: Math.round(a.bottom), start: Math.round(z.top), bottom: Math.round(z.bottom), page: scrollY, wide: document.documentElement.scrollWidth, link: Math.round(innerHeight - document.querySelector(`${n} a`).getBoundingClientRect().bottom), first: document.querySelector(`${h} a`).getBoundingClientRect().top }; }, [header, menu]);
    for (const path of paths) { await p.goto(path); await p.waitForTimeout(200); const was = await see(); assert.equal(was.top, 0, path); assert.equal(was.bottom, viewport.height, path); assert.equal(was.wide, viewport.width, path); assert.ok(was.link >= insets.bottom && was.first >= insets.top, path); for (const by of [-420, 900, 900]) { await cdp.send("Input.synthesizeScrollGesture", { x: viewport.width / 2, y: viewport.height / 2, yDistance: by, speed: 3000 }); assert.deepEqual(await see(), was, path); } }
    await p.goto(menu === ".rail" ? "/office/messages" : "/field/messages"); await p.click(".channels a >> text=Eastgate Dock"); await p.waitForSelector(".composer"); const box = await p.locator(".composer").boundingBox(); assert.ok(box.y + box.height <= (await see()).start, "the box to write in is above the menu");
    if (menu === ".rail") { await p.click(".rail .more"); await p.click("#more >> text=Payroll"); await p.waitForURL("**/office/payroll"); await p.click(".top .me"); await p.waitForSelector("#account >> text=Sign out"); }
    await c.close();
  }
});
if (process.env.SURFACE === "all") await step("a new company's administrator signs in with a temporary password and replaces it", async () => {
  const slug = `temp-${Date.now()}`, enter = async (p, password) => { await p.goto("/login"); await p.waitForTimeout(300); if (await p.locator("text=Change").count()) await p.click("text=Change"); await p.fill("#org", slug); await p.fill("#email", "first@temp.example"); await p.fill("#password", password); await p.click("button:has-text('Sign in')"); };
  const oc = await browser.newContext({ viewport: { width: 1360, height: 900 }, baseURL: base }), o = await oc.newPage(); await o.goto("/login?platform=1"); await o.fill("#email", "ops@vardren.example"); await o.fill("#password", process.env.PASSWORD); await o.click("button:has-text('Sign in')"); await o.waitForURL("**/platform");
  await o.click("text=Add an organisation"); await o.fill("[name=legalName]", "Temp Example Ltd"); await o.fill("[name=slug]", slug); await o.fill("[name=adminName]", "First Admin"); await o.fill("[name=adminEmail]", "first@temp.example"); await o.fill("[name=password]", "Granite-Otter-51"); await o.click("text=Create and invite"); await o.waitForSelector("text=Their temporary password works until");
  const c = await browser.newContext({ viewport: { width: 1360, height: 900 }, baseURL: base }), p = await c.newPage(); await enter(p, "Granite-Otter-51"); await p.waitForURL("**/office/password");
  await p.fill("[name=password]", "My-Own-Words-77"); await p.fill("[name=again]", "My-Own-Words-77"); await p.click("text=Save my password"); await p.waitForURL("**/login?changed=1"); await p.waitForSelector("text=Your new password is saved");
  await enter(p, "Granite-Otter-51"); await p.waitForSelector("text=Those details do not match"); await enter(p, "My-Own-Words-77"); await p.waitForURL((u) => u.pathname === "/office"); assert.equal(await p.locator("text=temporary password").count(), 0); await o.reload(); assert.equal(await o.locator("text=First administrator").count(), 0); await oc.close(); await c.close();
});
await step("the feed: a tick filters at once, and the search is on every page", async () => {
  const { p, c } = await signIn("ruth@harbour.example", { width: 1360, height: 900 });
  await p.goto("/office"); await p.waitForTimeout(400); const all = await p.locator(".card").count(); await p.click("text=Serious or critical"); await p.waitForURL("**serious=1**"); await p.waitForFunction((n) => document.querySelectorAll(".card").length < n, all); assert.ok(await p.locator(".card").count());
  await p.goto("/office/people"); await p.fill(".sub input", "jamal"); await p.keyboard.press("Enter"); await p.waitForURL("**/office/records?q=jamal"); await p.waitForSelector("text=Forced shutter at Unit 12"); await p.click(".rail .more"); await p.click("#more >> text=Payroll"); await p.waitForURL("**/office/payroll"); await c.close();
});
await step("a manager reports an incident at a desk with a photo, then corrects it, and both are kept", async () => {
  const { p, c } = await signIn("ruth@harbour.example", { width: 1360, height: 900 }); await p.click(".top >> text=Log incident"); await p.click(".kinds >> text=Theft"); await p.click(".footer .btn:has-text('Next')"); await p.waitForSelector("text=Choose the site"); await p.selectOption("#site", { index: 1 }); await p.click("text=Weapon seen or used"); await p.waitForSelector("text=Marked as serious"); await p.click(".footer .btn:has-text('Next')");
  await p.click("text=Add a vehicle"); await p.fill("#plate0", "ab12 cde"); await p.click(".footer .btn:has-text('Next')"); await p.click("text=Add an item"); await p.fill("#item0", "Whisky"); await p.fill("#price0", "lots"); await p.click(".footer .btn:has-text('Next')"); await p.waitForSelector("text=write the value as a number"); await p.fill("#price0", "24.99"); await p.click(".footer .btn:has-text('Next')");
  await p.fill("#body", "Two bottles went in a bag."); await p.setInputFiles("#files", { name: "till.png", mimeType: "image/png", buffer: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("another picture")]) }); await p.click(".footer .btn:has-text('Next')"); await p.click("text=Send report"); await p.waitForURL((u) => /records\/[0-9a-f]{8}-/.test(u.pathname)); await p.waitForSelector("text=till.png"); await p.waitForSelector(".plate >> text=AB12 CDE");
  await p.waitForTimeout(500); await p.click("text=Correct this record"); await p.click(".report .link:has-text('People and vehicles')"); await p.fill("#plate0", "AB12 CDF"); for (let i = 0; i < 3; i += 1) await p.click(".footer .btn:has-text('Next')"); await p.fill("#reason", "Read the last letter wrong"); await p.click("text=Save the correction"); await p.waitForSelector("main > .page .panel >> text=AB12 CDF"); await p.click("text=What it said before"); await p.waitForSelector("text=Vehicle: AB12 CDE"); await c.close();
});
await step("own sign-in on a phone: a link from an email, an authenticator app, its code next time, and a recovery code without the phone", async () => {
  const shot = async (p, name) => { if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/a-${name}.png`, fullPage: true }); }, c = await browser.newContext({ viewport: phone, baseURL: base }), p = await c.newPage(), email = "priya@harbour.example"; p.on("pageerror", (e) => errors.push(e.message));
  await p.goto("/login"); await p.click("text=Forgotten it?"); await p.fill("#org", "harbour"); await p.fill("#email", email); await shot(p, "forgot"); await p.click("text=Email me a link"); await p.waitForSelector("text=on its way");
  const link = (await n("select payload->>'link' as l from outbox where payload->>'to' = $1 and payload->>'link' like '%/login/new#%' order by id desc limit 1", [email])).l; await p.goto(link.replace(/^https?:\/\/[^/]+/, base)); await p.waitForTimeout(400); assert.equal(new URL(p.url()).hash, "", "the secret leaves the address bar"); await p.fill("#password", "copper-lantern-fjord"); await p.fill("#again", "copper-lantern-fjord"); await shot(p, "new"); await p.click("text=Save my password"); await p.waitForURL("**/login?changed=1");
  const enter = async () => { await p.goto("/login"); await p.waitForTimeout(300); if (await p.locator("#org").count()) await p.fill("#org", "harbour"); await p.fill("#email", email); await p.fill("#password", "copper-lantern-fjord"); await p.click("button:has-text('Sign in')"); }; await enter(); await p.waitForURL("**/office"); await p.goto("/office/security"); await shot(p, "security");
  await p.click("text=Set it up"); await p.waitForSelector("img[alt^='QR code']"); await p.click("text=cannot scan it"); const secret = (await p.locator("details p.mono").innerText()).replace(/\s/g, ""); await shot(p, "setup"); await p.fill("#code", codeFor(fromBase32(secret), slotAt(Date.now()))); await p.click("text=Turn it on"); await p.waitForSelector("ul.codes"); const spare = await p.locator("ul.codes li").first().innerText(); await shot(p, "codes"); await p.click("text=I have saved them");
  const out = async () => { await p.evaluate(() => fetch("/api/session", { method: "DELETE" })); await db.query("update logins set totp_step = 0"); }; await out(); await enter(); await p.waitForSelector("text=Enter your code"); await shot(p, "code"); await p.fill("#code", "000000"); await p.click("text=Continue"); await p.waitForSelector("text=That code is not right"); await p.fill("#code", codeFor(fromBase32(secret), slotAt(Date.now()))); await p.click("text=Continue"); await p.waitForURL("**/office");
  await out(); await enter(); await p.click("text=I do not have my phone"); await p.fill("#code", spare); await p.click("text=Continue"); await p.waitForURL("**/office"); await p.goto("/office/security"); await p.waitForSelector("text=You have 9 recovery codes left"); assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), phone.width); await c.close();
});
await step("no page threw an error", () => assert.deepEqual([...new Set(errors)], []));
await browser.close(); await db.end();
process.exit(failed ? 1 : 0);
