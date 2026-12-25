import { Body, isPremium, requestMetadata, verifyPremiumTurnstile } from './contract.ts';
const input = { interests:['Haarentfernung'], first_name:'', last_name:'Test', email:'test@example.invalid',phone:'+49 1711234567',country_code:'+49',delivery_preference:'schnellstmöglich, 2–4 Wochen',consultation_type:'Telefonische Beratung, WhatsApp Beratung',source:'ALIX Premium Beratung',request_contract:'alix-premium-consultation/1',request_purpose:'requested_consultation',request_message:'',consent_data:null,consent_contact:null,turnstile_token:'synthetic'};
function check(value: unknown) { if (!value) throw new Error('Assertion failed'); }
Deno.test('Premium request stores no voluntary consent and retains multiple requested methods', () => {
 const p=Body.parse(input); check(isPremium(p)); check(p.consent_data===null && p.consent_contact===null);
 const m=requestMetadata(p); check(m.consultation_request?.marketing_consent===false); check(m.consultation_request?.contact_methods.length===2);
});
for (const key of ['request_contract','request_purpose','turnstile_token','delivery_preference','consultation_type','last_name','email','country_code']) Deno.test(`Premium rejects missing ${key}`,()=>{check(!Body.safeParse({...input,[key]:undefined}).success);});
Deno.test('Premium rejects true or false claimed consent',()=>{ for(const value of [true,false]) check(!Body.safeParse({...input,consent_contact:value}).success); });
Deno.test('Premium rejects oversized request message',()=>{check(!Body.safeParse({...input,request_message:'x'.repeat(2001)}).success);check(Body.safeParse({...input,request_message:'x'.repeat(2000)}).success);});
Deno.test('Standard and rental forms still require both true consent fields',()=>{
 const {request_contract,request_purpose,request_message,...legacy}=input;
 for(const source of ['alixwork_wizard','alixwork_rental','alixwork_wizard_internal']) {
  check(!Body.safeParse({...legacy,source}).success);
  check(Body.safeParse({...legacy,source,consent_data:true,consent_contact:true}).success);
  check(!Body.safeParse({...legacy,source,consent_data:true,consent_contact:false}).success);
 }
});
Deno.test('Premium captcha requires configured secret and valid provider response',async()=>{
 const ok = (async()=>Response.json({success:true})) as typeof fetch;
 check(!await verifyPremiumTurnstile('synthetic',undefined,'0.0.0.0',ok)); check(!await verifyPremiumTurnstile('','synthetic-secret','0.0.0.0',ok));
 check(await verifyPremiumTurnstile('synthetic','synthetic-secret','0.0.0.0',ok));
 check(!await verifyPremiumTurnstile('synthetic','synthetic-secret','0.0.0.0',(async()=>Response.json({success:false,'error-codes':['invalid-input-response']})) as typeof fetch));
 check(!await verifyPremiumTurnstile('synthetic','synthetic-secret','0.0.0.0',(async()=>{throw new Error('offline')}) as typeof fetch));
});
for (const category of ['Alix Beauty Geräte','Luxme Germany']) Deno.test(`accepts canonical brand ${category} without recommendations`,()=>{
 const p=Body.parse({...input,interests:[category],additional_interests:[`Kategorie: ${category}`]});check(p.interests[0]===category);check(p.additional_interests.length===1);
});
Deno.test('Premium rejects unknown or multiple categories',()=>{
 check(!Body.safeParse({...input,interests:['Unknown']}).success);check(!Body.safeParse({...input,interests:['Alix Beauty Geräte','Luxme Germany']}).success);
});
