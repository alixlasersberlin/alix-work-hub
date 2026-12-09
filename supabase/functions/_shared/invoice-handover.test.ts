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
