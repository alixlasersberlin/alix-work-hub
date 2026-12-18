import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { urgentMailHeaders } from './mail-priority.ts';

Deno.test('ohne Angaben keine Zusatzkennzeichen', () => {
  assertEquals(urgentMailHeaders({}), {});
});

Deno.test('höchste Priorität setzt alle gängigen Kennzeichen', () => {
  const h = urgentMailHeaders({ highPriority: true });
  assertEquals(h['X-Priority'], '1 (Highest)');
  assertEquals(h['Importance'], 'high');
  assertEquals(h['Disposition-Notification-To'], undefined);
});

Deno.test('Lesebestätigung nur an eine einfache gültige Adresse', () => {
  assertEquals(urgentMailHeaders({ readReceiptTo: 'buchhaltung@example.com' })['Disposition-Notification-To'], 'buchhaltung@example.com');
  assertEquals(urgentMailHeaders({ readReceiptTo: 'a@example.com\r\nBcc: x@example.com' }), {});
});
