import {assertEquals,assert} from 'https://deno.land/std@0.224.0/assert/mod.ts';

type Handler=(req:Request)=>Response|Promise<Response>;
const staff='11111111-1111-4111-8111-111111111111';
const tenant='22222222-2222-4222-8222-222222222222';
const customer='33333333-3333-4333-8333-333333333333';
const order='44444444-4444-4444-8444-444444444444';
const record='55555555-5555-4555-8555-555555555555';
const handlers=new Map<string,Handler>();
async function loadHandlers(){
  const values:Record<string,string>={SUPABASE_URL:'https://sms-boundary.example.test',SUPABASE_ANON_KEY:'boundary-public',SUPABASE_SERVICE_ROLE_KEY:'boundary-service',TWILIO_ACCOUNT_SID:'boundary-account',TWILIO_AUTH_TOKEN:'boundary-token',TWILIO_SMS_FROM_NUMBER:'FIXTURE',LOVABLE_API_KEY:'',TWILIO_API_KEY:''};
  for(const [name,value] of Object.entries(values)) Deno.env.set(name,value);
  const original=Deno.serve;let captured:Handler|undefined;
  Deno.serve=((handler:Handler)=>{captured=handler;return {finished:Promise.resolve()};}) as unknown as typeof Deno.serve;
  try{for(const name of ['send-customer-sms','op-light-send-sms']){captured=undefined;await import(`../${name}/index.ts`);if(!captured)throw new Error('Missing SMS handler');handlers.set(name,captured);}}finally{Deno.serve=original;}
}
type State={active:boolean;role:string;assigned:boolean;visible:boolean;source:string;hold:boolean;limit:unknown;limitFails:boolean;intentFails:boolean;providerCalls:number;quota:Record<string,unknown>[];audits:Record<string,unknown>[];callerParentRead:boolean;lockVisible:boolean;lockInvoice:string|null;lockCustomer:string|null;customerVisible:boolean;lockNumber:string|null;invoiceSource?:string;invoiceTenant?:string;numberMatches?:{id:string;source_system:string;tenant_id?:string}[];mirrorMatches?:{id:string;source_system:string;tenant_id?:string}[];conflictingCustomer?:boolean;bankHeld:boolean;reviewHold:boolean;claim:unknown;claims:Record<string,unknown>[];finishes:Record<string,unknown>[];providerStatus:number;depositTenant?:string;depositMulti?:boolean;legacyDeposit?:boolean;depositSettingsMissing?:boolean};
async function fixture(run:(s:State)=>Promise<void>){
 const s:State={active:true,role:'Admin',assigned:true,visible:true,source:'fixture-source',hold:false,limit:{allowed:true},limitFails:false,intentFails:false,providerCalls:0,quota:[],audits:[],callerParentRead:false,lockVisible:true,lockInvoice:null,lockCustomer:customer,customerVisible:true,lockNumber:'external-fixture',bankHeld:false,reviewHold:false,claim:{claimed:true,claim_id:'66666666-6666-4666-8666-666666666666',idempotency_key:'dunning-fixture'},claims:[],finishes:[],providerStatus:200};
 const previous=globalThis.fetch;
 globalThis.fetch=async(input,init)=>{
  const r=input instanceof Request?input:new Request(input,init);const u=new URL(r.url);
  const j=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});
  if(u.hostname==='api.twilio.com'){s.providerCalls++;return j({sid:'SM-boundary-fixture',status:'queued'},s.providerStatus);}
  assertEquals(u.hostname,'sms-boundary.example.test');
  if(u.pathname.endsWith('/auth/v1/user'))return j({id:staff});
  if(u.pathname.endsWith('/user_profiles'))return j({is_active:s.active,account_status:s.active?'active':'disabled',invitation_status:'accepted',password_reset_required:false});
  if(u.pathname.endsWith('/user_roles'))return j([{roles:{name:s.role}}]);
  if(u.pathname.endsWith('/user_tenant_access'))return j(s.assigned?[{tenant_id:tenant}]:[]);
  if(u.pathname.endsWith('/tenants'))return j([{id:tenant,code:'DE',zoho_source_system:'fixture-source'}]);
  const machine=r.headers.get('Authorization')==='Bearer boundary-service';
  if(u.pathname.endsWith('/rpc/collect_customer_security_held') || u.pathname.endsWith('/rpc/collect_invoice_security_held')){assert(machine);return j(s.hold);}
  if(u.pathname.endsWith('/rpc/bank_financial_data_held')){assert(machine);return j(s.bankHeld);}
  if(u.pathname.endsWith('/rpc/bank_invoice_review_hold')){assert(machine);return j(s.reviewHold);}
  if(u.pathname.endsWith('/rpc/finance_dunning_claim')){assert(machine);s.claims.push(await r.json());return j(s.claim);}
  if(u.pathname.endsWith('/rpc/finance_dunning_finish')){assert(machine);s.finishes.push(await r.json());return j(true);}
  if(u.pathname.endsWith('/rpc/security_has_permission')){assertEquals(machine,false);return j(false);}
  if(u.pathname.endsWith('/rpc/sms_effective_config')){assert(machine);return j({account_sid:'boundary-account',auth_token:'boundary-token',from_number:'FIXTURE'});}
  if(u.pathname.endsWith('/rpc/sms_reserve_send')){assert(machine);s.quota.push(await r.json());return s.limitFails?j({message:'quota unavailable'},503):j(s.limit);}
  if(u.pathname.endsWith('/audit_logs')){assert(machine);if(r.method==='GET')return j(s.legacyDeposit?[{id:record}]:[]);s.audits.push(await r.json());return s.intentFails?j({message:'intent unavailable'},503):new Response(null,{status:201});}
  if(u.pathname.endsWith('/app_settings'))return j(s.depositSettingsMissing?null:{value:JSON.stringify({stages:[{id:'stage1',name:'Zahlungserinnerung',enabled:true,days_after_due:7},{id:'stage2',name:'1. Mahnung',enabled:true,days_after_due:14}]})});
  if(u.pathname.endsWith('/finance_deposits')) {
    const d={id:record,order_id:order,customer_id:customer,tenant_id:s.depositTenant??tenant,due_date:'2026-01-01',invoice_id:null,linked_invoice_id:null,invoice_number:null,order_number:null,deposit_number:'SYN-DEP'};
    return j(r.headers.get('accept')?.includes('object')?d:[d,...(s.depositMulti && !u.searchParams.get('id')?.startsWith('eq.')?[{...d,id:customer}]:[])]);
  }
  if(machine && u.pathname.endsWith('/orders'))return j({id:order,customer_id:customer,source_system:s.source});
  if(machine && u.pathname.endsWith('/device_locks')){assertEquals(r.method,'GET');return j([{invoice_id:s.lockInvoice,invoice_number:'LOCK-FIXTURE'}]);}
  if(machine && (u.pathname.endsWith('/zoho_invoices') || u.pathname.endsWith('/zoho_recurring_invoices'))){assertEquals(r.method,'GET');assert(u.searchParams.has('handed_over_to'));return j([]);}
  if(u.pathname.endsWith('/customer_sms_logs')){assert(machine);return new Response(null,{status:201});}
  if(u.pathname.endsWith('/order_documents')){
   if(machine){assert(s.callerParentRead);assertEquals(r.method,'GET');assert(s.audits.length>0);return j({id:record,download_token:'fixture-existing-token-12345',file_name:'fixture.pdf'});}
   s.callerParentRead=true;return j(s.visible?{id:record,order_id:order,document_type:'invoice'}:null);
  }
  assertEquals(machine,false,'Business reads must respect caller RLS');
  if(u.pathname.endsWith('/device_locks'))return j(s.lockVisible?{id:record,invoice_id:s.lockInvoice,customer_id:s.lockCustomer,customer_number:s.lockNumber,invoice_number:'LOCK-FIXTURE'}:null);
  if(u.pathname.endsWith('/orders'))return j({id:order,customer_id:customer,order_number:'FIXTURE',source_system:s.invoiceSource??s.source});
  if(u.pathname.endsWith('/customers'))return j(s.customerVisible?{id:s.conflictingCustomer && u.searchParams.get('id')===`eq.${order}`?order:customer,phone:'+491711234567',source_system:s.source,external_customer_id:'external-fixture',company_name:'Fixture'}:null);
  if(u.pathname.endsWith('/zoho_invoices')){
   if(u.searchParams.has('invoice_number'))return j(s.visible?(s.numberMatches??[]):[]);
   return j(s.visible?{id:record,customer_id:s.conflictingCustomer && u.searchParams.get('id')===`eq.${order}`?order:customer,source_system:s.invoiceSource??s.source,tenant_id:s.invoiceTenant??tenant,invoice_number:'FIXTURE'}:null);
  }
  // Mahn-SMS liest periodische Rechnungen nur über die Sicht ohne registrierte Dubletten.
  if(u.pathname.endsWith('/zoho_recurring_invoices_operational'))return j(u.searchParams.has('invoice_number')?(s.mirrorMatches??[]):null);
  throw new Error('Unexpected SMS fixture operation');
 };
 try{await run(s);}finally{globalThis.fetch=previous;}
}
const body=(name:string)=>name==='send-customer-sms'?{customer_id:customer,order_id:order,document_id:record,phone:'01711234567',message_text:'Fixture {{link}}'}:{record_type:'invoice',record_id:record,to:'00491711234567',message:'Fixture'};
async function call(name:string,extra:Record<string,unknown>={}){const handler=handlers.get(name);if(!handler)throw new Error('Handler missing');return handler(new Request('https://sms-boundary.example.test',{method:'POST',headers:{Authorization:'Bearer boundary-session','Content-Type':'application/json'},body:JSON.stringify({...body(name),...extra})}));}
const names=['send-customer-sms','op-light-send-sms'];
Deno.test('SMS customer handlers load without starting servers',async()=>{await loadHandlers();assertEquals(handlers.size,2);});
Deno.test('SMS customer handlers reject inactive staff before reads or sends',()=>fixture(async s=>{s.active=false;for(const name of names)assertEquals((await call(name)).status,403);assertEquals(s.providerCalls,0);assertEquals(s.quota.length,0);}));
Deno.test('SMS customer handlers reject unrelated assigned roles',()=>fixture(async s=>{s.role='QM';for(const name of names)assertEquals((await call(name)).status,403);assertEquals(s.providerCalls,0);}));
Deno.test('SMS customer handlers reject missing company assignment',()=>fixture(async s=>{s.assigned=false;for(const name of names)assertEquals((await call(name)).status,403);assertEquals(s.providerCalls,0);}));
Deno.test('SMS customer handlers reject inaccessible parent records through caller RLS',()=>fixture(async s=>{s.visible=false;for(const name of names)assertEquals((await call(name)).status,404);assertEquals(s.providerCalls,0);assertEquals(s.quota.length,0);}));
Deno.test('SMS customer handlers reject foreign company sources',()=>fixture(async s=>{s.source='zoho_foreign';assertEquals((await call('send-customer-sms')).status,403);assertEquals((await call('op-light-send-sms')).status,404);assertEquals(s.providerCalls,0);}));
Deno.test('SMS document cannot be moved to another customer in the request',()=>fixture(async s=>{assertEquals((await call('send-customer-sms',{customer_id:tenant})).status,403);assertEquals(s.providerCalls,0);}));
Deno.test('SMS customer handlers deny alternative recipients without separate permission',()=>fixture(async s=>{s.role='Service';assertEquals((await call('send-customer-sms',{phone:'+491721234567',alternative_phone_confirmed:true,alternative_phone_reason:'Fixture'})).status,403);s.role='Finance';assertEquals((await call('op-light-send-sms',{to:'+491721234567',alternative_phone_confirmed:true,alternative_phone_reason:'Fixture'})).status,403);assertEquals(s.providerCalls,0);}));
Deno.test('SMS customer handlers require confirmation and reason even for administrators',()=>fixture(async s=>{for(const name of names){const recipient=name==='send-customer-sms'?{phone:'+491721234567'}:{to:'+491721234567'};assertEquals((await call(name,recipient)).status,400);assertEquals((await call(name,{...recipient,alternative_phone_confirmed:true})).status,400);}assertEquals(s.providerCalls,0);}));
Deno.test('SMS customer handlers share employee and normalized recipient quota across endpoints',()=>fixture(async s=>{for(const name of names)assertEquals((await call(name)).status,200);assertEquals(s.providerCalls,2);assertEquals(s.quota.length,2);assertEquals(s.quota[0],s.quota[1]);assertEquals(s.quota[0].p_user_id,staff);assertEquals(s.audits.length,4);}));
Deno.test('SMS customer handlers deny exhausted employee and recipient quota without sending',()=>fixture(async s=>{for(const scope of ['user','recipient']){s.limit={allowed:false,scope,retry_after_seconds:3600};for(const name of names){const r=await call(name);assertEquals(r.status,429);assertEquals(r.headers.get('Retry-After'),'3600');}}assertEquals(s.providerCalls,0);}));
Deno.test('SMS customer handlers fail closed on quota outage',()=>fixture(async s=>{s.limitFails=true;for(const name of names)assertEquals((await call(name)).status,503);assertEquals(s.providerCalls,0);}));
Deno.test('SMS customer handlers fail closed when intent cannot be recorded',()=>fixture(async s=>{s.intentFails=true;for(const name of names)assertEquals((await call(name)).status,503);assertEquals(s.providerCalls,0);assertEquals(s.quota.length,0);}));
Deno.test('SMS OP preview does not spend quota or send',()=>fixture(async s=>{const r=await call('op-light-send-sms',{preview:true});assertEquals(r.status,200);assertEquals(s.providerCalls,0);assertEquals(s.quota.length,0);assertEquals(s.audits.length,0);}));
Deno.test('SMS OP permanent incident hold blocks even an active administrator before quota and provider',()=>fixture(async s=>{s.hold=true;const r=await call('op-light-send-sms');assertEquals(r.status,423);assertEquals(s.providerCalls,0);assertEquals(s.quota.length,0);}));
// A denied preview answers 200 with an error and never a phone number; sending still returns 404.
const previewDenied=async()=>{const r=await call('op-light-send-sms',{record_type:'device_lock',preview:true});assertEquals(r.status,200);const b=await r.json();assertEquals(typeof b.error,'string');assertEquals(b.stored_phone,undefined);};
Deno.test('SMS lock send without preview still rejects an unlinked lock with 404',()=>fixture(async s=>{s.lockCustomer=null;assertEquals((await call('op-light-send-sms',{record_type:'device_lock'})).status,404);assertEquals(s.providerCalls,0);assertEquals(s.quota.length,0);}));
Deno.test('SMS lock preview resolves an exact caller-readable customer without an invoice link',()=>fixture(async s=>{const r=await call('op-light-send-sms',{record_type:'device_lock',preview:true});assertEquals(r.status,200);const b=await r.json();assertEquals(b.stored_phone,'+491711234567');assertEquals(b.record_number,'LOCK-FIXTURE');assertEquals(s.providerCalls,0);assertEquals(s.quota.length,0);assertEquals(s.audits.length,0);}));
Deno.test('SMS lock preview denies inaccessible locks and customers',()=>fixture(async s=>{s.lockVisible=false;await previewDenied();s.lockVisible=true;s.customerVisible=false;await previewDenied();assertEquals(s.providerCalls,0);}));
Deno.test('SMS lock preview denies a customer outside assigned companies',()=>fixture(async s=>{s.source='zoho_foreign';await previewDenied();assertEquals(s.providerCalls,0);}));
Deno.test('SMS lock preview never falls back around an inaccessible linked invoice',()=>fixture(async s=>{s.lockInvoice=record;s.visible=false;await previewDenied();assertEquals(s.providerCalls,0);}));
Deno.test('SMS lock preview rejects missing and conflicting customer identities',()=>fixture(async s=>{s.lockCustomer=null;await previewDenied();s.lockCustomer=customer;s.lockNumber='different-customer';await previewDenied();assertEquals(s.providerCalls,0);}));
Deno.test('SMS lock preview still applies financial incident holds',()=>fixture(async s=>{s.hold=true;assertEquals((await call('op-light-send-sms',{record_type:'device_lock',preview:true})).status,423);assertEquals(s.providerCalls,0);assertEquals(s.quota.length,0);}));
Deno.test('SMS internal monthly invoice uses its assigned German company',()=>fixture(async s=>{s.lockInvoice=record;s.invoiceSource='internal';const r=await call('op-light-send-sms',{record_type:'device_lock',preview:true});assertEquals(r.status,200);assertEquals((await r.json()).stored_phone,'+491711234567');assertEquals(s.providerCalls,0);assertEquals(s.quota.length,0);}));
Deno.test('SMS internal invoice rejects conflicting stored tenant',()=>fixture(async s=>{s.invoiceSource='internal';s.invoiceTenant=order;{const r=await call('op-light-send-sms',{preview:true});assertEquals(r.status,200);assertEquals((await r.json()).stored_phone,undefined);}assertEquals(s.providerCalls,0);}));
Deno.test('SMS number-only lock resolves matching invoice and its mirror without sending',()=>fixture(async s=>{s.lockCustomer=null;s.lockNumber=null;s.numberMatches=[{id:record,source_system:s.source}];s.mirrorMatches=[{id:record,source_system:s.source}];const r=await call('op-light-send-sms',{record_type:'device_lock',preview:true});assertEquals(r.status,200);assertEquals((await r.json()).stored_phone,'+491711234567');assertEquals(s.providerCalls,0);assertEquals(s.audits.length,0);assertEquals(s.quota.length,0);}));
Deno.test('SMS number-only lock rejects absent or inaccessible invoices',()=>fixture(async s=>{s.lockCustomer=null;s.lockNumber=null;await previewDenied();s.numberMatches=[{id:record,source_system:s.source}];s.visible=false;await previewDenied();assertEquals(s.providerCalls,0);}));
Deno.test('SMS number-only lock rejects ambiguous customer and foreign company',()=>fixture(async s=>{s.lockCustomer=null;s.lockNumber=null;s.numberMatches=[{id:record,source_system:s.source},{id:order,source_system:s.source}];s.conflictingCustomer=true;await previewDenied();s.numberMatches=[{id:record,source_system:'zoho_foreign'}];await previewDenied();assertEquals(s.providerCalls,0);}));
Deno.test('SMS number-only lock retains financial incident hold',()=>fixture(async s=>{s.lockCustomer=null;s.lockNumber=null;s.numberMatches=[{id:record,source_system:s.source}];s.hold=true;assertEquals((await call('op-light-send-sms',{record_type:'device_lock',preview:true})).status,423);assertEquals(s.providerCalls,0);}));
Deno.test('SMS customer document accepts internal order only in the same assigned company',()=>fixture(async s=>{s.invoiceSource='internal';assertEquals((await call('send-customer-sms')).status,200);assertEquals(s.providerCalls,1);s.source='zoho_foreign';assertEquals((await call('send-customer-sms')).status,403);assertEquals(s.providerCalls,1);}));
// Zentrale Mahnreservierung der Mahn-SMS (Offene Posten Light, Anzahlungen, Gerätesperren)
const opClaim='77777777-7777-4777-8777-777777777777';
Deno.test('OP reminder SMS reserves the receivable centrally before the provider and closes it as sent',()=>fixture(async s=>{assertEquals((await call('op-light-send-sms')).status,200);assertEquals(s.providerCalls,1);assertEquals(s.claims.length,1);const c=s.claims[0];assertEquals([c.p_scope,c.p_record,c.p_level,c.p_channel,c.p_automatic,c.p_actor],['op_light_sms_invoice',record,'zahlungserinnerung','sms',false,staff]);assert((c.p_invoice_ids as string[]).includes(record));assertEquals(s.finishes,[{p_claim_id:'66666666-6666-4666-8666-666666666666',p_status:'sent'}]);}));
Deno.test('OP Light SMS binds to its own open reservation and level',()=>fixture(async s=>{assertEquals((await call('op-light-send-sms',{dunning_claim_id:opClaim,dunning_level:2})).status,200);const c=s.claims[0];assertEquals([c.p_scope,c.p_record,c.p_level],['op_light_sms',opClaim,'2']);assertEquals(c.p_invoice_ids,[record]);}));
Deno.test('same level already sent through another channel or path: no SMS, nothing closed',()=>fixture(async s=>{for(const reason of ['recent','other_path','no_reservation']){s.claim={claimed:false,reason};assertEquals((await call('op-light-send-sms')).status,409);}s.claim={claimed:false,reason:'review_hold'};assertEquals((await call('op-light-send-sms')).status,423);assertEquals(s.providerCalls,0);assertEquals(s.finishes.length,0);}));
Deno.test('unavailable reservation never authorizes a reminder SMS',()=>fixture(async s=>{s.claim=null;assertEquals((await call('op-light-send-sms')).status,503);s.claim={claimed:true};assertEquals((await call('op-light-send-sms')).status,503);assertEquals(s.providerCalls,0);}));
Deno.test('unclear provider answer keeps the reminder reserved; explicit refusal releases it',()=>fixture(async s=>{s.providerStatus=502;await call('op-light-send-sms');assertEquals(s.finishes.length,0);s.providerStatus=400;await call('op-light-send-sms');assertEquals(s.finishes,[{p_claim_id:'66666666-6666-4666-8666-666666666666',p_status:'failed'}]);assertEquals(s.providerCalls,2);}));
Deno.test('stale bank data blocks the reminder SMS before any reservation',()=>fixture(async s=>{s.bankHeld=true;assertEquals((await call('op-light-send-sms')).status,423);assertEquals(s.claims.length,0);assertEquals(s.providerCalls,0);}));
Deno.test('lock notice SMS reserves every linked invoice',()=>fixture(async s=>{assertEquals((await call('op-light-send-sms',{record_type:'device_lock'})).status,200);const c=s.claims[0];assertEquals([c.p_scope,c.p_invoice_numbers],['op_light_sms_device_lock',['LOCK-FIXTURE']]);}));

Deno.test('deposit SMS uses the verified shared claim without invoice number, with the actual friendly stage',()=>fixture(async s=>{
  const r=await call('op-light-send-sms',{record_type:'deposit'});assertEquals(r.status,200);assertEquals(s.providerCalls,1);
  const c=s.claims[0];assertEquals([c.p_scope,c.p_record,c.p_level],['deposit_order',order,'stage1']);
  assertEquals(c.p_invoice_ids,[`deposit:${tenant}:${record}`]);assertEquals(c.p_invoice_numbers,[]);
}));
Deno.test('separate deposit of a multi-deposit order uses its own scoped identity, not an order-wide claim',()=>fixture(async s=>{
  s.depositMulti=true;const r=await call('op-light-send-sms',{record_type:'deposit'});assertEquals(r.status,200);
  assertEquals(s.claims[0].p_record,`${tenant}:${record}`);
}));
Deno.test('deposit SMS refuses unknown settings, foreign company and legacy ambiguous order claims without sending',()=>fixture(async s=>{
  s.depositSettingsMissing=true;assertEquals((await call('op-light-send-sms',{record_type:'deposit'})).status,409);s.depositSettingsMissing=false;
  s.depositTenant=order;assertEquals((await call('op-light-send-sms',{record_type:'deposit'})).status,404);s.depositTenant=tenant;
  s.depositMulti=true;s.legacyDeposit=true;assertEquals((await call('op-light-send-sms',{record_type:'deposit'})).status,409);
  assertEquals(s.providerCalls,0);assertEquals(s.claims.length,0);
}));
Deno.test('deposit SMS and bank coverage hold cannot send when blocked',()=>fixture(async s=>{
  s.bankHeld=true;assertEquals((await call('op-light-send-sms',{record_type:'deposit'})).status,423);s.bankHeld=false;
  s.claim={claimed:false,reason:'recent'};assertEquals((await call('op-light-send-sms',{record_type:'deposit'})).status,409);
  assertEquals(s.providerCalls,0);
}));
Deno.test('SMS registered duplicate invoice is absent from the operational view and gets no reminder SMS',()=>fixture(async s=>{s.visible=false;const r=await call('op-light-send-sms',{preview:true});assertEquals((await r.json()).stored_phone,undefined);const sent=await call('op-light-send-sms');assert(sent.status>=400);assertEquals(s.providerCalls,0);assertEquals(s.quota.length,0);}));
