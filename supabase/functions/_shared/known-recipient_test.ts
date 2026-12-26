import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { knownEmailRecipient,knownPhoneRecipient } from './known-recipient.ts';
const tenants=[{id:'DE',code:'DE',zoho_source_system:'zoho_eu_1'}];
function client(rows:Record<string,unknown>,error=false){return {from:(table:string)=>{const q:any={select:()=>q,eq:()=>q,in:()=>q,limit:()=>q,maybeSingle:()=>Promise.resolve({data:rows[table]??null,error:error?{}:null}),then:(resolve:any)=>Promise.resolve({data:rows[table]??[],error:error?{}:null}).then(resolve)};return q;}};}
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
