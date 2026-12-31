/** The PostgreSQL error inside a (possibly wrapped) driver error, or null. */
export function postgresError(error: unknown): { code: string; message: string } | null {
  for (let e: unknown = error, depth = 0; e && depth < 4; e = (e as { cause?: unknown }).cause, depth++) {
    const { code, message, severity } = e as { code?: unknown; message?: unknown; severity?: unknown };
    if (typeof code === 'string' && typeof severity === 'string' && typeof message === 'string') return { code, message };
  }
  return null;
}

/**
 * Logs why a database action failed. Only the root cause: Drizzle's own message
 * repeats the whole query and its parameters, which can hold emails.
 */
export function logDbFailure(what: string, error: unknown) {
  let root = error;
  for (let depth = 0; depth < 4 && root instanceof Error && root.cause; depth++) root = root.cause;
  const code = (root as { code?: unknown } | null)?.code;
  console.error(`${what} failed`, ...(typeof code === 'string' ? [code] : []), root instanceof Error ? root.message : String(root));
}
