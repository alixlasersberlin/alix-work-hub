import { describe,it,expect,vi,afterEach } from 'vitest';
import { render,screen,fireEvent,cleanup,waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient,QueryClientProvider } from '@tanstack/react-query';
import { canComplete } from '../../../supabase/functions/bank-single-review/rules';
import { collectImportHeld } from '../../../supabase/functions/_shared/bank-import-review';
import Einzelpruefung from '@/pages/Finance/Kontoauszuege/Einzelpruefung';
const m=vi.hoisted(()=>({invoke:vi.fn()}));
vi.mock('@/integrations/supabase/client',()=>({supabase:{functions:{invoke:m.invoke}}}));
vi.mock('@/contexts/AccountingRegionContext',()=>({useAccountingRegion:()=>({region:'EU'})}));
const row={id:'00000000-0000-4000-8000-000000000001',sender_receiver_name:'Künstlicher Prüffall',booking_date:'2026-12-28',amount:-100,currency:'EUR',kind:'Manuelle Rücklastschrift',completion:null};
function show(){return render(<MemoryRouter><QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><Einzelpruefung/></QueryClientProvider></MemoryRouter>);}
afterEach(()=>{cleanup();vi.clearAllMocks();});
describe('Einzelprüfung ohne Finanzaktionen',()=>{
 it('fordert Beleg, Ergebnis und geprüfte spätere Zahlungen',()=>{
   const valid={evidence:'Auszug Seite 5',note:'Original und Folgezahlungen geprüft',laterPaymentsChecked:true};
   expect(canComplete(valid)).toBe(true);
   expect(canComplete({...valid,evidence:' '})).toBe(false);
   expect(canComplete({...valid,note:' '})).toBe(false);
   expect(canComplete({...valid,laterPaymentsChecked:false})).toBe(false);
 });
 it('hält ungeprüfte Importe vom COLLECT-Zahlungsabgleich fern',()=>{
   expect(collectImportHeld({bank_import_id:'test',import:{status:'pruefung_erforderlich'}})).toBe(true);
   expect(collectImportHeld({bank_import_id:'test',import:null})).toBe(true);
   expect(collectImportHeld({bank_import_id:'test',import:{status:'verarbeitet'}})).toBe(false);
   expect(collectImportHeld({bank_import_id:null})).toBe(false);
 });
 it('sendet ausschließlich den Abschlussnachweis nach ausdrücklicher Bestätigung',async()=>{
   m.invoke.mockImplementation(async(_n:any,{body}:any)=>({data:body.action==='list'?{rows:[row],unlinked:[]}:{state:'completed'},error:null}));
   show();fireEvent.click(await screen.findByRole('button',{name:'Prüfung abschließen'}));
   expect(screen.getByRole('button',{name:'Abschluss bestätigen'})).toBeDisabled();
   fireEvent.change(screen.getByLabelText('Originalbeleg / Nachweis'),{target:{value:'Künstlicher Beleg Seite 5'}});
   fireEvent.change(screen.getByLabelText('Prüfergebnis und Begründung'),{target:{value:'Original und Folgezahlungen geprüft'}});
   expect(screen.getByRole('button',{name:'Abschluss bestätigen'})).toBeDisabled();
   fireEvent.click(screen.getByRole('checkbox'));
   fireEvent.click(screen.getByRole('button',{name:'Abschluss bestätigen'}));
   await waitFor(()=>expect(m.invoke).toHaveBeenCalledWith('bank-single-review',{body:{action:'complete',txId:row.id,evidence:'Künstlicher Beleg Seite 5',note:'Original und Folgezahlungen geprüft',laterPaymentsChecked:true}}));
   expect(m.invoke.mock.calls.every(([name])=>name==='bank-single-review')).toBe(true);
 });
 it('behält den Dialog bei einem fehlgeschlagenen Abschluss',async()=>{
   m.invoke.mockImplementation(async(_n:any,{body}:any)=>body.action==='list'?{data:{rows:[row],unlinked:[]},error:null}:{data:null,error:new Error('Fehler')});
   show();fireEvent.click(await screen.findByRole('button',{name:'Prüfung abschließen'}));
   fireEvent.change(screen.getByLabelText('Originalbeleg / Nachweis'),{target:{value:'Beleg Seite 2'}});
   fireEvent.change(screen.getByLabelText('Prüfergebnis und Begründung'),{target:{value:'Nachzahlungen geprüft'}});
   fireEvent.click(screen.getByRole('checkbox'));fireEvent.click(screen.getByRole('button',{name:'Abschluss bestätigen'}));
   await waitFor(()=>expect(screen.getByRole('button',{name:'Abschluss bestätigen'})).toBeEnabled());
   expect(screen.getByLabelText('Originalbeleg / Nachweis')).toHaveValue('Beleg Seite 2');
 });
 it('zeigt Hinweise ohne Bankzeile nur lesend',async()=>{
   m.invoke.mockResolvedValue({data:{rows:[],unlinked:[{id:'notice',review:{rechnungsnummer:'TEST-1',bankbetrag:-100}}]},error:null});
   show();expect(await screen.findByText('Hinweise ohne verknüpfte Bankzeile')).toBeVisible();
   expect(screen.queryByRole('button',{name:'Prüfung abschließen'})).not.toBeInTheDocument();
 });
});
