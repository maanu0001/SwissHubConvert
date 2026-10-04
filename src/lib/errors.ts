/** Errors with a stable code and a user-facing (German, Swiss spelling) message. */
export class UserError extends Error {
  constructor(public code: string, message: string, public status = 400) {
    super(message);
  }
}

export function jsonError(e: unknown): Response {
  if (e instanceof UserError) {
    return Response.json({ error: { code: e.code, message: e.message } }, { status: e.status });
  }
  console.error("[api] unexpected error:", e instanceof Error ? e.stack : e);
  return Response.json({ error: { code: "internal", message: "Interner Fehler. Bitte später erneut versuchen." } }, { status: 500 });
}
