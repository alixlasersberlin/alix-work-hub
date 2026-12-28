/** Excel-readable worklist of single-review cases; text cells are neutralised against formula execution. */
const cell = (v: unknown) => {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s) && Number.isNaN(Number(s.replace(',', '.')))) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
};

export function reviewCsv(rows: any[]): string {
  const head = ['Datum', 'Art', 'Name', 'Rechnung', 'Betrag', 'Währung', 'Prüfstand', 'Hinweis', 'Beleg', 'Prüfergebnis', 'Bankzeile'];
  const lines = rows.map(r => [
    r.booking_date, r.kind, r.sender_receiver_name, r.review?.rechnungsnummer,
    Number(r.amount ?? 0).toFixed(2).replace('.', ','), r.currency,
    r.completion ? 'Abgeschlossen' : 'Offen', r.review?.vorschlag ?? r.note,
    r.completion?.new_value?.evidence, r.completion?.new_value?.note, r.id,
  ].map(cell).join(';'));
  return '\uFEFF' + [head.map(cell).join(';'), ...lines].join('\r\n');
}

export function downloadReviewCsv(rows: any[], name: string) {
  const url = URL.createObjectURL(new Blob([reviewCsv(rows)], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
