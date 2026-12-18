// Kennzeichen für dringende Kundenmails: höchste Priorität und Anforderung einer Lesebestätigung.
// Die Empfangsadresse der Lesebestätigung legt immer der Server fest, nie der Aufrufer.
const PLAIN_ADDRESS = /^[^\s<>,;"']+@[^\s<>,;"']+\.[^\s<>,;"']+$/;

export function urgentMailHeaders(o: { highPriority?: boolean; readReceiptTo?: string | null }): Record<string, string> {
  const h: Record<string, string> = {};
  if (o.highPriority) {
    h['X-Priority'] = '1 (Highest)';
    h['X-MSMail-Priority'] = 'High';
    h['Importance'] = 'high';
    h['Priority'] = 'urgent';
  }
  const to = (o.readReceiptTo ?? '').trim();
  if (to && PLAIN_ADDRESS.test(to)) {
    h['Disposition-Notification-To'] = to;
    h['Return-Receipt-To'] = to;
  }
  return h;
}
