import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { isIncomingPayment, scoreInvoices, verifiedTenant } from './rules.ts';

const T1 = 't1', T2 = 't2';
const tx = (o: Record<string, unknown> = {}) => ({ id: 'x', amount: 500, currency: 'EUR', transaction_type: 'eingang', status: 'offen', tenant_id: T1, company_id: T1, bank_account_id: 'a1', purpose: 'Rechnung RE-2026-0100', sender_receiver_name: 'Studio Beispiel', ...o });
const inv = (o: Record<string, unknown> = {}) => ({ id: 'i1', tenant_id: T1, invoice_number: 'RE-2026-0100', customer_name: 'Studio Beispiel', currency: 'EUR', total: 500, balance: 500, ...o });

Deno.test('outgoing, zero, NaN and contradictory lines are never incoming customer payments', () => {
  assertEquals(isIncomingPayment(tx()), true);
  for (const o of [{ amount: -500, transaction_type: 'ausgang' }, { amount: -500 }, { transaction_type: 'ausgang' }, { transaction_type: null }, { amount: 0 }, { amount: NaN }, { amount: null }, { amount: '' }, { amount: 'x' },
    { currency: 'USD' }, { is_return_debit: true }, { is_duplicate: true }, { status: 'verbucht' }, { status: 'ignoriert' }]) {
    assertEquals(isIncomingPayment(tx(o)), false);
    assertEquals(scoreInvoices(tx(o), [inv()]).length, 0);
  }
});

Deno.test('legitimate partial incoming payment still gets a proposal for its own company', () => {
  const list = scoreInvoices(tx({ amount: 200 }), [inv()]);
  assertEquals(list.length, 1);
  assertEquals(list[0].reasons.includes('Teilzahlung möglich'), true);
});

Deno.test('invoice of another or missing company is never proposed, also with the same invoice number', () => {
  const list = scoreInvoices(tx(), [inv({ id: 'at', tenant_id: T2 }), inv({ id: 'none', tenant_id: null }), inv()]);
  assertEquals(list.map((c) => c.invoice.id), ['i1']);
  assertEquals(scoreInvoices(tx({ tenant_id: null }), [inv()]).length, 0);
});

Deno.test('account and line must prove the same company', () => {
  const acc = { id: 'a1', tenant_id: T1, company_id: T1, active: true };
  assertEquals(verifiedTenant(tx(), acc), T1);
  for (const a of [null, { ...acc, id: 'a2' }, { ...acc, tenant_id: T2 }, { ...acc, company_id: '' }, { ...acc, active: false }]) assertEquals(verifiedTenant(tx(), a), null);
  assertEquals(verifiedTenant(tx({ tenant_id: null }), acc), null);
  assertEquals(verifiedTenant(tx({ company_id: T2 }), acc), null);
});
