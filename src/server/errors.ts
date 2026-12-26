import { logError } from "./log";
export class HttpError extends Error {
  constructor(readonly status: 400 | 401 | 403 | 404 | 409 | 410 | 413 | 429 | 503, message: string, readonly extra: { code?: string; issues?: { path: string; message: string }[]; /** What the rota rules found, so the screen can explain each one. */ conflicts?: { rule: string; message: string; blocking: boolean }[] } = {}) {
    super(message);
  }
}
export const refuse = (message = "You do not have access to do that") => new HttpError(403, message);
export const notFoundError = (what = "That entry") => new HttpError(404, `${what} was not found, or you do not have access to it`);

export function errorResponse(error: unknown): Response {
  if (error instanceof HttpError) return Response.json({ error: error.message, ...error.extra }, { status: error.status });
  // Database refusals that a person can act on. Details stay in the log.
  const code = (error as { code?: string } | null)?.code;
  if (code === "23505") return Response.json({ error: "That already exists." }, { status: 409 });
  if (code === "23503") return Response.json({ error: "Something this refers to does not exist in your organisation." }, { status: 400 });
  logError("a request failed", error);
  return Response.json({ error: "Something went wrong on our side. Try again." }, { status: 500 });
}
