// Signs in as each role against a running development server, and counts what passed.
import assert from "node:assert/strict";
export const base = process.env.BASE ?? "http://localhost:3000";
let passed = 0, failed = 0;
export const step = async (name, work) => { try { await work(); passed += 1; console.log("ok   ", name); } catch (e) { failed += 1; console.log("FAIL ", name, "\n      ", String(e.message).split("\n").slice(0, 6).join("\n       ")); } };
export async function login(org, email) {
  const r = await fetch(`${base}/api/session`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify({ dev: { org, email } }) });
  assert.equal(r.status, 200, `${email} signs in: ${await r.clone().text()}`);
  return { ...as(r.headers.get("set-cookie").split(";")[0]), home: (await r.json()).home };
}
/** Someone who already has a cookie. */
export function as(cookie) {
  const call = async (path, body, method = "POST", headers = {}) => { const x = await fetch(base + path, { method, redirect: "manual", headers: { cookie, origin: base, ...(body && !headers["content-type"] ? { "content-type": "application/json" } : {}), ...headers }, body: body && (headers["content-type"] ? body : JSON.stringify(body)) }); const text = await x.text(); let data; try { data = JSON.parse(text); } catch { data = text; } return { status: x.status, data, headers: x.headers }; };
  return { cookie, call, act: (name, input) => call(`/api/act/${name}`, input), get: (path) => call(path, null, "GET") };
}
export const ok = (r, what = "") => { assert.equal(r.status, 200, `${what} ${r.status} ${JSON.stringify(r.data).slice(0, 300)}`); return r.data; };
export const no = (r, status, match) => { assert.equal(r.status, status, JSON.stringify(r.data).slice(0, 300)); if (match) assert.match(JSON.stringify(r.data), match); };
export const finish = () => { console.log(`\n${passed} passed, ${failed} failed`); process.exitCode = failed ? 1 : 0; };
