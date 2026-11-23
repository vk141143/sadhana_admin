import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import express from 'express';
import { createFirebaseVerifier } from '../server/sadhanaXp/auth';
import { createSourceAdapter, createSupabaseSourceStore, type AdapterApproval, type SourceRow } from '../server/sadhanaXp/adapters';
import { createXpService } from '../server/sadhanaXp/service';
import { createXpRepository } from '../server/sadhanaXp/repository';
import { createSadhanaXpRouter } from '../server/sadhanaXp/router';
import { parseSubmission, parseReportQuery, type Evidence } from '../server/sadhanaXp/contracts';
import { createAuthoritativeXpClient } from '../src/services/authoritativeXpClient';

const project='isolated-project';
const valid={uid:'firebase-A',sub:'firebase-A',aud:project,iss:`https://securetoken.google.com/${project}`};
test('Firebase verification requests revocation checks and exact UID/project/issuer/audience',async()=>{
 let revoked=false;
 const verify=createFirebaseVerifier(project,async(token,check)=>{assert.equal(token,'test-token');revoked=check;return valid;});
 assert.deepEqual(await verify('Bearer test-token'),{uid:'firebase-A',projectId:project});assert.equal(revoked,true);
 for(const claims of [{...valid,aud:'other'},{...valid,iss:'https://attacker.invalid'},{...valid,sub:'other'},{...valid,uid:''}]) {
  await assert.rejects(createFirebaseVerifier(project,async()=>claims)('Bearer token'),/AUTH_INVALID/);
 }
 await assert.rejects(verify(undefined),/AUTH_REQUIRED/);
 await assert.rejects(createFirebaseVerifier(undefined)('Bearer token'),/AUTH_UNAVAILABLE/);
 for(const code of ['auth/id-token-revoked','auth/id-token-expired','auth/user-disabled','auth/invalid-id-token'])
  await assert.rejects(createFirebaseVerifier(project,async()=>{throw {code};})('Bearer token'),/AUTH_INVALID/);
 await assert.rejects(createFirebaseVerifier(project,async()=>{throw Error('network');})('Bearer token'),/AUTH_UNAVAILABLE/);
});
test('browser supplied identity, measurement, XP, date and verifier are rejected',()=>{
 const request={sourceId:randomUUID(),category:'japa',idempotencyKey:randomUUID()};
 for(const field of ['uid','firebaseUid','customerId','customer_id','user_id','email','xp','measured','duration','japaCount','localDate','verifierVersion','practiceId']) assert.throws(()=>parseSubmission({...request,[field]:'spoof'}),/INVALID_REQUEST/);
 assert.deepEqual(parseSubmission(request),request);
 assert.throws(()=>parseReportQuery({from:'2026-02-30',through:'2026-03-01'}));
 assert.throws(()=>parseReportQuery({from:'2026-01-01',through:'2026-01-02',uid:'other'}));
});
test('source identity maps by exact Firebase UID and ownership filter, never email or customer UUID',async()=>{
 const sourceId=randomUUID(),customerId=randomUUID(),chantIdentity=randomUUID(),chantId=randomUUID();
 const queries:{table:string;selected:string;filters:[string,unknown][]}[]=[];
 const db={from(table:string){
  const query={selected:'',filters:[] as [string,unknown][],select(fields:string){this.selected=fields;return this;},
   eq(column:string,value:unknown){this.filters.push([column,value]);return this;},
   async maybeSingle(){
    queries.push({table,selected:this.selected,filters:[...this.filters]});
    if(table==='users')return {data:{id:customerId},error:null};
    if(table==='chant_identities')return {data:{id:chantIdentity},error:null};
    if(table==='chant_sessions'){
     const owner=this.filters.find(([column])=>column==='user_id')?.[1];
     const requested=this.filters.find(([column])=>column==='id')?.[1];
     return {data:owner===chantIdentity&&requested===sourceId?{id:sourceId,user_id:chantIdentity,chant_id:chantId,status:'completed',completed_at:'2026-11-14T12:00:00Z',current_count:108,target_count:108}:null,error:null};
    }
    return {data:null,error:null};
   },
  };
  return query;
 }} as never;
 const store=createSupabaseSourceStore(db);
 const row=await store.owned('japa',sourceId,'firebase-A');
 assert.equal(row?.id,sourceId);assert.equal(row?.firebase_uid,'firebase-A');
 assert.ok(queries.some(q=>q.table==='users'&&q.selected==='id'&&q.filters.some(([column,value])=>column==='firebase_uid'&&value==='firebase-A')));
 assert.ok(queries.some(q=>q.table==='chant_sessions'&&q.filters.some(([column,value])=>column==='user_id'&&value===chantIdentity)));
 assert.ok(queries.every(q=>!q.filters.some(([column])=>column==='email')));
 assert.equal(await store.owned('japa',randomUUID(),'firebase-A'),null);
});
test('adapters require ownership, reviewed server provenance, mappings and complete persisted counts',async()=>{
 const sourceId=randomUUID(),practiceId=randomUUID(),chant=randomUUID();
 const row:SourceRow={id:sourceId,firebase_uid:'firebase-A',chant_id:chant,status:'completed',completed_at:'2026-11-14T12:00:00Z',current_count:108,target_count:108};
 const store={owned:async()=>row,practice:async(id:string)=>id===practiceId};
 const approval:AdapterApproval={verifierVersion:'fixture-v1',catalogAuditReference:'fixture-only',identityAuditReference:'fixture-only',reconciliationReference:'fixture-only',cutover:'2026-11-01T00:00:00Z',practiceMappings:{[chant]:practiceId}};
 const request=parseSubmission({category:'japa',sourceId,idempotencyKey:randomUUID()});
 await assert.rejects(createSourceAdapter(store)('firebase-A',request),/UNAPPROVED/);
 const adapter=createSourceAdapter(store,{japa:approval});
 assert.equal((await adapter('firebase-A',request)).measured,108);
 await assert.rejects(adapter('firebase-B',request),/SOURCE_NOT_FOUND/);
 row.current_count=107;await assert.rejects(adapter('firebase-A',request),/SOURCE_INCOMPLETE/);
 row.current_count=108;row.completed_at='2026-10-01';await assert.rejects(adapter('firebase-A',request),/SOURCE_INCOMPLETE/);
 for(const category of ['mantra','gratitude','scripture_reading'] as const) {
  await assert.rejects(createSourceAdapter(store,{mantra:approval,gratitude:approval})('firebase-A',{...request,category}),/UNAVAILABLE/);
 }
 row.completed_at='2026-11-14T12:00:00Z';row.practice_id=chant;row.elapsed_duration_seconds=60;row.planned_duration_seconds=60;row.xp_awarded=0;row.sadhana_synced=false;
 const meditation=createSourceAdapter(store,{meditation:approval});
 assert.equal((await meditation('firebase-A',{...request,category:'meditation'})).measured,60);
 row.xp_awarded=1;await assert.rejects(meditation('firebase-A',{...request,category:'meditation'}),/LEGACY_REWARD/);
});
test('completion commits independently of disabled awards, retries, inactive rules and changed config',async()=>{
 const request={category:'japa',sourceId:randomUUID(),idempotencyKey:randomUUID()};
 const evidence:Evidence={uid:'firebase-A',sourceId:request.sourceId,practiceId:randomUUID(),category:'japa',sourceKind:'chant_session',method:'repetitions',measured:108,target:108,verifierVersion:'fixture-v1'};
 const calls:string[]=[],saved=new Set<string>();let mode='disabled';
 const service=createXpService({verify:async()=>({uid:'firebase-A',projectId:project}),source:async()=>evidence,repository:{
  attest:async()=>{calls.push('attest');return 'evidence';},complete:async(uid,id)=>{calls.push('complete');saved.add(id);},
  award:async(uid,id,key)=>{calls.push('award');assert.equal(key,request.idempotencyKey);if(mode==='network')throw Error();return {status:mode==='approved'?'confirmed':'rejected',code:mode};},report:async()=>({available:false}),
 }});
 for(mode of ['disabled','inactive','network','approved']) {const result=await service.submit('Bearer token',request);assert.equal(result.completion,'confirmed');assert.equal(saved.size,1);}
 assert.deepEqual(calls,Array.from({length:4},()=>['attest','complete','award']).flat());
});
test('RPC repository supplies only verified values and customer reports use decoded UID',async()=>{
 const calls:{name:string,args:Record<string,unknown>}[]=[];
 const repository=createXpRepository({rpc:async(name:string,args:Record<string,unknown>)=>{calls.push({name,args});return {data:name==='read_customer_sadhana_xp'?{available:true}:'evidence',error:null};}} as never);
 const e:Evidence={uid:'firebase-A',sourceId:randomUUID(),practiceId:randomUUID(),category:'japa',sourceKind:'chant_session',method:'repetitions',measured:108,target:108,verifierVersion:'fixture'};
 await repository.attest(e);await repository.complete(e.uid,'evidence');await repository.award(e.uid,'evidence','stable-key');
 const service=createXpService({repository,source:async()=>e,verify:async()=>({uid:e.uid,projectId:project})});
 await service.report('Bearer token',{from:'2026-11-01',through:'2026-11-14',page:1});
 assert.deepEqual(calls.map(c=>c.name),['attest_sadhana_xp_source','record_sadhana_completion','award_sadhana_xp','read_customer_sadhana_xp']);
 assert.equal(calls[3].args.p_verified_firebase_uid,'firebase-A');assert.equal(calls[0].args.p_measured,108);
});
test('shared browser client sends stable event key without service credentials or calculation',async()=>{
 const request={category:'japa' as const,sourceId:randomUUID(),idempotencyKey:randomUUID()};const keys:string[]=[];
 const client=createAuthoritativeXpClient('/api/sadhana-xp',async()=>'customer-token',async(_url,init)=>{
  assert.equal((init?.headers as Record<string,string>).Authorization,'Bearer customer-token');keys.push(JSON.parse(init!.body as string).idempotencyKey);return new Response(JSON.stringify({completion:'confirmed',award:{status:'pending'}}));
 });
 await client.complete(request);await client.complete(request);assert.deepEqual(keys,[request.idempotencyKey,request.idempotencyKey]);
});
test('mounted router is disabled by default and never calls a database',async()=>{
 const app=express();app.use('/api/sadhana-xp',createSadhanaXpRouter({}));const server=app.listen(0,'127.0.0.1');
 try {await new Promise<void>(resolve=>server.once('listening',resolve));const port=(server.address() as {port:number}).port;
  const response=await fetch(`http://127.0.0.1:${port}/api/sadhana-xp/v1/report`);
  assert.equal(response.status,503);assert.equal((await response.json()).code,'XP_INTEGRATION_NOT_ENABLED');assert.equal(response.headers.get('cache-control'),'no-store');
 }finally{await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()));}
});

test('actual Firebase Admin SDK rejects a malformed token without a production auth request',async()=>{
 await assert.rejects(createFirebaseVerifier(project)('Bearer not-a-jwt'),/AUTH_INVALID/);
});

test('service rejects a source returned for a different customer before any SQL write',async()=>{
 const request={category:'japa' as const,sourceId:randomUUID(),idempotencyKey:randomUUID()};let writes=0;
 const service=createXpService({verify:async()=>({uid:'firebase-A',projectId:project}),source:async()=>({uid:'firebase-B',sourceId:request.sourceId,practiceId:randomUUID(),category:'japa',sourceKind:'chant_session',method:'repetitions',measured:108,target:108,verifierVersion:'fixture'}),repository:{attest:async()=>{writes++;return 'e';},complete:async()=>{},award:async()=>({}),report:async()=>({available:false})}});
 await assert.rejects(service.submit('Bearer token',request),/SOURCE_NOT_FOUND/);assert.equal(writes,0);
});
