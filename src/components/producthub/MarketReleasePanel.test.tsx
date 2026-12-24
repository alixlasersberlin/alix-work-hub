import {describe,it,expect,vi} from 'vitest';
import {render,screen,fireEvent,waitFor} from '@testing-library/react';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {MarketReleasePanel} from './MarketReleasePanel';
import type {marketApi} from '@/lib/producthub/marketRelease';
const mount=(canManage:boolean,api:typeof marketApi)=>render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><MarketReleasePanel productId="00000000-0000-4000-8000-000000000010" canManage={canManage} api={api}/></QueryClientProvider>);
describe('explicit market release management',()=>{
 it('does not read or offer writes to unauthorized staff',()=>{const api={read:vi.fn(),save:vi.fn(),sync:vi.fn()} as any;mount(false,api);expect(screen.queryByRole('button',{name:'Marktfreigabe speichern'})).toBeNull();expect(api.read).not.toHaveBeenCalled();});
 it('starts without grant, rejects missing evidence and sends exact country/UTC/version only on explicit save',async()=>{
 const api={read:vi.fn().mockResolvedValue([]),save:vi.fn().mockResolvedValue({}),sync:vi.fn().mockResolvedValue(undefined)} as any;mount(true,api);
 await screen.findByText('Keine expliziten Freigaben gespeichert.');expect(screen.getByRole('button',{name:'Freigabe widerrufen'})).toBeDisabled();
 fireEvent.click(screen.getByRole('button',{name:'Marktfreigabe speichern'}));await screen.findByRole('alert');expect(api.save).not.toHaveBeenCalled();
 fireEvent.change(screen.getByLabelText('Land (ISO)'),{target:{value:'AT'}});fireEvent.change(screen.getByLabelText('Freigabestatus'),{target:{value:'granted'}});fireEvent.change(screen.getByLabelText('Interner Nachweis / Widerrufsgrund'),{target:{value:'Synthetischer Testnachweis'}});fireEvent.change(screen.getByLabelText('Gültig von (UTC)'),{target:{value:'2026-12-24T12:00'}});fireEvent.click(screen.getByRole('button',{name:'Marktfreigabe speichern'}));
 await waitFor(()=>expect(api.save).toHaveBeenCalledWith(expect.objectContaining({p_country_code:'AT',p_status:'granted',p_valid_from:'2026-12-24T12:00:00.000Z',p_expected_version:0})));expect(screen.getByLabelText('Land (ISO)').querySelector('option[value="EU"]')).toBeNull();
 });
});
