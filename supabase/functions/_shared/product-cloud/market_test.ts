import {assertEquals,assertThrows} from 'https://deno.land/std@0.224.0/assert/mod.ts';
import {buildMarketManifest,validMarketManifest,marketPrice,utc} from './market.ts';
import {buildSnapshot,contentHash,rejectReasons,buildPointer} from './snapshot.ts';
const id='00000000-0000-4000-8000-000000000010';
const now='2026-12-24T12:00:00.000Z',from='2026-12-24T00:00:00.000Z',end='2026-12-25T00:00:00.000Z';
const product={id,alix_product_id:'SYNTHETIC',name:'Testgerät',slug:'test'};
const base={product_id:id,country_code:'DE',status:'granted',valid_from:from,valid_until:end,gate_open:true,price_public:true,price_verified:true,price_valid_from:from,price_valid_until:end,price_country:{public:true,currency:'EUR',vat_rate:19,input_mode:'net',vk_min_mode:'fixed',vk_max_mode:'fixed',vk_min_value:100,vk_max_value:100}};
const manifest=(over:any={})=>buildMarketManifest([{...base,...over}],[product],now);
Deno.test('market explicit grant produces exact public country and integer EUR amount',()=>{const m=manifest();assertEquals(m.releases,[{commerce_hub_id:id,country_code:'DE',valid_from:from,valid_until:end,price:{currency:'EUR',net_minor:10000,gross_minor:11900,vat_rate:19,valid_from:from,valid_until:end}}]);assertEquals(validMarketManifest(m),true);});
for(const [label,over] of [['draft',{status:'draft'}],['revoked',{status:'blocked'}],['master/commerce/hold closed',{gate_open:false}],['future',{valid_from:'2026-12-24T13:00:00.000Z'}],['expired',{valid_until:now}]] as const)Deno.test(`market excludes ${label}`,()=>assertEquals(manifest(over).releases,[]));
Deno.test('market never infers a grant from products or channels; empty is complete',()=>{assertEquals(buildMarketManifest([],[product],now),{contract:'alix-market-releases/1',complete:true,releases:[]});assertEquals(validMarketManifest({contract:'alix-market-releases/1',complete:true,releases:[]}),true);});
Deno.test('market country separation and EU not a country',()=>{const m=buildMarketManifest([base,{...base,country_code:'AT'}],[product],now);assertEquals(m.releases.map(r=>r.country_code),['AT','DE']);assertThrows(()=>manifest({country_code:'EU'}));assertThrows(()=>manifest({country_code:'ZZ'}));});
Deno.test('market malformed/duplicate sources fail closed',()=>{for(const x of [{product_id:'fake'},{valid_from:'bad'},{valid_until:from},{status:'published'}])assertThrows(()=>manifest(x));assertThrows(()=>buildMarketManifest([base,base],[product],now));});
for(const [label,over] of [['global flag',{price_public:false}],['price changed',{price_verified:false}],['no price validity',{price_valid_from:null}],['expired price',{price_valid_until:now}]] as const)Deno.test(`market keeps grant but inquiry for ${label}`,()=>assertEquals(manifest(over).releases[0].price,null));
Deno.test('market rejects undocumented and non-EUR currencies, VAT, basis and prices',()=>{for(const over of [{currency:'CHF'},{currency:'USD'},{currency:'AED'},{currency:undefined},{vat_rate:undefined},{vat_rate:NaN},{input_mode:undefined},{vk_max_value:101},{vk_min_value:0,vk_max_value:0},{vk_min_mode:'percent'},{special_price:'100'},{vk_min_value:Number.MAX_VALUE,vk_max_value:Number.MAX_VALUE},{power_tiers:{'2000 W':{enabled:true,value:100,mode:'price_fixed'}}}])assertEquals(marketPrice({...base,price_country:{...base.price_country,...over}},from,end,now),null);});
Deno.test('market documented valid special price does not export UVP or internal limits',()=>{const m=manifest({price_country:{...base.price_country,special_price:80,uvp:1000,promo_name:'private',promo_active:true}});assertEquals(m.releases[0].price?.net_minor,8000);assertEquals(/uvp|vk_|promo|evidence|user|price_country/.test(JSON.stringify(m)),false);});
Deno.test('market gross rounding and zero VAT are exact',()=>{const m=manifest({price_country:{...base.price_country,input_mode:'gross',vk_min_value:119,vk_max_value:119}});assertEquals([m.releases[0].price?.net_minor,m.releases[0].price?.gross_minor],[10000,11900]);assertEquals(manifest({price_country:{...base.price_country,vat_rate:0}}).releases[0].price?.gross_minor,10000);});
Deno.test('market price expiry is bounded by release; future price stays inquiry',()=>{assertEquals(manifest({price_valid_until:null}).releases[0].price?.valid_until,end);assertEquals(manifest({price_valid_from:'2026-12-24T13:00:00.000Z'}).releases[0].price,null);});
Deno.test('market UTC validates actual days and offsets',()=>{assertEquals(utc('2026-12-24T12:00:00+00:00'),now);for(const s of ['2026-02-30T00:00:00Z','2026-12-24T12:00:00+01:00','bad'])assertEquals(utc(s),null);});
Deno.test('market malformed public manifests never crash or authorize',()=>{for(const x of [null,{}, {contract:'alix-market-releases/1',complete:false,releases:[]},{contract:'alix-market-releases/1',complete:true,releases:[null]},{...manifest(),evidence:'private'}, {...manifest(),releases:[{...manifest().releases[0],country_code:'EU'}]}])assertEquals(validMarketManifest(x),false);});
Deno.test('market hash, signature, replay and country-target binding preserve old snapshots',async()=>{
 const entry={alix_product_id:'SYNTHETIC',product:{name:'Test',slug:'test'},commerce_hub_id:id};
 const input={channel:'commerce' as const,locale:'de',seq:1,generatedAt:now,complete:true,products:[entry],offline:[],blocked:[]};
 const old=buildSnapshot(input),fresh=buildSnapshot({...input,seq:2,marketManifest:manifest()}),empty=buildSnapshot({...input,seq:3,marketManifest:{contract:'alix-market-releases/1',complete:true,releases:[]}});
 assertEquals(rejectReasons(fresh,old),[]);assertEquals(rejectReasons(empty,fresh),[]);assertEquals((await contentHash(fresh))===(await contentHash(empty)),false);
 assertEquals(rejectReasons({...fresh,seq:1},old).includes('seq_not_increasing'),true);
 assertEquals(rejectReasons({...fresh,channel:'de'},null).includes('invalid_market_manifest'),true);
 const a=await buildPointer(fresh,await contentHash(fresh),'path',now,1,'synthetic-key'),b=await buildPointer(empty,await contentHash(empty),'path',now,2,'synthetic-key');assertEquals(a.signature===b.signature,false);
 assertEquals('market_release_manifest'in old,false);
});

Deno.test('market accepts missing or unapproved compliance when remaining source gates are open',()=>{
 for(const compliance of [{compliance_present:false,compliance_approved:false},{compliance_present:true,compliance_approved:false}]) {
  assertEquals(manifest(compliance).releases.length,1);
  assertEquals(manifest({...compliance,gate_open:false}).releases,[]);
  assertEquals(manifest({...compliance,status:'blocked'}).releases,[]);
  assertEquals(manifest({...compliance,status:'draft'}).releases,[]);
  assertEquals(manifest({...compliance,price_verified:false}).releases[0].price,null);
 }
});
