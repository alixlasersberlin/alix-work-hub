/** Readable text for anything thrown while writing the audit trail (database errors are plain objects). */
export function auditFailureText(error: unknown): string {
  if (error == null) return 'unknown';
  if (typeof error === 'string') return error || 'unknown';
  const failure = error as { message?: unknown; code?: unknown; details?: unknown; hint?: unknown } | null;
  const parts = [failure?.code, failure?.message, failure?.details, failure?.hint]
    .filter((part) => typeof part === 'string' && part.trim()) as string[];
  if (parts.length) return parts.join(' · ').slice(0, 500);
  try {
    const text = JSON.stringify(error);
    return text && text !== '{}' ? text.slice(0, 500) : 'unknown';
  } catch {
    return 'unknown';
  }
}

/** The audit trail must never surface as an app error: report the entry as not stored instead. */
export const AUDIT_UNAVAILABLE = { ok: false, skipped: 'audit_unavailable', retryable: true } as const;
