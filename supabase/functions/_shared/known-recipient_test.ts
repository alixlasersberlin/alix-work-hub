import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { knownEmailRecipient,knownPhoneRecipient } from './known-recipient.ts';
const tenants=[{id:'DE',code:'DE',zoho_source_system:'zoho_eu_1'}];
function client(rows:Record<string,unknown>,error=false){return {from:(table:string)=>{
 let data = Array.isArray(rows[table]) ? (rows[table] as any[]).map(row => ({email:'a@example.invalid',...row})) : rows[table];
 const q:any={select:()=>q,
  eq:(column:string,value:string)=>{if(column==='email' && Array.isArray(data)) data=data.filter(row=>row.email===value);return q;},
  ilike:(column:string,value:string)=>{if(column==='email' && Array.isArray(data)) {const literal=value.replace(/\\([\\%_])/g,'$1');data=data.filter(row=>row.email.toLowerCase()===literal.toLowerCase());}return q;},
  in:()=>q,limit:()=>q,maybeSingle:()=>Promise.resolve({data:data??null,error:error?{}:null}),then:(resolve:any)=>Promise.resolve({data:data??[],error:error?{}:null}).then(resolve)};
 return q;
}};}
Deno.test('email recipient must be a same-company customer or an active assigned staff member',async()=>{
 assertEquals(await knownEmailRecipient(client({customers:[{source_system:'zoho_eu_1'}]}),'a@example.invalid',tenants),true);
 assertEquals(await knownEmailRecipient(client({customers:[{source_system:'zoho_eu_2'}]}),'a@example.invalid',tenants),false);
 assertEquals(await knownEmailRecipient(client({}),'a@example.invalid',tenants),false);
 assertEquals(await knownEmailRecipient(client({user_profiles:[{id:'u',is_active:true,account_status:'active',invitation_status:'accepted',password_reset_required:false}],user_tenant_access:[{tenant_id:'DE'}]}),'a@example.invalid',tenants),true);
 assertEquals(await knownEmailRecipient(client({user_profiles:[{id:'u',is_active:false,account_status:'active',invitation_status:'accepted',password_reset_required:false}],user_tenant_access:[{tenant_id:'DE'}]}),'a@example.invalid',tenants),false);
 assertEquals(await knownEmailRecipient(client({customers:[{source_system:'zoho_eu_1'}]},true),'a@example.invalid',tenants),false);
});
Deno.test('SMS recipients are caller or scoped customers, not arbitrary normalized numbers',async()=>{
 assertEquals(await knownPhoneRecipient(client({user_profiles:{phone_number:'+4915111111111'}}),'+4915111111111','u',tenants),true);
 assertEquals(await knownPhoneRecipient(client({customers:[{phone:'+4915111111111',source_system:'zoho_eu_1'}]}),'+4915111111111','u',tenants),true);
 assertEquals(await knownPhoneRecipient(client({customers:[{phone:'+4915111111111',source_system:'zoho_eu_2'}]}),'+4915111111111','u',tenants),false);
 assertEquals(await knownPhoneRecipient(client({}),'+4915999999999','u',tenants),false);
});

Deno.test('mixed-case stored customer email is accepted only within its company',async()=>{
 const rows={customers:[{email:'Customer.Name@Example.invalid',source_system:'manual'}]};
 assertEquals(await knownEmailRecipient(client(rows),' Customer.Name@Example.invalid ',tenants),true);
 assertEquals(await knownEmailRecipient(client(rows),'customer.name@example.invalid',tenants),true);
 assertEquals(await knownEmailRecipient(client(rows),'other@example.invalid',tenants),false);
 assertEquals(await knownEmailRecipient(client(rows),'customer.name@example.invalid',[{id:'AT',code:'AT',zoho_source_system:'zoho_eu_2'}]),false);
});

Deno.test('staff email matching is case insensitive but still requires an active assigned account',async()=>{
 const p={id:'u',email:'Staff@Example.invalid',is_active:true,account_status:'active',invitation_status:'accepted',password_reset_required:false};
 assertEquals(await knownEmailRecipient(client({user_profiles:[p],user_tenant_access:[{tenant_id:'DE'}]}),'staff@example.invalid',tenants),true);
 assertEquals(await knownEmailRecipient(client({user_profiles:[p]}),'staff@example.invalid',tenants),false);
 assertEquals(await knownEmailRecipient(client({user_profiles:[{...p,is_active:false}],user_tenant_access:[{tenant_id:'DE'}]}),'staff@example.invalid',tenants),false);
});

Deno.test('email lookup escapes wildcard characters and rejects non-exact returned addresses',async()=>{
 let pattern='';
 const c=client({customers:[{email:'axb@example.invalid',source_system:'manual'}]});
 const from=c.from;
 c.from=(table:string)=>{const q=from(table);q.ilike=(column:string,value:string)=>{assertEquals(column,'email');pattern=value;return q;};return q;};
 assertEquals(await knownEmailRecipient(c,'a_b@example.invalid',tenants),false);
 assertEquals(pattern,'a\\_b@example.invalid');
 assertEquals(await knownEmailRecipient(c,'a%b@example.invalid',tenants),false);
 assertEquals(pattern,'a\\%b@example.invalid');
 assertEquals(await knownEmailRecipient(c,'a@example.invalid,other@example.invalid',tenants),false);
});
