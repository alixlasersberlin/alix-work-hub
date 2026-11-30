import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { escapeHtml, systemMailPayload, SYSTEM_MAIL_FROM } from './system-mail.ts';

Deno.test('system mail keeps only valid recipients and uses the default sender', () => {
  const p = systemMailPayload({ to: ['kunde@example.com', 'kaputt', ''], subject: 'Hallo', html: '<p>x</p>' });
  assertEquals(p?.to, ['kunde@example.com']);
  assertEquals(p?.from, SYSTEM_MAIL_FROM);
});

Deno.test('system mail without a valid recipient is not sent', () => {
  assertEquals(systemMailPayload({ to: 'kein-empfaenger', subject: 'Hallo', html: '<p>x</p>' }), null);
  assertEquals(systemMailPayload({ to: 'a@b.de', subject: '  ', html: '<p>x</p>' }), null);
});

Deno.test('names are escaped before they reach mail HTML', () => {
  assertEquals(escapeHtml('<b>Max & "Co"</b>'), '&lt;b&gt;Max &amp; &quot;Co&quot;&lt;/b&gt;');
});
