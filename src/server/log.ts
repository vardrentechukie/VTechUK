import "server-only";
/** Errors go to the log without what anyone typed. A database message can repeat a value, such as an email address that already exists, so only its kind, its code and where it happened are kept. */
export function logError(what: string, error: unknown): void {
  const e = error as { name?: string; code?: string; message?: string; stack?: string; table?: string; constraint?: string; routine?: string; digest?: string } | null, database = Boolean(e?.routine || /^[0-9A-Z]{5}$/.test(e?.code ?? ""));
  const message = String(e?.message ?? "").split("\n")[0].replace(/"[^"]*"|'[^']*'|\([^)]*\)=\([^)]*\)/g, "…").replace(/[^\s@]+@[^\s@]+/g, "…").slice(0, 200);
  console.error(what, JSON.stringify({ kind: e?.name, code: e?.code, table: e?.table, constraint: e?.constraint, digest: e?.digest, message: database ? message.replace(/:.*/, "") : message, at: String(e?.stack ?? "").split("\n").filter((l) => /^\s+at /.test(l)).slice(0, 6).map((l) => l.trim()) }));
}
