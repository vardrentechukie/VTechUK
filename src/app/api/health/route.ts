export const dynamic = "force-dynamic";

/** Liveness only. It does not touch the database or reveal configuration. */
export function GET() {
  return Response.json({ ok: true });
}
