// Isolated PostgreSQL/WASM only. No production URL or credentials are accepted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { openNativeDatabase } from './support/nativePostgres.mjs';
import { acceptanceChecks } from './support/xpAcceptanceChecks.mjs';
// Reuse the installed test dependency in the adjacent customer checkout. Override
// SADHANA_PGLITE_PACKAGE with a package.json path for a standalone test installation.
const require = createRequire(process.env.SADHANA_PGLITE_PACKAGE || new URL('../../../sanatana/package.json', import.meta.url));
const { PGlite } = require('@electric-sql/pglite');
const names = ['Temple Entrance','Sacred Garden','Lotus Courtyard','Temple Hall','Sacred Mandapam','Inner Corridor','Divine Sanctum','Garbhagriha','Divine Light','Eternal Seeker'];
const thresholds = [0,100,300,700,1500,3000,6000,12000,25000,100000];
const categories = ['meditation','japa','mantra','gratitude','scripture_reading'];
const ids = { admin: randomUUID(), auth: randomUUID(), viewer: randomUUID(), viewerAuth: randomUUID(), a: randomUUID(), b: randomUUID(), scripture: randomUUID(), chapter: randomUUID(), verse: randomUUID(), verse2: randomUUID(), chant: randomUUID() };
const practices = Object.fromEntries(categories.map(c => [c,randomUUID()]));
const config = () => ({ weights:{meditation:35,japa:35,mantra:20,gratitude:10},completionThreshold:60,averageWindowDays:30,minimumXp:1,
  rules:Object.fromEntries(categories.map(c=>[c,{active:c!=='scripture_reading',amount:10,maxPerDay:5,repeatPolicy:'never',minimumRatio:c==='mantra'?0.8:1,verifierVersion:'isolated-test-v1',readingUnit:'verse'}])),
  levels:names.map((name,i)=>({level:i+1,name,requiredXp:thresholds[i],consistencyDays:i===0?0:3,averagePercent:i===0?0:60,multiplier:1})),
  achievements:[{code:'first',name:'Test unlock',active:true,requiredLevel:1,requiredXp:1,consistencyDays:0,averagePercent:0}] });

test('shared XP migrations in isolated PostgreSQL', async t => {
  const db = process.env.SADHANA_TEST_ENGINE === 'postgres' ? await openNativeDatabase() : new PGlite();
  const scalar = async (sql, params=[]) => Object.values((await db.query(sql,params)).rows[0])[0];
  const asRole = async (role, fn) => { await db.exec(`set role ${role}`); try { return await fn(); } finally { await db.exec('reset role'); } };
  const admin = async (fn, viewer=false) => {
    await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:viewer?ids.viewerAuth:ids.auth})]);
    return asRole('authenticated',fn);
  };
  const publish = async document => {
    const v=await admin(()=>scalar("select public.draft_sadhana_xp_configuration($1,now()+interval '500 milliseconds')",[document]));
    const revision=await scalar('select revision from sadhana_xp.control');
    await admin(()=>scalar('select public.publish_sadhana_xp_configuration($1,$2)',[v,revision]));
    await new Promise(resolve=>setTimeout(resolve,550));
    return v;
  };
  const source = async (category, options={}) => {
    const id=randomUUID(), uid=options.uid??'firebase-A';
    const kind=category==='meditation'?'meditation_session':category==='japa'?'chant_session':'sadhana_session';
    const method={meditation:'duration',japa:'repetitions',mantra:'listening',gratitude:'entries',scripture_reading:'reading'}[category];
    if(category==='meditation') await db.query("insert into public.user_meditation_sessions values($1,$2,'completed',now(),60,60,0,false)",[id,uid]);
    else if(category==='japa') await db.query("insert into public.chant_sessions values($1,$2,'completed',now(),108,108)",[id,ids.chant]);
    else await db.query("insert into public.customer_sadhana_practice_sessions values($1,$2,$3,$4,'completed',now())",[id,uid,practices[category],category]);
    const units=category==='scripture_reading'?(options.units??[{kind:'verse',chapterId:ids.chapter,verseId:ids.verse}]):[];
    const evidence=await asRole('service_role',()=>scalar('select public.attest_sadhana_xp_source($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[
      uid,kind,id,practices[category],category,method,options.measured??(category==='meditation'?60:category==='japa'?108:1),category==='meditation'?60:category==='japa'?108:1,units,'isolated-test-v1'
    ]));
    if(options.measured!==0.79) await asRole('service_role',()=>db.query('select public.record_sadhana_completion($1,$2)',[uid,evidence]));
    return evidence;
  };
  const award = (e,key=randomUUID(),uid='firebase-A') => asRole('service_role',()=>scalar('select public.award_sadhana_xp($1,$2,$3)',[uid,e,key]));
  try {
    await db.exec(`do $$ begin if not exists(select 1 from pg_roles where rolname='anon') then create role anon; end if; if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if; if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role bypassrls; end if; end $$;
      create schema auth; create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
      create function auth.uid() returns uuid language sql stable as $$ select (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid $$;
      create table public.users(id uuid primary key,firebase_uid text unique not null);
      create table public.admin_users(id uuid primary key,email text,role text,is_active boolean);
      create table public.sadhana_practices(id uuid primary key,category text,is_active boolean,archived_at timestamptz);
      create table public.user_meditation_sessions(id uuid primary key,firebase_uid text,status text,completed_at timestamptz,planned_duration_seconds integer,elapsed_duration_seconds integer,xp_awarded integer,sadhana_synced boolean);
      create table public.chant_identities(id uuid primary key,firebase_uid text);
      create table public.chant_sessions(id uuid primary key,user_id uuid,status text,completed_at timestamptz,target_count integer,current_count integer);
      create table public.customer_sadhana_practice_sessions(id uuid primary key,firebase_uid text,practice_id uuid,category text,status text,completed_at timestamptz);
      create table public.scriptures(id uuid primary key,status text);
      create table public.chapters(id uuid primary key,scripture_id uuid references public.scriptures(id),status text,sloka_count integer);
      create table public.slokas(id uuid primary key,chapter_id uuid references public.chapters(id),status text);
      create table public.sadhana_progress(id uuid primary key,current_xp integer);
      insert into public.sadhana_progress values(gen_random_uuid(),75);
      grant usage on schema public,auth to anon,authenticated,service_role;`);
    await db.query("insert into public.users values($1,'firebase-A'),($2,'firebase-B')",[ids.a,ids.b]);
    await db.query("insert into auth.users values($1,'admin@test.invalid',now()),($2,'viewer@test.invalid',now())",[ids.auth,ids.viewerAuth]);
    await db.query("insert into public.admin_users values($1,'admin@test.invalid','super_admin',true),($2,'viewer@test.invalid','viewer',true)",[ids.admin,ids.viewer]);
    for(const c of categories) await db.query('insert into public.sadhana_practices values($1,$2,true,null)',[practices[c],c]);
    await db.query("insert into public.chant_identities values($1,'firebase-A')",[ids.chant]);
    await db.query("insert into public.scriptures values($1,'Published')",[ids.scripture]);
    await db.query("insert into public.chapters values($1,$2,'Published',2)",[ids.chapter,ids.scripture]);
    await db.query("insert into public.slokas values($1,$3,'Published'),($2,$3,'Published')",[ids.verse,ids.verse2,ids.chapter]);

    await t.test('all additive migrations execute; legacy records survive; RLS and defaults deny writes', async()=>{
      for(const file of ['025_sadhana_xp_storage.sql','026_sadhana_xp_operations.sql','027_sadhana_xp_reads.sql']) {
        const sql = await readFile(new URL('../supabase/migrations/'+file,import.meta.url),'utf8');
        try { await db.exec(sql); } catch(error) {
          const pos=Number(error.position || error.internalPosition || 0);
          console.error({file, message:error.message, position:pos, context:error.where, excerpt:(error.internalQuery || sql).slice(Math.max(0,pos-180),pos+100)});
          throw error;
        }
      }
      assert.equal(await scalar('select current_xp from public.sadhana_progress'),75);
      assert.equal(await scalar('select awards_enabled from sadhana_xp.control'),false);
      assert.equal(await scalar("select count(*)::int from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='sadhana_xp' and c.relkind='r' and not c.relrowsecurity"),0);
      for(const role of ['anon','authenticated','service_role']) await asRole(role,()=>assert.rejects(db.exec('select * from sadhana_xp.ledger'),/permission denied/));
    });
    await t.test('customer/browser cannot call award or spoof admin; viewer cannot publish',async()=>{
      await asRole('authenticated',()=>assert.rejects(db.query('select public.award_sadhana_xp($1,$2,$3)',['firebase-B',randomUUID(),randomUUID()]),/permission denied/));
      await admin(()=>assert.rejects(db.query('select public.publish_sadhana_xp_configuration($1,0)',[randomUUID()]),/administrator required/),true);
      await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:randomUUID(),email:'admin@test.invalid'})]);
      await asRole('authenticated',()=>assert.rejects(db.exec('select public.admin_read_sadhana_xp_configuration()'),/administrator required/));
    });
    const reviews={};
    for(const [uid,c,xp] of [['firebase-A',ids.a,100],['firebase-B',ids.b,0]]) {
      const report=await admin(()=>scalar('select public.review_sadhana_xp_history($1)',[c]));
      reviews[uid]=await admin(()=>scalar('select public.approve_sadhana_xp_reconciliation($1,$2,$3,1,$4)',[c,report,xp,'Isolated fixture: reviewed historical opening']));
    }
    await t.test('only explicit trusted reconciliation initializes balance and identity',async()=>{
      await asRole('service_role',()=>db.query('select public.initialize_sadhana_xp_customer($1,$2,$3,$4,$5)',['firebase-A','Asia/Kolkata',100,1,reviews['firebase-A']]));
      await asRole('service_role',()=>db.query('select public.initialize_sadhana_xp_customer($1,$2,$3,$4,$5)',['firebase-B','America/New_York',0,1,reviews['firebase-B']]));
      assert.equal(await scalar('select balance::int from sadhana_xp.accounts where customer_id=$1',[ids.a]),100);
      await asRole('service_role',()=>assert.rejects(db.query('select public.initialize_sadhana_xp_customer($1,$2,$3,$4,$5)',['firebase-A','Asia/Kolkata',100,1,reviews['firebase-A']]),/duplicate/));
    });
    let cfg;
    await t.test('draft validation and published versions enforce ten levels and immutable configuration',async()=>{
      cfg=await publish(config());
      await assert.rejects(db.query("update sadhana_xp.configurations set document='{}' where id=$1",[cfg]),/immutable draft/);
      const bad=config(); bad.levels.push({...bad.levels[9],level:11});
      const v=await admin(()=>scalar("select public.draft_sadhana_xp_configuration($1,now()+interval '1 day')",[bad]));
      await admin(()=>assert.rejects(db.query('select public.publish_sadhana_xp_configuration($1,$2)',[v,1]),/configuration/));
      await admin(()=>assert.rejects(db.query('select public.publish_sadhana_xp_configuration($1,$2)',[v,0]),/Configuration changed/));
    });
    await t.test('inactive awards reject and audit without consuming request keys',async()=>{
      const e=await source('meditation'); const key=randomUUID();
      assert.equal((await award(e,key)).code,'AWARDS_DISABLED');
      await admin(()=>db.query('select public.set_sadhana_xp_enabled(true,$1)',['isolated test activation only']));
      assert.equal((await award(e,key)).status,'confirmed');
    });
    await t.test('four eligible categories award; incomplete evidence cannot complete',async()=>{
      for(const c of categories.filter(c=>c!=='scripture_reading')) {
        const result=await award(await source(c));
        assert.equal(result.status,'confirmed',JSON.stringify(result)); assert.equal(result.xpAwarded,10);
      }
      const invalid=await source('mantra',{measured:0.79});
      assert.equal((await award(invalid)).code,'COMPLETION_REQUIRED');
      assert.equal(await scalar('select count(distinct category)::int from sadhana_xp.ledger where kind=\'award\''),4);
    });
    await t.test('attestation retries return immutable evidence and reject changed measurements',async()=>{
      const e=await source('japa'),r=(await db.query('select * from sadhana_xp.evidence where id=$1',[e])).rows[0];
      const args=['firebase-A',r.source_kind,r.source_id,r.practice_id,r.category,r.method,Number(r.measured),Number(r.target),[],r.verifier_version];
      const sql='select public.attest_sadhana_xp_source($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)';
      assert.equal(await asRole('service_role',()=>scalar(sql,args)),e);
      args[6]=109;await asRole('service_role',()=>assert.rejects(db.query(sql,args),/Attestation replay conflict/));
    });
    await t.test('request replay and different request aliases preserve one event and original response',async()=>{
      const e=await source('japa'),key=randomUUID(); const first=await award(e,key);
      const repeat=await award(e,key); const alias=await award(e);
      assert.equal(repeat.transactionId,first.transactionId); assert.equal(alias.transactionId,first.transactionId);
      assert.equal(alias.replayed,true);
      assert.equal(await scalar('select count(*)::int from sadhana_xp.ledger where evidence_id=$1',[e]),1);
      assert.equal((await award(await source('japa'),key)).code,'IDEMPOTENCY_CONFLICT');
    });
    await t.test('reading callback, verse and chapter sources are blocked without trusted infrastructure',async()=>{
      await assert.rejects(source('scripture_reading'),/infrastructure unavailable/);
      await assert.rejects(source('scripture_reading',{units:[{kind:'chapter',chapterId:ids.chapter}]}),/infrastructure unavailable/);
      const invalid=config(); invalid.rules.scripture_reading.active=true;
      await assert.rejects(publish(invalid),/must remain inactive/);
      assert.equal(await scalar('select count(*)::int from sadhana_xp.reading_claims'),0);
    });
    await t.test('source owner mismatch cannot inspect or award another customer source',async()=>{
      const e=await source('gratitude');
      assert.equal((await award(e,randomUUID(),'firebase-B')).code,'SOURCE_NOT_FOUND');
      assert.equal(await scalar('select balance::int from sadhana_xp.accounts where customer_id=$1',[ids.b]),0);
    });
    await t.test('late failure rolls back ledger and balance but records safe failed attempt',async()=>{
      await db.exec("create function public.test_fail_unlock() returns trigger language plpgsql as $$ begin raise exception 'test failure'; end $$; create trigger test_fail before insert on sadhana_xp.ledger for each row execute function public.test_fail_unlock();");
      const before=await scalar('select balance::int from sadhana_xp.accounts where customer_id=$1',[ids.a]);
      const e=await source('gratitude'); assert.equal((await award(e)).code,'AWARD_TRANSACTION_FAILED');
      assert.equal(await scalar('select balance::int from sadhana_xp.accounts where customer_id=$1',[ids.a]),before);
      assert.equal(await scalar('select count(*)::int from sadhana_xp.ledger where evidence_id=$1',[e]),0);
      await db.exec('drop trigger test_fail on sadhana_xp.ledger;'); // isolated test fixture only
    });
    await t.test('published rule changes do not rewrite prior XP or permanent unlock definitions',async()=>{
      const old=await db.query('select id,xp_amount,configuration_id from sadhana_xp.ledger order by id');
      const originalUnlock=await scalar('select definition from sadhana_xp.unlocks limit 1');
      const changed=config(); changed.rules.gratitude.amount=25; changed.achievements[0].name='Changed display'; await publish(changed);
      assert.equal((await award(await source('gratitude'))).xpAwarded,25);
      for(const row of old.rows) assert.deepEqual((await db.query('select id,xp_amount,configuration_id from sadhana_xp.ledger where id=$1',[row.id])).rows[0],row);
      assert.deepEqual(await scalar('select definition from sadhana_xp.unlocks limit 1'),originalUnlock);
    });
    await t.test('XP alone cannot satisfy level consistency; earned level and unlocks never reset',async()=>{
      const event=await scalar("select id from sadhana_xp.ledger where customer_id=$1 and kind='opening'",[ids.a]);
      await admin(()=>db.query('select public.adjust_sadhana_xp($1,100000,$2,$3)',[event,'isolated correction test with approval',randomUUID()]));
      const p=await scalar('select sadhana_xp.progress($1,$2,(now() at time zone $3)::date)',[ids.a,config(),'Asia/Kolkata']);
      assert.equal(p.currentLevel,1); assert.equal(p.consistencyDays,1);
      assert.equal(await scalar('select count(*)::int from sadhana_xp.unlocks where customer_id=$1',[ids.a]),1);
      await assert.rejects(db.exec('delete from sadhana_xp.ledger'),/append-only/);
    });
    await t.test('reconciliation snapshots reject stale approval, preserve earned level and block browser access',async()=>{
      await db.exec('alter table public.sadhana_progress add column firebase_uid text; alter table public.sadhana_progress add column highest_level integer;');
      const c=randomUUID(); await db.query('insert into public.users values($1,$2)',[c,'legacy-fixture']);
      await db.query("insert into public.sadhana_progress values($1,123,'legacy-fixture',4)",[randomUUID()]);
      const report=await admin(()=>scalar('select public.review_sadhana_xp_history($1)',[c]));
      assert.equal(report.uncertainTotals,true); assert.equal(report.historicalXpSnapshots[0].currentXp,123);
      await admin(()=>assert.rejects(db.query('select public.approve_sadhana_xp_reconciliation($1,$2,123,1,$3)',[c,report,'Reviewed fixture evidence reference']),/earned level/));
      await db.exec("update public.sadhana_progress set current_xp=124 where firebase_uid='legacy-fixture'");
      await admin(()=>assert.rejects(db.query('select public.approve_sadhana_xp_reconciliation($1,$2,123,4,$3)',[c,report,'Reviewed fixture evidence reference']),/history changed/));
      await asRole('service_role',()=>assert.rejects(db.query('select public.review_sadhana_xp_history($1)',[c]),/permission denied/));
    });
    await t.test('definer ownership, safe paths, no permissive policies and no browser DML',async()=>{
      assert.equal(await scalar("select count(*)::int from pg_policies where schemaname='sadhana_xp'"),0);
      assert.equal(await scalar("select count(*)::int from pg_proc p join pg_namespace n on n.oid=p.pronamespace where p.prosecdef and (n.nspname='sadhana_xp' or p.proname like '%sadhana_xp%') and (not coalesce(p.proconfig @> array['search_path=pg_catalog'],false) or pg_get_userbyid(p.proowner) in ('anon','authenticated','service_role'))"),0);
      for(const role of ['anon','authenticated','service_role']) await asRole(role,()=>assert.rejects(db.exec('insert into sadhana_xp.control(id) values(1)'),/permission denied/));
    });
    await t.test('adjustments are idempotent, audited and reject changed payloads or invalid targets',async()=>{
      const target=await scalar("select id from sadhana_xp.ledger where customer_id=$1 and kind='opening'",[ids.a]);
      const key=randomUUID(), reason='Verified correction against original transaction';
      const before=await scalar('select balance::int from sadhana_xp.accounts where customer_id=$1',[ids.a]);
      const apply=delta=>admin(()=>scalar('select public.adjust_sadhana_xp($1,$2,$3,$4)',[target,delta,reason,key]));
      const first=await apply(5); assert.equal(await apply(5),first);
      await assert.rejects(apply(6),/idempotency conflict/);
      assert.deepEqual((await db.query('select balance_before::int,balance_after::int from sadhana_xp.ledger where id=$1',[first])).rows[0],{balance_before:before,balance_after:before+5});
      await admin(()=>assert.rejects(db.query('select public.adjust_sadhana_xp($1,1,$2,$3)',[randomUUID(),reason,randomUUID()]),/Valid target/));
      await admin(()=>assert.rejects(db.query('select public.adjust_sadhana_xp($1,1,$2,$3)',[target,reason,randomUUID()]),/administrator required/),true);
    });
    await t.test('new, first day, incomplete today, missed day, short/full averages and timezone immutability',async()=>{
      const c=randomUUID(); await db.query('insert into public.users values($1,$2)',[c,'projection-fixture']);
      await db.query("insert into sadhana_xp.accounts(customer_id,timezone,history_start,reconciliation_reference) values($1,'America/New_York','2026-10-01','isolated projection fixture')",[c]);
      const cfg=config(); cfg.averageWindowDays=3;
      const project=day=>scalar('select sadhana_xp.progress($1,$2,$3)',[c,cfg,day]);
      assert.equal((await project('2026-10-01')).consistencyDays,0);
      assert.equal((await project('2026-10-01')).averageCompletionPercent,0);
      await db.query("insert into sadhana_xp.daily(customer_id,local_date,meditation,japa,completion,complete) values($1,'2026-10-01',true,true,70,true)",[c]);
      assert.equal((await project('2026-10-01')).consistencyDays,1);
      assert.equal((await project('2026-10-01')).averageCompletionPercent,70);
      await db.query("insert into sadhana_xp.daily(customer_id,local_date,meditation,completion,complete) values($1,'2026-10-02',true,35,false)",[c]);
      assert.equal((await project('2026-10-02')).consistencyDays,1);
      assert.equal((await project('2026-10-03')).consistencyDays,0);
      assert.equal((await project('2026-10-03')).averageCompletionPercent,52.5);
      assert.equal((await project('2026-10-04')).averageCompletionPercent,35);
      await assert.rejects(db.query("update sadhana_xp.accounts set timezone='Asia/Kolkata' where customer_id=$1",[c]),/cannot be rewritten/);
      await assert.rejects(db.query("update sadhana_xp.daily set completion=99 where customer_id=$1",[c]),/check constraint/);
    });
    await t.test('completion survives disabled XP and inactive category rules',async()=>{
      await admin(()=>db.query('select public.set_sadhana_xp_enabled(false,$1)',['isolated disable verification']));
      const e=await source('meditation',{uid:'firebase-B'});
      assert.equal((await award(e,randomUUID(),'firebase-B')).code,'AWARDS_DISABLED');
      assert.equal(await scalar('select completion from sadhana_xp.daily where customer_id=$1',[ids.b]),35);
      await asRole('service_role',()=>db.query('select public.record_sadhana_completion($1,$2)',['firebase-B',e]));
      assert.equal(await scalar('select count(*)::int from sadhana_xp.completions where evidence_id=$1',[e]),1);
      const changed=config(); changed.rules.meditation.active=false; await publish(changed);
      await admin(()=>db.query('select public.set_sadhana_xp_enabled(true,$1)',['isolated reenable verification']));
      assert.equal((await award(e,randomUUID(),'firebase-B')).code,'RULE_INACTIVE');
      assert.equal(await scalar('select completion from sadhana_xp.daily where customer_id=$1',[ids.b]),35);
    });
    await t.test('queued duplicate submissions produce one ledger event (single-connection engine)',async()=>{
      const e=await source('japa'); const key=randomUUID();
      const replies=await asRole('service_role',()=>Promise.all(Array.from({length:8},()=>scalar('select public.award_sadhana_xp($1,$2,$3)',['firebase-A',e,key]))));
      assert.equal(new Set(replies.map(r=>r.transactionId)).size,1);
      assert.equal(await scalar('select count(*)::int from sadhana_xp.ledger where evidence_id=$1',[e]),1);
    });
    if(db.race) {
      const cfg=config(); for(const rule of Object.values(cfg.rules)) rule.maxPerDay=1000;
      await publish(cfg);
      const sql='select public.award_sadhana_xp($1,$2,$3)';
      const balance=()=>scalar('select balance::int from sadhana_xp.accounts where customer_id=$1',[ids.a]);
      const lock="select 1 from sadhana_xp.accounts where customer_id='"+ids.a+"' for update";
      for(const aliases of [false,true]) await t.test('native concurrent same evidence '+(aliases?'different keys':'same key'),async()=>{
        const e=await source('japa'),key=randomUUID(),before=await balance();
        const results=await db.race([{sql,params:['firebase-A',e,key]},{sql,params:['firebase-A',e,aliases?randomUUID():key]}],lock);
        assert.ok(results.every(r=>r.status==='fulfilled'));
        const replies=results.map(r=>r.value.rows[0].award_sadhana_xp);
        assert.equal(replies[0].transactionId,replies[1].transactionId);
        assert.equal(await balance(),before+10);
        assert.deepEqual((await award(e,key)).progress,replies[0].progress);
      });
      await t.test('native simultaneous different evidence increments balance once per event',async()=>{
        const a=await source('japa'),b=await source('japa'),before=await balance();
        const results=await db.race([a,b].map(e=>({sql,params:['firebase-A',e,randomUUID()]})),lock);
        assert.ok(results.every(r=>r.status==='fulfilled'));
        assert.equal(await balance(),before+20);
      });
      await t.test('native concurrent attestation retries return the same immutable evidence',async()=>{
        const id=randomUUID();await db.query("insert into public.chant_sessions values($1,$2,'completed',now(),108,108)",[id,ids.chant]);
        const call={sql:'select public.attest_sadhana_xp_source($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',params:['firebase-A','chant_session',id,practices.japa,'japa','repetitions',108,108,[],'isolated-test-v1']};
        const results=await db.race([call,call],lock);assert.ok(results.every(r=>r.status==='fulfilled'));
        assert.equal(results[0].value.rows[0].attest_sadhana_xp_source,results[1].value.rows[0].attest_sadhana_xp_source);
      });
      await t.test('native failed award competing with valid award leaves no partial ledger or balance',async()=>{
        const bad=await source('gratitude'),good=await source('gratitude'),before=await balance();
        await db.exec("create function public.fail_one_award() returns trigger language plpgsql as $$ begin if new.evidence_id='"+bad+"'::uuid then raise exception 'isolated failure'; end if; return new; end $$; create trigger fail_one before insert on sadhana_xp.ledger for each row execute function public.fail_one_award();");
        try {
          const results=await db.race([bad,good].map(e=>({sql,params:['firebase-A',e,randomUUID()]})),lock);
          assert.ok(results.every(r=>r.status==='fulfilled'));
          assert.equal(results[0].value.rows[0].award_sadhana_xp.status,'failed');
          assert.equal(results[1].value.rows[0].award_sadhana_xp.status,'confirmed');
          assert.equal(await balance(),before+10);
          assert.equal(await scalar('select count(*)::int from sadhana_xp.ledger where evidence_id=$1',[bad]),0);
          assert.equal(await scalar('select count(*)::int from sadhana_xp.completions where evidence_id=$1',[bad]),1);
        }finally{await db.exec('drop trigger fail_one on sadhana_xp.ledger');}
      });
      await t.test('native concurrent opening initialization creates exactly one opening',async()=>{
        const c=randomUUID(),uid='opening-race';await db.query('insert into public.users values($1,$2)',[c,uid]);
        const report=await admin(()=>scalar('select public.review_sadhana_xp_history($1)',[c]));
        const review=await admin(()=>scalar('select public.approve_sadhana_xp_reconciliation($1,$2,0,1,$3)',[c,report,'Disposable new customer reconciliation']));
        const call={sql:'select public.initialize_sadhana_xp_customer($1,$2,0,1,$3)',params:[uid,'UTC',review]};
        const results=await db.race([call,call],'lock table sadhana_xp.accounts in access exclusive mode');
        assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
        assert.equal(await scalar("select count(*)::int from sadhana_xp.ledger where customer_id=$1 and kind='opening'",[c]),1);
      });
      await t.test('native concurrent adjustment retries preserve a single correction',async()=>{
        const target=await scalar("select id from sadhana_xp.ledger where customer_id=$1 and kind='opening'",[ids.a]);
        const call={sql:'select public.adjust_sadhana_xp($1,7,$2,$3)',params:[target,'Concurrent isolated approved correction',randomUUID()],admin:ids.auth};
        const before=await balance(),results=await db.race([call,call],lock);
        assert.ok(results.every(r=>r.status==='fulfilled'));
        assert.equal(results[0].value.rows[0].adjust_sadhana_xp,results[1].value.rows[0].adjust_sadhana_xp);
        assert.equal(await balance(),before+7);
      });
      await t.test('native concurrent configuration publication enforces expected revision',async()=>{
        const drafts=[];for(let i=0;i<2;i++) drafts.push(await admin(()=>scalar("select public.draft_sadhana_xp_configuration($1,now()+interval '1 day'+$2*interval '1 second')",[cfg,i])));
        const revision=await scalar('select revision from sadhana_xp.control');
        const results=await db.race(drafts.map(v=>({sql:'select public.publish_sadhana_xp_configuration($1,$2)',params:[v,revision],admin:ids.auth})),'select 1 from sadhana_xp.control for update');
        assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
        assert.equal(results.find(r=>r.status==='rejected').reason.code,'40001');
        assert.equal(Number(await scalar('select revision from sadhana_xp.control')),Number(revision)+1);
      });
      await t.test('native completion versus award race is safely retryable',async()=>{
        const e=await source('mantra',{measured:0.79});
        // Explicit owner fixture replaces insufficient metrics only before this new evidence is inserted.
        const original=await db.query('select * from sadhana_xp.evidence where id=$1',[e]);
        const valid=randomUUID();await db.query("insert into sadhana_xp.evidence(id,customer_id,source_kind,source_id,practice_id,category,method,measured,target,verifier_version) values($1,$2,'sadhana_session',$3,$4,'mantra','listening',1,1,'isolated-test-v1')",[valid,ids.a,randomUUID(),original.rows[0].practice_id]);
        const key=randomUUID(),before=await balance();
        const results=await db.race([{sql:'select public.record_sadhana_completion($1,$2)',params:['firebase-A',valid]},{sql,params:['firebase-A',valid,key]}],lock);
        assert.ok(results.every(r=>r.status==='fulfilled'));
        assert.equal((await award(valid,key)).status,'confirmed');assert.equal(await balance(),before+10);
        assert.equal(await scalar('select count(*)::int from sadhana_xp.completions where evidence_id=$1',[valid]),1);
      });
    }
    await t.test('owner-scoped reads and authorized analytics use persisted dates and omit private text',async()=>{
      const from=new Date(Date.now()-86400000).toISOString().slice(0,10),through=new Date(Date.now()+86400000).toISOString().slice(0,10);
      const report=await asRole('service_role',()=>scalar('select public.read_customer_sadhana_xp($1,$2,$3)', ['firebase-A',from,through]));
      assert.equal(report.available,true); assert.equal(report.timezone,'Asia/Kolkata');
      assert.ok(report.transactions.every(x=>x.customer_id===ids.a));
      assert.ok(!JSON.stringify(report).includes('reflection'));
      const other=await asRole('service_role',()=>scalar('select public.read_customer_sadhana_xp($1,$2,$3)',['firebase-B',from,through]));
      assert.ok(other.transactions.every(x=>x.customer_id===ids.b));
      const analytics=await admin(()=>scalar('select public.admin_sadhana_xp_analytics($1,$2)',[from,through]),true);
      assert.ok(analytics.distributedXp>0);
      assert.equal(await scalar("select ('2026-11-01T04:30:00Z'::timestamptz at time zone 'America/New_York')::date::text"),'2026-11-01');
      assert.equal(await scalar("select ('2026-11-01T03:30:00Z'::timestamptz at time zone 'America/New_York')::date::text"),'2026-10-31');
    });
    await t.test('Admin deployment package preserves history, locks identities and disables customer writes',async()=>{
      await db.exec(`alter table public.users alter column id set default gen_random_uuid();
        alter table public.users add column full_name text, add column email text unique, add column mobile text,
        add column avatar_url text, add column day_streak integer, add column books_read integer,
        add column events_count integer, add column chant_count integer;
        grant select,insert,update on public.users to anon,authenticated;
        grant update(firebase_uid) on public.users to authenticated;
        create policy "Anon can read users" on public.users for select to anon,authenticated using(true);
        create policy "Anon can insert users" on public.users for insert to anon,authenticated with check(true);
        create policy "Anon can update users" on public.users for update to anon,authenticated using(true) with check(true);`);
      const before=await scalar('select count(*)::int from sadhana_xp.ledger');
      for(const path of ['migrations/028_users_identity_security.sql','migrations/029_sadhana_xp_admin.sql'])
        await db.exec(await readFile(new URL('../supabase/'+path,import.meta.url),'utf8'));
      assert.equal(await scalar('select count(*)::int from sadhana_xp.ledger'),before);
      assert.equal(await scalar('select current_xp from public.sadhana_progress limit 1'),75);
      for(const role of ['anon','authenticated']) {
        await asRole(role,()=>assert.rejects(db.exec('select * from public.users'),/permission denied/));
        await asRole(role,()=>assert.rejects(db.exec("update public.users set firebase_uid='spoof'"),/permission denied/));
        await asRole(role,()=>assert.rejects(db.exec('select * from public.sadhana_progress'),/permission denied/));
      }
      await asRole('service_role',()=>assert.rejects(db.query('select public.award_sadhana_xp($1,$2,$3)',['firebase-A',randomUUID(),randomUUID()]),/permission denied/));
      await admin(()=>assert.rejects(db.exec("select public.set_sadhana_xp_enabled(true,'attempt unsafe activation')"),/Customer phase/));
      assert.equal(await scalar('select awards_enabled from sadhana_xp.control'),false);
      const profile=await asRole('service_role',()=>scalar("select public.upsert_verified_customer_profile('firebase-A','a@test.invalid','Customer A','')"));
      assert.equal(profile.id,ids.a);
      const listing=await admin(()=>scalar("select public.admin_sadhana_xp_customers('firebase-A',1,null)"),true);
      assert.equal(listing.total,1);assert.equal(listing.rows[0].customer_id,ids.a);
      const ledger=await admin(()=>scalar("select public.admin_sadhana_xp_ledger(current_date-365,current_date+1,null,$1,1)",[ids.a]),true);
      assert.ok(ledger.rows.length>0);assert.ok(ledger.rows.every(x=>x.customer_id===ids.a));
      const history=await admin(()=>scalar('select public.admin_read_sadhana_xp_configuration()'),true);
      assert.equal(history.audit.length,0);
      const overview=await admin(()=>scalar('select public.admin_sadhana_xp_overview(current_date-30,current_date)'),true);
      assert.ok(overview.registeredCustomers>=2);
      const detail=await admin(()=>scalar('select public.admin_sadhana_xp_detail($1,current_date-30,current_date)', ['firebase-A']),true);
      assert.equal(detail.streaks.length,6);
      assert.equal(detail.audit.length,0);
      assert.equal(detail.customerId,ids.a);
    });
    await t.test('Editor drafts and reviews but cannot publish, approve, adjust or activate; reports omit private text',async()=>{
      const editorId=randomUUID(),editorAuth=randomUUID();
      await db.query("insert into public.admin_users values($1,'editor@test.invalid','editor',true)",[editorId]);
      await db.query("insert into auth.users values($1,'editor@test.invalid',now())",[editorAuth]);
      const editor=async fn=>{await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:editorAuth})]);return asRole('authenticated',fn);};
      await db.exec("alter table public.sadhana_progress add column reflection text default 'PRIVATE-REFLECTION-NEVER-RETURN'");
      const report=await editor(()=>scalar('select public.review_sadhana_xp_history($1)',[ids.a]));
      assert.ok(!JSON.stringify(report).includes('PRIVATE-REFLECTION'));
      const draft=await editor(()=>scalar("select public.draft_sadhana_xp_configuration($1,now()+interval '1 day')",[{}]));
      await editor(()=>assert.rejects(db.query('select public.publish_sadhana_xp_configuration($1,0)',[draft]),/administrator required/));
      await editor(()=>assert.rejects(db.query('select public.approve_sadhana_xp_reconciliation($1,$2,0,1,$3)',[ids.a,report,'independently reviewed evidence']),/administrator required/));
      await editor(()=>assert.rejects(db.query('select public.adjust_sadhana_xp($1,1,$2,$3)',[randomUUID(),'independently reviewed correction',randomUUID()]),/administrator required/));
      await admin(()=>assert.rejects(db.query('select public.review_sadhana_xp_history($1)',[ids.a]),/administrator required/),true);
      const activeDraft=await admin(()=>scalar("select public.draft_sadhana_xp_configuration($1,now()+interval '2 days')",[config()]));
      const revision=await scalar('select revision from sadhana_xp.control');
      await admin(()=>assert.rejects(db.query('select public.publish_sadhana_xp_configuration($1,$2)',[activeDraft,revision]),/Trusted activity sources/));
      const before=await scalar('select count(*)::int from sadhana_xp.unlocks');
      const preview=await editor(()=>scalar('select public.preview_sadhana_xp_eligibility($1,$2)',[config(),ids.a]));
      assert.equal(preview.awardsGranted,0);
      assert.equal(await scalar('select count(*)::int from sadhana_xp.unlocks'),before);
      const achievementHistory=await admin(()=>scalar("select public.admin_sadhana_xp_achievements('',1)"),true);
      assert.equal(achievementHistory.eligibilityChecks.length,1);
      await admin(()=>assert.rejects(db.query('select public.preview_sadhana_xp_eligibility($1,$2)',[config(),ids.a]),/administrator required/),true);
    });
    if (db.race) await t.test('Admin reconciliation locks serialize with concurrent legacy writers and reject stale reports',async()=>{
      const customer=randomUUID(),snapshot=randomUUID();
      await db.query("insert into public.users(id,firebase_uid) values($1,'concurrent-legacy')",[customer]);
      await db.query("insert into public.sadhana_progress(id,current_xp,firebase_uid,highest_level) values($1,7,'concurrent-legacy',1)",[snapshot]);
      const report=await admin(()=>scalar('select public.review_sadhana_xp_history($1)',[customer]));
      const results=await db.race([{admin:ids.auth,sql:'select public.approve_sadhana_xp_reconciliation($1,$2,7,1,$3)',params:[customer,report,'independent reviewed evidence reference']}],
        "update public.sadhana_progress set current_xp=8 where firebase_uid='concurrent-legacy'");
      assert.equal(results[0].status,'rejected');
      assert.match(results[0].reason.message,/Legacy history changed/);
      assert.equal(await scalar('select count(*)::int from sadhana_xp.reconciliations where customer_id=$1',[customer]),0);
    });
    await acceptanceChecks(db,t,ids,config,admin,scalar,asRole);
  } finally { await db.close(); }
});

test('complete Admin migration package installs on an empty dependency fixture without inventing customer data',async()=>{
  const db=process.env.SADHANA_TEST_ENGINE==='postgres'?await openNativeDatabase():new PGlite();
  try {
    await db.exec(`do $$ begin
      if not exists(select 1 from pg_roles where rolname='anon') then create role anon; end if;
      if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
      if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role bypassrls; end if;
      end $$;
      create schema auth;
      create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
      create function auth.uid() returns uuid language sql stable as $$select (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid$$;
      create table public.admin_users(id uuid primary key,email text,role text,is_active boolean);
      create table public.users(id uuid primary key default gen_random_uuid(),firebase_uid text unique not null,email text unique,full_name text,mobile text,avatar_url text,day_streak integer,books_read integer,events_count integer,chant_count integer);
      create table public.sadhana_practices(id uuid primary key,category text,is_active boolean,archived_at timestamptz);
      create table public.scriptures(id uuid primary key,status text);
      create table public.chapters(id uuid primary key,scripture_id uuid,status text,sloka_count integer);
      create table public.slokas(id uuid primary key,chapter_id uuid,status text);
      create table public.chant_identities(id uuid primary key,firebase_uid text);
      create table public.chant_sessions(id uuid primary key,user_id uuid,status text,completed_at timestamptz,target_count integer,current_count integer);
      create table public.user_meditation_sessions(id uuid primary key,firebase_uid text,status text,completed_at timestamptz,planned_duration_seconds integer,elapsed_duration_seconds integer,xp_awarded integer,sadhana_synced boolean);
      -- Generic session table is absent in the supplied schema; inactive branches must not require it at installation.
      create table public.sadhana_progress(id uuid primary key,firebase_uid text,current_xp integer,highest_level integer);
      create table public.sadhana_practice_log(id uuid primary key,user_id uuid,firebase_uid text,logged_at timestamptz,xp_awarded integer);
      grant usage on schema public,auth to anon,authenticated,service_role;`);
    if (process.env.SADHANA_XP_SQL_BUNDLE === '1') {
      await db.exec('create schema supabase_migrations; create table supabase_migrations.schema_migrations(version text primary key,name text,statements text[]);');
      const bundle=await readFile(new URL('../supabase/manual/SADHANA_XP_ADMIN_FIRST_INSTALL.sql',import.meta.url),'utf8');
      // A late failure must roll back the entire install, including migration tracking.
      await assert.rejects(db.exec(bundle.replace("notify pgrst, 'reload schema';", "select 1/0;")),/division by zero/);
      await db.exec('rollback');
      assert.equal((await db.query("select to_regnamespace('sadhana_xp') is null as absent")).rows[0].absent,true);
      assert.equal(Number((await db.query('select count(*) n from supabase_migrations.schema_migrations')).rows[0].n),0);
      await db.exec(bundle);
      assert.deepEqual((await db.query('select version from supabase_migrations.schema_migrations order by version')).rows.map(r=>r.version),['025','026','027','028','029','031','032','033','034']);
      await assert.rejects(db.exec(bundle),/XP schema already exists/);
      await db.exec('rollback');
    } else for(const file of ['025_sadhana_xp_storage.sql','026_sadhana_xp_operations.sql','027_sadhana_xp_reads.sql','028_users_identity_security.sql','029_sadhana_xp_admin.sql','031_sadhana_xp_acceptance.sql','032_sadhana_xp_reconciliation_privacy.sql','033_sadhana_xp_admin_workflows.sql','034_sadhana_xp_audit_summary.sql'])
      await db.exec(await readFile(new URL('../supabase/migrations/'+file,import.meta.url),'utf8'));
    // 030 is a deferred proposal, not part of the active migration sequence.
    assert.equal(Number((await db.query('select count(*) n from public.users')).rows[0].n),0);
    assert.equal(Number((await db.query('select count(*) n from sadhana_xp.ledger')).rows[0].n),0);
    assert.equal((await db.query('select awards_enabled from sadhana_xp.control')).rows[0].awards_enabled,false);
  } finally { await db.close(); }
});
