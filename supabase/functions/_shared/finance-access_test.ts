import {assertEquals} from 'https://deno.land/std@0.224.0/assert/mod.ts';
import {financeRegions,financeInScope,sameFinanceCompany,requireFinanceAccess,recordCompany,isNegativeReclaim,type FinanceAccess} from './finance-access.ts';
const active={is_active:true,account_status:'active',invitation_status:'accepted',password_reset_required:false};
const base:FinanceAccess={client:null,user:{id:'synthetic'},roles:['Buchhaltung EU'],tenants:[{id:'de',code:'DE',zoho_source_system:'zoho_eu_1'}],unrestricted:false};
Deno.test('A2 regional finance roles never inherit the other region',()=>{assertEquals(financeRegions(['Finance']),['EU']);assertEquals(financeRegions(['Buchhaltung CH']),['CH']);assertEquals(financeRegions(['Buchhaltung EU']),['EU']);assertEquals(financeRegions(['Buchhaltung EU','Buchhaltung CH']),['EU','CH']);});
Deno.test('A2 Admin retains regions but not unassigned companies',()=>{assertEquals(financeRegions(['Admin']),['EU','CH']);assertEquals(financeInScope({...base,roles:['Admin']},'at','EU'),false);assertEquals(financeInScope({...base,roles:['Admin']},'de','CH'),true);});
Deno.test('A2 own company and region are both required',()=>{assertEquals(financeInScope(base,'de','EU'),true);for(const [id,region] of [['de','CH'],['at','EU'],[null,'EU'],['de',null]])assertEquals(financeInScope(base,id,region),false);});
Deno.test('A2 explicit Super Admin retains cross-company access',()=>assertEquals(financeInScope({...base,unrestricted:true},'at','CH'),true));
Deno.test('A2 bank matching requires same known company and currency',()=>{assertEquals(sameFinanceCompany({tenant_id:'de',currency:'EUR'},{tenant_id:'de',currency:'EUR'}),true);for(const r of [{tenant_id:'at',currency:'EUR'},{tenant_id:'de',currency:'CHF'},{tenant_id:null,currency:'EUR'}])assertEquals(sameFinanceCompany({tenant_id:'de',currency:'EUR'},r),false);assertEquals(sameFinanceCompany({currency:'EUR'},{currency:'EUR'}),false);});
Deno.test('A2 authentication and account failures are fail closed',async()=>{
 const names=['SUPABASE_URL','SUPABASE_ANON_KEY','SUPABASE_SERVICE_ROLE_KEY'];const old=names.map(n=>Deno.env.get(n));names.forEach((n,i)=>Deno.env.set(n,['https://example.invalid','synthetic-anon','synthetic-service'][i]));
 const make=(profile:any=active,roles=['Admin'],assigned=true,error=false)=> (()=>({auth:{getUser:async()=>({data:{user:{id:'synthetic'}},error:false})},from:(table:string)=>{const data=table==='user_profiles'?profile:table==='user_roles'?roles.map(name=>({roles:{name}})):table==='user_tenant_access'?(assigned?[{tenant_id:'de'}]:[]):base.tenants;const q:any={select:()=>q,eq:()=>q,in:()=>q,maybeSingle:async()=>({data,error}),then:(f:any)=>Promise.resolve({data,error}).then(f)};return q;}})) as any;
 const request=(token='session')=>new Request('https://example.invalid',{method:'POST',headers:{Authorization:`Bearer ${token}`}});
 try {
  for(const token of ['synthetic-anon','synthetic-service']){const a=await requireFinanceAccess(request(token),{},['Admin'],false,make());assertEquals('response'in a&&a.response.status,401);}
  for(const args of [[null], [{...active,is_active:false}],[{...active,password_reset_required:true}],[active,['Order']],[active,['Admin'],false],[active,['Admin'],true,true]] as any[]){const a=await requireFinanceAccess(request(),{},['Admin'],false,make(...args));assertEquals('response'in a&&a.response.status,403);}
  assertEquals('response'in await requireFinanceAccess(request(),{},['Admin'],false,make()),false);
 }finally{names.forEach((n,i)=>old[i]===undefined?Deno.env.delete(n):Deno.env.set(n,old[i]!));}
});
Deno.test('A2 record company uses order before customer and fails on missing parent',async()=>{let table='';const client={from:(t:string)=>{table=t;const q:any={select:()=>q,eq:()=>q,maybeSingle:async()=>({data:{source_system:'zoho_eu_1'},error:null})};return q;}};assertEquals(await recordCompany({...base,client},{order_id:'order',customer_id:'other'}),'de');assertEquals(table,'orders');assertEquals(await recordCompany({...base,client},{}),null);});
Deno.test('A2 endpoints reject missing authentication without business calls',async()=>{
 const names=['SUPABASE_URL','SUPABASE_ANON_KEY','SUPABASE_SERVICE_ROLE_KEY'];const old=names.map(n=>Deno.env.get(n));names.forEach((n,i)=>Deno.env.set(n,['https://example.invalid','synthetic-anon','synthetic-service'][i]));
 try{for(const name of ['finance-ch-reconcile','finance-qr-generate','collect-bank-match','finance-consolidation-run','ratenplan-sync','commission-engine']){const module=await import(`../${name}/index.ts`);const r=await module.handleA2(new Request('https://example.invalid',{method:'POST',body:'{}'}));assertEquals(r.status,401,name);}}finally{names.forEach((n,i)=>old[i]===undefined?Deno.env.delete(n):Deno.env.set(n,old[i]!));}
});

Deno.test("A2 negative parent-linked reclaims remain settleable, positive earnings do not bypass due checks",()=>{assertEquals(isNegativeReclaim({commission_amount:-100,parent_entry_id:"original"}),true);assertEquals(isNegativeReclaim({commission_amount:100,parent_entry_id:"original"}),false);assertEquals(isNegativeReclaim({commission_amount:-100}),false);});
