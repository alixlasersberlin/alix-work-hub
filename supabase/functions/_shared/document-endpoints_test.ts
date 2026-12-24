import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
type Handler=(r:Request)=>Promise<Response>;
const handlers=new Map<string,Handler>();
async function fixture(name:string,run:(h:Handler,s:any)=>Promise<void>){
 const env=['SUPABASE_URL','SUPABASE_ANON_KEY','SUPABASE_SERVICE_ROLE_KEY','LOVABLE_API_KEY'];const old=env.map(n=>Deno.env.get(n));
 env.forEach((n,i)=>Deno.env.set(n,['https://a1.example.test','fixture-public','fixture-service','fixture-ai'][i]));
 const originalFetch=globalThis.fetch,originalServe=Deno.serve;
 const s={role:'Admin',active:true,assigned:true,foreign:false,badPath:false,reads:0,files:0,exports:0,mutations:0,jobs:0,jobError:false,versionError:false,uploadedPath:''};
 const de='22222222-2222-4222-8222-222222222222',at='33333333-3333-4333-8333-333333333333',doc='44444444-4444-4444-8444-444444444444';
 globalThis.fetch=async(input,init)=>{
  const r=new Request(input,init),u=new URL(r.url);const json=(d:any,status=200)=>new Response(JSON.stringify(d),{status,headers:{'Content-Type':'application/json'}});
  if(u.hostname!=='a1.example.test'){s.files++;return new Response('synthetic file')}
  if(u.pathname.endsWith('/auth/v1/user'))return json(r.headers.get('Authorization')==='Bearer fixture-session'?{id:'11111111-1111-4111-8111-111111111111'}:{error:'invalid'},r.headers.get('Authorization')==='Bearer fixture-session'?200:401);
  if(u.pathname.endsWith('/user_profiles'))return json({is_active:s.active,account_status:s.active?'active':'disabled',invitation_status:'accepted',password_reset_required:false});
  if(u.pathname.endsWith('/user_roles'))return json([{roles:{name:s.role}}]);
  if(u.pathname.endsWith('/user_tenant_access'))return json(s.assigned?[{tenant_id:de}]:[]);
  if(u.pathname.endsWith('/tenants'))return json([{id:de,code:'DE',zoho_source_system:'zoho_eu_1'}]);
  if(u.pathname.includes('/storage/')){
    s.files++;
    if(u.pathname.includes('/object/list/')) return json([{metadata:{size:10*1024*1024}}]);
    if(name==='alixdocs-mail-import') {
      if(r.method==='POST'){s.uploadedPath=u.pathname.split('/object/alixdocs-private/')[1]??'';return json({Key:s.uploadedPath})}
      assertEquals(r.headers.get('Authorization'),'Bearer fixture-session');return new Response('synthetic file');
    }
    return json({signedURL:'/synthetic-file'});
  }
  s.reads++;
  if(r.method!=='GET'){
    s.mutations++;
    if(u.pathname.endsWith('/alixdocs_ai_jobs')){s.jobs++;assertEquals(r.headers.get('Authorization'),'Bearer fixture-service');return s.jobError?json({message:'synthetic failure'},500):json({id:'job'})}
    if(u.pathname.endsWith('/alixdocs_documents')){const b=await r.json();assertEquals(b.tenant_id,de);assert(!('file_hash'in b));assert(!('metadata'in b));return json({id:doc})}
    if(u.pathname.endsWith('/alixdocs_versions')){const b=await r.json();assertEquals(b.storage_path,`docs/${doc}/v1/synthetic.pdf`);return s.versionError?json({message:'synthetic failure'},500):json([])}
    return json([]);
  }
  if(u.pathname.endsWith('/alixdocs_documents')||u.pathname.endsWith('/alixdocs2_documents')){
   assertEquals(r.headers.get('Authorization'),'Bearer fixture-session');
   const record={id:doc,tenant_id:s.foreign?at:de,nc_server_id:'server',nc_path:'synthetic.pdf',title:'Synthetisch',current_version:1,uploaded_by:'other',mime_type:'application/pdf',alixdocs2_relations:[]};
   if(name.includes('compliance-export')){s.exports++;assertEquals(u.searchParams.get('tenant_id'),`in.(${de})`);return json(s.foreign?[]:[record])}
   return json(record);
  }
  if(u.pathname.endsWith('/mail_attachments')) return json({id:'55555555-5555-4555-8555-555555555555',order_id:'66666666-6666-4666-8666-666666666666',file_name:'synthetic.pdf',mime_type:'application/pdf',storage_bucket:'order-invoices',storage_path:'synthetic-source.pdf'});
  if(u.pathname.endsWith('/orders'))return json({id:'66666666-6666-4666-8666-666666666666',source_system:s.foreign?'zoho_eu_2':'manual'});
  if(u.pathname.endsWith('/alixdocs_categories'))return json({id:'category',code:'sonstiges'});
  if(u.pathname.endsWith('/alixdocs_versions'))return json({storage_bucket:'alixdocs-private',storage_path:`docs/${s.badPath?'foreign':doc}/v1/synthetic.pdf`});
  if(u.pathname.endsWith('/alixdocs2_nc_servers'))return json({tenant_id:s.foreign?at:de,base_url:'https://nc.example.test',username:'synthetic',app_password_secret_name:'NO_TEST_SECRET'});
  throw Error('Unexpected request: '+u.pathname);
 };
 try{
  if(!handlers.has(name)){Deno.serve=((h:Handler)=>{handlers.set(name,h);return {finished:Promise.resolve()}}) as any;await import(`../${name}/index.ts`);Deno.serve=originalServe;}
  await run(handlers.get(name)!,s);
 } finally{globalThis.fetch=originalFetch;Deno.serve=originalServe;env.forEach((n,i)=>old[i]===undefined?Deno.env.delete(n):Deno.env.set(n,old[i]!));}
}
const req=(name:string,token='fixture-session')=>new Request(`https://a1.example.test/${name}?document_id=44444444-4444-4444-8444-444444444444`,{method:name==='alixdocs2-nc-file'?'GET':'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},...(name==='alixdocs2-nc-file'?{}:{body:JSON.stringify({document_id:'44444444-4444-4444-8444-444444444444',include_urls:false,mail_attachment_id:'55555555-5555-4555-8555-555555555555'})})});
for(const name of ['alixdocs2-nc-file','alixdocs2-match','alixdocs-signed-url','alixdocs-compliance-export','alixdocs2-compliance-export']){
 Deno.test(`A1 ${name} rejects invalid identity before document access`,()=>fixture(name,async(h,s)=>{assertEquals((await h(req(name,'invalid'))).status,401);assertEquals(s.reads,0);assertEquals(s.files,0)}));
 Deno.test(`A1 ${name} rejects disabled staff before document access`,()=>fixture(name,async(h,s)=>{s.active=false;assertEquals((await h(req(name))).status,403);assertEquals(s.reads,0);assertEquals(s.files,0)}));
 Deno.test(`A1 ${name} rejects unassigned Admin`,()=>fixture(name,async(h,s)=>{s.assigned=false;assertEquals((await h(req(name))).status,403);assertEquals(s.reads,0)}));
 if(!name.includes('compliance-export'))Deno.test(`A1 ${name} rejects foreign document before storage or writes`,()=>fixture(name,async(h,s)=>{s.foreign=true;assertEquals((await h(req(name))).status,404);assertEquals(s.files,0);assertEquals(s.mutations,0)}));
 else Deno.test(`A1 ${name} only exports the caller companies`,()=>fixture(name,async(h,s)=>{s.foreign=true;const r=await h(req(name));const b=await r.json();if(r.status!==200)console.log(b);assertEquals(r.status,200);assertEquals(b.document_count??b.count,0);assertEquals(s.files,0);assertEquals(s.exports,1)}));
}
Deno.test('A1 signed-url rejects a manipulated stored version',()=>fixture('alixdocs-signed-url',async(h,s)=>{s.badPath=true;assertEquals((await h(req('alixdocs-signed-url'))).status,404);assertEquals(s.files,0)}));
Deno.test('A1 signed-url preserves own-company download response',()=>fixture('alixdocs-signed-url',async(h,s)=>{const r=await h(req('alixdocs-signed-url'));assertEquals(r.status,200);const b=await r.json();assertEquals(b.expires_in,600);assert(b.url);assertEquals(s.files,1)}));

Deno.test('A1 AI processing rejects readable documents without update authority',()=>fixture('alixdocs-ai-process',async(h,s)=>{s.role='Read Only';assertEquals((await h(req('alixdocs-ai-process'))).status,403);assertEquals(s.jobs,0);assertEquals(s.files,0)}));
Deno.test('A1 AI processing preserves service-only job writes after document authorization',()=>fixture('alixdocs-ai-process',async(h,s)=>{s.role='Order';const r=await h(req('alixdocs-ai-process'));assertEquals(r.status,200);assertEquals((await r.json()).skipped,'file_too_large');assertEquals(s.jobs,2)}));
Deno.test('A1 AI job failure stops safely before storage access',()=>fixture('alixdocs-ai-process',async(h,s)=>{s.jobError=true;assertEquals((await h(req('alixdocs-ai-process'))).status,503);assertEquals(s.files,0)}));
Deno.test('A1 AI foreign document stops before job or storage access',()=>fixture('alixdocs-ai-process',async(h,s)=>{s.foreign=true;assertEquals((await h(req('alixdocs-ai-process'))).status,404);assertEquals(s.jobs,0);assertEquals(s.files,0)}));
Deno.test('A1 mail import writes document-bound version and preserves German manual orders',()=>fixture('alixdocs-mail-import',async(h,s)=>{const r=await h(req('alixdocs-mail-import'));assertEquals(r.status,200);assertEquals(s.uploadedPath,'docs/44444444-4444-4444-8444-444444444444/v1/synthetic.pdf')}));
Deno.test('A1 mail import rejects foreign parents before download or document writes',()=>fixture('alixdocs-mail-import',async(h,s)=>{s.foreign=true;assertEquals((await h(req('alixdocs-mail-import'))).status,403);assertEquals(s.files,0);assertEquals(s.mutations,0)}));
Deno.test('A1 mail import never reports success after a failed version insert',()=>fixture('alixdocs-mail-import',async(h,s)=>{s.versionError=true;assertEquals((await h(req('alixdocs-mail-import'))).status,500)}));
