import { followupState, leadTitle, type MyLead } from './my-leads';

export const leadExportHeaders = ['Eingang', 'Leadnummer', 'Lead', 'E-Mail', 'Telefon', 'Mitarbeiter', 'Produkt', 'Leadstatus', 'Priorität', 'Nächster Kontakt'];

export function selectedVisibleLeads(leads: MyLead[], selected: ReadonlySet<string>) {
  return leads.filter(lead => selected.has(lead.id));
}

export function toggleVisibleLeads(leads: MyLead[], selected: ReadonlySet<string>) {
  const all = leads.length > 0 && leads.every(lead => selected.has(lead.id));
  const next = new Set(selected);
  for (const lead of leads) { if (all) next.delete(lead.id); else next.add(lead.id); }
  return next;
}

export function leadExportRows(leads: MyLead[], people: { id: string; full_name?: string | null }[]) {
  return leads.map(lead => {
    const next = (lead.followups || []).filter(f => followupState(f) !== 'done' && f.due_at).sort((a, b) => (a.due_at || '').localeCompare(b.due_at || ''))[0];
    return [new Date(lead.created_at).toLocaleDateString('de-DE'), lead.lead_number || '', leadTitle(lead), lead.email || '', lead.phone || '', lead.assigned_user ? people.find(p => p.id === lead.assigned_user)?.full_name || 'Zugewiesen' : 'Nicht zugewiesen', lead.requested_products || '', lead.lead_status, lead.workspace?.priority || 'Normal', next?.due_at ? new Date(next.due_at).toLocaleString('de-DE') : ''];
  });
}

/** Semicolon CSV with BOM; cells that could start a spreadsheet formula are neutralised. */
export function csvTable(headers: string[], rows: string[][]) {
  const cell = (value: string) => `"${(/^[\s]*[=+@-]/.test(value) ? "'" + value : value).replace(/"/g, '""')}"`;
  return '\uFEFF' + [headers, ...rows].map(row => row.map(cell).join(';')).join('\r\n');
}

export function leadCsv(rows: string[][]) {
  return csvTable(leadExportHeaders, rows);
}

export function leadPrintHtml(rows: string[][]) {
  const escape = (value: string) => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] || c));
  return `<!doctype html><html lang="de"><head><title>Meine Leads – Auswahl</title><style>@page{size:A4 landscape;margin:12mm}body{font:10px Arial,sans-serif}h1{font-size:18px}table{border-collapse:collapse;width:100%;table-layout:fixed}th,td{border:1px solid currentColor;padding:5px;text-align:left;overflow-wrap:anywhere;white-space:pre-wrap}thead{display:table-header-group}tr{break-inside:avoid}</style></head><body><h1>Meine Leads – ${rows.length} ausgewählt</h1><table><thead><tr>${leadExportHeaders.map(h => `<th>${escape(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map(cell => `<td>${escape(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table></body></html>`;
}