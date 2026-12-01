import { Fragment, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, FileSignature, RefreshCw, Search } from 'lucide-react';
import { PageHeader } from '@/components/infinity/PageHeader';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { listSignedOffers, type OfferSnapshot } from '@/lib/offers-store';
import { matchesOfferSearch } from '@/lib/sales/offer-search';
import { offerSalesAdvisor } from '@/lib/sales/offer-advisor';
import { sortSignedOffers } from '@/lib/sales/signed-offer-list';
import { SignedOfferDocumentActions } from '@/components/sales/SignedOfferDocumentActions';

const date = (value?: string) => value ? new Date(value).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' }) : '—';

export default function AuftragUnterzeichnet() {
  const [offers, setOffers] = useState<OfferSnapshot[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [ascending, setAscending] = useState(false);
  const [page, setPage] = useState(0);
  const reload = async () => {
    setLoading(true);
    setError(null);
    try { setOffers(await listSignedOffers()); }
    catch { setError('Unterzeichnete Angebote konnten nicht geladen werden.'); }
    finally { setLoading(false); }
  };
  useEffect(() => { void reload(); }, []);
  const filtered = useMemo(() => sortSignedOffers(offers, ascending).filter(o => matchesOfferSearch(o, search)), [offers, ascending, search]);
  const pages = Math.max(1, Math.ceil(filtered.length / 50));
  const currentPage = Math.min(page, pages - 1);
  const visible = filtered.slice(currentPage * 50, (currentPage + 1) * 50);

  return <div className="container mx-auto space-y-6 p-4 sm:p-6">
    <PageHeader icon={FileSignature} title="Auftrag unterzeichnet" noBreadcrumbs actions={
      <Button variant="outline" size="icon" aria-label="Liste aktualisieren" title="Liste aktualisieren" onClick={() => void reload()} disabled={loading}>
        <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin motion-reduce:animate-none' : ''}`} />
      </Button>
    } />
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-muted-foreground">{filtered.length} unterzeichnete Angebote</p>
      <div className="relative w-full sm:w-80">
        <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
        <Input className="pl-9" aria-label="Unterzeichnete Angebote durchsuchen" placeholder="Kunde, Angebotsnr. oder Verkaufsberater" value={search} onChange={e => { setSearch(e.target.value); setPage(0); }} />
      </div>
    </div>
    {error ? <div role="alert" className="flex flex-wrap items-center gap-3 text-destructive">{error}<Button variant="outline" onClick={() => void reload()}>Erneut laden</Button></div> :
      <Table>
        <TableHeader><TableRow>
          <TableHead><Button variant="ghost" className="-ml-3 gap-2" onClick={() => { setAscending(v => !v); setPage(0); }}>
            Unterzeichnet am {ascending ? <ArrowUp className="h-4 w-4" /> : <ArrowDown className="h-4 w-4" />}
          </Button></TableHead>
          <TableHead>Angebotsnr.</TableHead><TableHead>Angebotsdatum</TableHead><TableHead>Kunde</TableHead><TableHead>Verkaufsberater</TableHead><TableHead className="text-right">Gesamt</TableHead><TableHead>Status</TableHead>
        </TableRow></TableHeader>
        <TableBody>
          {loading ? <TableRow><TableCell colSpan={7} className="py-12 text-center text-muted-foreground">Angebote werden geladen…</TableCell></TableRow> : visible.length === 0 ?
            <TableRow><TableCell colSpan={7} className="py-12 text-center text-muted-foreground">Keine unterzeichneten Angebote gefunden.</TableCell></TableRow> : visible.map(o => <Fragment key={o.offerNumber}><TableRow className="border-b-0">
              <TableCell className="whitespace-nowrap">{date(o.signedAt)}</TableCell>
              <TableCell><Button asChild variant="link" className="h-auto p-0"><Link to={`/verkauf/angebot/neu?edit=${encodeURIComponent(o.offerNumber)}`}>{o.offerNumber}</Link></Button></TableCell>
              <TableCell className="whitespace-nowrap">{o.offerDate ? new Date(o.offerDate).toLocaleDateString('de-DE') : '—'}</TableCell>
              <TableCell className="min-w-40">{o.customer?.company_name || o.customer?.contact_name || '—'}</TableCell>
              <TableCell>{offerSalesAdvisor(o) || 'Nicht angegeben'}</TableCell>
              <TableCell className="whitespace-nowrap text-right tabular-nums">{(o.totals?.gross || 0).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' })}</TableCell>
              <TableCell className="whitespace-nowrap">{o.status === 'order' ? 'Als Auftrag übernommen' : 'Unterzeichnet'}</TableCell>
            </TableRow><TableRow className="hover:bg-transparent"><TableCell colSpan={7} className="pt-0 pb-4">
              <SignedOfferDocumentActions offerNumber={o.offerNumber} />
            </TableCell></TableRow></Fragment>)}
        </TableBody>
      </Table>}
    {!loading && !error && <div className="flex items-center justify-end gap-3">
      <span className="text-sm text-muted-foreground">Seite {currentPage + 1} von {pages}</span>
      <Button variant="outline" size="icon" aria-label="Vorherige Seite" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}><ChevronLeft className="h-4 w-4" /></Button>
      <Button variant="outline" size="icon" aria-label="Nächste Seite" disabled={currentPage + 1 >= pages} onClick={() => setPage(currentPage + 1)}><ChevronRight className="h-4 w-4" /></Button>
    </div>}
  </div>;
}