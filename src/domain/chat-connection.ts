/** What the connection is doing, in words. Live means the instant-update socket is connected; otherwise messages arrive on a short refresh. */
export function connectionState(input: { online: boolean; live: boolean; queued: number; failed: number }) {
  if (!input.online) return { tone: "critical" as const, label: input.queued || input.failed ? `Offline. ${input.queued + input.failed} waiting to send` : "Offline. Messages will send when you reconnect" };
  if (input.failed) return { tone: "warning" as const, label: `${input.failed} not sent. Retrying` };
  if (input.queued) return { tone: "warning" as const, label: `Sending ${input.queued}…` };
  if (!input.live) return { tone: "warning" as const, label: "Updating every few seconds (live updates unavailable)" };
  return { tone: "ok" as const, label: "Connected" };
}

