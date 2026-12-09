// Mahnwesen: erstellt Mahnungs-Entwürfe (Status "Entwurf"). Versendet NICHTS automatisch.
// Der überfällige Betrag wird bei jedem Lauf live aus den offenen Rechnungen berechnet
// (finance_overdue_items: offen, fällig vor heute, ohne Entwürfe/Stornos/abgegebene Rechnungen)
// und je Währung getrennt geführt. Es gibt kein gespeichertes Feld am Finanzkonto mehr.
// Mahn-Konfiguration je Buchungskreis: EU -> 'finance.reminder.config', CH -> 'finance.reminder.config.CH'.
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { getTenantScope } from '../_shared/tenant-scope.ts';
import { requireProcessAccess, financeRoles } from '../_shared/process-access.ts';
import { assertCustomerActionAllowed, CollectSecurityError } from '../_shared/collect-security.ts';
import { chooseLevel, groupOverdue, overdueKey, reminderAmounts, round2, type OverdueItem, type ReminderLevel } from '../_shared/overdue-rules.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

const DEFAULT_CFG = {
  levels: [
    { level: 1, days: 14, fee: 0, interest_pct: 0 },
    { level: 2, days: 28, fee: 5, interest_pct: 0 },
    { level: 3, days: 42, fee: 10, interest_pct: 5 },
    { level: 4, days: 56, fee: 15, interest_pct: 9 },
  ] as ReminderLevel[],
  payment_window_days: 7,
};

const cfgKey = (region: string) => region === 'CH' ? 'finance.reminder.config.CH' : 'finance.reminder.config';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

// deno-lint-ignore no-explicit-any
async function loadOverdueItems(client: any, customerIds: string[] | null): Promise<OverdueItem[]> {
  const out: OverdueItem[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await client.rpc('finance_overdue_items', { p_customer_ids: customerIds })
      .order('invoice_ref').range(from, from + 999);
    if (error) throw new Error(`Überfällige Rechnungen nicht lesbar: ${error.message}`);
    out.push(...((data ?? []) as OverdueItem[]));
    if (!data || data.length < 1000) break;
  }
  return out;
}

// deno-lint-ignore no-explicit-any
async function inChunks<T>(ids: string[], run: (chunk: string[]) => PromiseLike<{ data: any; error: any }>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 150) {
    const { data, error } = await run(ids.slice(i, i + 150));
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as T[]));
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  const started = Date.now();
  try {
    const access = await requireProcessAccess(req, corsHeaders, financeRoles);
    if ('response' in access) return access.response;
    const admin = access.client;
    const scope = await getTenantScope(req);
    const scopedIds = scope.restricted ? scope.tenantIds : null;
    if (scopedIds && scopedIds.length === 0) return json({ ok: false, error: 'kein Mandanten-Zugriff' }, 403);

    // deno-lint-ignore no-explicit-any
    let body: any = {};
    try { body = await req.json(); } catch { /* no body */ }
    const requested = String(body?.region ?? '').toUpperCase();
    const regions = requested === 'EU' || requested === 'CH' ? [requested] : ['EU', 'CH'];
    const onlyCustomerIds: string[] | null = Array.isArray(body?.customer_ids) && body.customer_ids.length > 0
      ? body.customer_ids.map((x: unknown) => String(x)).filter((x: string) => UUID.test(x))
      : null;
    if (onlyCustomerIds && onlyCustomerIds.length === 0) return json({ ok: false, error: 'customer_ids ungültig' }, 400);
    const dryRun = body?.dry_run === true;

    const today = new Date();
    const ymd = (d: Date) => d.toISOString().slice(0, 10);
    const service = createClient(SUPABASE_URL, SERVICE_KEY);

    // Live-Stand aller überfälligen Rechnungen, je Kunde und Währung gruppiert
    const items = await loadOverdueItems(admin, onlyCustomerIds);
    const groups = groupOverdue(items)
      .filter((g) => regions.includes(String(g.accounting_region ?? 'EU')))
      .filter((g) => !scopedIds || (g.tenant_id != null && scopedIds.includes(g.tenant_id)));
    const customerIds = Array.from(new Set(groups.map((g) => g.customer_id)));

    const accounts = await inChunks<{ customer_id: string; tenant_id: string | null; reminder_level: number | null }>(customerIds,
      (chunk) => admin.from('finance_accounts').select('customer_id, tenant_id, reminder_level').in('customer_id', chunk));
    const accountBy = new Map(accounts.map((a) => [a.customer_id, a]));
    const reminders = await inChunks<{ customer_id: string; currency: string | null; status: string; level: number }>(customerIds,
      (chunk) => admin.from('finance_reminders').select('customer_id, currency, status, level').in('customer_id', chunk).in('status', ['Entwurf', 'Versendet']));
    const draftKeys = new Set<string>();
    const sentLevel = new Map<string, number>();
    for (const r of reminders) {
      const key = overdueKey(r.customer_id, r.currency);
      if (r.status === 'Entwurf') draftKeys.add(key);
      else sentLevel.set(key, Math.max(sentLevel.get(key) ?? 0, Number(r.level ?? 0)));
    }

    // deno-lint-ignore no-explicit-any
    const cfgBy: Record<string, any> = {};
    for (const region of regions) {
      const { data: cfgRow } = await admin.from('app_settings').select('value').eq('key', cfgKey(region)).maybeSingle();
      let cfg = DEFAULT_CFG;
      try { if (cfgRow?.value) cfg = { ...DEFAULT_CFG, ...JSON.parse(cfgRow.value) }; } catch { /* ignore */ }
      cfgBy[region] = cfg;
    }

    let created = 0, skipped = 0;
    const skipReasons = { already_has_draft: 0, no_overdue_items: 0, no_next_level: 0, insert_failed: 0, handed_over: 0, collect_hold: 0 };
    const perRegion: Record<string, { accounts_seen: number; drafts_created: number; skipped: number }> = {};
    for (const region of regions) perRegion[region] = { accounts_seen: 0, drafts_created: 0, skipped: 0 };
    const createdByCurrency: Record<string, { drafts: number; amount: number }> = {};
    let withoutAccount = 0;

    for (const g of groups) {
      const region = String(g.accounting_region ?? 'EU');
      const stat = perRegion[region];
      stat.accounts_seen++;
      const skip = (reason: keyof typeof skipReasons) => { skipped++; stat.skipped++; skipReasons[reason]++; };

      if (draftKeys.has(g.key)) { skip('already_has_draft'); continue; }
      try { await assertCustomerActionAllowed(service, g.customer_id); }
      catch (error) { if (error instanceof CollectSecurityError && error.status === 423) { skip('collect_hold'); continue; } throw error; }

      const acc = accountBy.get(g.customer_id);
      // Ohne Finanzkonto zählt die höchste bereits versendete Stufe dieser Währung
      const currentLevel = acc ? Number(acc.reminder_level ?? 0) : (sentLevel.get(g.key) ?? 0);
      const cfg = cfgBy[region];
      const nextLevel = chooseLevel(cfg.levels ?? DEFAULT_CFG.levels, currentLevel, g.max_days_overdue);
      if (!nextLevel) { skip('no_next_level'); continue; }
      const sums = reminderAmounts(g.amount, nextLevel, g.max_days_overdue);

      if (!dryRun) {
        const { data: rem, error: insErr } = await admin
          .from('finance_reminders')
          .insert({
            customer_id: g.customer_id,
            tenant_id: acc?.tenant_id ?? g.tenant_id,
            accounting_region: region,
            currency: g.currency,
            level: nextLevel.level,
            amount: sums.amount,
            fee: sums.fee,
            interest: sums.interest,
            total: sums.total,
            due_date: ymd(new Date(today.getTime() + (cfg.payment_window_days ?? 7) * 86400000)),
            status: 'Entwurf',
            notes: `Auto-generiert vom Mahn-Engine (${region}, ${g.currency}) aus dem Live-Stand der offenen Rechnungen${acc ? '' : ' • Kunde ohne Finanzkonto'}`,
          })
          .select('id')
          .single();
        if (insErr || !rem) { skip('insert_failed'); continue; }
        const { error: itemErr } = await admin.from('finance_reminder_items').insert(
          g.items.map((it) => ({
            reminder_id: rem.id,
            accounting_region: region,
            transaction_id: null,
            invoice_number: it.invoice_number ?? null,
            amount: round2(Number(it.balance ?? 0)),
            due_date: it.due_date ?? null,
            days_overdue: Number(it.days_overdue ?? 0),
          })),
        );
        if (itemErr) {
          // Ohne Positionen ist die Abgabe-Prüfung nicht möglich: Entwurf wieder entfernen
          await service.from('finance_reminders').delete().eq('id', rem.id).eq('status', 'Entwurf');
          skip('insert_failed');
          continue;
        }
      }
      created++; stat.drafts_created++;
      if (!acc) withoutAccount++;
      const c = createdByCurrency[g.currency] ?? { drafts: 0, amount: 0 };
      c.drafts++; c.amount = round2(c.amount + sums.amount);
      createdByCurrency[g.currency] = c;
    }

    return json({
      success: true,
      dry_run: dryRun,
      duration_ms: Date.now() - started,
      regions,
      per_region: perRegion,
      accounts_seen: groups.length,
      drafts_created: created,
      created_by_currency: createdByCurrency,
      drafts_without_account: withoutAccount,
      skipped,
      skip_reasons: skipReasons,
    });
  } catch (e) {
    return json({ success: false, error: String((e as Error).message ?? e) }, 500);
  }
});
