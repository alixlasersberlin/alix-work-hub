// Warnmeldungen der Sicherung: genau ein Empfänger, je Anlass höchstens eine Mail, Unklares wird nie wiederholt.
import { ALERT_RECIPIENT, alertLabel, mailOutcome, type MailOutcome } from "./rules.ts";

export interface Alert { id: string; dedupe_key: string; kind: string; run_id: string | null; message: string; created_at: string }
export type Send = (body: Record<string, unknown>) => Promise<number | null>;

export function alertMail(a: Alert): Record<string, unknown> {
  return {
    templateName: "backup-failure-alert",
    recipientEmail: ALERT_RECIPIENT,
    idempotencyKey: `backup-alert-${a.dedupe_key}`,
    templateData: {
      backup_id: a.run_id ?? "–",
      backup_type: "automated",
      backup_scope: "full",
      failure_kind: alertLabel(a.kind),
      backup_status: a.kind,
      integrity_status: "nicht bestätigt",
      error_message: a.message,
      occurred_at: a.created_at,
      source: "Hetzner-Sicherung (Überwachung)",
    },
  };
}

export async function sendAlerts(rpc: (name: string, args: Record<string, unknown>) => Promise<any>, send: Send): Promise<Record<MailOutcome, number>> {
  const out: Record<MailOutcome, number> = { sent: 0, failed: 0, uncertain: 0 };
  const alerts = (await rpc("backup_alert_claim", {})) as Alert[];
  for (const a of alerts ?? []) {
    let status: number | null = null;
    try { status = await send(alertMail(a)); } catch { status = null; }
    const result = mailOutcome(status);
    out[result] += 1;
    await rpc("backup_alert_result", { p_id: a.id, p_status: result });
  }
  return out;
}
