import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

export async function reconciliationPrivacyChecks(db,t,ids,admin,scalar,asRole) {
  const secret='PRIVATE-PROVENANCE-'+randomUUID(), source='PRIVATE-SOURCE-'+randomUUID(), overlap='PRIVATE-OVERLAP-'+randomUUID();
  const c=randomUUID(),uid='privacy-'+randomUUID();
  await db.query('insert into public.users(id,firebase_uid) values($1,$2)',[c,uid]);
  await db.query(`insert into sadhana_xp.reconciliation_evidence(customer_id,verified_firebase_uid,source_system,source_id,overlap_keys,event_at,xp,identity_verified,timestamp_verified,server_owned,previously_rewarded,provenance_reference)
    values($1,$2,'private-verifier',$3,ARRAY[$4],now()-interval '1 day',25,true,true,true,false,$5)`,[c,uid,source,overlap,secret]);
  const safe=value=>{const text=JSON.stringify(value);for(const marker of [secret,source,overlap,'provenance_reference','overlap_keys','private_report','verified_firebase_uid','private-verifier']) assert.ok(!text.includes(marker),`Private material in browser response: ${marker}`);};
  const approve=(customer,report)=>db.query('select public.approve_sadhana_xp_reconciliation($1,$2,25,1,$3)',[customer,report,'Reviewed staging fixture only']);
  const rejected=async fn=>assert.rejects(fn,error=>{safe({message:error.message,detail:error.detail,hint:error.hint,where:error.where});return /approval rejected|administrator required/.test(error.message);});
  await t.test('privacy: review is an allowlisted summary; roles and all private helper/table access stay restricted',async()=>{
    const report=await admin(()=>scalar('select public.review_sadhana_xp_history($1)',[c]));safe(report);
    assert.deepEqual(Object.keys(report).sort(),['reviewId','customerId','reviewedAt','expiresAt','status','proposedOpeningBalance','evidenceCount','includedCount','excludedCount','exclusionReasons'].sort());
    assert.equal(report.proposedOpeningBalance,25);assert.equal(report.includedCount,1);assert.equal(report.status,'ready_for_approval');
    await admin(()=>assert.rejects(db.query('select public.review_sadhana_xp_history($1)',[c]),/administrator required/),true);
    const editorAuth=await scalar("select au.id from auth.users au join public.admin_users ad on au.email=ad.email where ad.role='editor' limit 1");
    await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:editorAuth})]);
    const editorReport=await asRole('authenticated',()=>scalar('select public.review_sadhana_xp_history($1)',[c]));safe(editorReport);
    await asRole('authenticated',()=>rejected(()=>approve(c,editorReport)));
    for(const role of ['anon','authenticated','service_role']) {
      for(const table of ['reconciliation_evidence','reconciliation_reviews','reconciliations']) await asRole(role,()=>assert.rejects(db.exec('select * from sadhana_xp.'+table),/permission denied/));
      for(const helper of ['reconciliation_report(uuid)','reconciliation_report_before_031(uuid)','reconciliation_calculation(uuid)','approve_reconciliation_private(uuid,jsonb,bigint,integer,text)']) assert.equal(await scalar("select has_function_privilege($1,$2,'execute')",[role,'sadhana_xp.'+helper]),false);
    }
    await admin(()=>rejected(()=>approve(c,{...report,proposedOpeningBalance:999})));
    await admin(()=>rejected(()=>approve(ids.a,report)));
    await admin(()=>rejected(()=>approve(c,{...report,reviewId:secret})));
    const expired=randomUUID();await db.query("insert into sadhana_xp.reconciliation_reviews(id,customer_id,reviewed_by,expires_at,private_report,summary) select $1::uuid,customer_id,reviewed_by,now()-interval '1 second',private_report,jsonb_set(summary,'{reviewId}',to_jsonb($1::text)) from sadhana_xp.reconciliation_reviews where id=$2",[expired,report.reviewId]);
    await admin(()=>rejected(()=>approve(c,{...report,reviewId:expired})));
    await admin(()=>approve(c,editorReport));
    await admin(()=>rejected(()=>approve(c,editorReport)));
    assert.equal(await scalar('select count(*)::int from sadhana_xp.reconciliations where customer_id=$1',[c]),1);
  });
  await t.test('privacy: detail, configuration audit, analytics, directory and export responses omit reconciliation material',async()=>{
    for(const viewer of [false,true]) for(const [sql,params] of [
      ['select public.admin_sadhana_xp_detail($1,current_date-30,current_date)',[uid]],
      ['select public.admin_read_customer_sadhana_xp($1,current_date-30,current_date)',[uid]],
      ['select public.admin_read_sadhana_xp_configuration()',[]],
      ['select public.admin_sadhana_xp_customers($1,1,null)',[uid]],
      ['select public.admin_sadhana_xp_overview(current_date-30,current_date)',[]],
      ['select public.admin_sadhana_xp_analytics(current_date-30,current_date,null,$1)',[uid]],
      ["select public.search_sadhana_xp_ledger(current_date-30,current_date,null,$1,1,'')",[c]]
    ]) safe(await admin(()=>scalar(sql,params),viewer));
    const exp=await admin(()=>scalar("select public.begin_sadhana_xp_export(current_date-30,current_date,null,$1,'')",[c]));
    safe(exp);safe(await admin(()=>scalar('select public.read_sadhana_xp_export($1,null)',[exp.token])));
  });
  await t.test('privacy: private database failures are sanitized before review/approval responses',async()=>{
    await db.exec(`create function sadhana_xp.test_private_error() returns trigger language plpgsql as $$begin raise exception '${secret}' using detail='${source}',hint='${overlap}';end $$;
      create trigger test_private_error before insert on sadhana_xp.reconciliation_reviews for each row execute function sadhana_xp.test_private_error();`);
    try {await admin(()=>assert.rejects(db.query('select public.review_sadhana_xp_history($1)',[c]),e=>{safe({message:e.message,detail:e.detail,hint:e.hint,where:e.where});return e.message==='Reconciliation review unavailable';}));}
    finally {await db.exec('drop trigger test_private_error on sadhana_xp.reconciliation_reviews');}
    const report=await admin(()=>scalar('select public.review_sadhana_xp_history($1)',[c]));
    await db.exec('create trigger a_test_private_error before insert on sadhana_xp.reconciliations for each row execute function sadhana_xp.test_private_error()');
    try {await admin(()=>rejected(()=>approve(c,report)));}
    finally {await db.exec('drop trigger a_test_private_error on sadhana_xp.reconciliations; drop function sadhana_xp.test_private_error()');}
  });
  await t.test('privacy: unchanged public totals cannot bypass stale private legacy evidence checks',async()=>{
    const customer=randomUUID(),firebase='stale-private-'+randomUUID();await db.query('insert into public.users(id,firebase_uid) values($1,$2)',[customer,firebase]);
    const legacy=randomUUID();await db.query('insert into public.sadhana_progress(id,firebase_uid,current_xp,highest_level) values($1,$2,7,1)',[legacy,firebase]);
    await db.query(`insert into sadhana_xp.reconciliation_evidence(customer_id,verified_firebase_uid,source_system,source_id,overlap_keys,event_at,xp,identity_verified,timestamp_verified,server_owned,previously_rewarded,provenance_reference)
      values($1,$2,'stale-fixture',$3,ARRAY[$3],now()-interval '1 day',25,true,true,true,false,$4)`,[customer,firebase,randomUUID(),secret]);
    const report=await admin(()=>scalar('select public.review_sadhana_xp_history($1)',[customer]));
    await db.query('update public.sadhana_progress set current_xp=8 where id=$1',[legacy]);
    await admin(()=>rejected(()=>approve(customer,report)));
    const fresh=await admin(()=>scalar('select public.review_sadhana_xp_history($1)',[customer]));
    assert.equal(fresh.evidenceCount,report.evidenceCount);assert.equal(fresh.proposedOpeningBalance,report.proposedOpeningBalance);
    assert.equal(await scalar('select count(*)::int from sadhana_xp.reconciliations where customer_id=$1',[customer]),0);
    await admin(()=>approve(customer,fresh));
    assert.equal(await scalar('select count(*)::int from sadhana_xp.reconciliations where customer_id=$1',[customer]),1);
  });
}
