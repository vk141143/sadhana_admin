-- LOCAL VALIDATION / REVIEW ONLY. No production execution authorized.
begin;

-- Phase-one processing interlock applies even to direct RPC calls.
create or replace function public.set_sadhana_xp_enabled(p_enabled boolean,p_reason text)
returns void language plpgsql security definer set search_path=pg_catalog as $$
declare a uuid;
begin
  a:=sadhana_xp.admin_actor(true,true);
  if p_enabled is distinct from false then raise exception 'Customer phase and trusted source approval required'; end if;
  if coalesce(length(btrim(p_reason)),0)<10 then raise exception 'Reason required'; end if;
  update sadhana_xp.control set awards_enabled=false,revision=revision+1 where id=1;
  insert into sadhana_xp.admin_audit(admin_id,action,detail) values(a,'activation_disabled',jsonb_build_object('reason',p_reason));
end $$;
update sadhana_xp.control set awards_enabled=false where id=1;
-- No customer-facing award or completion capability in the Admin phase.
revoke execute on function public.attest_sadhana_xp_source(text,text,uuid,uuid,text,text,numeric,numeric,jsonb,text),public.record_sadhana_completion(text,uuid),public.award_sadhana_xp(text,uuid,uuid) from service_role;

create function sadhana_xp.guard_admin_phase_publication() returns trigger language plpgsql set search_path=pg_catalog as $$
begin
  if new.status='published' and exists(select 1 from jsonb_each(new.document->'rules') r where r.value->>'active'='true') then
    raise exception 'Trusted activity sources are not approved; publish inactive rules only';
  end if;
  return new;
end $$;
create trigger xp_admin_phase_publication before insert or update on sadhana_xp.configurations for each row execute function sadhana_xp.guard_admin_phase_publication();
revoke all on function sadhana_xp.guard_admin_phase_publication() from public,anon,authenticated,service_role;

-- Explicit projection: never return reflection, entry or arbitrary legacy columns.
create or replace function sadhana_xp.reconciliation_report(p_customer uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
declare uid text; result jsonb; rows jsonb; relation text;
begin
  select firebase_uid into strict uid from public.users where id=p_customer;
  result:=jsonb_build_object('customerId',p_customer,'historicalXp','UNRESOLVED','uncertainTotals',true,
    'warnings',jsonb_build_array('Legacy evidence is unverified; never sum snapshots and logs','Freeze legacy writers before approval','Timestamps and identity mappings require independent review'));
  foreach relation in array array['sadhana_progress','sadhana_practice_log','user_meditation_sessions'] loop
    if to_regclass('public.'||relation) is null then rows:=jsonb_build_object('unavailable',true);
    else
      execute format('select coalesce(jsonb_agg(jsonb_build_object(
        ''id'',to_jsonb(t)->''id'',''user_id'',to_jsonb(t)->''user_id'',
        ''firebase_uid'',to_jsonb(t)->''firebase_uid'',''current_xp'',to_jsonb(t)->''current_xp'',
        ''total_xp'',to_jsonb(t)->''total_xp'',''xp_awarded'',to_jsonb(t)->''xp_awarded'',
        ''highest_level'',to_jsonb(t)->''highest_level'',''level_number'',to_jsonb(t)->''level_number'',
        ''meditation_session_id'',to_jsonb(t)->''meditation_session_id'',
        ''logged_at'',to_jsonb(t)->''logged_at'',''updated_at'',to_jsonb(t)->''updated_at'',
        ''completed_at'',to_jsonb(t)->''completed_at'',''status'',to_jsonb(t)->''status'',
        ''sadhana_synced'',to_jsonb(t)->''sadhana_synced''
      ) order by to_jsonb(t)->>''id''),''[]''::jsonb) from public.%I t
      where to_jsonb(t)->>''firebase_uid''=$1 or to_jsonb(t)->>''user_id''=$2',relation) into rows using uid,p_customer::text;
    end if;
    result:=result||jsonb_build_object(relation,rows);
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'status',s.status,'completed_at',s.completed_at,
    'target_count',s.target_count,'current_count',s.current_count) order by s.id),'[]') into rows
    from public.chant_sessions s join public.chant_identities i on i.id=s.user_id where i.firebase_uid=uid;
  return result||jsonb_build_object('chant_sessions',rows,'unmappedAchievements','Independent identity review required',
    'proposedOpeningBalance',null,'approvedEvidenceAvailable',false,
    'diagnostics',jsonb_build_object(
      'identityConflicts',(select coalesce(jsonb_agg(jsonb_build_object('source',r.key,'id',x->'id','reason','Firebase mapping missing or different')),'[]')
        from jsonb_each(result) r cross join lateral jsonb_array_elements(case when jsonb_typeof(r.value)='array' then r.value else '[]'::jsonb end) x
        where r.key in ('sadhana_progress','sadhana_practice_log','user_meditation_sessions') and x->>'firebase_uid' is distinct from uid),
      'duplicateMeditationReferences',(select coalesce(jsonb_agg(to_jsonb(d)),'[]') from (
        select x->>'meditation_session_id' source_id,count(*) records from jsonb_array_elements(case when jsonb_typeof(result->'sadhana_practice_log')='array' then result->'sadhana_practice_log' else '[]'::jsonb end) x
        where x->>'meditation_session_id' is not null group by 1 having count(*)>1) d),
      'timestampVerification','All legacy timestamps are unverified until independent provenance approval; presence alone is insufficient',
      'balanceDecision','No approved deduplicated evidence set exists; no opening balance is inferred'));
end $$;
create or replace function public.review_sadhana_xp_history(p_customer uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
begin perform sadhana_xp.admin_actor(true,false); return sadhana_xp.reconciliation_report(p_customer); end $$;

-- Serialize historical adjudication with every legacy writer, including service jobs.
create function sadhana_xp.lock_legacy_history() returns void language plpgsql set search_path=pg_catalog as $$
declare relation text;
begin
  foreach relation in array array['sadhana_progress','sadhana_practice_log','user_meditation_sessions','chant_identities','chant_sessions'] loop
    if to_regclass('public.'||relation) is not null then execute format('lock table public.%I in share mode',relation); end if;
  end loop;
end $$;
revoke all on function sadhana_xp.lock_legacy_history() from public,anon,authenticated,service_role;

create or replace function public.admin_read_sadhana_xp_configuration()
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
declare a uuid; is_super boolean;
begin
  a:=sadhana_xp.admin_actor();
  select role='super_admin' into is_super from public.admin_users where id=a;
  return jsonb_build_object('control',(select to_jsonb(c) from sadhana_xp.control c where id=1),
    'versions',(select coalesce(jsonb_agg(to_jsonb(c) order by version desc),'[]') from sadhana_xp.configurations c),
    'audit',case when is_super then (select coalesce(jsonb_agg(to_jsonb(audit_row) order by created_at desc,id),'[]') from sadhana_xp.admin_audit audit_row) else '[]'::jsonb end);
end $$;

create function public.validate_sadhana_xp_configuration(p_document jsonb)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
begin
  perform sadhana_xp.admin_actor(true,false);
  begin
    perform sadhana_xp.validate_config(p_document);
    return jsonb_build_object('valid',true,'historicalEventsChanged',0,'activation','blocked pending trusted source review');
  exception when others then return jsonb_build_object('valid',false,'reason',sqlerrm); end;
end $$;

create function public.admin_sadhana_xp_customers(p_search text default '',p_page integer default 1,p_level integer default null)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
begin
  perform sadhana_xp.admin_actor();
  if p_page is null or p_page not between 1 and 10000 or p_search is null or length(p_search)>128
    or (p_level is not null and p_level not between 1 and 10) then raise exception 'Invalid filters'; end if;
  return (with filtered as (
    select u.id customer_id,u.firebase_uid,to_jsonb(u)->>'full_name' display_name,a.balance verified_xp,
      a.highest_level,a.timezone,a.history_start,
      case when a.customer_id is null then 'unreconciled' else 'approved' end reconciliation_status,
      (select max(recorded_at) from sadhana_xp.completions where customer_id=u.id) last_activity,
      (select count(*) from sadhana_xp.unlocks where customer_id=u.id) achievement_count
    from public.users u left join sadhana_xp.accounts a on a.customer_id=u.id
    where (p_search='' or u.id::text=p_search or u.firebase_uid=p_search or position(lower(p_search) in lower(coalesce(to_jsonb(u)->>'full_name','')))>0)
      and (p_level is null or a.highest_level=p_level)
  ) select jsonb_build_object('total',(select count(*) from filtered),'rows',
    (select coalesce(jsonb_agg(to_jsonb(q) order by q.customer_id),'[]') from (select * from filtered order by customer_id limit 25 offset (p_page-1)*25) q)));
end $$;

create function public.admin_sadhana_xp_ledger(p_from date,p_through date,p_category text default null,p_customer uuid default null,p_page integer default 1)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
begin
  perform sadhana_xp.admin_actor();
  if p_from is null or p_through is null or p_from>p_through or p_through-p_from>366 or p_page is null or p_page not between 1 and 10000
    or (p_category is not null and p_category not in ('meditation','japa','mantra','gratitude','scripture_reading')) then raise exception 'Invalid ledger filters'; end if;
  return (with filtered as (
    select l.*,e.source_kind,e.source_id,c.version configuration_version,
      (select min(idempotency_key::text) from sadhana_xp.requests where ledger_id=l.id) idempotency_key,
      case when l.kind='award' then 'verified' else 'admin approved' end verification_status
    from sadhana_xp.ledger l left join sadhana_xp.evidence e on e.id=l.evidence_id left join sadhana_xp.configurations c on c.id=l.configuration_id
    where l.local_date between p_from and p_through and (p_category is null or l.category=p_category) and (p_customer is null or l.customer_id=p_customer)
  ) select jsonb_build_object('total',(select count(*) from filtered),'rows',
    (select coalesce(jsonb_agg(to_jsonb(q) order by created_at desc,id),'[]') from (select * from filtered order by created_at desc,id limit 25 offset (p_page-1)*25) q)));
end $$;

create function public.admin_sadhana_xp_overview(p_from date,p_through date,p_category text default null)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
declare result jsonb;
begin
  result:=public.admin_sadhana_xp_analytics(p_from,p_through,p_category,null);
  return result||jsonb_build_object(
    'registeredCustomers',(select count(*) from public.users),
    'verifiedPractitioners',(select count(distinct customer_id) from sadhana_xp.completions),
    'verifiedLifetimeIssued',(select coalesce(sum(xp_amount),0) from sadhana_xp.ledger where kind='award'),
    'approvedOpeningXp',(select coalesce(sum(xp_amount),0) from sadhana_xp.ledger where kind='opening'),
    'adjustmentXp',(select coalesce(sum(xp_amount),0) from sadhana_xp.ledger where kind='adjustment'),
    'averageXpPerActiveCustomer',(select coalesce(sum(xp_amount)::numeric/nullif((select count(distinct customer_id) from sadhana_xp.completions where local_date between p_from and p_through and (p_category is null or category=p_category)),0),0) from sadhana_xp.ledger where kind='award' and local_date between p_from and p_through and (p_category is null or category=p_category)),
    'activityCoverage',(select jsonb_agg(jsonb_build_object('category',cat,
      'verifiedCompletions',(select count(*) from sadhana_xp.completions where category=cat and local_date between p_from and p_through),
      'verifiedXp',(select coalesce(sum(xp_amount),0) from sadhana_xp.ledger where kind='award' and category=cat and local_date between p_from and p_through),
      'averageAwardXp',(select avg(xp_amount) from sadhana_xp.ledger where kind='award' and category=cat and local_date between p_from and p_through),
      'sourceVersions',(select coalesce(jsonb_agg(to_jsonb(q)),'[]') from (select distinct e.source_kind,e.verifier_version,l.configuration_id from sadhana_xp.evidence e join sadhana_xp.ledger l on l.evidence_id=e.id where l.category=cat and l.local_date between p_from and p_through) q),
      'duplicateRequestAliases',(select count(*) from sadhana_xp.requests r join sadhana_xp.ledger l on l.id=r.ledger_id where l.category=cat and l.local_date between p_from and p_through)-(select count(*) from sadhana_xp.ledger l where l.kind='award' and l.category=cat and l.local_date between p_from and p_through),
      'processingStatus','disabled pending trusted source approval') order by cat)
      from unnest(array['meditation','japa','mantra','gratitude','scripture_reading']) cat where p_category is null or cat=p_category),
    'xpPeriods',(select jsonb_build_object(
      'today',coalesce(sum(l.xp_amount) filter(where l.local_date=(now() at time zone a.timezone)::date),0),
      'week',coalesce(sum(l.xp_amount) filter(where l.local_date between date_trunc('week',now() at time zone a.timezone)::date and (now() at time zone a.timezone)::date),0),
      'month',coalesce(sum(l.xp_amount) filter(where l.local_date between date_trunc('month',now() at time zone a.timezone)::date and (now() at time zone a.timezone)::date),0)
    ) from sadhana_xp.ledger l join sadhana_xp.accounts a using(customer_id) where l.kind='award' and (p_category is null or l.category=p_category)),
    'completedDailySadhana',(select count(*) from sadhana_xp.daily where complete and local_date between p_from and p_through),
    'currentLevelDistribution',(select coalesce(jsonb_agg(to_jsonb(q)),'[]') from (
      select sadhana_xp.progress(a.customer_id,coalesce((select document from sadhana_xp.configurations where status='published' and effective_at<=now() order by effective_at desc limit 1),'{"averageWindowDays":30,"levels":[]}'::jsonb),(now() at time zone a.timezone)::date)->'currentLevel' level,count(*) customers from sadhana_xp.accounts a group by 1) q),
    'activeStreakDistribution',(select coalesce(jsonb_agg(to_jsonb(q)),'[]') from (
      select s->>'category' category,s->'currentStreak' days,count(*) customers from sadhana_xp.accounts a cross join lateral jsonb_array_elements(sadhana_xp.streaks(a.customer_id,p_from,p_through)) s where p_category is null or s->>'category'=p_category group by 1,2) q),
    'periods',(select jsonb_build_object(
      'activeToday',count(distinct c.customer_id) filter(where c.local_date=(now() at time zone a.timezone)::date),
      'activeWeek',count(distinct c.customer_id) filter(where c.local_date between date_trunc('week',now() at time zone a.timezone)::date and (now() at time zone a.timezone)::date),
      'activeMonth',count(distinct c.customer_id) filter(where c.local_date between date_trunc('month',now() at time zone a.timezone)::date and (now() at time zone a.timezone)::date)
    ) from sadhana_xp.completions c join sadhana_xp.accounts a using(customer_id) where p_category is null or c.category=p_category));
end $$;

create or replace function public.approve_sadhana_xp_reconciliation(p_customer uuid,p_expected_report jsonb,p_opening_xp bigint,p_highest_level integer,p_reference text)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare a uuid; r jsonb; v uuid; historical_level integer;
begin
  a:=sadhana_xp.admin_actor(true,true); perform sadhana_xp.lock_legacy_history();
  perform 1 from public.users where id=p_customer for update;
  if exists(select 1 from sadhana_xp.accounts where customer_id=p_customer) then raise exception 'Already initialized'; end if;
  r:=sadhana_xp.reconciliation_report(p_customer);
  if r is distinct from p_expected_report then raise exception 'Legacy history changed: review again'; end if;
  select max(greatest(coalesce((x->>'highest_level')::integer,1),coalesce((x->>'level_number')::integer,1))) into historical_level
    from jsonb_array_elements(case when jsonb_typeof(r->'sadhana_progress')='array' then r->'sadhana_progress' else '[]'::jsonb end) x;
  if p_highest_level<coalesce(historical_level,1) then raise exception 'Previously earned level must be preserved'; end if;
  -- Approval is an explicit human adjudication, never an inferred historical sum.
  insert into sadhana_xp.reconciliations(customer_id,report,opening_xp,highest_level,reference,approved_by)
    values(p_customer,r,p_opening_xp,p_highest_level,p_reference,a) returning id into v;
  insert into sadhana_xp.admin_audit(admin_id,action,detail) values(a,'reconciliation_approved',jsonb_build_object('reviewId',v,'customerId',p_customer,'reference',p_reference));
  return v;
end $$;
create or replace function public.initialize_sadhana_xp_customer(p_firebase_uid text,p_timezone text,p_opening_xp bigint,p_highest_level integer,p_reconciliation_reference text)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare c uuid; approved sadhana_xp.reconciliations%rowtype;
begin
  perform sadhana_xp.lock_legacy_history();
  select id into c from public.users where firebase_uid=p_firebase_uid;
  if c is null then raise exception 'Verified customer not found'; end if;
  if not exists(select 1 from pg_timezone_names where name=p_timezone) or p_opening_xp is null or p_opening_xp not between 0 and 9007199254740991 or p_highest_level is null or p_highest_level not between 1 and 10 then raise exception 'Invalid reconciliation'; end if;
  select * into approved from sadhana_xp.reconciliations where customer_id=c and id::text=p_reconciliation_reference;
  if approved.id is null or approved.opening_xp<>p_opening_xp or approved.highest_level<>p_highest_level then raise exception 'Explicit approved reconciliation required'; end if;
  if approved.report is distinct from sadhana_xp.reconciliation_report(c) then raise exception 'Legacy history changed after approval'; end if;
  -- Fail on repeat initialization; opening balances can never be overwritten.
  insert into sadhana_xp.accounts(customer_id,timezone,history_start,reconciliation_reference,balance,highest_level)
    values(c,p_timezone,(now() at time zone p_timezone)::date,p_reconciliation_reference,p_opening_xp,p_highest_level);
  insert into sadhana_xp.ledger(customer_id,kind,xp_amount,timezone,local_date,reference)
    values(c,'opening',p_opening_xp,p_timezone,(now() at time zone p_timezone)::date,p_reconciliation_reference);
  return c;
end $$;
-- Read-only streak projection uses verified daily records, never legacy snapshots.
create function sadhana_xp.streaks(p_customer uuid,p_from date,p_through date)
returns jsonb language sql stable set search_path=pg_catalog as $$
  with categories(category) as (values ('daily_sadhana'),('meditation'),('japa'),('mantra'),('gratitude'),('scripture_reading')),
  days as (
    select c.category,d.local_date,d.local_date-(row_number() over(partition by c.category order by d.local_date))::integer island
    from sadhana_xp.daily d cross join categories c where d.customer_id=p_customer
      and case when c.category='daily_sadhana' then d.complete else (to_jsonb(d)->>c.category)::boolean end
  ), runs as (select category,min(local_date) first_day,max(local_date) last_day,count(*) days from days group by category,island),
  today as (select timezone,history_start,(now() at time zone timezone)::date as local_today from sadhana_xp.accounts where customer_id=p_customer)
  select coalesce(jsonb_agg(jsonb_build_object('category',c.category,'timezone',t.timezone,
    'currentStreak',coalesce((select days from runs r where r.category=c.category and r.last_day between t.local_today-1 and t.local_today order by last_day desc limit 1),0),
    'longestStreak',coalesce((select max(days) from runs r where r.category=c.category),0),
    'lastSuccessfulDate',(select max(last_day) from runs r where r.category=c.category),
    'missedDaysInRange',(select count(*) from generate_series(greatest(p_from,t.history_start)::timestamp,least(p_through,t.local_today-1)::timestamp,interval '1 day') d where not exists(select 1 from days x where x.category=c.category and x.local_date=d::date)),
    'history',(select coalesce(jsonb_agg(to_jsonb(r) order by r.last_day desc),'[]') from runs r where r.category=c.category and r.last_day>=p_from and r.first_day<=p_through)
  ) order by c.category),'[]') from categories c cross join today t
$$;
revoke all on function sadhana_xp.streaks(uuid,date,date) from public,anon,authenticated,service_role;

create table sadhana_xp.level_history (
  id uuid primary key default gen_random_uuid(), customer_id uuid not null references public.users(id),
  previous_level integer, achieved_level integer not null check(achieved_level between 1 and 10),
  recorded_at timestamptz not null default now(),
  check(previous_level is null or achieved_level>previous_level)
);
alter table sadhana_xp.level_history enable row level security;
revoke all on sadhana_xp.level_history from public,anon,authenticated,service_role;
create trigger xp_level_history_immutable before update or delete on sadhana_xp.level_history for each row execute function sadhana_xp.immutable();
create index xp_level_history_customer on sadhana_xp.level_history(customer_id,recorded_at desc);
create function sadhana_xp.capture_level() returns trigger language plpgsql set search_path=pg_catalog as $$
begin
  if tg_op='INSERT' then insert into sadhana_xp.level_history(customer_id,achieved_level) values(new.customer_id,new.highest_level);
  elsif new.highest_level>old.highest_level then insert into sadhana_xp.level_history(customer_id,previous_level,achieved_level) values(new.customer_id,old.highest_level,new.highest_level); end if;
  return new;
end $$;
create trigger xp_capture_level after insert or update on sadhana_xp.accounts for each row execute function sadhana_xp.capture_level();
revoke all on function sadhana_xp.capture_level() from public,anon,authenticated,service_role;

create function public.admin_sadhana_xp_detail(p_firebase_uid text,p_from date,p_through date,p_category text default null,p_page integer default 1)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
declare actor uuid; customer uuid; result jsonb; super_admin boolean;
begin
  actor:=sadhana_xp.admin_actor();
  select role='super_admin' into super_admin from public.admin_users where id=actor;
  select id into strict customer from public.users where firebase_uid=p_firebase_uid;
  result:=sadhana_xp.customer_report(customer,p_from,p_through,p_category,p_page);
  return result||jsonb_build_object('customerId',customer,'firebaseUid',p_firebase_uid,
    'streaks',sadhana_xp.streaks(customer,p_from,p_through),
    'levelHistory',(select coalesce(jsonb_agg(to_jsonb(h) order by h.recorded_at desc),'[]') from sadhana_xp.level_history h where h.customer_id=customer),
    'reconciliations',(select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'approved_by',r.approved_by,'cutoff',r.cutoff,'opening_xp',r.opening_xp,'highest_level',r.highest_level) order by cutoff desc),'[]') from sadhana_xp.reconciliations r where customer_id=customer),
    'adjustments',(select coalesce(jsonb_agg(to_jsonb(q) order by created_at desc,id),'[]') from (select * from sadhana_xp.ledger where customer_id=customer and kind='adjustment' order by created_at desc,id limit 25 offset (p_page-1)*25) q),
    'audit',case when super_admin then (select coalesce(jsonb_agg(to_jsonb(q) order by created_at desc,id),'[]') from (
      select * from sadhana_xp.admin_audit where detail->>'customerId'=customer::text or detail->>'transactionId' in (select id::text from sadhana_xp.ledger where customer_id=customer) order by created_at desc,id limit 25 offset (p_page-1)*25) q) else '[]'::jsonb end);
end $$;
revoke all on function public.admin_sadhana_xp_detail(text,date,date,text,integer) from public,anon,authenticated,service_role;
grant execute on function public.admin_sadhana_xp_detail(text,date,date,text,integer) to authenticated;

-- Capture balances for future events; do not rewrite existing ledger rows.
create function sadhana_xp.capture_balances() returns trigger language plpgsql set search_path=pg_catalog as $$
begin
  if new.kind='opening' then new.balance_before:=0;
  else select balance into strict new.balance_before from sadhana_xp.accounts where customer_id=new.customer_id for update; end if;
  new.balance_after:=new.balance_before+new.xp_amount;
  return new;
end $$;
create trigger xp_capture_balances before insert on sadhana_xp.ledger for each row execute function sadhana_xp.capture_balances();
revoke all on function sadhana_xp.capture_balances() from public,anon,authenticated,service_role;

create table sadhana_xp.eligibility_previews (
  id uuid primary key default gen_random_uuid(), customer_id uuid not null references public.users(id),
  admin_id uuid not null references public.admin_users(id), document jsonb not null,
  result jsonb not null, created_at timestamptz not null default now()
);
alter table sadhana_xp.eligibility_previews enable row level security;
revoke all on sadhana_xp.eligibility_previews from public,anon,authenticated,service_role;
create trigger xp_preview_immutable before update or delete on sadhana_xp.eligibility_previews for each row execute function sadhana_xp.immutable();
create index xp_preview_customer on sadhana_xp.eligibility_previews(customer_id,created_at desc);

create function public.preview_sadhana_xp_eligibility(p_document jsonb,p_customer uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid; projection jsonb; results jsonb; tz text;
begin
  actor:=sadhana_xp.admin_actor(true,false);
  perform sadhana_xp.validate_config(p_document);
  select timezone into tz from sadhana_xp.accounts where customer_id=p_customer;
  if tz is null then raise exception 'Customer must have approved reconciled history before eligibility preview'; end if;
  projection:=sadhana_xp.progress(p_customer,p_document,(now() at time zone tz)::date);
  select coalesce(jsonb_agg(jsonb_build_object('code',a->>'code','name',a->>'name',
    'eligible',(a->>'active')::boolean and (a->>'requiredLevel')::integer<=(projection->>'currentLevel')::integer
      and (a->>'requiredXp')::bigint<=(projection->>'lifetimeXp')::bigint
      and (a->>'consistencyDays')::integer<=(projection->>'consistencyDays')::integer
      and (a->>'averagePercent')::numeric<=(projection->>'averageCompletionPercent')::numeric,
    'criteria',a)),'[]') into results from jsonb_array_elements(p_document->'achievements') a;
  results:=jsonb_build_object('customerId',p_customer,'progress',projection,'achievements',results,'awardsGranted',0,'historicalEventsChanged',0);
  insert into sadhana_xp.eligibility_previews(customer_id,admin_id,document,result) values(p_customer,actor,p_document,results);
  insert into sadhana_xp.admin_audit(admin_id,action,detail) values(actor,'eligibility_preview',jsonb_build_object('customerId',p_customer));
  return results;
end $$;
create function public.admin_sadhana_xp_achievements(p_code text default '',p_page integer default 1)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
begin
  perform sadhana_xp.admin_actor();
  if p_code is null or length(p_code)>100 or p_page is null or p_page not between 1 and 10000 then raise exception 'Invalid achievement filters'; end if;
  return jsonb_build_object('total',(select count(*) from sadhana_xp.unlocks where p_code='' or code=p_code),
    'rows',(select coalesce(jsonb_agg(to_jsonb(q) order by created_at desc,id),'[]') from (select * from sadhana_xp.unlocks where p_code='' or code=p_code order by created_at desc,id limit 25 offset (p_page-1)*25) q),
    'eligibilityChecks',(select coalesce(jsonb_agg(to_jsonb(q) order by created_at desc,id),'[]') from (select id,customer_id,created_at,result from sadhana_xp.eligibility_previews where p_code='' or exists(select 1 from jsonb_array_elements(result->'achievements') a where a->>'code'=p_code) order by created_at desc,id limit 25 offset (p_page-1)*25) q));
end $$;
revoke all on function public.preview_sadhana_xp_eligibility(jsonb,uuid),public.admin_sadhana_xp_achievements(text,integer) from public,anon,authenticated,service_role;
grant execute on function public.preview_sadhana_xp_eligibility(jsonb,uuid),public.admin_sadhana_xp_achievements(text,integer) to authenticated;

revoke all on function public.validate_sadhana_xp_configuration(jsonb),public.admin_sadhana_xp_customers(text,integer,integer),public.admin_sadhana_xp_ledger(date,date,text,uuid,integer),public.admin_sadhana_xp_overview(date,date,text) from public,anon,authenticated,service_role;
grant execute on function public.validate_sadhana_xp_configuration(jsonb),public.admin_sadhana_xp_customers(text,integer,integer),public.admin_sadhana_xp_ledger(date,date,text,uuid,integer),public.admin_sadhana_xp_overview(date,date,text) to authenticated;
commit;

