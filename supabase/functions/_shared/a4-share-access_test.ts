import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
Deno.test('A4 share POST keeps the selected document and rejects revoked, expired and changed grants',async()=>{
 const vars=['SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY'];const old=vars.map(n=>Deno.env.get(n));vars.forEach((n,i)=>Deno.env.set(n,['https://share.example.test','synthetic-service'][i]));
 const originalFetch=globalThis.fetch,originalServe=Deno.serve;let handler:any;let kind='active',lookups=0,files=0;
 const id='44444444-4444-4444-8444-444444444444';
 globalThis.fetch=async(input,init)=>{const r=new Request(input,init),u=new URL(r.url);const json=(d:any)=>new Response(JSON.stringify(d),{headers:{'Content-Type':'application/json'}});
 if(u.pathname.includes('/storage/')){files++;assertEquals((await r.json()).expiresIn,60);return json({signedURL:'/synthetic-file'});}
 if(r.method!=='GET')return json([]);
 if(u.pathname.endsWith('/alixdocs_share_links')){lookups++;return json({id:'link',token:'synthetic',document_ids:kind==='changed'&&lookups>1?[]:[id],revoked_at:(kind==='revoked'||kind==='mid-revoked'&&lookups>1)?'2026-12-24T00:00:00Z':null,expires_at:kind==='expired'?'2000-01-01T00:00:00Z':null,download_count:0});}
 if(u.pathname.endsWith('/alixdocs_documents'))return json([{id,title:'Synthetic',current_version:1,mime_type:'application/pdf'}]);
 if(u.pathname.endsWith('/alixdocs_versions'))return json({storage_bucket:'alixdocs-private',storage_path:`docs/${id}/v1/synthetic.pdf`});
 throw Error('Unexpected request '+u.pathname);
 };
 try{Deno.serve=((h:any)=>{handler=h;return {finished:Promise.resolve()}}) as any;await import('../alixdocs-share-access/index.ts');Deno.serve=originalServe;
 for(const k of ['active','revoked','expired','mid-revoked','changed']){kind=k;lookups=0;files=0;const response=await handler(new Request('https://share.example.test',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:'synthetic',mode:'signed_url',document_id:id})}));assertEquals(response.status,k==='active'?200:410);assertEquals(files,k==='active'?1:0);}
 }finally{globalThis.fetch=originalFetch;Deno.serve=originalServe;vars.forEach((n,i)=>old[i]===undefined?Deno.env.delete(n):Deno.env.set(n,old[i]!));}
});
