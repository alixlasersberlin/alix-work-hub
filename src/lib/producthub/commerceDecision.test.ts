import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildCommerceRows, type CommerceData } from './commerceReadiness';
import { COMMERCE_REVIEW_FUNCTION, CommerceDecisionError, DECISION_MESSAGES, decisionArgs, readSessionAal, submitCommerceDecision, toDecisionError } from './commerceDecision';

const T_MASTER = '2026-12-14T03:01:02.123456+00:00', T_CHANNEL = '2026-12-13T22:10:00.654321+00:00';
function row(over: { status?: string; compliance?: string | null; channel?: boolean; twin?: boolean } = {}) {
  const data: CommerceData = {
    products: [
      { id: 'a', name: 'Liege Alpha', sku: 'SKU-1', status: over.status ?? 'published', product_group: null, source_product_id: null, price_public: false, de_price: null, updated_at: T_MASTER },
      ...(over.twin ? [{ id: 'b', name: 'Zwilling', sku: 'sku-1 ', status: 'draft', product_group: null, source_product_id: null, price_public: false, de_price: null, updated_at: T_MASTER }] : []),
    ],
    channels: over.channel === false ? [] : [{ product_id: 'a', status: 'not_published', publish_state: 'draft', hold: true, updated_at: T_CHANNEL }],
    compliance: over.compliance === null ? [] : [{ product_id: 'a', approval_status: over.compliance ?? 'approved' }],
    variants: [], media: [],
  };
  return buildCommerceRows(data)[0];
}
const okClient = () => ({ rpc: vi.fn(async () => ({ data: { status: 'published' }, error: null })) });

describe('ALIX Commerce Einzelentscheidung', () => {
  it('übergibt genau die angezeigten Zeitstempel unverändert und die ausdrückliche Bestätigung', async () => {
    const client = okClient();
    await submitCommerceDecision(client, row(), 'release', true);
    expect(client.rpc).toHaveBeenCalledTimes(1);
    expect(client.rpc).toHaveBeenCalledWith(COMMERCE_REVIEW_FUNCTION, {
      p_product_id: 'a', p_action: 'release', p_expected_updated_at: T_MASTER, p_expected_channel_updated_at: T_CHANNEL, p_confirm: true,
    });
    expect(COMMERCE_REVIEW_FUNCTION).toBe('alix_commerce_channel_review_v2');
  });
  it('sendet ohne Commerce-Eintrag keinen Kanal-Zeitstempel und erlaubt die Sperre auch ohne Freigabevoraussetzungen', () => {
    expect(decisionArgs(row({ channel: false, status: 'draft', compliance: null }), 'hold', true)).toEqual({
      p_product_id: 'a', p_action: 'hold', p_expected_updated_at: T_MASTER, p_expected_channel_updated_at: null, p_confirm: true,
    });
  });
  it('ruft ohne Bestätigung nichts auf', async () => {
    const client = okClient();
    await expect(submitCommerceDecision(client, row(), 'release', false)).rejects.toMatchObject({ code: 'confirmation_required' });
    await expect(submitCommerceDecision(client, row(), 'bulk' as any, true)).rejects.toMatchObject({ code: 'confirmation_required' });
    expect(client.rpc).not.toHaveBeenCalled();
  });
  it('sperrt die Freigabe ohne Aufruf bei Master-Entwurf, fehlender Compliance und doppelter Artikelnummer', async () => {
    const client = okClient();
    const cases: [ReturnType<typeof row>, string][] = [
      [row({ status: 'draft' }), 'master_not_published'],
      [row({ compliance: null }), 'compliance_approval_required'],
      [row({ compliance: 'in_review' }), 'compliance_approval_required'],
      [row({ twin: true }), 'duplicate_sku_review_required'],
    ];
    for (const [r, code] of cases) {
      expect(r.releasable).toBe(false);
      await expect(submitCommerceDecision(client, r, 'release', true)).rejects.toMatchObject({ code });
    }
    expect(row().releasable).toBe(true);
    expect(client.rpc).not.toHaveBeenCalled();
  });
  it('verweigert die Entscheidung, wenn der angezeigte Änderungsstand fehlt', () => {
    const r = row(); r.product.updated_at = null;
    expect(() => decisionArgs(r, 'hold', true)).toThrow(CommerceDecisionError);
    const c = row(); c.channelUpdatedAt = null;
    expect(() => decisionArgs(c, 'hold', true)).toThrowError(DECISION_MESSAGES.stale_channel_review);
  });
  it('übersetzt jede Servermeldung nachvollziehbar und kennzeichnet veraltete Stände', async () => {
    for (const code of ['verified_super_admin_required', 'confirmation_required', 'stale_product_review', 'stale_channel_review', 'master_not_published', 'compliance_approval_required', 'duplicate_sku_review_required', 'other_channel_activation_requires_review']) {
      const client = { rpc: vi.fn(async () => ({ data: null, error: { message: code, code: code === 'verified_super_admin_required' ? '42501' : '22023' } })) };
      const err: any = await submitCommerceDecision(client, row(), "release", true).catch(e => e);
      expect(err).toBeInstanceOf(CommerceDecisionError);
      expect(err.code).toBe(code);
      expect(err.message).toBe(DECISION_MESSAGES[code]);
      expect(err.message).not.toContain(code);
      expect(err.stale).toBe(code.startsWith('stale_'));
    }
    expect(toDecisionError({ code: '42501', message: 'permission denied for table ph_products' }).code).toBe('verified_super_admin_required');
    expect(toDecisionError(new Error('Netzwerk weg')).message).toContain('Netzwerk weg');
    expect(toDecisionError({ message: 'stale_product_review' }).needsReload).toBe(true);
    expect(toDecisionError({ message: 'verified_super_admin_required' }).needsReload).toBe(false);
  });
  it('liest die Sicherheitsstufe der Sitzung und rät bei Fehlern nicht', async () => {
    const client = (data: any, error: any = null) => ({ auth: { mfa: { getAuthenticatorAssuranceLevel: async () => ({ data, error }) } } });
    expect(await readSessionAal(client({ currentLevel: 'aal2' }))).toBe('aal2');
    expect(await readSessionAal(client({ currentLevel: 'aal1' }))).toBe('aal1');
    expect(await readSessionAal(client(null))).toBeNull();
    await expect(readSessionAal(client(null, { message: 'x' }))).rejects.toThrow();
  });
  it('enthält genau einen Funktionsaufruf und keinen direkten Tabellenzugriff', () => {
    const source = readFileSync('src/lib/producthub/commerceDecision.ts', 'utf8');
    expect(source.match(/\.rpc\s*\(/g)).toHaveLength(1);
    expect(source).not.toMatch(/\.(from|insert|update|upsert|delete|invoke)\s*\(|ph2_|webRelease|bulkPublish|globalRelease/);
  });
});
