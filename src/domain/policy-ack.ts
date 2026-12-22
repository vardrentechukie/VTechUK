/**
 * Policy acknowledgement coverage. An acknowledgement belongs to one version of one policy, so publishing a new version
 * asks people again. Older records that only carry the policy title are matched on title and version.
 */
export type PolicyLite = { id: string; reference: string; title: string; version: string };
export type AckLite = { employeeId: string; policyReference?: string | null; policy?: string | null; version: string };
export type PersonLite = { id: string; name: string; number: string };

export const acknowledges = (ack: AckLite, policy: PolicyLite) => ack.version === policy.version && (ack.policyReference ? ack.policyReference === policy.reference : (ack.policy ?? "").trim().toLowerCase() === policy.title.trim().toLowerCase());

export function policyCoverage(policy: PolicyLite, people: PersonLite[], acks: AckLite[], outstandingLimit = 200) {
  const done = new Set(acks.filter((a) => acknowledges(a, policy)).map((a) => a.employeeId));
  const outstanding = people.filter((p) => !done.has(p.id));
  return {
    policyId: policy.id, reference: policy.reference, title: policy.title, version: policy.version,
    required: people.length, acknowledged: people.length - outstanding.length,
    percent: people.length ? Math.round(((people.length - outstanding.length) / people.length) * 100) : null,
    outstanding: outstanding.slice(0, outstandingLimit), outstandingTotal: outstanding.length,
  };
}
