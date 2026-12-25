// Exercise the real deployed handler with every network destination intercepted.
let handler: (req: Request) => Promise<Response>;
const serve = Deno.serve;
Deno.serve = ((callback: typeof handler) => { handler = callback; return {}; }) as unknown as typeof Deno.serve;
try { await import('./index.ts'); } finally { Deno.serve = serve; }
const base = {interests:['Luxme Germany'], additional_interests:['NiSV Ausbildung','Laserschulung','Finanzierungsmöglichkeiten'],first_name:'',last_name:'Fixture',email:'fixture@example.invalid',phone:'+49 1711234567',country_code:'+49',delivery_preference:'schnellstmöglich',consultation_type:'WhatsApp Beratung, Videoberatung',notes:'Synthetische Anfrage',request_message:'Synthetische Anfrage',request_contract:'alix-premium-consultation/1',request_purpose:'requested_consultation',source:'ALIX Premium Beratung',consent_data:null,consent_contact:null,turnstile_token:'synthetic'};
function check(value: unknown) { if (!value) throw new Error('Assertion failed'); }
async function isolated(test: (calls: Array<{url: string; body: any}>) => Promise<void>, captcha=true) {
 const names=['SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY','TURNSTILE_SECRET_KEY','LOVABLE_API_KEY','TWILIO_ACCOUNT_SID','TWILIO_AUTH_TOKEN','TWILIO_SMS_FROM_NUMBER','TWILIO_FROM_NUMBER'];
 const saved=new Map(names.map(name=>[name,Deno.env.get(name)])); const fetcher=globalThis.fetch; const calls:Array<{url:string;body:any}>=[];
 try {
  for(const name of names) Deno.env.delete(name);
  Deno.env.set('SUPABASE_URL','https://fixture.supabase.co');Deno.env.set('SUPABASE_SERVICE_ROLE_KEY','synthetic-service-key');Deno.env.set('TURNSTILE_SECRET_KEY','synthetic-secret');
  globalThis.fetch=(async(request,options)=>{
   const url=typeof request==='string'?request:request instanceof URL?request.href:request.url;
   const body=typeof options?.body==='string'?JSON.parse(options.body):null;calls.push({url,body});
   if(url==='https://challenges.cloudflare.com/turnstile/v0/siteverify')return Response.json({success:captcha});
   if(!url.startsWith('https://fixture.supabase.co/')) throw new Error('Unexpected network destination');
   if(url.includes('/rest/v1/sales_leads') && options?.method==='POST')return Response.json({id:'synthetic-lead'});
   if(url.includes('/functions/v1/send-transactional-email'))return Response.json({ok:true});
   return Response.json([]);
  }) as typeof fetch;
  await test(calls);
 }finally{globalThis.fetch=fetcher;for(const [name,value] of saved){if(value===undefined)Deno.env.delete(name);else Deno.env.set(name,value);}}
}
function request(body: unknown) {return new Request('https://fixture.invalid/sales-wizard-submit',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});}
Deno.test('real Premium handler stores request purpose and null consent, no customer email or AI transfer',()=>isolated(async(calls)=>{
 const response=await handler(request(base));check(response.status===200);
 const row=calls.find(c=>c.url.includes('/rest/v1/sales_leads')&&c.body)?.body;
 check(row.consent_data===null&&row.consent_contact===null&&row.converted_customer_id===null);
 check(row.metadata.consultation_request.contract==='alix-premium-consultation/1');check(row.metadata.consultation_request.marketing_consent===false);
 check(row.metadata.consultation_request.contact_methods.join(',')==='WhatsApp Beratung,Videoberatung');check(row.interests[0]==='Luxme Germany');
 const mails=calls.filter(c=>c.url.includes('/functions/v1/send-transactional-email'));
 check(mails.length===1&&mails[0].body.templateName==='sales-lead-internal-notification');
 const relabeled=calls.find(c=>c.url.includes('/rest/v1/sales_followups')&&!Array.isArray(c.body))?.body;
 check(relabeled.type==='Wiedervorlage'&&relabeled.title.includes('WhatsApp Beratung, Videoberatung'));
 const tasks=calls.find(c=>c.url.includes('/rest/v1/sales_followups')&&Array.isArray(c.body))?.body;
 check(tasks.some((t:any)=>t.title==='Videoberatung planen'));check(!tasks.some((t:any)=>t.type==='Rückruf'));
}));
Deno.test('real Premium handler stores every selected category; duplicates stop before network',()=>isolated(async(calls)=>{
 const all=['Haarentfernung','Haut & Anti Aging','Körper & Abnehmen','Tattoo & Pigment','Alix Beauty Geräte','Luxme Germany'];
 const response=await handler(request({...base,interests:all,additional_interests:all.map(c=>`Kategorie: ${c}`)}));check(response.status===200);
 const row=calls.find(c=>c.url.includes('/rest/v1/sales_leads')&&c.body)?.body;
 check(JSON.stringify(row.interests)===JSON.stringify(all));
 for(const c of all){check(row.additional_interests.includes(`Kategorie: ${c}`));check(row.requested_products.includes(c));}
 const before=calls.length;
 const bad=await handler(request({...base,interests:['Luxme Germany','Luxme Germany']}));check(bad.status===400);check(calls.length===before);
}));
Deno.test('Premium failed Turnstile performs no inserts or mail calls',()=>isolated(async(calls)=>{
 const response=await handler(request(base));check(response.status===403);check(calls.length===1);
},false));
Deno.test('malformed Premium and legacy missing consent stop before network',()=>isolated(async(calls)=>{
 check((await handler(request({...base,consent_contact:true}))).status===400);
 const {request_contract,request_purpose,request_message,...legacy}=base;
 check((await handler(request({...legacy,source:'alixwork_wizard'}))).status===400);check(calls.length===0);
}));
