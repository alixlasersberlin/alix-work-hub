/** Only failures that guarantee the session insert was not executed are retryable. */
export function isSchemaCacheUnavailable(error: unknown): boolean {
  const failure = error as { code?: string; message?: string } | null;
  return failure?.code === 'PGRST002' ||
    Boolean(failure?.message?.includes('Could not query the database for the schema cache'));
}

/**
 * Cloudflare answers 521/522/523 when it cannot reach the database origin at all,
 * so the insert never arrived and a retry cannot create a second session.
 */
export function isOriginUnreachable(error: unknown): boolean {
  const failure = error as { status?: unknown; error_code?: unknown } | null;
  return [failure?.status, failure?.error_code].some((code) => [521, 522, 523].includes(Number(code)));
}
