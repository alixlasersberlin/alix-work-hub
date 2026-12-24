import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
type Handler=(r:Request)=>Promise<Response>;
const handlers=new Map<string,Handler>();
for(const name of ['alixdocs-portal-list','alixdocs-portal-signed-url','portal-document-download','portal-invoice-download','portal-contract-certificate']) {
 Deno.test(`A4 ${name} active portal works, same token after withdrawal cannot read files`,async()=>{
 const vars=['SUPABASE_URL','SUPABASE_ANON_KEY','SUPABASE_SERVICE_ROLE_KEY'];const saved=vars.map(n=>Deno.env.get(n));vars.forEach((n,i)=>Deno.env.set(n,['https://synthetic.example.test','fixture-anon','fixture-service'][i]));
 const originalFetch=globalThis.fetch,originalServe=Deno.serve;
 let status='active',reads=0,files=0;
 const doc='44444444-4444-4444-8444-444444444444';
 globalThis.fetch=async(input,init)=>{
 const r=new Request(input,init),u=new URL(r.url);const json=(data:any,code=200)=>new Response(JSON.stringify(data),{status:code,headers:{'Content-Type':'application/json'}});
 if(u.pathname.endsWith('/auth/v1/user')) return json({id:'synthetic-user',email:'synthetic@example.invalid'});
 if(u.pathname.endsWith('/customer_portal_users')) return json({customer_id:'synthetic-customer',status});
 if(u.pathname.includes('/storage/')){files++;const b=await r.json();assertEquals(b.expiresIn,60);return json({signedURL:'/synthetic-file'});}
 reads++;
 if(r.method!=='GET')return json([]);
 if(u.pathname.endsWith('/alixdocs_portal_shares'))return json(u.searchParams.has('id')?{id:'share',document_id:doc,customer_id:'synthetic-customer',revoked_at:null,expires_at:null}:[]);
 if(u.pathname.endsWith('/alixdocs_documents'))return json({current_version:1,mime_type:'application/pdf'});
 if(u.pathname.endsWith('/alixdocs_versions'))return json({storage_bucket:'alixdocs-private',storage_path:`docs/${doc}/v1/synthetic.pdf`});
 if(u.pathname.endsWith('/customer_portal_documents'))return json({id:doc,customer_id:'synthetic-customer',customer_visible:true,storage_bucket:'portal-uploads',storage_path:'synthetic.pdf'});
 if(u.pathname.endsWith('/mail_attachments'))return json({id:doc,customer_id:'synthetic-customer',document_type:'Rechnung',storage_bucket:'portal-uploads',storage_path:'synthetic.pdf',file_name:'synthetic.pdf'});
 if(u.pathname.endsWith('/finance_contracts'))return json({id:doc,customer_id:'synthetic-customer',customer_visible:true,signature_status:'signed'});
 if(u.pathname.endsWith('/customer_portal_contract_signatures'))return json({id:'signature',signature_storage_path:'synthetic.pdf'});
 throw Error('Unexpected synthetic request '+u.pathname);
 };
 try {
 if(!handlers.has(name)){Deno.serve=((h:Handler)=>{handlers.set(name,h);return {finished:Promise.resolve()}}) as any;await import(`../${name}/index.ts`);Deno.serve=originalServe;}
 const request=()=>new Request('https://synthetic.example.test',{method:'POST',headers:{Authorization:'Bearer synthetic-session','Content-Type':'application/json'},body:JSON.stringify({share_id:'share',document_id:doc,attachment_id:doc,contract_id:doc})});
 assertEquals((await handlers.get(name)!(request())).status,200);assertEquals(files,name==='alixdocs-portal-list'?0:1);
 for(const s of ['blocked','revoked']){status=s;reads=0;files=0;assertEquals((await handlers.get(name)!(request())).status,403);assertEquals(reads,0);assertEquals(files,0);}
 }finally{globalThis.fetch=originalFetch;Deno.serve=originalServe;vars.forEach((n,i)=>saved[i]===undefined?Deno.env.delete(n):Deno.env.set(n,saved[i]!));}
 });
}
