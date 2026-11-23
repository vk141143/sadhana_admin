import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { reconciliationPrivacyChecks } from './xpReconciliationPrivacyChecks.mjs';
import { adminWorkflowChecks } from './xpAdminWorkflowChecks.mjs';
export async function acceptanceChecks(db,t,ids,config,admin,scalar,asRole) {
  await db.exec(await readFile(new URL('../../supabase/migrations/031_sadhana_xp_acceptance.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../../supabase/migrations/032_sadhana_xp_reconciliation_privacy.sql',import.meta.url),'utf8'));
  const doc=config();
  for(const r of Object.values(doc.rules)) {r.dailyXpCap=15;r.effectiveStart='2020-01-01T00:00:00Z';r.effectiveEnd=null;}
  for(const r of [...doc.levels,...doc.achievements]) {r.activityRequirements=[];r.streakRequirements=[];}
  await t.test('advanced requirements are explicit, validated and computed only from verified completions',async()=>{
    await db.query('select sadhana_xp.validate_extended_rules($1)',[doc]);
    const invalid=structuredClone(doc);invalid.rules.japa.dailyXpCap=null;
    await assert.rejects(db.query('select sadhana_xp.validate_extended_rules($1)',[invalid]),/approved cap/);
    assert.equal(await scalar('select sadhana_xp.meets_activity_requirements($1,$2,current_date)',[ids.a,{}]),false);
    assert.equal(await scalar('select sadhana_xp.meets_activity_requirements($1,$2,current_date)',[ids.a,{activityRequirements:[],streakRequirements:[]}]),true);
    assert.equal(await scalar('select sadhana_xp.meets_activity_requirements($1,$2,current_date)',[ids.a,{activityRequirements:[{category:'scripture_reading',windowDays:7,count:1}],streakRequirements:[]}]),false);
    assert.equal(await scalar('select sadhana_xp.meets_activity_requirements($1,$2,current_date)',[ids.a,{activityRequirements:[],streakRequirements:[{category:'scripture_reading',days:1}]}]),false);
    const r=structuredClone(doc);r.levels[1].activityRequirements=[{category:'japa',windowDays:0,count:2}];
    await assert.rejects(db.query('select sadhana_xp.validate_extended_rules($1)',[r]),/activity requirement/);
  });
  await t.test('reconciliation never guesses, excludes overlap and locks out duplicate approvals',async()=>{
    const c=randomUUID();await db.query("insert into public.users(id,firebase_uid) values($1,'evidence-fixture')",[c]);
    let report=await admin(()=>scalar('select public.review_sadhana_xp_history($1)',[c]));
    assert.equal(report.proposedOpeningBalance,null);
    await admin(()=>assert.rejects(db.query('select public.approve_sadhana_xp_reconciliation($1,$2,25,1,$3)',[c,report,'reviewed fixture provenance']),/approval rejected/));
    await db.query(`insert into sadhana_xp.reconciliation_evidence(customer_id,verified_firebase_uid,source_system,source_id,overlap_keys,event_at,xp,identity_verified,timestamp_verified,server_owned,previously_rewarded,provenance_reference)
      values($1,'evidence-fixture','fixture','one',ARRAY['one'],now()-interval '1 day',25,true,true,true,false,'independently reviewed fixture evidence')`,[c]);
    await admin(()=>assert.rejects(db.query('select public.approve_sadhana_xp_reconciliation($1,$2,25,1,$3)',[c,report,'reviewed fixture provenance']),/approval rejected/));
    report=await admin(()=>scalar('select public.review_sadhana_xp_history($1)',[c]));assert.equal(report.proposedOpeningBalance,25);
    const call={admin:ids.auth,sql:'select public.approve_sadhana_xp_reconciliation($1,$2,25,1,$3)',params:[c,report,'reviewed fixture provenance']};
    if(db.race){const results=await db.race([call,call],`select 1 from public.users where id='${c}' for update`);assert.equal(results.filter(x=>x.status==='fulfilled').length,1);}
    else {await admin(()=>db.query(call.sql,call.params));await admin(()=>assert.rejects(db.query(call.sql,call.params),/approval rejected/));}
    await db.query(`insert into sadhana_xp.reconciliation_evidence(customer_id,verified_firebase_uid,source_system,source_id,overlap_keys,event_at,xp,identity_verified,timestamp_verified,server_owned,previously_rewarded,provenance_reference)
      values($1,'evidence-fixture','fixture','two',ARRAY['one'],now()-interval '1 day',25,true,true,true,false,'overlapping independently reviewed fixture')`,[c]);
    report=await admin(()=>scalar('select public.review_sadhana_xp_history($1)',[c]));assert.equal(report.proposedOpeningBalance,null);
    assert.equal(report.evidenceCount,2);assert.equal(report.includedCount,0);assert.equal(report.excludedCount,2);
    assert.deepEqual(report.exclusionReasons,[{reason:'overlapping_evidence',count:2}]);
    await asRole('authenticated',()=>assert.rejects(db.exec('select * from sadhana_xp.reconciliation_evidence'),/permission denied/));
  });
  await t.test('transactional award boundary enforces event version, cap, limit, effective interval and concurrent requests',async()=>{
    const cfg=randomUUID();
    // Only archived test definitions are seeded by the disposable database owner.
    // Processing control remains false; no runtime grants are enabled.
    await db.exec('alter table sadhana_xp.configurations disable trigger xp_admin_phase_publication');
    try {await db.query("insert into sadhana_xp.configurations(id,status,document,effective_at,created_by,published_by,published_at) values($1,'published',$2,now(),$3,$3,now())",[cfg,doc,ids.admin]);}
    finally {await db.exec('alter table sadhana_xp.configurations enable trigger xp_admin_phase_publication');}
    const practice=(await db.query("select id from public.sadhana_practices where category='japa' limit 1")).rows[0].id;
    const newEvidence=async()=>{const id=randomUUID();await db.query("insert into sadhana_xp.evidence(id,customer_id,source_kind,source_id,practice_id,category,method,measured,target,verifier_version) values($1,$2,'chant_session',$3,$4,'japa','repetitions',1,1,'fixture')",[id,ids.b,randomUUID(),practice]);await db.query("insert into sadhana_xp.completions values($1,$2,'japa','Asia/Kolkata',(now() at time zone 'Asia/Kolkata')::date,now())",[id,ids.b]);return id;};
    const sql="insert into sadhana_xp.ledger(customer_id,kind,category,evidence_id,configuration_id,xp_amount,timezone,local_date) values($1,'award','japa',$2,$3,10,'Asia/Kolkata',(now() at time zone 'Asia/Kolkata')::date)";
    const e1=await newEvidence(),e2=await newEvidence();
    if(db.race) {
      const results=await db.race([e1,e2].map(e=>({owner:true,sql,params:[ids.b,e,cfg]})),`select 1 from sadhana_xp.accounts where customer_id='${ids.b}' for update`);
      assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
      assert.match(results.find(x=>x.status==='rejected').reason.message,/Daily award limit/);
      assert.equal(await scalar('select sum(xp_amount)::int from sadhana_xp.ledger where configuration_id=$1',[cfg]),10);
    } else {await db.query(sql,[ids.b,e1,cfg]);await assert.rejects(db.query(sql,[ids.b,e2,cfg]),/Daily award limit/);}
    await assert.rejects(db.query(sql,[ids.b,e2,randomUUID()]),/Event-time configuration/);
    assert.equal(await scalar('select awards_enabled from sadhana_xp.control'),false);
    await asRole('service_role',()=>assert.rejects(db.query('select public.award_sadhana_xp($1,$2,$3)',['firebase-B',e2,randomUUID()]),/permission denied/));
  });
  if(db.race) await t.test('native evidence insertion during approval invalidates the stale report without an approval',async()=>{
    const c=randomUUID();await db.query("insert into public.users(id,firebase_uid) values($1,'insertion-race')",[c]);
    const insert=`insert into sadhana_xp.reconciliation_evidence(customer_id,verified_firebase_uid,source_system,source_id,overlap_keys,event_at,xp,identity_verified,timestamp_verified,server_owned,previously_rewarded,provenance_reference) values('${c}','insertion-race','fixture','${c}',ARRAY['${c}'],now()-interval '1 day',25,true,true,true,false,'independently reviewed insertion race fixture')`;
    const report=await admin(()=>scalar('select public.review_sadhana_xp_history($1)',[c]));
    const results=await db.race([{admin:ids.auth,sql:'select public.approve_sadhana_xp_reconciliation($1,$2,25,1,$3)',params:[c,report,'reviewed insertion race fixture']}],insert);
    assert.equal(results[0].status,'rejected');assert.match(results[0].reason.message,/approval rejected/i);
    assert.equal(await scalar('select count(*)::int from sadhana_xp.reconciliations where customer_id=$1',[c]),0);
    assert.equal(await scalar('select count(*)::int from sadhana_xp.reconciliation_evidence where customer_id=$1',[c]),1);
  });
  await reconciliationPrivacyChecks(db,t,ids,admin,scalar,asRole);
  await adminWorkflowChecks(db,t,ids,config,admin,scalar,asRole);
  if(db.race) await t.test('final catalog permissions and review inventory',async()=>{
    const functions=(await db.query(`select p.oid::regprocedure::text signature,pg_get_function_arguments(p.oid) arguments,pg_get_userbyid(p.proowner) owner,p.prosecdef security_definer,p.proconfig settings,p.proacl::text acl from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='sadhana_xp' or (n.nspname='public' and (p.proname like '%sadhana_xp%' or p.proname in ('record_sadhana_completion','read_verified_customer_profile','upsert_verified_customer_profile'))) order by 1`)).rows;
    assert.ok(functions.filter(f=>f.security_definer).every(f=>f.settings?.includes('search_path=pg_catalog')&&!['anon','authenticated','service_role'].includes(f.owner)));
    for(const name of ['award_sadhana_xp(text,uuid,uuid)','record_sadhana_completion(text,uuid)','attest_sadhana_xp_source(text,text,uuid,uuid,text,text,numeric,numeric,jsonb,text)']) assert.equal(await scalar("select has_function_privilege('service_role',$1,'execute')",['public.'+name]),false);
    const tables=(await db.query("select c.relname,c.relrowsecurity,c.relacl::text from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='sadhana_xp' and c.relkind='r' order by 1")).rows;
    assert.ok(tables.every(x=>x.relrowsecurity));
    const triggers=(await db.query("select tgrelid::regclass::text relation,tgname,pg_get_triggerdef(oid) definition from pg_trigger where not tgisinternal and tgrelid in (select c.oid from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='sadhana_xp') order by 1,2")).rows;
    const constraints=(await db.query("select conrelid::regclass::text relation,conname,pg_get_constraintdef(oid) definition from pg_constraint where connamespace='sadhana_xp'::regnamespace order by 1,2")).rows;
    const indexes=(await db.query("select tablename,indexname,indexdef from pg_indexes where schemaname='sadhana_xp' order by 1,2")).rows;
    const c=await scalar("select id from public.users where firebase_uid='evidence-fixture'");
    const report=await admin(()=>scalar('select public.review_sadhana_xp_history($1)',[c]));
    const privacyFinding=JSON.stringify(report).includes('provenance_reference');
    assert.equal(privacyFinding,false);
    await writeFile(new URL('../sadhanaXpFinalCatalog.json',import.meta.url),JSON.stringify({functions,tables,triggers,constraints,indexes,privacyFinding},null,2));
  });
}
