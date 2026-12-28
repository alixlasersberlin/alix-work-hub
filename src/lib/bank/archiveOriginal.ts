import { supabase } from '@/integrations/supabase/client';
import { applyMapping, duplicateHash, guessMapping, parseBankFile } from './parse';
import type { ColumnMapping, ParsedTx } from './types';

const T = (n: string) => supabase.from(n as any);

/** A late original is only accepted when it reproduces exactly the stored statement lines. */
export function sameStatement(fileHashes: string[], storedHashes: string[]): boolean {
  if (!fileHashes.length || fileHashes.length !== storedHashes.length) return false;
  const a = [...fileHashes].sort(); const b = [...storedHashes].sort();
  return a.every((h, i) => h === b[i]);
}

async function storedHashes(importId: string): Promise<string[]> {
  const out: string[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await T('bank_transactions').select('id,duplicate_hash')
      .eq('bank_import_id', importId).order('id').range(from, from + 999);
    if (error) throw new Error('Gespeicherte Zeilen nicht lesbar: ' + error.message);
    out.push(...(data ?? []).map((r: any) => String(r.duplicate_hash ?? '')));
    if ((data ?? []).length < 1000) return out;
  }
}

/** Files the original of an already imported statement. Changes no line, booking or reminder. */
export async function archiveOriginal(imp: any, file: File): Promise<string> {
  if (imp.file_path) throw new Error('Für diesen Import ist bereits ein Original abgelegt.');
  if (!imp.bank_account_id) throw new Error('Import ohne Bankkonto – Ablage nicht möglich.');
  const result = await parseBankFile(file);
  const candidates: ParsedTx[][] = [];
  if (result.needsMapping && result.rows && result.headers) {
    const { data: tpls } = await T('bank_import_templates').select('column_mapping')
      .eq('bank_account_id', imp.bank_account_id).eq('file_format', result.format);
    const mappings: ColumnMapping[] = [guessMapping(result.headers), ...((tpls ?? []) as any[]).map(t => t.column_mapping).filter(m => m && Object.keys(m).length)];
    for (const m of mappings) candidates.push(applyMapping(result.rows, m));
  } else candidates.push(result.transactions);

  const stored = await storedHashes(imp.id);
  let match = false;
  for (const txs of candidates) {
    const hs = await Promise.all(txs.map(t => duplicateHash(t, imp.bank_account_id)));
    if (sameStatement(hs, stored)) { match = true; break; }
  }
  if (!match) throw new Error('Die Datei stimmt nicht mit den gespeicherten Zeilen dieses Imports überein – nichts abgelegt.');

  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  const hash = Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
  const path = `${imp.accounting_area}/${imp.bank_account_id}/${Date.now()}_${file.name.replace(/[^\w.\-]/g, '_')}`;
  const up = await supabase.storage.from('bank-statements').upload(path, file, { upsert: false });
  if (up.error) throw new Error('Ablage fehlgeschlagen: ' + up.error.message);
  const { data, error } = await T('bank_imports').update({ file_path: path, file_hash: hash })
    .eq('id', imp.id).is('file_path', null).select('id');
  if (error || !data?.length) throw new Error('Datei abgelegt, Verweis am Import konnte nicht gespeichert werden' + (error ? ': ' + error.message : '.'));
  return path;
}
