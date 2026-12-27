import { useRef, useState } from 'react';
import { Mail, MessageCircle, Smartphone } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { CHANNELS, CHANNEL_LABEL, MESSAGE_META, type Channel } from '@/lib/last-offer/rules';
import type { LoMessage } from '@/lib/last-offer/view';

const ICON: Record<Channel, typeof Mail> = { email: Mail, whatsapp: MessageCircle, sms: Smartphone };
const ts = (v: string | null) => (v ? new Date(v).toLocaleString('de-DE', { timeZone: 'Europe/Berlin' }) : '–');

/** Einzelstatus je Kanal; Details per Hover (Desktop) oder Tippen (Mobil). */
export function ChannelChips({ channels }: { channels: Partial<Record<Channel, LoMessage>> }) {
  return (
    <div className="flex items-center gap-1">
      {CHANNELS.map((c) => <Chip key={c} c={c} m={channels[c]} />)}
    </div>
  );
}

function Chip({ c, m }: { c: Channel; m?: LoMessage }) {
  const [open, setOpen] = useState(false);
  const timer = useRef<number>();
  const hover = (v: boolean) => { window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setOpen(v), v ? 80 : 180); };
  const Icon = ICON[c];
  const color = m ? MESSAGE_META[m.status].color : '#6b7280';
  return (
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label={`${CHANNEL_LABEL[c]}: ${m ? MESSAGE_META[m.status].label : 'nicht gesendet'}`}
                className="group relative inline-flex h-7 w-7 items-center justify-center rounded-md border border-border bg-background/40"
                style={{ color, opacity: m ? 1 : 0.35 }}
                onMouseEnter={() => hover(true)} onMouseLeave={() => hover(false)}
              >
                <Icon className="h-3.5 w-3.5" />
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-80 text-xs" onMouseEnter={() => hover(true)} onMouseLeave={() => hover(false)}>
              <div className="mb-2 flex items-center gap-2 font-semibold">
                <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: color }} />
                {CHANNEL_LABEL[c]} · {m ? MESSAGE_META[m.status].label : 'Nicht gesendet'}
              </div>
              {m ? (
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
                  <dt className="text-muted-foreground">Empfänger</dt><dd className="break-all">{m.recipient}</dd>
                  <dt className="text-muted-foreground">Nachrichten-ID</dt><dd className="break-all">{m.provider_message_id ?? '–'}</dd>
                  <dt className="text-muted-foreground">Versuch</dt><dd>{m.attempt}</dd>
                  <dt className="text-muted-foreground">Sendeversuch</dt><dd>{ts(m.reserved_at)}</dd>
                  <dt className="text-muted-foreground">Vom Anbieter angenommen</dt><dd>{ts(m.accepted_at)}</dd>
                  <dt className="text-muted-foreground">Zugestellt</dt><dd>{c === 'email' || m.delivered_at ? ts(m.delivered_at) : '– (unbekannt)'}</dd>
                  <dt className="text-muted-foreground">{c === 'email' ? 'Öffnung registriert' : 'Geöffnet'}</dt><dd>{ts(m.opened_at)}</dd>
                  <dt className="text-muted-foreground">Gelesen</dt><dd>{c === 'sms' ? 'bei SMS nicht verfügbar' : c === 'email' ? 'nicht feststellbar' : ts(m.read_at)}</dd>
                  <dt className="text-muted-foreground">Fehler</dt><dd>{m.failed_at ? ts(m.failed_at) : '–'}</dd>
                  <dt className="text-muted-foreground">Antwort</dt><dd>{ts(m.replied_at)}</dd>
                  {(m.error || m.block_reason) && (<><dt className="text-muted-foreground">Hinweis</dt><dd className="text-destructive">{m.error ?? m.block_reason}</dd></>)}
                </dl>
              ) : <p className="text-muted-foreground">Über diesen Kanal wurde noch nichts gesendet.</p>}
              {c === 'email' && m && <p className="mt-2 text-[11px] text-muted-foreground">Eine registrierte Öffnung ist ein technisches Signal und keine sichere Lesebestätigung.</p>}
            </PopoverContent>
          </Popover>
  );
}
