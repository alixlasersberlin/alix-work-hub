import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { IncidentReadInput, summarizeOriginal } from './incident-readonly.ts';
Deno.test('incident read accepts only fixed action and bounded three-invoice batches', () => {
  assertEquals(IncidentReadInput.safeParse({action:'incident_readonly',limit:4}).success, false);
  assertEquals(IncidentReadInput.safeParse({action:'incident_readonly',offset:21}).success, false);
  assertEquals(IncidentReadInput.safeParse({action:'incident_readonly',test_email:true}).success, false);
  assertEquals(IncidentReadInput.parse({action:'incident_readonly'}).limit, 3);
});
Deno.test('Zoho balance and payment status come from the original without modifying them', () => {
  const result = summarizeOriginal({invoice_number:'INV-3506',balance:0,total:2000,status:'paid',payment_made:2000}, {verified:true,rows:[{amount:2000}]}, {verified:false,rows:null});
  assertEquals(result.balance, 0);
  assertEquals(result.status, 'paid');
  assertEquals(result.payment_made, 2000);
  assertEquals(result.credits, {verified:false,rows:null});
});