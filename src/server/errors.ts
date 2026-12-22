export class HttpError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 409,
    message: string,
    readonly issues?: unknown,
  ) {
    super(message);
  }
}

export function errorResponse(error: unknown): Response {
  if (error instanceof HttpError) {
    return Response.json({ error: error.message, issues: error.issues ?? null }, { status: error.status });
  }
  // Never echo internal details to the browser. The full error goes to Cloud Logging.
  console.error(error);
  return Response.json({ error: "Something went wrong. Try again." }, { status: 500 });
}
