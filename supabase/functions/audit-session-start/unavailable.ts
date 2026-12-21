/** Only failures that guarantee the session insert was not executed are retryable. */
export function isSchemaCacheUnavailable(error: unknown): boolean {
  const failure = error as { code?: string; message?: string } | null;
  return failure?.code === 'PGRST002' ||
    Boolean(failure?.message?.includes('Could not query the database for the schema cache'));
}