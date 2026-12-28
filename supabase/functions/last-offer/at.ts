// ALIX Last Offer Management – Alix Austria: gesonderter Übernahmefall je Angebot.
// Nur Entwurf und Nachweise: kein Angebot, kein Kunde, keine Sperre und kein Versand wird berührt; geschrieben wird ausschließlich lo_at_takeovers und das Protokoll.
import { z } from 'npm:zod@3';
import { customersWithOrders, orderProblem } from './eligibility.ts';
import { atGermanCustomerProblem, atTakeoverMissing, AT_CONFIRM_PHRASE, AT_SOURCE, isOpenOffer } from '../_shared/last-offer-rules.ts';

export interface AtCtx {
  /** Liest mit den Rechten des angemeldeten Super Admins. */
  caller: any;
  /** Schreibt ausschließlich Übernahmefälle. */
  admin: any;
  userId: string;
  audit: (userId: string, action: string, recordId: string | null, details: Record<string, unknown>) => Promise<boolean>;
  json: (body: unknown, status?: number) => Response;
}
const uuid = z.string().uuid();

export async function handleAt(action: string, body: any, ctx: AtCtx): Promise<Response> {
  const { admin, userId, audit, json } = ctx;
  const access = { caller: ctx.caller };
    const { data: atTenant } = await admin.from('tenants').select('id').eq('code', 'AT').maybeSingle();
    if (!atTenant) return json({ error: 'Mandant Alix Austria nicht gefunden' }, 503);
    const offerCols = 'id,offer_number,offer_date,customer_id,customer_name,total_gross,status,accepted_at,declined_at,signed_at,signature_signed_at,tenant_id';
    const openAtOffer = async (id: string) => {
      const { data: o } = await access.caller.from('offers').select(offerCols).eq('id', id).maybeSingle();
      if (!o) return { error: 'Originalangebot nicht zugänglich' } as const;
      if (o.tenant_id !== atTenant.id) return { error: 'Dieser Prozess gilt nur für Angebote des Mandanten Alix Austria' } as const;
      const problem = orderProblem(o.customer_id, await customersWithOrders(access.caller, [o.customer_id]));
      if (problem) return { error: problem } as const;
      const { data: oc } = await access.caller.from('offer_outcomes').select('outcome').eq('offer_number', o.offer_number).limit(1);
      if (!isOpenOffer(o, oc?.[0]?.outcome)) return { error: 'Originalangebot ist nicht mehr offen' } as const;
      return { offer: o } as const;
    };
    const germanCustomer = async (id: string, atCustomerId: string | null) => {
      const { data: c } = await access.caller.from('customers').select('id,company_name,contact_name,source_system').eq('id', id).maybeSingle();
      const problem = atGermanCustomerProblem(c, atCustomerId);
      return problem ? { error: problem } as const : { customer: c!, name: String(c!.company_name || c!.contact_name || 'Kunde') } as const;
    };

    if (action === 'at_overview') {
      const offers: any[] = [];
      for (let from = 0; ; from += 500) {
        const { data, error } = await access.caller.from('offers').select(offerCols).eq('tenant_id', atTenant.id).eq('status', 'draft').order('offer_date', { ascending: true, nullsFirst: false }).order('id').range(from, from + 499);
        if (error) return json({ error: 'Austria-Angebote nicht lesbar' }, 500);
        offers.push(...(data ?? []));
        if (!data || data.length < 500) break;
      }
      const outcomes = new Map<string, string>();
      const numbers = offers.map((o) => o.offer_number);
      for (let i = 0; i < numbers.length; i += 200) {
        const { data } = await access.caller.from('offer_outcomes').select('offer_number,outcome').in('offer_number', numbers.slice(i, i + 200));
        for (const r of data ?? []) outcomes.set(r.offer_number, r.outcome);
      }
      const { data: cases, error: ce } = await admin.from('lo_at_takeovers').select('*').order('created_at', { ascending: false }).limit(1000);
      if (ce) return json({ error: 'Übernahmefälle nicht lesbar' }, 500);
      const blocked = await customersWithOrders(access.caller, offers.map((o) => o.customer_id));
      return json({
        ok: true, confirm_phrase: AT_CONFIRM_PHRASE,
        open_offers: offers.filter((o) => isOpenOffer(o, outcomes.get(o.offer_number)) && !orderProblem(o.customer_id, blocked)).map((o) => ({ id: o.id, number: o.offer_number, date: o.offer_date, customer: o.customer_name, gross: Number(o.total_gross) })),
        cases: (cases ?? []).map((c: any) => ({ ...c, tax_rate: c.tax_rate === null ? null : Number(c.tax_rate), missing: atTakeoverMissing({ ...c, tax_rate: c.tax_rate === null ? null : Number(c.tax_rate) }) })),
      });
    }

    if (action === 'at_customer_search') {
      const p = z.object({ q: z.string().trim().min(2).max(80) }).safeParse(body);
      if (!p.success) return json({ error: 'Bitte mindestens zwei Zeichen eingeben' }, 400);
      const q = p.data.q.replace(/[%_,()\\]/g, ' ').trim();
      if (q.length < 2) return json({ ok: true, customers: [] });
      const { data, error } = await access.caller.from('customers').select('id,company_name,contact_name,source_system')
        .neq('source_system', AT_SOURCE).or(`company_name.ilike.%${q}%,contact_name.ilike.%${q}%`).order('company_name').limit(15);
      if (error) return json({ error: 'Kundensuche fehlgeschlagen' }, 500);
      return json({ ok: true, customers: (data ?? []).map((c: any) => ({ id: c.id, name: c.company_name || c.contact_name || 'Kunde', contact: c.company_name ? c.contact_name : null })) });
    }

    const text = (max: number) => z.string().trim().max(max).nullable().optional();
    if (action === 'at_case_save') {
      const p = z.object({
        id: uuid.optional(), offer_id: uuid.optional(), de_customer_id: uuid.nullable().optional(),
        authorized_entity: text(200), authorization_evidence: text(1000), tax_rule: text(1000), tax_rate: z.number().finite().min(0).max(100).nullable().optional(),
        tax_confirmed_by: text(200), tax_evidence: text(1000), case_evidence: text(1000), note: text(2000),
      }).safeParse(body);
      if (!p.success || (!p.data.id && !p.data.offer_id)) return json({ error: 'Ungültige Eingabe' }, 400);
      let row: any;
      if (p.data.id) {
        const { data } = await admin.from('lo_at_takeovers').select('*').eq('id', p.data.id).maybeSingle();
        if (!data) return json({ error: 'Übernahmefall nicht gefunden' }, 404);
        if (data.status !== 'draft') return json({ error: 'Nur ein Entwurf kann bearbeitet werden' }, 409);
        row = data;
      } else {
        const o = await openAtOffer(p.data.offer_id!);
        if ('error' in o) return json({ error: o.error }, 409);
        const { data, error } = await admin.from('lo_at_takeovers').insert({ original_offer_id: o.offer.id, original_offer_number: o.offer.offer_number, at_customer_id: o.offer.customer_id, at_customer_name: o.offer.customer_name, status: 'draft', created_by: userId, updated_by: userId }).select('*').single();
        if (error || !data) return json({ error: error?.code === '23505' ? 'Zu diesem Angebot gibt es bereits einen laufenden Übernahmefall' : 'Übernahmefall nicht angelegt' }, error?.code === '23505' ? 409 : 500);
        row = data;
        await audit(userId, 'at_case_created', row.id, { original: row.original_offer_number });
      }
      const patch: Record<string, unknown> = { updated_by: userId, updated_at: new Date().toISOString() };
      for (const k of ['authorized_entity', 'authorization_evidence', 'tax_rule', 'tax_confirmed_by', 'tax_evidence', 'case_evidence', 'note'] as const) if (p.data[k] !== undefined) patch[k] = p.data[k] || null;
      if (p.data.tax_rate !== undefined) patch.tax_rate = p.data.tax_rate;
      if (p.data.de_customer_id !== undefined) {
        if (p.data.de_customer_id === null) { patch.de_customer_id = null; patch.de_customer_name = null; }
        else {
          const g = await germanCustomer(p.data.de_customer_id, row.at_customer_id);
          if ('error' in g) return json({ error: g.error }, 409);
          patch.de_customer_id = g.customer.id; patch.de_customer_name = g.name;
        }
      }
      const { data: saved, error } = await admin.from('lo_at_takeovers').update(patch).eq('id', row.id).eq('status', 'draft').select('*').maybeSingle();
      if (error || !saved) return json({ error: 'Übernahmefall nicht gespeichert' }, 500);
      await audit(userId, 'at_case_saved', row.id, { original: row.original_offer_number, fields: Object.keys(patch).filter((k) => !k.startsWith('updated_')) });
      const rate = saved.tax_rate === null ? null : Number(saved.tax_rate);
      return json({ ok: true, case: { ...saved, tax_rate: rate, missing: atTakeoverMissing({ ...saved, tax_rate: rate }) } });
    }

    if (action === 'at_case_confirm') {
      const p = z.object({ id: uuid, confirm_phrase: z.string() }).safeParse(body);
      if (!p.success) return json({ error: 'Ungültige Eingabe' }, 400);
      if (p.data.confirm_phrase !== AT_CONFIRM_PHRASE) return json({ error: `Bitte exakt „${AT_CONFIRM_PHRASE}“ eingeben` }, 400);
      const { data: row } = await admin.from('lo_at_takeovers').select('*').eq('id', p.data.id).maybeSingle();
      if (!row) return json({ error: 'Übernahmefall nicht gefunden' }, 404);
      if (row.status !== 'draft') return json({ error: 'Nur ein Entwurf kann bestätigt werden' }, 409);
      const missing = atTakeoverMissing({ ...row, tax_rate: row.tax_rate === null ? null : Number(row.tax_rate) });
      if (missing.length) return json({ error: 'Bestätigung nicht möglich – Voraussetzungen fehlen', blockers: missing }, 409);
      // Unmittelbar vor der Bestätigung erneut prüfen: Angebot noch offen, deutsche Kundenanlage weiterhin getrennt.
      const o = await openAtOffer(row.original_offer_id);
      if ('error' in o) return json({ error: o.error }, 409);
      const g = await germanCustomer(row.de_customer_id, o.offer.customer_id);
      if ('error' in g) return json({ error: g.error }, 409);
      if (!(await audit(userId, 'at_case_confirm_requested', row.id, { original: row.original_offer_number }))) return json({ error: 'Protokoll nicht speicherbar; nicht bestätigt' }, 503);
      const now = new Date().toISOString();
      const { data: done, error } = await admin.from('lo_at_takeovers').update({ status: 'confirmed', confirmed_by: userId, confirmed_at: now, updated_by: userId, updated_at: now }).eq('id', row.id).eq('status', 'draft').select('id').maybeSingle();
      if (error || !done) return json({ error: 'Bestätigung nicht gespeichert' }, 500);
      await audit(userId, 'at_case_confirmed', row.id, { original: row.original_offer_number, de_customer_id: row.de_customer_id, authorized_entity: row.authorized_entity, tax_rate: Number(row.tax_rate) });
      return json({ ok: true });
    }

    if (action === 'at_case_cancel') {
      const p = z.object({ id: uuid, reason: z.string().trim().min(5).max(500) }).safeParse(body);
      if (!p.success) return json({ error: 'Ungültige Eingabe – bitte Grund angeben' }, 400);
      const now = new Date().toISOString();
      const { data: done, error } = await admin.from('lo_at_takeovers').update({ status: 'cancelled', cancelled_by: userId, cancelled_at: now, cancel_reason: p.data.reason, updated_by: userId, updated_at: now }).eq('id', p.data.id).neq('status', 'cancelled').select('id,original_offer_number').maybeSingle();
      if (error || !done) return json({ error: 'Übernahmefall nicht zurückgezogen' }, 409);
      await audit(userId, 'at_case_cancelled', done.id, { original: done.original_offer_number, reason: p.data.reason });
      return json({ ok: true });
    }
    return json({ error: 'Unbekannte Aktion' }, 400);
}
