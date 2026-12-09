import { assertEquals } from 'jsr:@std/assert@1';
import { excludeHandedOver, zohoInvoiceIdFromReference } from './invoice-handover.ts';

Deno.test('Mahn-Engine überspringt nur abgegebene Rechnungen', () => {
  const txs = [
    { id: 'a', reference: 'zoho:invoice:zoho_eu_1:111' },
    { id: 'b', reference: 'zoho:invoice:zoho_eu_1:222' },
    { id: 'c', reference: null },
  ];
  assertEquals(excludeHandedOver(txs, new Set(['111'])).map((t) => t.id), ['b', 'c']);
  assertEquals(excludeHandedOver(txs, new Set()).length, 3);
});

Deno.test('liest die Rechnungs-ID aus der Referenz', () => {
  assertEquals(zohoInvoiceIdFromReference('zoho:invoice:zoho_eu_1:598'), '598');
  assertEquals(zohoInvoiceIdFromReference('bank:1'), null);
});

import { returnDebitRefs, splitByHandover } from './invoice-handover.ts';

const HITS = [{ id: 'inv-1', invoice_number: 'INV-1', legal_invoice_number: 'RE-1', handed_over_to: 'anwalt', handed_over_partner: '' }];

Deno.test('Rücklastschrift nur auf abgegebene Rechnung löst nichts aus', () => {
  const r = splitByHandover(returnDebitRefs({ invoice_id: 'x' }, [{ invoice_id: 'inv-1', invoice_number: 'INV-1' }]), HITS);
  assertEquals(r.allHanded, true);
  assertEquals(r.partner, 'Anwalt');
});

Deno.test('andere Rechnungen bleiben mahnbar; ohne Zuordnung zählt die Rechnung am Vorgang', () => {
  const mixed = splitByHandover([{ invoice_id: 'inv-1' }, { invoice_id: 'inv-2' }], HITS);
  assertEquals(mixed.allHanded, false);
  assertEquals(mixed.active, [{ invoice_id: 'inv-2' }]);
  assertEquals(splitByHandover(returnDebitRefs({ invoice_number: 'RE-1' }, []), HITS).allHanded, true);
  assertEquals(splitByHandover(returnDebitRefs({}, []), HITS).allHanded, false);
});
