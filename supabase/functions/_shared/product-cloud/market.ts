// Explicit market approvals only. No I/O, no inference from publishing, prices or CE/MDR.
export const MARKET_CONTRACT = 'alix-market-releases/1';
export const EU_COUNTRIES = ['AT','BE','BG','HR','CY','CZ','DK','EE','FI','FR','DE','GR','HU','IE','IT','LV','LT','LU','MT','NL','PL','PT','RO','SK','SI','ES','SE'] as const;
export const MARKET_COUNTRIES = [...EU_COUNTRIES,'CH','US','AE'] as const;
const countries = new Set<string>(MARKET_COUNTRIES);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export type MarketPrice = {currency:'EUR';net_minor:number;gross_minor:number;vat_rate:number;valid_from:string;valid_until:string|null};
/** Optional, additive: non-binding recommended retail price (UVP) attested for display in the Beauty shop Germany only. Never a selling price. */
export type DisplayUvp = {amount_minor:number;currency:'EUR';basis:'net'|'gross';vat_rate:number;price_kind:'uvp'};
export type MarketRelease = {commerce_hub_id:string;country_code:string;valid_from:string;valid_until:string|null;price:MarketPrice|null;display_uvp?:DisplayUvp;beauty_excluded?:true};
export type MarketManifest = {contract:typeof MARKET_CONTRACT;complete:true;releases:MarketRelease[]};
type Row=Record<string,any>;
export function utc(value: unknown): string | null {
 if(typeof value!=='string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|\+00:00)$/.test(value)) return null;
 const date=new Date(value); return Number.isFinite(date.getTime()) && date.toISOString().slice(0,19)===value.slice(0,19) ? date.toISOString() : null;
}
const active=(from:string,till:string|null,now:string)=>from<=now && (!till || now<till);
export function marketPrice(row:Row,from:string,till:string|null,now:string):MarketPrice|null {
 const p=row.price_country;
 if(row.price_public!==true || row.price_verified!==true || !p || p.public!==true || p.currency!=='EUR' || !['net','gross'].includes(p.input_mode) || typeof p.vat_rate!=='number' || !Number.isFinite(p.vat_rate) || p.vat_rate<0 || p.vat_rate>100) return null;
 const start=utc(row.price_valid_from),end=row.price_valid_until==null ? null : utc(row.price_valid_until);
 if(!start || (row.price_valid_until!=null&&!end) || start<from || (end&&end<=start) || !active(start,end,now)) return null;
 // Variant-dependent UVP must never become an undocumented single retail price.
 if(p.power_tiers && Object.values(p.power_tiers).some((t:any)=>t && t.enabled!==false && typeof t.value==='number' && t.value!==0)) return null;
 if(p.special_price!=null && !(typeof p.special_price==='number'&&Number.isFinite(p.special_price)&&p.special_price>0))return null;
 let value:unknown = p.special_price;
 if(!(typeof value==='number'&&Number.isFinite(value)&&value>0)) {
  if(p.promo_active===true || p.vk_min_mode!=='fixed' || p.vk_max_mode!=='fixed' || p.vk_min_value!==p.vk_max_value) return null;
  value=p.vk_min_value;
 }
 if(typeof value!=='number'||!Number.isFinite(value)||value<=0) return null;
 const factor=1+p.vat_rate/100,cents=Math.round(value*100);
 let net=cents,gross=Math.round(net*factor);
 if(p.input_mode==='gross') {gross=cents;const guess=Math.round(gross/factor);net=[guess,guess-1,guess+1].find(n=>n>0&&Math.round(n*factor)===gross)??0;}
 if(!Number.isSafeInteger(net)||!Number.isSafeInteger(gross)||net<=0||gross<=0) return null;
 const expires=till&&(!end||till<end)?till:end;
 if(expires&&expires<=start) return null;
 return {currency:'EUR',net_minor:net,gross_minor:gross,vat_rate:p.vat_rate,valid_from:start,valid_until:expires};
}
/** Beauty-DE display UVP: only an explicitly confirmed, unchanged, currently valid attestation of the stored German UVP. No public flag of any website is read or set. */
export function displayUvp(row:Row,from:string,till:string|null,now:string):DisplayUvp|null {
 const p=row.uvp_country;
 if(row.country_code!=='DE' || row.uvp_status!=='confirmed' || row.uvp_verified!==true || !p || typeof p!=='object' || Array.isArray(p)) return null;
 if(p.currency!=='EUR' || !['net','gross'].includes(p.input_mode) || typeof p.vat_rate!=='number' || !Number.isFinite(p.vat_rate) || p.vat_rate<0 || p.vat_rate>100) return null;
 // A special price replaces the UVP on websites; an active promotion is not a plain UVP either.
 if(p.special_price!=null || p.promo_active===true) return null;
 const start=utc(row.uvp_valid_from),end=row.uvp_valid_until==null ? null : utc(row.uvp_valid_until);
 if(!start || (row.uvp_valid_until!=null&&!end) || start<from || (end&&end<=start) || (till&&(!end||end>till)) || !active(start,end,now)) return null;
 if(typeof p.uvp!=='number' || !Number.isFinite(p.uvp) || p.uvp<=0) return null;
 const cents=Math.round(p.uvp*100);
 if(!Number.isSafeInteger(cents) || cents<=0 || Math.abs(p.uvp*100-cents)>1e-6) return null;
 return {amount_minor:cents,currency:'EUR',basis:p.input_mode,vat_rate:p.vat_rate,price_kind:'uvp'};
}
export function buildMarketManifest(rows:Row[],products:Row[],now:string):MarketManifest {
 const time=utc(now);if(!time) throw Error('market_invalid_time');
 const ids=new Set(products.map(p=>p.id)),seen=new Set<string>();
 const releases:MarketRelease[]=[];
 for(const r of rows) {
  const from=utc(r.valid_from),till=r.valid_until==null?null:utc(r.valid_until);
  if(!uuid.test(r.product_id??'')||!countries.has(r.country_code)||!['draft','granted','blocked'].includes(r.status)||!from||(r.valid_until!=null&&!till)||(till&&till<=from)) throw Error('market_malformed_source');
  const key=`${r.product_id}:${r.country_code}`;if(seen.has(key))throw Error('market_duplicate_source');seen.add(key);
  if(r.status!=='granted'||r.gate_open!==true||!ids.has(r.product_id)||!active(from,till,time))continue;
  const entry:MarketRelease={commerce_hub_id:r.product_id,country_code:r.country_code,valid_from:from,valid_until:till,price:marketPrice(r,from,till,time)};
  // Optional fields are omitted unless set, so a manifest without Beauty attestations stays byte-identical to contract 1.
  if(r.country_code==='DE'&&r.uvp_status==='excluded') entry.beauty_excluded=true;
  else {const uvp=displayUvp(r,from,till,time);if(uvp) entry.display_uvp=uvp;}
  releases.push(entry);
 }
 releases.sort((a,b)=>`${a.commerce_hub_id}:${a.country_code}`.localeCompare(`${b.commerce_hub_id}:${b.country_code}`));
 return {contract:MARKET_CONTRACT,complete:true,releases};
}
export function validMarketManifest(value:unknown):value is MarketManifest {
 const v=value as MarketManifest;if(!v||v.contract!==MARKET_CONTRACT||v.complete!==true||!Array.isArray(v.releases)||Object.keys(v).sort().join(',')!=='complete,contract,releases')return false;
 const seen=new Set<string>();
 for(const r of v.releases){if(!r||typeof r!=='object'||Array.isArray(r))return false;const from=utc(r.valid_from),till=r.valid_until===null?null:utc(r.valid_until);const key=`${r.commerce_hub_id}:${r.country_code}`;
  const extra=Object.keys(r).filter(k=>!['commerce_hub_id','country_code','price','valid_from','valid_until'].includes(k));
  if(extra.some(k=>k!=='display_uvp'&&k!=='beauty_excluded')||(extra.length&&r.country_code!=='DE')||extra.length>1)return false;
  if('beauty_excluded'in r&&r.beauty_excluded!==true)return false;
  if('display_uvp'in r){const u=r.display_uvp as DisplayUvp;if(!u||typeof u!=='object'||Array.isArray(u)||Object.keys(u).sort().join(',')!=='amount_minor,basis,currency,price_kind,vat_rate'||u.currency!=='EUR'||u.price_kind!=='uvp'||(u.basis!=='net'&&u.basis!=='gross')||!Number.isSafeInteger(u.amount_minor)||u.amount_minor<=0||typeof u.vat_rate!=='number'||!Number.isFinite(u.vat_rate)||u.vat_rate<0||u.vat_rate>100)return false;}
  if(Object.keys(r).filter(k=>k!=='display_uvp'&&k!=='beauty_excluded').sort().join(',')!=='commerce_hub_id,country_code,price,valid_from,valid_until'||!uuid.test(r.commerce_hub_id)||!countries.has(r.country_code)||!from||(r.valid_until!==null&&!till)||(till&&till<=from)||seen.has(key))return false;seen.add(key);
  if(r.price!==null){if(!r.price||typeof r.price!=='object'||Array.isArray(r.price))return false;const p=r.price,ps=utc(p.valid_from),pe=p.valid_until===null?null:utc(p.valid_until);
   if(Object.keys(p).sort().join(',')!=='currency,gross_minor,net_minor,valid_from,valid_until,vat_rate'||p.currency!=='EUR'||!Number.isSafeInteger(p.net_minor)||!Number.isSafeInteger(p.gross_minor)||p.net_minor<=0||p.gross_minor<=0||!Number.isFinite(p.vat_rate)||p.vat_rate<0||p.vat_rate>100||Math.round(p.net_minor*(1+p.vat_rate/100))!==p.gross_minor||!ps||ps<from||(p.valid_until!==null&&!pe)||(pe&&pe<=ps)||(till&&(!pe||pe>till)))return false;
  }
 }
 return true;
}
