import { assertEquals, assertThrows } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { campaignVariants, campaignEmailHtml } from './content.ts';

Deno.test('all campaign channels retain entered copy', () => {
  for (const channel_type of ['email', 'sms', 'whatsapp']) assertEquals(campaignVariants({ channel_type, subject: 'Individuell', body: 'Unser Angebot' }), [{ label: 'A', subject: 'Individuell', body: 'Unser Angebot', weight: 1 }]);
});
Deno.test('A/B campaigns retain both UI variant formats and weights', () => {
  assertEquals(campaignVariants({ channel_type: 'email', is_ab_test: true, ab_variants: [
    { label: 'A', subject: 'Erster Betreff', body: 'Erster Text', weight: 70 },
    { key: 'B', subject: 'Zweiter Betreff', body: 'Zweiter Text', weight: 30 },
  ] }), [ { label: 'A', subject: 'Erster Betreff', body: 'Erster Text', weight: 70 }, { label: 'B', subject: 'Zweiter Betreff', body: 'Zweiter Text', weight: 30 } ]);
});
Deno.test('invalid campaigns fail before running instead of sending boilerplate', () => {
  for (const ab_variants of [[], [{ label: 'A', body: '' }], [{ label: 'A', body: 'x', weight: -1 }], [{ label: 'A', body: 'x' }, { key: 'A', body: 'y' }]]) assertThrows(() => campaignVariants({ channel_type: 'email', is_ab_test: true, ab_variants }));
  assertThrows(() => campaignVariants({ channel_type: 'invalid', body: 'x' }));
});
Deno.test('email renders campaign text safely without interpreting HTML', () => {
  assertEquals(campaignEmailHtml('Hallo <Team>\n& Danke'), 'Hallo &lt;Team&gt;<br/>&amp; Danke');
});