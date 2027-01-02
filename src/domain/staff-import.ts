import { parseCsv, readDate } from "./csv-in.ts";
import type { Role } from "./access.ts";

/** Turning a staff spreadsheet into people. Pure rules: the browser shows the result and the server runs the same checks again. */
export type StaffRow = { displayName: string; email: string; role: Exclude<Role, "administrator">; jobTitle: string; employeeNo: string; team: string; startsOn: string | null; sites: string[]; licenceNumber: string; licenceType: string; licenceExpires: string | null };
export type ReadRow = { line: number; row: StaffRow; problems: string[] };
export const maxStaffRows = 300;
export const staffColumns = ["Name", "Email", "Role", "Job title", "Payroll number", "Team", "Start date", "Sites", "SIA licence number", "SIA licence type", "SIA licence expiry"] as const;
export const staffTemplate = [[...staffColumns], ["Alex Example", "alex@example.com", "Officer", "Security officer", "1001", "Nights", "06/01/2027", "Eastgate Dock; Mill Lane", "1234 5678 9012 3456", "Security Guarding", "31/08/2028"]];
/** Other names companies use for the same column. */
const known: Record<keyof Omit<StaffRow, "sites"> | "sites" | "first" | "last", string[]> = {
  displayName: ["name", "full name", "employee", "employee name", "officer", "staff name"], first: ["first name", "forename", "given name"], last: ["last name", "surname", "family name"], email: ["email", "email address", "work email", "e-mail"],
  role: ["role", "access", "vardren role"], jobTitle: ["job title", "title", "position", "job"], employeeNo: ["payroll number", "employee number", "employee no", "staff number", "payroll no", "id"], team: ["team", "group", "department"],
  startsOn: ["start date", "started", "date started", "first day"], sites: ["sites", "site", "location", "locations"], licenceNumber: ["sia licence number", "sia licence", "sia number", "licence number", "sia badge", "sia badge number", "licence no"],
  licenceType: ["sia licence type", "licence type", "sector", "sia sector"], licenceExpires: ["sia licence expiry", "licence expiry", "sia expiry", "expiry", "expiry date", "sia expiry date"],
};
export const siaTypes = ["SIA Security Guarding", "SIA Door Supervision", "SIA CCTV", "SIA Close Protection", "SIA Cash and Valuables in Transit", "SIA Key Holding", "SIA Non-Front Line", "SIA Vehicle Immobilisation (Northern Ireland)"] as const;
const typeOf = (v: string) => (!v ? "" : /non.?front|\bnfl\b/i.test(v) ? siaTypes[6] : /immobil/i.test(v) ? siaTypes[7] : /door|\bds\b/i.test(v) ? siaTypes[1] : /cctv|surveillance|\bpss\b/i.test(v) ? siaTypes[2] : /close|\bcp\b/i.test(v) ? siaTypes[3] : /cash|transit|cvit/i.test(v) ? siaTypes[4] : /key/i.test(v) ? siaTypes[5] : /guard|\bsg\b/i.test(v) ? siaTypes[0] : null);
export const licenceDigits = (v: string) => v.replace(/[\s-]/g, "");
export const spaced = (v: string) => licenceDigits(v).replace(/(.{4})(?=.)/g, "$1 ");

export function readStaff(text: string): { rows: ReadRow[]; problem: string | null; ignored: string[] } {
  const [head, ...body] = parseCsv(text);
  if (!head) return { rows: [], problem: "Paste the rows, or choose a file.", ignored: [] };
  const names = head.map((h) => h.toLowerCase().replace(/[*_]/g, " ").replace(/\s+/g, " ").trim()), at = Object.fromEntries(Object.entries(known).map(([k, list]) => [k, names.findIndex((n) => list.includes(n))])) as Record<keyof typeof known, number>;
  if (at.email < 0 || (at.displayName < 0 && at.first < 0)) return { rows: [], problem: "The first row has to be the column names, with at least Name and Email.", ignored: [] };
  if (body.length > maxStaffRows) return { rows: [], problem: `That is ${body.length} people. Bring in up to ${maxStaffRows} at a time.`, ignored: [] };
  const seen = new Map<string, number>(), numbers = new Map<string, number>(), cell = (r: string[], k: keyof typeof known) => (at[k] < 0 ? "" : (r[at[k]] ?? "").trim());
  const rows = body.map((r, i): ReadRow => {
    const line = i + 2, problems: string[] = [], email = cell(r, "email").toLowerCase(), roleText = cell(r, "role").toLowerCase(), number = licenceDigits(cell(r, "licenceNumber")), type = typeOf(cell(r, "licenceType"));
    const name = (cell(r, "displayName") || `${cell(r, "first")} ${cell(r, "last")}`).replace(/\s+/g, " ").trim(), date = (k: "startsOn" | "licenceExpires", label: string) => { const v = cell(r, k), d = v ? readDate(v) : null; if (v && !d) problems.push(`${label} “${v}” is not a date. Use 31/12/2027`); return d; };
    const role = !roleText || /officer|guard|steward|door/.test(roleText) ? "officer" : /supervisor|team lead|manager/.test(roleText) ? "supervisor" : /control/.test(roleText) ? "controller" : null;
    if (name.length < 2) problems.push("There is no name");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) problems.push(email ? `“${email}” is not an email address` : "There is no email address");
    if (/admin/.test(roleText)) problems.push("Administrators are invited one at a time, from People"); else if (!role) problems.push(`Role “${cell(r, "role")}” is not Officer, Supervisor or Controller`);
    if (seen.has(email)) problems.push(`The same email is on line ${seen.get(email)}`); else if (email) seen.set(email, line);
    if (number && !/^\d{16}$/.test(number)) problems.push(/e\+|\.\d*e/i.test(cell(r, "licenceNumber")) ? "The spreadsheet has shortened the licence number. Format that column as text" : "An SIA licence number has 16 digits");
    else if (number && numbers.has(number)) problems.push(`The same licence number is on line ${numbers.get(number)}`); else if (number) numbers.set(number, line);
    if (type === null) problems.push(`Licence type “${cell(r, "licenceType")}” is not one we know`);
    const licenceExpires = date("licenceExpires", "Licence expiry");
    if (number && !licenceExpires && !cell(r, "licenceExpires")) problems.push("The licence has no expiry date");
    return { line, problems, row: { displayName: name.slice(0, 120), email, role: role ?? "officer", jobTitle: cell(r, "jobTitle").slice(0, 100), employeeNo: cell(r, "employeeNo").slice(0, 40), team: cell(r, "team").slice(0, 60), startsOn: date("startsOn", "Start date"), sites: [...new Set(cell(r, "sites").split(/[;|\n]/).map((s) => s.trim()).filter(Boolean))], licenceNumber: number, licenceType: type || siaTypes[0], licenceExpires } };
  });
  const used = new Set(Object.values(at)), ignored = head.filter((h, i) => h && !used.has(i));
  return { rows, problem: rows.length ? null : "There are no people under the column names.", ignored };
}
