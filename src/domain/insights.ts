import type { RegisterRecord } from "./registers.ts";
import { kindById } from "./registers.ts";

type IncidentLike = { ref: string; category: string; priority: string; status: string; title: string; summary?: string; zone?: string; reportedAt: string };
export type Count = { label: string; value: number };

const tally = (values: string[]): Count[] => {
  const map = new Map<string, number>();
  for (const value of values) map.set(value, (map.get(value) ?? 0) + 1);
  return [...map].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
};

export function incidentInsights(incidents: IncidentLike[], now: number, days = 30) {
  const since = now - days * 86400000;
  const recent = incidents.filter((item) => new Date(item.reportedAt).getTime() >= since);
  const byDay = new Map<string, number>();
  for (const item of recent) byDay.set(item.reportedAt.slice(0, 10), (byDay.get(item.reportedAt.slice(0, 10)) ?? 0) + 1);
  return {
    total: recent.length,
    open: recent.filter((item) => item.status !== "closed").length,
    byCategory: tally(recent.map((item) => item.category)),
    byPriority: tally(recent.map((item) => item.priority)),
    busiestDay: [...byDay].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0] ?? null,
    hotspots: tally(recent.map((item) => item.zone ?? "").filter(Boolean)).slice(0, 5),
  };
}

export function registerInsights(records: RegisterRecord[]) {
  return {
    byKind: tally(records.map((record) => kindById(record.kind)?.plural ?? record.kind)),
    openCases: records.filter((record) => record.kind === "case" && record.status !== "CAS-C").length,
    activeExclusions: records.filter((record) => record.kind === "exclusion" && record.status === "EXC-05").length,
    unverifiedEvidence: records.filter((record) => record.kind === "evidence" && !record.fields.sha256).length,
  };
}

export type SearchHit = { ref: string; kind: string; title: string; detail: string };

export function searchAll(query: string, incidents: IncidentLike[], records: RegisterRecord[], limit = 50): SearchHit[] {
  const needle = query.trim().toLowerCase();
  if (needle.length < 2) return [];
  const hits: SearchHit[] = [];
  for (const item of incidents) {
    if (`${item.ref} ${item.title} ${item.summary ?? ""} ${item.category} ${item.zone ?? ""}`.toLowerCase().includes(needle)) hits.push({ ref: item.ref, kind: "Incident", title: item.title, detail: `${item.category} · ${item.priority} · ${item.status}` });
  }
  for (const record of records) {
    const kind = kindById(record.kind);
    if (`${record.ref} ${Object.values(record.fields).join(" ")}`.toLowerCase().includes(needle)) hits.push({ ref: record.ref, kind: kind?.label ?? record.kind, title: record.fields.title || kind?.label || record.ref, detail: kind?.statuses.find((status) => status.code === record.status)?.label ?? record.status });
  }
  return hits.slice(0, limit);
}
