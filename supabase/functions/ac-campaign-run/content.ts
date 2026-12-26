import { escapeHtml } from '../_shared/security-core.ts';

export type Variant = { label: string; subject: string; body: string; weight: number };

export function campaignVariants(camp: any): Variant[] {
  if (!['email', 'sms', 'whatsapp'].includes(camp.channel_type)) throw new Error('Kampagnenkanal ungültig');
  const source = camp.is_ab_test ? camp.ab_variants : [{ label: 'A', subject: camp.subject, body: camp.body, weight: 1 }];
  if (!Array.isArray(source) || !source.length || source.length > 26) throw new Error('Kampagnenvarianten fehlen');
  const labels = new Set<string>();
  return source.map((v: any) => {
    const label = v.label ?? v.key;
    const subject = v.subject ?? '';
    const weight = Number(v.weight ?? 1);
    if (typeof label !== 'string' || !label.trim() || labels.has(label) ||
        typeof v.body !== 'string' || !v.body.trim() || v.body.length > 50000 ||
        typeof subject !== 'string' || subject.length > 300 || /[\r\n]/.test(subject) ||
        !Number.isFinite(weight) || weight <= 0) throw new Error('Kampagneninhalt oder Variante ungültig');
    labels.add(label);
    return { label, subject, body: v.body, weight };
  });
}

export function campaignEmailHtml(body: string): string {
  return escapeHtml(body).replace(/\r?\n/g, '<br/>');
}