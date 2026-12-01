import { useState } from 'react';
import { Eye, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { FileDownloadButton } from '@/components/FileDownloadButton';
import { loadSignedOfferDocument } from '@/lib/sales/signed-offer-document';

export function SignedOfferDocumentActions({ offerNumber }: { offerNumber: string }) {
  const [busy, setBusy] = useState(false);
  async function view() {
    const popup = window.open('', '_blank');
    if (!popup) { toast.error('Bitte das Öffnen eines neuen Fensters erlauben.'); return; }
    popup.opener = null;
    setBusy(true);
    try {
      const blob = await loadSignedOfferDocument(offerNumber);
      const url = URL.createObjectURL(blob);
      popup.location.href = url;
      window.setTimeout(() => URL.revokeObjectURL(url), 300_000);
    } catch (error) {
      popup.close();
      toast.error(error instanceof Error ? error.message : 'PDF konnte nicht geöffnet werden.');
    } finally { setBusy(false); }
  }
  return <div className="flex flex-wrap items-center gap-2">
    <Button variant="outline" size="sm" className="gap-1.5" disabled={busy} onClick={() => void view()} aria-label={`Ansicht ${offerNumber}`}>
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Eye className="h-4 w-4" />}Ansicht
    </Button>
    <FileDownloadButton label="Download" filename={`${offerNumber}-signiert.pdf`} sources={[
      { name: `${offerNumber}-signiert.pdf`, load: () => loadSignedOfferDocument(offerNumber) },
    ]} />
  </div>;
}