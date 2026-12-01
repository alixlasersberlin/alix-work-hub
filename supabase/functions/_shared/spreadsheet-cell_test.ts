import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { csvCell, spreadsheetText } from './spreadsheet-cell.ts';

Deno.test('exported formula-leading customer text stays literal', () => {
  for (const text of ['=1+1', '+SUM(A1)', '-1+1', '@SUM(A1)', '  =1+1', '\t=1+1', '\r=1+1', '\n=1+1']) {
    assertEquals(spreadsheetText(text), `'${text}`);
  }
});
Deno.test('CSV preserves delimiters quotes and line breaks without executing formulas', () => {
  assertEquals(csvCell('=HYPERLINK("https://example.test";"x")'), '"\'=HYPERLINK(""https://example.test"";""x"")"');
  assertEquals(csvCell('Studio; "Haut"\r\nBerlin'), '"Studio; ""Haut""\r\nBerlin"');
  assertEquals(csvCell('Müller & Söhne'), 'Müller & Söhne');
});
Deno.test('amounts and empty values retain their original export semantics', () => {
  assertEquals(csvCell(-125.5), '-125.5');
  assertEquals(csvCell(0), '0');
  assertEquals(csvCell(null), '');
  assertEquals(csvCell(undefined), '');
  assertEquals(csvCell('-125.5'), `"'-125.5"`);
});