import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAccountingRegion } from '@/contexts/AccountingRegionContext';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { toast } from 'sonner';
import { downloadReviewCsv } from '@/lib/bank/reviewExport';
import { canComplete } from '../../../../supabase/functions/bank-single-review/rules';
import CoverageConfirm from './CoverageConfirm';
import DuplicateRegistryPanel from '@/components/finance/DuplicateRegistryPanel';
import { useAuth } from '@/hooks/useAuth';
const fmt=(v:number,c='EUR')=>new Intl.NumberFormat('de-DE',{style:'currency',currency:c}).format(v);
async function request(body: Record<string,unknown>) {
  const {data,error}=await supabase.functions.invoke('bank-single-review',{body});
  if(error||data?.error)throw new Error(data?.error??'Prüfliste nicht erreichbar. Es wurde nichts geändert.');return data;
}
export default function Einzelpruefung() {
  const {region}=useAccountingRegion(); const {hasRole}=useAuth(); const cache=useQueryClient();const [params,setParams]=useSearchParams();
  const filter=params.get('pruefstatus')??'offen';const search=params.get('suche')??'';
  const [selected,setSelected]=useState<any>(null);const [evidence,setEvidence]=useState('');const [note,setNote]=useState('');const [checked,setChecked]=useState(false);
  const query=useQuery({queryKey:['bank-single-review',region],queryFn:()=>request({action:'list',area:region})});
  const mutation=useMutation({mutationFn:()=>request(selected.notice?{action:'completeNotice',reviewId:selected.id,evidence,note,laterPaymentsChecked:checked}:{action:'complete',txId:selected.id,evidence,note,laterPaymentsChecked:checked}),onSuccess:async()=>{
    setSelected(null);await Promise.all([cache.invalidateQueries({queryKey:['bank-single-review']}),cache.invalidateQueries({queryKey:['bank']} )]);toast.success('Einzelprüfung abgeschlossen. Keine Finanzaktion ausgeführt.');
  },onError:(e:Error)=>toast.error(e.message)});
  const rows=(query.data?.rows??[]).filter((r:any)=>(filter==='alle'||(filter==='offen'?!r.completion:!!r.completion))&&`${r.sender_receiver_name??''} ${r.review?.rechnungsnummer??''} ${r.note??''} ${r.id}`.toLowerCase().includes(search.toLowerCase()));
  const setParam=(key:string,value:string)=>setParams(prev=>{const next=new URLSearchParams(prev);next.set(key,value);return next;});
  return <Card><CardHeader><CardTitle>Einzelprüfung · Buchhaltung {region}</CardTitle></CardHeader><CardContent className="space-y-4">
    <p className="text-sm text-muted-foreground">Jeden Fall anhand des Originalbelegs und späterer Zahlungen prüfen. Der Abschluss entfernt nur die Einzelprüfungssperre dieses Bankvorgangs. Er bucht keine Zahlung, korrigiert keine Rechnung und versendet keine Mahnung. Andere Sperren und die gesperrte Finanzautomatik bleiben erhalten.</p>
    <div className="flex flex-wrap gap-3"><Input aria-label="Prüffälle suchen" placeholder="Name, Rechnung oder Bankzeile suchen" value={search} onChange={e=>setParam('suche',e.target.value)} className="max-w-sm"/>
    <select aria-label="Prüfstatus" value={filter} onChange={e=>setParam('pruefstatus',e.target.value)} className="rounded-md border bg-background p-2 text-sm"><option value="offen">Offene Prüfungen</option><option value="abgeschlossen">Abgeschlossene Prüfungen</option><option value="alle">Alle Prüfungen</option></select>
    <Button variant="outline" onClick={()=>query.refetch()} disabled={query.isFetching}>Aktualisieren</Button>
    <Button variant="outline" disabled={!rows.length} onClick={()=>downloadReviewCsv(rows,`Einzelpruefung_${region}_${new Date().toISOString().slice(0,10)}.csv`)}>Prüfliste herunterladen</Button>
    <CoverageConfirm/></div>
    {query.isPending&&<p role="status">Prüfliste wird geladen …</p>}
    {query.isError&&<p role="alert">{query.error.message}</p>}
    {query.data&&<><p className="text-sm">{rows.length} angezeigte Prüffälle · {(query.data.rows??[]).filter((r:any)=>!r.completion).length} insgesamt offen</p>
    <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-left border-b"><th className="p-2">Datum / Art</th><th className="p-2">Name / Rechnung</th><th className="p-2">Betrag</th><th className="p-2">Prüfstand</th><th className="p-2">Aktion</th></tr></thead><tbody>
    {rows.map((r:any)=><tr key={r.id} className="border-b align-top"><td className="p-2">{r.booking_date??'–'}<p className="text-xs text-muted-foreground">{r.kind}</p></td><td className="p-2">{r.sender_receiver_name??'–'}<p>{r.review?.rechnungsnummer??''}</p><p className="text-xs text-muted-foreground break-words max-w-lg">{r.review?.vorschlag??r.note??''}</p><p className="text-xs text-muted-foreground">Bankzeile {r.id}</p></td><td className="p-2 whitespace-nowrap">{fmt(Number(r.amount),r.currency)}</td><td className="p-2">{r.completion?<><span>Abgeschlossen</span><p className="text-xs">{r.completion.new_value?.note}</p><p className="text-xs">Beleg: {r.completion.new_value?.evidence}</p></>: 'Einzelprüfung offen'}</td><td className="p-2">{!r.completion&&<Button variant="outline" size="sm" onClick={()=>{setSelected(r);setEvidence('');setNote('');setChecked(false);}}>Prüfung abschließen</Button>}</td></tr>)}
    {!rows.length&&<tr><td colSpan={5} className="p-4">Keine Prüffälle für diese Auswahl.</td></tr>}</tbody></table></div>
    {(query.data.unlinked??[]).length>0&&<div className="border rounded-md p-3 text-sm"><h2 className="font-semibold">Hinweise ohne verknüpfte Bankzeile</h2><p className="text-muted-foreground">Eine hier genannte Rechnung bleibt für Mahnungen gesperrt, bis der Originalbeleg geprüft und der Hinweis gezielt abgeschlossen ist. Der Abschluss bucht nichts und verknüpft keine Bankzeile.</p>{query.data.unlinked.map((r:any)=><div key={r.id} data-testid="review-notice" className="flex flex-wrap items-start justify-between gap-2 border-t py-2"><p className="max-w-3xl">{r.review?.datum} · {r.review?.rechnungsnummer??'–'} · {fmt(Number(r.review?.bankbetrag??0))} · {r.review?.vorschlag}{r.completion&&<span className="block text-xs">Abgeschlossen · {r.completion.new_value?.note} · Beleg: {r.completion.new_value?.evidence}</span>}</p>{!r.completion&&<Button variant="outline" size="sm" onClick={()=>{setSelected({id:r.id,notice:true,sender_receiver_name:r.review?.rechnungsnummer??'Hinweis ohne Rechnung',booking_date:r.review?.datum,amount:Number(r.review?.bankbetrag??0),currency:'EUR'});setEvidence('');setNote('');setChecked(false);}}>Hinweis abschließen</Button>}</div>)}</div>}</>}
    {hasRole('Super Admin')&&<DuplicateRegistryPanel/>}
    <Dialog open={!!selected} onOpenChange={open=>{if(!open&&!mutation.isPending)setSelected(null);}}><DialogContent><DialogHeader><DialogTitle>Einzelprüfung abschließen</DialogTitle><DialogDescription>Nur für diesen geprüften Bankvorgang. Die Prüfungssperre entfällt; andere Sperren bleiben erhalten. Es wird nichts gebucht oder versendet.</DialogDescription></DialogHeader>
    <p className="text-sm">{selected?.sender_receiver_name} · {selected?.booking_date} · {selected?fmt(Number(selected.amount),selected.currency):''}</p>
    <Label htmlFor="review-evidence">Originalbeleg / Nachweis</Label><Input id="review-evidence" value={evidence} maxLength={1000} onChange={e=>setEvidence(e.target.value)} placeholder="Dateiname, Belegdatum und Fundstelle" disabled={mutation.isPending}/>
    <Label htmlFor="review-result">Prüfergebnis und Begründung</Label><Textarea id="review-result" value={note} maxLength={3000} onChange={e=>setNote(e.target.value)} disabled={mutation.isPending}/>
    <label className="flex gap-2 text-sm"><input type="checkbox" checked={checked} onChange={e=>setChecked(e.target.checked)} disabled={mutation.isPending}/>Ich habe spätere Zahlungen und bestehende Rücklastschrift-Fälle geprüft. Der Vorgang ist eindeutig geklärt.</label>
    <div className="flex gap-2"><Button variant="outline" disabled={mutation.isPending} onClick={()=>setSelected(null)}>Abbrechen</Button><Button disabled={mutation.isPending||!canComplete({evidence,note,laterPaymentsChecked:checked})} onClick={()=>mutation.mutate()}>{mutation.isPending?'Wird gespeichert …':'Abschluss bestätigen'}</Button></div>
    </DialogContent></Dialog>
  </CardContent></Card>;
}
