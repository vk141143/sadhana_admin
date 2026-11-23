import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {tsImport} from 'tsx/esm/api';

export async function adminWorkflowChecks(db,t,ids,config,admin,scalar,asRole) {
 await db.exec(await readFile(new URL('../../supabase/migrations/033_sadhana_xp_admin_workflows.sql',import.meta.url),'utf8'));
 const {emptyXpDraft,emptyXpAchievement}=await tsImport('../../src/services/sadhanaXpAdmin.ts',import.meta.url);
 await t.test('actual new draft and achievement factories pass extended rules without invented business values',async()=>{
  const fresh=emptyXpDraft();fresh.achievements=[emptyXpAchievement()];
  await db.query('select sadhana_xp.validate_extended_rules($1)',[fresh]);
  for(const key of ['activityRequirements','streakRequirements']) for(const collection of ['levels','achievements']) for(const missing of [null,undefined]) {
   const invalid=structuredClone(fresh);invalid[collection][0][key]=missing;
   await assert.rejects(db.query('select sadhana_xp.validate_extended_rules($1)',[invalid]),/Explicit approved activity and streak requirements required/);
  }
 });
 const editorAuth=await scalar("select au.id from auth.users au join public.admin_users ad on au.email=ad.email where ad.role='editor' limit 1");
 const editor=async fn=>{await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:editorAuth})]);return asRole('authenticated',fn);};
 const document=config();for(const r of Object.values(document.rules))r.active=false;
 for(const r of [...document.levels,...document.achievements]){r.activityRequirements=[];r.streakRequirements=[];}
 await t.test('a new configuration with explicit empty level and achievement requirements passes extended validation',async()=>{
  assert.ok([...document.levels,...document.achievements].every(r=>Array.isArray(r.activityRequirements)&&Array.isArray(r.streakRequirements)));
  const validation=await editor(()=>scalar('select public.validate_sadhana_xp_configuration($1)',[document]));
  assert.equal(validation.valid,true,JSON.stringify(validation));
 });
 await t.test('configuration review is persisted, role scoped and required for exact document and effective instant',async()=>{
  const version=await editor(()=>scalar("select public.draft_sadhana_xp_configuration($1,now()+interval '1 day')",[document]));
  const revision=await scalar('select revision from sadhana_xp.control');
  const publish=()=>db.query('select public.publish_sadhana_xp_configuration($1,$2)',[version,revision]);
  await admin(()=>assert.rejects(publish,/review is required/));
  // Even a privileged direct write must pass the database publication trigger.
  await assert.rejects(db.query("update sadhana_xp.configurations set status='published' where id=$1",[version]),/review is required/);
  // Owner-only corrupt/stale snapshot fixtures must never count as matching reviews.
  for(const mismatch of ['document','effective_at']) {
   await db.query(`insert into sadhana_xp.configuration_reviews(configuration_id,document,effective_at,reviewed_by)
    select id,case when $2='document' then document||'{"stale":true}'::jsonb else document end,
     effective_at+case when $2='effective_at' then interval '1 hour' else interval '0' end,$3
    from sadhana_xp.configurations where id=$1`,[version,mismatch,ids.admin]);
   const staleHistory=await editor(()=>scalar('select public.admin_read_sadhana_xp_configuration()'));
   assert.equal(staleHistory.versions.find(v=>v.id===version).reviewed,false);
   await admin(()=>assert.rejects(publish,/review is required/));
  }
  await admin(()=>assert.rejects(db.query('select public.review_sadhana_xp_configuration($1)',[version]),/administrator required/),true);
  await editor(()=>db.query('select public.review_sadhana_xp_configuration($1)',[version]));
  await editor(()=>assert.rejects(publish,/administrator required/));
  let history=await admin(()=>scalar('select public.admin_read_sadhana_xp_configuration()'),true);
  assert.equal(history.versions.find(v=>v.id===version).reviewed,true);assert.equal(history.audit.length,0);
  await assert.rejects(db.query("update sadhana_xp.configurations set effective_at=effective_at+interval '1 hour' where id=$1",[version]),/immutable/);
  for(const next of [document,{...document,description:'changed reviewed draft'}]) {
   const copy=await editor(()=>scalar("select public.draft_sadhana_xp_configuration($1,now()+interval '2 days')",[next]));
   await admin(()=>assert.rejects(db.query('select public.publish_sadhana_xp_configuration($1,$2)',[copy,revision]),/review is required/));
  }
  await admin(publish);
  assert.equal(await scalar('select awards_enabled from sadhana_xp.control'),false);
  assert.equal(await scalar("select count(*)::int from sadhana_xp.admin_audit where configuration_id=$1 and action='configuration_reviewed'",[version]),1);
  await assert.rejects(db.query("update sadhana_xp.configurations set document='{}' where id=$1",[version]),/immutable/i);
  const invalid=await editor(()=>scalar("select public.draft_sadhana_xp_configuration('{}',now()+interval '2 days')"));
  await editor(()=>assert.rejects(db.query('select public.review_sadhana_xp_configuration($1)',[invalid]),/Incomplete configuration/));
 });
 const makeReview=async()=>{
  const c=randomUUID(),uid='workflow-'+randomUUID();await db.query('insert into public.users(id,firebase_uid) values($1,$2)',[c,uid]);
  await db.query(`insert into sadhana_xp.reconciliation_evidence(customer_id,verified_firebase_uid,source_system,source_id,overlap_keys,event_at,xp,identity_verified,timestamp_verified,server_owned,previously_rewarded,provenance_reference)
   values($1,$2,'workflow',$2,ARRAY[$2],now()-interval '1 day',25,true,true,true,false,'private verified workflow fixture')`,[c,uid]);
  return {c,report:await editor(()=>scalar('select public.review_sadhana_xp_history($1)',[c]))};
 };
 const sql='select public.approve_sadhana_xp_reconciliation($1,$2,25,1,$3)';
 const secondAdminAuth=randomUUID(),secondAdminId=randomUUID();
 await db.query("insert into public.admin_users values($1,'workflow-second-admin@test.invalid','super_admin',true)",[secondAdminId]);
 await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,'workflow-second-admin@test.invalid',now())",[secondAdminAuth]);
 const secondAdmin=async fn=>{await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:secondAdminAuth})]);return asRole('authenticated',fn);};
 await t.test('reconciliation exact retries return the original approval; changed payloads and separate approvals are rejected',async()=>{
  const {c,report}=await makeReview(),params=[c,report,'Verified workflow approval'];
  const first=await admin(()=>scalar(sql,params));assert.match(first,/^[0-9a-f]{8}-[0-9a-f-]{27}$/i);assert.equal(await admin(()=>scalar(sql,params)),first);
  await secondAdmin(()=>assert.rejects(db.query(sql,params),/approval rejected/));
  await admin(()=>assert.rejects(db.query(sql,[c,report,'Changed approval reference']),/approval rejected/));
  for(const [opening,level,changedReport] of [[26,1,report],[25,2,report],[25,1,{...report,status:'tampered'}]]) {
   await admin(()=>assert.rejects(db.query('select public.approve_sadhana_xp_reconciliation($1,$2,$3,$4,$5)',[c,changedReport,opening,level,params[2]]),/approval rejected/));
  }
  for(let retry=0;retry<3;retry++) assert.equal(await admin(()=>scalar(sql,params)),first);
  assert.equal(await scalar('select count(*)::int from sadhana_xp.reconciliation_receipts where review_id=$1',[report.reviewId]),1);
  const another=await editor(()=>scalar('select public.review_sadhana_xp_history($1)',[c]));
  await admin(()=>assert.rejects(db.query(sql,[c,another,params[2]]),/approval rejected/));
  const otherCustomer=await makeReview();
  await admin(()=>assert.rejects(db.query(sql,[otherCustomer.c,report,params[2]]),/approval rejected/));
  await editor(()=>assert.rejects(db.query(sql,params),/administrator required/));
  assert.equal(await scalar('select count(*)::int from sadhana_xp.reconciliations where customer_id=$1',[c]),1);
  assert.equal(await scalar("select count(*)::int from sadhana_xp.admin_audit where action='reconciliation_approved' and detail->>'customerId'=$1",[c]),1);
 });
 if(db.race)await t.test('native concurrent approval retries return one receipt and one approval',async()=>{
  const {c,report}=await makeReview();const call={admin:ids.auth,sql,params:[c,report,'Concurrent workflow approval']};
  const results=await db.race([call,call],`select 1 from sadhana_xp.reconciliation_reviews where id='${report.reviewId}' for update`);
  assert.ok(results.every(r=>r.status==='fulfilled'));assert.deepEqual(results[0].value.rows,results[1].value.rows);
  assert.equal(await scalar('select count(*)::int from sadhana_xp.reconciliation_receipts where review_id=$1',[report.reviewId]),1);
  assert.equal(await scalar('select count(*)::int from sadhana_xp.reconciliations where customer_id=$1',[c]),1);
  assert.equal(await scalar("select count(*)::int from sadhana_xp.admin_audit where action='reconciliation_approved' and detail->>'customerId'=$1",[c]),1);
 });
 await t.test('late receipt failure rolls back approval and audit; retry succeeds without private error disclosure',async()=>{
  const {c,report}=await makeReview(),params=[c,report,'Late failure workflow approval'];
  await db.exec("create function sadhana_xp.test_receipt_fail() returns trigger language plpgsql as $$begin raise exception 'PRIVATE_RECEIPT_FAILURE';end $$; create trigger test_receipt_fail before insert on sadhana_xp.reconciliation_receipts for each row execute function sadhana_xp.test_receipt_fail();");
  try{await admin(()=>assert.rejects(db.query(sql,params),e=>e.message.includes('approval rejected')&&!e.message.includes('PRIVATE_')));}
  finally{await db.exec('drop trigger test_receipt_fail on sadhana_xp.reconciliation_receipts; drop function sadhana_xp.test_receipt_fail()');}
  assert.equal(await scalar('select count(*)::int from sadhana_xp.reconciliations where customer_id=$1',[c]),0);
  assert.equal(await scalar("select count(*)::int from sadhana_xp.admin_audit where detail->>'customerId'=$1",[c]),0);
  await admin(()=>db.query(sql,params));
 });
 await t.test('new private workflow tables deny API roles and exports remain scoped to their initiating administrator',async()=>{
  for(const role of ['anon','authenticated','service_role'])for(const table of ['configuration_reviews','reconciliation_receipts'])await asRole(role,()=>assert.rejects(db.exec('select * from sadhana_xp.'+table),/permission denied/));
  const snapshot=await admin(()=>scalar("select public.begin_sadhana_xp_export(current_date-365,current_date,null,null,'')"));
  await admin(()=>assert.rejects(db.query('select public.read_sadhana_xp_export($1,null)',[snapshot.token]),/unavailable or expired/),true);
  const page=await admin(()=>scalar('select public.read_sadhana_xp_export($1,null)',[snapshot.token]));assert.ok(Array.isArray(page.rows));
  await db.query("update sadhana_xp.exports set created_at=now()-interval '2 hours' where id=$1",[snapshot.token]);
  await admin(()=>assert.rejects(db.query('select public.read_sadhana_xp_export($1,null)',[snapshot.token]),/unavailable or expired/));
 });
 await db.exec(await readFile(new URL('../../supabase/migrations/034_sadhana_xp_audit_summary.sql',import.meta.url),'utf8'));
 await t.test('audit summaries authorize all active Admin roles without exposing private detail',async()=>{
  for(const read of [fn=>admin(fn,true),editor,admin]) {
   const result=await read(()=>scalar('select public.admin_read_sadhana_xp_audit(1)'));
   assert.ok(result.total>0);assert.ok(result.rows.length<=25);
   assert.ok(result.rows.every(row=>Object.keys(row).sort().join(',')==='action,configuration_id,created_at,id'));
  }
  await admin(()=>assert.rejects(db.query('select public.admin_read_sadhana_xp_audit(0)'),/Invalid audit page/),true);
  for(const role of ['anon','service_role']) await asRole(role,()=>assert.rejects(db.query('select public.admin_read_sadhana_xp_audit(1)'),/permission denied/));
  await db.query("select set_config('request.jwt.claims','{}',false)");
  await asRole('authenticated',()=>assert.rejects(db.query('select public.admin_read_sadhana_xp_audit(1)'),/administrator required/));
 });
 await t.test('Phase 2 read contract returns verified timezone streaks and future level history only through server role',async()=>{
  const report=await asRole('service_role',()=>scalar("select public.read_customer_sadhana_xp('firebase-A',current_date-30,current_date)"));
  assert.equal(report.available,true);assert.equal(report.streaks.length,6);assert.ok(Array.isArray(report.levelHistory));
  assert.ok(report.streaks.every(s=>s.timezone===report.timezone));
  assert.ok(!JSON.stringify(report).includes('provenance_reference'));
  for(const role of ['anon','authenticated'])await asRole(role,()=>assert.rejects(db.exec("select public.read_customer_sadhana_xp('firebase-A',current_date-30,current_date)"),/permission denied/));
 });
}
