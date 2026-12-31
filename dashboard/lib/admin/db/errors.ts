/** The innermost cause of a wrapped error, which is where the driver puts the database's own error. */
function rootCause(error: unknown): unknown {
  for (let depth = 0; depth < 4 && error instanceof Error && error.cause; depth++) error = error.cause;
  return error;
}

/** The PostgreSQL error inside a (possibly wrapped) driver error, or null. */
export function postgresError(error: unknown): { code: string; message: string } | null {
  const { code, message, severity } = (rootCause(error) ?? {}) as { code?: unknown; message?: unknown; severity?: unknown };
  return typeof code === 'string' && typeof severity === 'string' && typeof message === 'string' ? { code, message } : null;
}

/**
 * Logs why an action failed. Only the root cause: Drizzle's own message repeats
 * the whole query and its parameters, which can hold emails.
 */
export function logFailure(what: string, error: unknown) {
  const root = rootCause(error);
  const code = (root as { code?: unknown } | null | undefined)?.code;
  console.error(`${what} failed`, ...(typeof code === 'string' ? [code] : []), root instanceof Error ? root.message : String(root));
}
