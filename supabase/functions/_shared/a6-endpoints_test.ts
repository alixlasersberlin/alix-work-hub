import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { unsubscribeProof } from './marketing-unsubscribe.ts';
import { FIXED_TEST_SMS } from './fixed-messages.ts';
const oldEnv = new Map<string,string|undefined>();
const env = { SUPABASE_URL:'https://a6.example.test',SUPABASE_ANON_KEY:'synthetic-public',SUPABASE_SERVICE_ROLE_KEY:'synthetic-private'.repeat(4),LOVABLE_API_KEY:'synthetic-ai',TWILIO_ACCOUNT_SID:'synthetic-sid',TWILIO_AUTH_TOKEN:'synthetic-token',TWILIO_SMS_FROM_NUMBER:'+4915112345678',TWILIO_FROM_NUMBER:'+4915112345678',RESEND_API_KEY:'synthetic-resend' };
for (const [k,v] of Object.entries(env)) { oldEnv.set(k,Deno.env.get(k)); Deno.env.set(k,v); }
type Handler=(r:Request)=>Promise<Response>;
let unsubscribe:Handler;
const serve = Deno.serve;
Deno.serve = ((handler:Handler) => { unsubscribe=handler; return {}; }) as any;
try { await import('../mail-unsubscribe/index.ts'); } finally { Deno.serve=serve; }
const {handleSmsConfigTest} = await import('../sms-config-test/handler.ts');
const U='11111111-1111-4111-8111-111111111111', T='22222222-2222-4222-8222-222222222222';
const profile={id:U,is_active:true,account_status:'active',invitation_status:'accepted',password_reset_required:false,phone_number:'+4915111111111'};
const j=(v:unknown,status=200)=>new Response(JSON.stringify(v),{status,headers:{'Content-Type':'application/json'}});

Deno.test('email-only unsubscribe and changed signed address make no data reads or writes',async()=>{
 const old=fetch;let calls=0;
 globalThis.fetch=async()=>{calls++;throw Error('No data access expected');};
 try{
  const proof=await unsubscribeProof('a@example.invalid',env.SUPABASE_SERVICE_ROLE_KEY);
  for(const body of [{email:'a@example.invalid'},{email:'b@example.invalid',proof}]){
   const response=await unsubscribe(new Request('https://a6.example.test/mail-unsubscribe',{method:'POST',body:JSON.stringify(body)}));
   assertEquals(response.status,401);await response.body?.cancel();
  }
  const r=await unsubscribe(new Request('https://a6.example.test/mail-unsubscribe?email=a@example.invalid'));
  assertEquals(r.status,401);await r.body?.cancel();assertEquals(calls,0);
 }finally{globalThis.fetch=old;}
});
Deno.test('signed unsubscribe preserves idempotent already-unsubscribed flow',async()=>{
 const old=fetch;let writes=0;
 globalThis.fetch=async(input,init)=>{const r=new Request(input,init);if(r.method!=='GET')writes++;return j({id:'synthetic-unsubscribe'});};
 try{
  const proof=await unsubscribeProof('a@example.invalid',env.SUPABASE_SERVICE_ROLE_KEY);
  const r=await unsubscribe(new Request('https://a6.example.test/mail-unsubscribe',{method:'POST',body:JSON.stringify({email:'a@example.invalid',proof})}));
  assertEquals(r.status,200);assertEquals((await r.json()).already,true);assertEquals(writes,0);
 }finally{globalThis.fetch=old;}
});

async function smsFixture(run:(sent:URLSearchParams[])=>Promise<void>){
 const old=fetch;const sent:URLSearchParams[]=[];
 globalThis.fetch=async(input,init)=>{
  const r=new Request(input,init),u=new URL(r.url);
  if(u.hostname==='api.twilio.com'){sent.push(new URLSearchParams(await r.text()));return j({sid:'synthetic-provider-sid'});}
  if(u.hostname!=='a6.example.test')throw Error('Unexpected external request');
  const table=u.pathname.split('/').pop();
  if(u.pathname.endsWith('/auth/v1/user'))return r.headers.get('Authorization')==='Bearer synthetic-session'?j({id:U}):j({error:'invalid'},401);
  if(table==='user_profiles')return u.searchParams.get('select')==='phone_number'?j({phone_number:profile.phone_number}):j(profile);
  if(table==='user_roles')return j([{roles:{name:'Admin'}}]);
  if(table==='user_tenant_access')return j([{tenant_id:T}]);
  if(table==='tenants')return j([{id:T,code:'DE',zoho_source_system:'zoho_eu_1'}]);
  if(table==='customers')return j([]);
  if(table==='sms_effective_config')return j({account_sid:'synthetic-sid',auth_token:'synthetic-token',from_number:'+4915112345678'});
  if(table==='sms_reserve_send')return j({allowed:true});
  if(table==='audit_logs')return j([]);
  throw Error('Unexpected read '+u.pathname);
 };
 try{await run(sent);}finally{globalThis.fetch=old;}
}
const smsReq=(phone:string)=>new Request('https://a6.example.test/sms-config-test',{method:'POST',headers:{Authorization:'Bearer synthetic-session','Content-Type':'application/json'},body:JSON.stringify({action:'test',phone,text:'attacker-controlled text'})});
Deno.test('test SMS cannot target an unknown number',()=>smsFixture(async sent=>{
 const r=await handleSmsConfigTest(smsReq('+4915999999999'));assertEquals(r.status,403);await r.body?.cancel();assertEquals(sent.length,0);
}));
Deno.test('test SMS uses fixed server text for the caller own number',()=>smsFixture(async sent=>{
 const r=await handleSmsConfigTest(smsReq(profile.phone_number));assertEquals(r.status,200);await r.body?.cancel();assertEquals(sent.length,1);assertEquals(sent[0].get('Body'),FIXED_TEST_SMS);
}));

const handlers=new Map<string,Handler>();
async function businessFixture(name:string,run:(h:Handler, out:any[])=>Promise<void>, options: { unknownRecipient?: boolean; channel?: string; invalidContent?: boolean } = {}) {
 const old=fetch,oldServe=Deno.serve;const out:any[]=[];
 globalThis.fetch=async(input,init)=>{
  const r=new Request(input,init),u=new URL(r.url),table=u.pathname.split('/').pop();
  if(u.hostname==='api.twilio.com'){out.push({sms:new URLSearchParams(await r.text())});return j({sid:'synthetic-sms'});}
  if(u.hostname==='api.resend.com'){out.push(await r.json());return j({id:'synthetic-email'});}
  if(u.pathname.includes('/functions/v1/send-transactional-email') || u.pathname.endsWith('/functions/v1/send-email')){out.push(await r.json());return j({success:true});}
  if(u.hostname!=='a6.example.test')throw Error('Unexpected external request');
  if(u.pathname.endsWith('/auth/v1/user'))return r.headers.get('Authorization')==='Bearer synthetic-session'?j({id:U}):j({error:'invalid'},401);
  if(table==='user_profiles')return j(u.searchParams.has('email')?[]:u.searchParams.get('select')==='phone_number'?{phone_number:profile.phone_number}:profile);
  if(table==='user_roles')return j([{roles:{name:'Admin'}}]);
  if(table==='user_tenant_access')return j([{tenant_id:T}]);
  if(table==='tenants')return j([{id:T,code:'DE',zoho_source_system:'zoho_eu_1'}]);
  if(table==='as_cases')return j({id:U,tenant_id:T});
  if(table==='as_cases_list_v')return j({id:U,customer_email:'a@example.invalid',customer_contact:'synthetic'});
  if(table==='as_reminders')return j([]);
  if(table==='as_timeline_events')return j([]);
  if(table==='collect_cases')return j({id:U,tenant_id:T,customer_phone:'+4915111111111',currency:'EUR',open_amount:5});
  // knownEmailRecipient uses literal ilike and validates the returned email, not just its source.
  if(table==='customers')return j(!options.unknownRecipient && u.searchParams.get('email')==='ilike.a@example.invalid'?[{id:U,email:'a@example.invalid',source_system:'zoho_eu_1'}]:[]);
  if(table==='cmr_documents')return r.method==='GET'?j({id:U,tenant_id:T,doc_type:'invoice',doc_number:'SYNTH-1'}):j([]);
  if(table==='cmr_settings')return j({company_name:'Synthetic'});
  if(table==='cmr_email_log')return j([]);
  if(table==='ac_campaigns')return r.method==='GET'?j({id:U,status:'draft',channel_type:options.channel || 'sms',body:options.invalidContent?'':'SYNTHETIC_APPROVED_COPY',subject:'SYNTHETIC_APPROVED_SUBJECT'}):j([]);
  if(table==='ac_campaign_recipients')return r.method==='GET'?j([{id:U,address:options.unknownRecipient?(options.channel==='email'?'unknown@example.invalid':'+4915999999999'):options.channel==='email'?'a@example.invalid':profile.phone_number}]):j([]);

  if(table==='collect_security_hold_active')return j(false);
  if(table==='sms_reserve_send')return j({allowed:true});
  if(table==='collect_events')return j([]);
  if(table==='collect_case_items')return j([]);
  if(table==='finance_dunning_claim')return j({claimed:true,claim_id:U,idempotency_key:'dunning-'+U});
  if(table==='finance_dunning_finish')return j(true);
  if(table==='bank_financial_data_held'||table==='bank_invoice_review_hold')return j(false);
  throw Error('Unexpected request '+u.pathname);
 };
 try{
  if(!handlers.has(name)){Deno.serve=((h:Handler)=>{handlers.set(name,h);return {};}) as any;await import(`../${name}/index.ts`);Deno.serve=oldServe;}
  await run(handlers.get(name)!,out);
 }finally{globalThis.fetch=old;Deno.serve=oldServe;}
}
const businessReq=(name:string,body:unknown,token='synthetic-session')=>new Request(`https://a6.example.test/${name}`,{method:'POST',headers:{Authorization:`Bearer ${token}`},body:JSON.stringify(body)});
Deno.test('after-sales reminder ignores custom text and arbitrary CTA',()=>businessFixture('as-send-email-reminder',async(h,out)=>{
 const r=await h(businessReq('as-send-email-reminder',{case_id:U,kind:'generic',custom_message:'UNTRUSTED_CUSTOM_TEXT',cta_url:'https://attacker.example',cta_label:'UNTRUSTED_CTA'}));
 assertEquals(r.status,200);await r.body?.cancel();assertEquals(out.length,1);assertEquals(out[0].recipientEmail,'a@example.invalid');assertEquals(JSON.stringify(out).includes('UNTRUSTED'),false);assertEquals(JSON.stringify(out).includes('attacker.example'),false);
}));
Deno.test('after-sales reminder rejects recipient changes before delivery',()=>businessFixture('as-send-email-reminder',async(h,out)=>{
 const r=await h(businessReq('as-send-email-reminder',{case_id:U,recipient_email:'attacker@example.invalid'}));assertEquals(r.status,400);await r.body?.cancel();assertEquals(out.length,0);
}));
Deno.test('collection SMS ignores client custom text',()=>businessFixture('collect-send-sms',async(h,out)=>{
 const r=await h(businessReq('collect-send-sms',{case_id:U,message:'UNTRUSTED_CUSTOM_TEXT'}));assertEquals(r.status,200);await r.body?.cancel();assertEquals(out.length,1);assertEquals(out[0].sms.get('Body').includes('UNTRUSTED'),false);assertEquals(out[0].sms.get('To'),'+4915111111111');
}));

Deno.test('CMR fixed mail ignores caller subject and message',()=>businessFixture('cmr-send-document',async(h,out)=>{
 const r=await h(businessReq('cmr-send-document',{documentId:U,to:['a@example.invalid'],subject:'UNTRUSTED_SUBJECT',message:'UNTRUSTED_CUSTOM_TEXT'}));
 assertEquals(r.status,200);await r.body?.cancel();assertEquals(out.length,1);assertEquals(out[0].to,['a@example.invalid']);assertEquals(out[0].subject,'invoice SYNTH-1 – Synthetic');assertEquals(JSON.stringify(out).includes('UNTRUSTED'),false);
}));
Deno.test('CMR denies unknown recipients before sending',()=>businessFixture('cmr-send-document',async(h,out)=>{
 const r=await h(businessReq('cmr-send-document',{documentId:U,to:['attacker@example.invalid']}));assertEquals(r.status,403);await r.body?.cancel();assertEquals(out.length,0);
}));
// Campaign copy is validated saved editorial content; request-supplied copy never replaces it.
Deno.test('campaign sends exactly the validated saved copy to a known recipient, ignoring request copy',()=>businessFixture('ac-campaign-run',async(h,out)=>{
 const r=await h(businessReq('ac-campaign-run',{campaign_id:U,body:'UNTRUSTED_REQUEST_COPY',subject:'UNTRUSTED_REQUEST_SUBJECT'}));assertEquals(r.status,200);assertEquals((await r.json()).sent,1);assertEquals(out.length,1);assertEquals(out[0].sms.get('Body'),'SYNTHETIC_APPROVED_COPY');assertEquals(out[0].sms.get('To'),profile.phone_number);
}));

Deno.test('campaign email sends exact saved copy and subject to the known customer',()=>businessFixture('ac-campaign-run',async(h,out)=>{
 const r=await h(businessReq('ac-campaign-run',{campaign_id:U,body:'UNTRUSTED_REQUEST_COPY'}));assertEquals(r.status,200);assertEquals((await r.json()).sent,1);assertEquals(out.length,1);assertEquals(out[0].to,'a@example.invalid');assertEquals(out[0].subject,'SYNTHETIC_APPROVED_SUBJECT');assertEquals(out[0].html,'SYNTHETIC_APPROVED_COPY');
},{channel:'email'}));
Deno.test('campaign email rejects unknown customer with no delivery',()=>businessFixture('ac-campaign-run',async(h,out)=>{
 const r=await h(businessReq('ac-campaign-run',{campaign_id:U}));assertEquals(r.status,200);const result=await r.json();assertEquals(result.sent,0);assertEquals(result.failed,1);assertEquals(out.length,0);
},{channel:'email',unknownRecipient:true}));
Deno.test('campaign rejects invalid saved content before delivery',()=>businessFixture('ac-campaign-run',async(h,out)=>{
 const r=await h(businessReq('ac-campaign-run',{campaign_id:U}));assertEquals(r.status,400);await r.body?.cancel();assertEquals(out.length,0);
},{invalidContent:true}));
Deno.test('campaign rejects invalid authentication without delivery',()=>businessFixture('ac-campaign-run',async(h,out)=>{
 const r=await h(businessReq('ac-campaign-run',{campaign_id:U},'invalid-session'));assertEquals(r.status,401);await r.body?.cancel();assertEquals(out.length,0);
}));
Deno.test('CMR rejects invalid authentication without delivery',()=>businessFixture('cmr-send-document',async(h,out)=>{
 const r=await h(businessReq('cmr-send-document',{documentId:U,to:['a@example.invalid']},'invalid-session'));assertEquals(r.status,401);await r.body?.cancel();assertEquals(out.length,0);
}));
