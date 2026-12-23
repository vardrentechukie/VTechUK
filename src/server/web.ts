import "server-only";
import { HttpError, errorResponse } from "./errors";

/** Browsers send Origin with every write. It must be the address they are visiting. */
export function sameOrigin(req: Request): void {
  const origin = req.headers.get("origin");
  const host = req.headers.get("host");
  if (!origin || !host || !URL.canParse(origin) || new URL(origin).host !== host) throw new HttpError(403, "That request came from another site");
}
export async function readJson(req: Request, max = 100_000): Promise<unknown> {
  const text = await req.text();
  if (text.length > max) throw new HttpError(413, "That is too much text to send at once");
  try { return text ? JSON.parse(text) : {}; } catch { throw new HttpError(400, "That could not be read"); }
}
/** The caller's address. Google's load balancer appends "client, balancer", so only the second from last can be trusted. */
export function callerAddress(req: Request): string {
  const list = (req.headers.get("x-forwarded-for") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return list.at(process.env.BEHIND_LOAD_BALANCER === "1" ? -2 : -1) ?? "unknown";
}
type Handler<C> = (req: Request, context: C) => Promise<Response | object | void>;
export const route = <C>(handler: Handler<C>, write = false) => async (req: Request, context: C): Promise<Response> => {
  try {
    if (write) sameOrigin(req);
    const result = await handler(req, context);
    return result instanceof Response ? result : Response.json(result ?? { ok: true });
  } catch (error) {
    return errorResponse(error);
  }
};
export const csvResponse = (name: string, csv: string) => new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${name}"`, "cache-control": "no-store" } });
