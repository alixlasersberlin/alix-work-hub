import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { PageHeader } from '@/components/infinity/PageHeader';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ShieldCheck, ArrowRight, Pencil } from 'lucide-react';
import { ProductHubWorkspace, productStatusLabel } from '@/components/producthub/ProductHubWorkspace';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { useAuth } from '@/hooks/useAuth';
import { MarketBulkReleaseDE } from '@/components/producthub/MarketBulkReleaseDE';
import { MarketBeautyUvpDE } from '@/components/producthub/MarketBeautyUvpDE';

const db = supabase as any;
const FLOW: Record<string, string> = { draft: 'review', review: 'approved', approved: 'published' };
const ACTION_LABELS: Record<string, string> = { draft: 'Zur Prüfung geben', review: 'Freigeben', approved: 'Als veröffentlicht markieren' };

export default function ProductHubFreigaben() {
  const { roles } = useAuth();
  const canWrite = (roles || []).some((r: string) => ['Super Admin', 'Admin'].includes(r));
  const isSuperAdmin = (roles || []).includes('Super Admin');
  const [rows, setRows] = useState<any[]>([]);

  const load = async () => {
    const { data } = await db.from('ph_products').select('*').neq('status', 'archived').order('updated_at', { ascending: false });
    setRows((data || []).filter((p: any) => p.status !== 'published'));
  };
  useEffect(() => { load(); }, []);

  const advance = async (p: any) => {
    const next = FLOW[p.status] || 'review';
    await db.from('ph_products').update({ status: next }).eq('id', p.id);
    toast.success(`Status → ${next}`);
    load();
  };

  return (
    <div className="p-4 md:p-6 space-y-4">
      <ProductHubWorkspace />
      <PageHeader title="Freigaben" subtitle="Product Hub" icon={ShieldCheck} actions={<div className="flex flex-wrap gap-2"><MarketBulkReleaseDE canManage={isSuperAdmin} /><MarketBeautyUvpDE canManage={isSuperAdmin} /></div>} />
      <div className="flex flex-wrap gap-6 border-b border-border pb-4">
        {['draft', 'review', 'approved'].map(status => <div key={status}><span className="text-2xl font-semibold">{rows.filter(p => p.status === status).length}</span><span className="ml-2 text-sm text-muted-foreground">{productStatusLabel(status)}</span></div>)}
      </div>
      <section aria-label="Offene Freigaben">
        <Table>
          <TableHeader><TableRow><TableHead>Gerät</TableHead><TableHead>Status</TableHead><TableHead>Fehlende Pflichtangaben</TableHead><TableHead className="text-right">Nächster Schritt</TableHead></TableRow></TableHeader>
          <TableBody>
            {rows.length === 0 && <TableRow><TableCell colSpan={4} className="text-center py-8 text-muted-foreground">Keine offenen Freigaben.</TableCell></TableRow>}
            {rows.map(p => (
              <TableRow key={p.id}>
                <TableCell><Link to={`/product-hub/geraete/${p.id}`} className="text-primary hover:underline">{p.name}</Link></TableCell>
                <TableCell><Badge variant="outline">{productStatusLabel(p.status)}</Badge></TableCell>
                <TableCell className="text-xs text-muted-foreground">
                  {[!p.mdr_status && 'MDR', !p.ce_status && 'CE', !p.intended_use && 'Zweckbestimmung', !p.laser_class && 'Laserklasse']
                    .filter(Boolean).join(', ') || 'vollständig'}
                </TableCell>
                <TableCell><div className="flex flex-wrap justify-end gap-2"><Button asChild size="sm" variant="ghost"><Link to={`/product-hub/geraete/${p.id}`}><Pencil className="mr-2 h-4 w-4" />Prüfen</Link></Button>{canWrite && <Button size="sm" variant="outline" onClick={() => advance(p)}>{ACTION_LABELS[p.status] || 'Zur Prüfung geben'}<ArrowRight className="ml-2 h-4 w-4" /></Button>}</div></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </section>
    </div>
  );
}
