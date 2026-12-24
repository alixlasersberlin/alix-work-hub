import { supabase } from '@/integrations/supabase/client';
export {MARKET_COUNTRIES,EU_COUNTRIES} from '../../../supabase/functions/_shared/product-cloud/market';
export type MarketState={product_id:string;country_code:string;status:'draft'|'granted'|'blocked';evidence:string;valid_from:string;valid_until:string|null;version:number;updated_by?:string;price_valid_from?:string|null;price_valid_until?:string|null;price_evidence?:string|null;history?:{version:number;status:string;kind?:string;at:string;by:string;evidence:string;valid_from:string;valid_until:string|null}[]};
export const marketApi={
 read:async(productId:string):Promise<MarketState[]>=>{const {data,error}=await (supabase as any).rpc('ph_market_release_read',{p_product_id:productId});if(error)throw Error(error.message);return data??[];},
 save:async(args:Record<string,unknown>):Promise<MarketState>=>{const {data,error}=await(supabase as any).rpc('ph_market_release_save',args);if(error)throw Error(error.message);return data;},
 sync:async()=>{const {data,error}=await supabase.functions.invoke('product-cloud-shadow',{body:{mode:'run',area:'live',market_only:true,limit:1}});if(error)throw Error('Marktabgleich nicht bestätigt');const target=data?.targets?.find((t:any)=>t.channel==='commerce'&&t.locale==='de');if(!target||!['written','unchanged'].includes(target.status))throw Error('Marktabgleich ausstehend; der bestehende automatische Abgleich bleibt aktiv.');},
};
export function releaseUTC(value:string):string|null {if(!value)return null;const iso=`${value.length===16?value+':00':value}Z`;const date=new Date(iso);if(!Number.isFinite(date.getTime()))throw Error('Ungültige UTC-Zeit');return date.toISOString();}
