import { Blob as NodeBlob } from 'node:buffer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as XLSX from 'xlsx';
import { exportCsv, exportXlsx } from './exports';

vi.mock('xlsx', async importOriginal => {
  const actual = await importOriginal<typeof import('xlsx')>();
  return { ...actual, writeFile: vi.fn() };
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe('dispatch spreadsheet exports', () => {
  it('cost CSV neutralizes a stored formula without mutating the stored row', async () => {
    const row = { kostenstelle: '=1+1', betrag: 125.5 };
    let captured: Blob | undefined;
    vi.stubGlobal('Blob', NodeBlob);
    vi.stubGlobal('URL', { createObjectURL: (blob: Blob) => { captured = blob; return 'blob:test'; }, revokeObjectURL: vi.fn() });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    exportCsv([row], 'kosten');
    expect(captured).toBeDefined();
    const text = await captured?.text();
    expect(text).toContain(`"'=1+1";"125.5"`);
    expect(row.kostenstelle).toBe('=1+1');
  });
  it('cost Excel exports literal text cells and retains numeric financial amounts', () => {
    exportXlsx([{ kostenstelle: '=1+1', betrag: 125.5 }], 'kosten', 'Kosten');
    const workbook = vi.mocked(XLSX.writeFile).mock.calls[0]?.[0];
    expect(workbook?.Sheets.Kosten.A2.t).toBe('s');
    expect(workbook?.Sheets.Kosten.A2.v).toBe("'=1+1");
    expect(workbook?.Sheets.Kosten.A2.f).toBeUndefined();
    expect(workbook?.Sheets.Kosten.B2.t).toBe('n');
    expect(workbook?.Sheets.Kosten.B2.v).toBe(125.5);
  });
});