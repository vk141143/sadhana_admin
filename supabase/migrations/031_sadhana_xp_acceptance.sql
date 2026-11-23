-- Review/staging only. 030 remains a separately gated customer-consumer proposal.
begin;

-- Requirements are explicit arrays. Missing arrays mean unconfigured, not zero.
create function sadhana_xp.meets_activity_requirements(c uuid,rule jsonb,day date)
returns boolean language plpgsql stable set search_path=pg_catalog as $$
declare req jsonb; n bigint; cursor_day date; streak integer;
begin
  if jsonb_typeof(rule->'activityRequirements') is distinct from 'array' or jsonb_typeof(rule->'streakRequirements') is distinct from 'array' then return false; end if;
  for req in select value from jsonb_array_elements(rule->'activityRequirements') loop
    if req->>'category' is null or req->>'windowDays' is null or req->>'count' is null then return false; end if;
    select count(*) into n from sadhana_xp.completions where customer_id=c and category=req->>'category'
      and local_date between day-(req->>'windowDays')::integer+1 and day;
    if n<(req->>'count')::integer then return false; end if;
  end loop;
  for req in select value from jsonb_array_elements(rule->'streakRequirements') loop
    streak:=0; cursor_day:=day;
    if not exists(select 1 from sadhana_xp.daily d where customer_id=c and local_date=cursor_day and
      case when req->>'category'='daily_sadhana' then complete else coalesce((to_jsonb(d)->>(req->>'category'))::boolean,false) end) then cursor_day:=day-1; end if;
    while exists(select 1 from sadhana_xp.daily d where customer_id=c and local_date=cursor_day and
      case when req->>'category'='daily_sadhana' then complete else coalesce((to_jsonb(d)->>(req->>'category'))::boolean,false) end) loop
      streak:=streak+1; cursor_day:=cursor_day-1;
    end loop;
    if req->>'days' is null or streak<(req->>'days')::integer then return false; end if;
  end loop;
  return true;
end $$;

create function sadhana_xp.validate_extended_rules(d jsonb) returns void language plpgsql set search_path=pg_catalog as $$
declare r jsonb; req jsonb;
begin
  for r in select value from jsonb_each(d->'rules') loop
    if (r->>'active')::boolean and (r->>'dailyXpCap' is null or r->>'effectiveStart' is null) then raise exception 'Active rules require approved cap and effective start'; end if;
    if r->>'dailyXpCap' is not null and ((r->>'dailyXpCap')::numeric not between 0 and 9007199254740991 or (r->>'dailyXpCap')::numeric<>trunc((r->>'dailyXpCap')::numeric)) then raise exception 'Invalid daily XP cap'; end if;
    if (r->>'effectiveStart')::timestamptz is not null and not isfinite((r->>'effectiveStart')::timestamptz) then raise exception 'Invalid effective start'; end if;
    if r->>'effectiveEnd' is not null and ((r->>'effectiveStart') is null or not isfinite((r->>'effectiveEnd')::timestamptz) or (r->>'effectiveEnd')::timestamptz<=(r->>'effectiveStart')::timestamptz) then raise exception 'Invalid effective end'; end if;
  end loop;
  for r in select value from jsonb_array_elements(d->'levels') union all select value from jsonb_array_elements(d->'achievements') loop
    if jsonb_typeof(r->'activityRequirements') is distinct from 'array' or jsonb_typeof(r->'streakRequirements') is distinct from 'array' then raise exception 'Explicit approved activity and streak requirements required (empty arrays mean none)'; end if;
    for req in select value from jsonb_array_elements(r->'activityRequirements') loop
      if coalesce(req->>'category','') not in ('meditation','japa','mantra','gratitude','scripture_reading') or req->>'windowDays' is null or (req->>'windowDays')::integer not between 1 and 366 or req->>'count' is null or (req->>'count')::numeric not between 0 and 1000000 or (req->>'count')::numeric<>trunc((req->>'count')::numeric) then raise exception 'Invalid activity requirement'; end if;
    end loop;
    for req in select value from jsonb_array_elements(r->'streakRequirements') loop
      if coalesce(req->>'category','') not in ('daily_sadhana','meditation','japa','mantra','gratitude','scripture_reading') or req->>'days' is null or (req->>'days')::numeric not between 0 and 10000 or (req->>'days')::numeric<>trunc((req->>'days')::numeric) then raise exception 'Invalid streak requirement'; end if;
    end loop;
  end loop;
end $$;
create function sadhana_xp.guard_extended_publication() returns trigger language plpgsql set search_path=pg_catalog as $$
begin if new.status='published' then perform sadhana_xp.validate_extended_rules(new.document); end if; return new; end $$;
create trigger xp_extended_publication before insert or update on sadhana_xp.configurations for each row execute function sadhana_xp.guard_extended_publication();

-- Defense in depth at the ledger boundary; concurrent awards serialize on account.
create function sadhana_xp.enforce_award_rules() returns trigger language plpgsql set search_path=pg_catalog as $$
declare event_time timestamptz; cfg sadhana_xp.configurations%rowtype; rule jsonb; spent numeric; awards bigint; completion sadhana_xp.completions%rowtype;
begin
  if new.kind<>'award' then return new; end if;
  perform 1 from sadhana_xp.accounts where customer_id=new.customer_id for update;
  select * into strict completion from sadhana_xp.completions where evidence_id=new.evidence_id and customer_id=new.customer_id;
  event_time:=completion.recorded_at;
  select * into cfg from sadhana_xp.configurations where status='published' and effective_at<=event_time and published_at<=event_time order by effective_at desc limit 1;
  if cfg.id is null or cfg.id is distinct from new.configuration_id or completion.category<>new.category or completion.local_date<>new.local_date then raise exception 'Event-time configuration or completion mismatch'; end if;
  rule:=cfg.document->'rules'->new.category;
  if (rule->>'active')::boolean is distinct from true or rule->>'dailyXpCap' is null or rule->>'maxPerDay' is null or rule->>'effectiveStart' is null then raise exception 'Rule unconfigured'; end if;
  if event_time<(rule->>'effectiveStart')::timestamptz or (rule->>'effectiveEnd' is not null and event_time>=(rule->>'effectiveEnd')::timestamptz) then raise exception 'Rule outside effective interval'; end if;
  select coalesce(sum(xp_amount),0),count(*) into spent,awards from sadhana_xp.ledger where customer_id=new.customer_id and category=new.category and kind='award' and local_date=new.local_date;
  if spent+new.xp_amount>(rule->>'dailyXpCap')::numeric or awards>=(rule->>'maxPerDay')::integer then raise exception 'Daily award limit exceeded'; end if;
  return new;
end $$;
create trigger xp_enforce_award_rules before insert on sadhana_xp.ledger for each row execute function sadhana_xp.enforce_award_rules();

-- Attested evidence is append-only and owner-ingested only. No Admin/browser RPC
-- can promote client-writable legacy rows into evidence by ticking a checkbox.
create table sadhana_xp.reconciliation_evidence (
  id uuid primary key default gen_random_uuid(), customer_id uuid not null references public.users(id),
  verified_firebase_uid text not null, source_system text not null, source_id text not null,
  overlap_keys text[] not null check(cardinality(overlap_keys)>0), event_at timestamptz not null,
  xp bigint not null check(xp between 0 and 9007199254740991),
  identity_verified boolean not null, timestamp_verified boolean not null, server_owned boolean not null,
  previously_rewarded boolean not null, provenance_reference text not null check(length(btrim(provenance_reference))>=20),
  created_at timestamptz not null default now(), unique(source_system,source_id)
);
alter table sadhana_xp.reconciliation_evidence enable row level security;
revoke all on sadhana_xp.reconciliation_evidence from public,anon,authenticated,service_role;
create trigger xp_reconciliation_evidence_immutable before update or delete on sadhana_xp.reconciliation_evidence for each row execute function sadhana_xp.immutable();
create index xp_reconciliation_evidence_customer on sadhana_xp.reconciliation_evidence(customer_id);
alter function sadhana_xp.lock_legacy_history() rename to lock_legacy_history_before_031;
create function sadhana_xp.lock_legacy_history() returns void language plpgsql set search_path=pg_catalog as $$
begin
  perform sadhana_xp.lock_legacy_history_before_031();
  lock table sadhana_xp.reconciliation_evidence in share mode;
end $$;

create function sadhana_xp.reconciliation_calculation(c uuid) returns jsonb language sql stable set search_path=pg_catalog as $$
  with candidates as (
    select e.*,case
      when not identity_verified or verified_firebase_uid is distinct from (select firebase_uid from public.users where id=c) then 'identity_unverified'
      when not server_owned then 'client_writable'
      when not timestamp_verified or not isfinite(event_at) or event_at>now() then 'timestamp_uncertain'
      when previously_rewarded then 'previously_rewarded'
      when exists(select 1 from sadhana_xp.reconciliation_evidence x where x.customer_id=c and x.id<>e.id and x.overlap_keys && e.overlap_keys) then 'overlapping_evidence'
      else 'included' end disposition
    from sadhana_xp.reconciliation_evidence e where customer_id=c
  ) select jsonb_build_object('evidence',(select coalesce(jsonb_agg(to_jsonb(x) order by id),'[]') from candidates x),
    'sufficient',count(*)>0 and count(*) filter(where disposition<>'included')=0,
    'proposedOpeningBalance',case when count(*)>0 and count(*) filter(where disposition<>'included')=0 then sum(xp) else null end,
    'legacyPolicy','Raw legacy rows excluded: no independent identity/time/source/overlap attestation') from candidates
$$;

-- Existing history report stays intact; add independently verified calculation.
alter function sadhana_xp.reconciliation_report(uuid) rename to reconciliation_report_before_031;
create function sadhana_xp.reconciliation_report(p_customer uuid) returns jsonb language sql stable security definer set search_path=pg_catalog as $$
  select sadhana_xp.reconciliation_report_before_031(p_customer)||sadhana_xp.reconciliation_calculation(p_customer)
$$;
create function sadhana_xp.enforce_reconciliation_calculation() returns trigger language plpgsql set search_path=pg_catalog as $$
declare calculation jsonb;
begin
  lock table sadhana_xp.reconciliation_evidence in share mode;
  perform 1 from public.users where id=new.customer_id for update;
  if exists(select 1 from sadhana_xp.reconciliations where customer_id=new.customer_id) then raise exception 'Customer reconciliation already approved'; end if;
  calculation:=sadhana_xp.reconciliation_calculation(new.customer_id);
  if (calculation->>'sufficient')::boolean is distinct from true or (calculation->>'proposedOpeningBalance')::numeric is distinct from new.opening_xp::numeric then raise exception 'Sufficient independently attested evidence required'; end if;
  if new.report is distinct from sadhana_xp.reconciliation_report(new.customer_id) then raise exception 'Stale reconciliation evidence'; end if;
  return new;
end $$;
create trigger xp_enforce_reconciliation before insert on sadhana_xp.reconciliations for each row execute function sadhana_xp.enforce_reconciliation_calculation();

-- Private helper grants are revoked again after replacement functions below.

-- REPLACEMENTS GENERATED from preserved 026/029; review as ordinary migration SQL.
create or replace function sadhana_xp.progress(p_customer uuid,p_config jsonb,p_today date)
returns jsonb language plpgsql stable set search_path=pg_catalog as $$
declare a sadhana_xp.accounts%rowtype; cursor_day date; streak integer:=0; avg_percent numeric; level_no integer; end_day date;
begin
  select * into strict a from sadhana_xp.accounts where customer_id=p_customer;
  if exists(select 1 from sadhana_xp.daily where customer_id=p_customer and local_date=p_today and complete) then end_day:=p_today; else end_day:=p_today-1; end if;
  cursor_day:=end_day;
  while exists(select 1 from sadhana_xp.daily where customer_id=p_customer and local_date=cursor_day and complete) loop streak:=streak+1; cursor_day:=cursor_day-1; end loop;
  select coalesce(avg(coalesce(d.completion,0)),0) into avg_percent
    from generate_series(0,(p_config->>'averageWindowDays')::integer-1) n
    left join sadhana_xp.daily d on d.customer_id=p_customer and d.local_date=end_day-n
    where end_day-n>=a.history_start;
  select greatest(a.highest_level,coalesce(max((l->>'level')::integer),1)) into level_no
    from jsonb_array_elements(p_config->'levels') l where (l->>'requiredXp')::bigint<=a.balance
      and (l->>'consistencyDays')::integer<=streak and (l->>'averagePercent')::numeric<=avg_percent and sadhana_xp.meets_activity_requirements(p_customer,l,p_today);
  return jsonb_build_object('lifetimeXp',a.balance,'currentLevel',level_no,'consistencyDays',streak,'averageCompletionPercent',avg_percent,
    'historyStartDate',a.history_start,'timezone',a.timezone,'levels',p_config->'levels');
end $$;
create or replace function public.award_sadhana_xp(p_firebase_uid text,p_evidence_id uuid,p_idempotency_key uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare c uuid; a sadhana_xp.accounts%rowtype; e sadhana_xp.evidence%rowtype; cfg sadhana_xp.configurations%rowtype;
  old_request sadhana_xp.requests%rowtype; old_event uuid; r jsonb; result jsonb; projection jsonb; xp bigint; event_id uuid;
  today date; used integer; unit jsonb; verses uuid[]:='{}'; ids uuid[]; v uuid; ch uuid; expected integer;
  item jsonb; failure_code text; error_code text;
begin
  select id into c from public.users where firebase_uid=p_firebase_uid;
  if c is null or p_evidence_id is null or p_idempotency_key is null then raise exception 'Verified identity and request required' using errcode='22023'; end if;
  select * into a from sadhana_xp.accounts where customer_id=c for update;
  if a.customer_id is null then raise exception 'Historical reconciliation required'; end if;
  -- Same customer lock serializes aliases, category caps, content claims and balances.
  select * into old_request from sadhana_xp.requests where customer_id=c and idempotency_key=p_idempotency_key;
  if old_request.customer_id is not null then
    if old_request.evidence_id<>p_evidence_id then error_code:='IDEMPOTENCY_CONFLICT';
    else return old_request.response || '{"replayed":true}'::jsonb; end if;
  end if;
  if error_code is null then
    select * into e from sadhana_xp.evidence where id=p_evidence_id and customer_id=c;
    if e.id is null then error_code:='SOURCE_NOT_FOUND';
    elsif not exists(select 1 from sadhana_xp.completions where evidence_id=e.id and customer_id=c) then error_code:='COMPLETION_REQUIRED'; end if;
  end if;
  if error_code is null then
    select id into old_event from sadhana_xp.ledger where evidence_id=e.id;
    if old_event is not null then
      select response into result from sadhana_xp.requests where ledger_id=old_event limit 1;
      insert into sadhana_xp.requests values(c,p_idempotency_key,e.id,old_event,result,now());
      return result || '{"replayed":true}'::jsonb;
    end if;
    select * into cfg from sadhana_xp.configurations where status='published' and effective_at<=(select recorded_at from sadhana_xp.completions where evidence_id=e.id) and published_at<=(select recorded_at from sadhana_xp.completions where evidence_id=e.id) order by effective_at desc limit 1;
    if not (select awards_enabled from sadhana_xp.control where id=1) then error_code:='AWARDS_DISABLED';
    elsif cfg.id is null then error_code:='CONFIGURATION_UNAVAILABLE';
    else
      r:=cfg.document->'rules'->e.category;
      if not (r->>'active')::boolean then error_code:='RULE_INACTIVE';
      elsif r->>'verifierVersion' is distinct from e.verifier_version then error_code:='SOURCE_VERIFIER_UNAPPROVED';
      elsif e.measured/e.target<(r->>'minimumRatio')::numeric then error_code:='NOT_ELIGIBLE'; end if;
    end if;
  end if;
  if error_code is not null then
    insert into sadhana_xp.attempts(customer_id,idempotency_key,source_id,status,code) values(c,p_idempotency_key,p_evidence_id,'rejected',error_code);
    return jsonb_build_object('status','rejected','code',error_code);
  end if;
  select local_date into today from sadhana_xp.completions where evidence_id=e.id;
  -- Inner exception block rolls back all attempted writes but retains a safe audit
  -- row outside that subtransaction. Network/outer transaction aborts require backend logs.
  begin
    if e.category='scripture_reading' then
      for unit in select value from jsonb_array_elements(e.reading_units) loop
        if unit->>'kind' is distinct from r->>'readingUnit' then raise exception 'READING_UNIT_UNAPPROVED' using errcode='P0001'; end if;
        ch:=(unit->>'chapterId')::uuid;
        if unit->>'kind'='verse' then
          select array_agg(s.id) into ids from public.slokas s join public.chapters h on h.id=s.chapter_id join public.scriptures b on b.id=h.scripture_id
            where s.id=(unit->>'verseId')::uuid and h.id=ch and s.status='Published' and h.status='Published' and b.status='Published';
        else
          select array_agg(s.id) into ids from public.slokas s join public.chapters h on h.id=s.chapter_id join public.scriptures b on b.id=h.scripture_id
            where h.id=ch and s.status='Published' and h.status='Published' and b.status='Published';
          select sloka_count into expected from public.chapters where id=ch;
          if cardinality(ids) is distinct from expected then raise exception 'READING_SCOPE_INCOMPLETE'; end if;
        end if;
        if coalesce(cardinality(ids),0)=0 then raise exception 'READING_SCOPE_INVALID'; end if;
        verses:=verses||ids;
      end loop;
      if cardinality(verses)<>(select count(distinct x) from unnest(verses) x)
        or exists(select 1 from sadhana_xp.reading_claims where customer_id=c and sloka_id=any(verses)) then raise exception 'READING_ALREADY_RECORDED'; end if;
    end if;
    projection:=sadhana_xp.progress(c,cfg.document,today);
    select count(*) into used from sadhana_xp.ledger where customer_id=c and kind='award' and category=e.category and local_date=today and xp_amount>0;
    xp:=case when used>=(r->>'maxPerDay')::integer or (r->>'amount')::integer=0 then 0
      else greatest((cfg.document->>'minimumXp')::integer,round((r->>'amount')::numeric * (cfg.document->'levels'->((projection->>'currentLevel')::integer-1)->>'multiplier')::numeric)::bigint) end;
    insert into sadhana_xp.ledger(customer_id,kind,category,evidence_id,configuration_id,xp_amount,timezone,local_date)
      values(c,'award',e.category,e.id,cfg.id,xp,a.timezone,today) returning id into event_id;
    if e.category='scripture_reading' then
      insert into sadhana_xp.reading_claims(customer_id,sloka_id,scripture_id,chapter_id,ledger_id)
        select c,s.id,h.scripture_id,h.id,event_id from public.slokas s join public.chapters h on h.id=s.chapter_id where s.id=any(verses);
    end if;
    update sadhana_xp.accounts set balance=balance+xp where customer_id=c;
    projection:=sadhana_xp.progress(c,cfg.document,today);
    update sadhana_xp.accounts set highest_level=(projection->>'currentLevel')::integer where customer_id=c;
    for item in select value from jsonb_array_elements(cfg.document->'achievements') loop
      if (item->>'active')::boolean and (item->>'requiredLevel')::integer<=(projection->>'currentLevel')::integer
        and (item->>'requiredXp')::bigint<=(projection->>'lifetimeXp')::bigint
        and (item->>'consistencyDays')::integer<=(projection->>'consistencyDays')::integer
        and (item->>'averagePercent')::numeric<=(projection->>'averageCompletionPercent')::numeric and sadhana_xp.meets_activity_requirements(c,item,today) then
        insert into sadhana_xp.unlocks(customer_id,code,configuration_id,definition,xp_at_unlock,consistency_at_unlock,average_at_unlock)
          values(c,item->>'code',cfg.id,item,(projection->>'lifetimeXp')::bigint,(projection->>'consistencyDays')::integer,(projection->>'averageCompletionPercent')::numeric) on conflict(customer_id,code) do nothing;
      end if;
    end loop;
    result:=jsonb_build_object('status','confirmed','transactionId',event_id,'xpAwarded',xp,'lifetimeXp',projection->'lifetimeXp',
      'configurationVersion',cfg.version,'localDate',today,'timezone',a.timezone,'progress',projection,'replayed',false);
    insert into sadhana_xp.requests(customer_id,idempotency_key,evidence_id,ledger_id,response) values(c,p_idempotency_key,e.id,event_id,result);
    return result;
  exception when others then
    failure_code:=case when sqlerrm in ('READING_ALREADY_RECORDED','READING_UNIT_UNAPPROVED','READING_SCOPE_INVALID','READING_SCOPE_INCOMPLETE') then sqlerrm else 'AWARD_TRANSACTION_FAILED' end;
    insert into sadhana_xp.attempts(customer_id,idempotency_key,source_id,status,code) values(c,p_idempotency_key,e.id,case when failure_code='AWARD_TRANSACTION_FAILED' then 'failed' else 'rejected' end,failure_code);
    return jsonb_build_object('status',case when failure_code='AWARD_TRANSACTION_FAILED' then 'failed' else 'rejected' end,'code',failure_code);
  end;
end $$;
create or replace function sadhana_xp.refresh_progress(c uuid,today date) returns void
language plpgsql set search_path=pg_catalog as $$
declare cfg sadhana_xp.configurations%rowtype; projection jsonb; item jsonb;
begin
  select * into cfg from sadhana_xp.configurations where status='published' and effective_at<=now() order by effective_at desc limit 1;
  if cfg.id is null then return; end if;
    projection:=sadhana_xp.progress(c,cfg.document,today);
    update sadhana_xp.accounts set highest_level=(projection->>'currentLevel')::integer where customer_id=c;
    for item in select value from jsonb_array_elements(cfg.document->'achievements') loop
      if (item->>'active')::boolean and (item->>'requiredLevel')::integer<=(projection->>'currentLevel')::integer
        and (item->>'requiredXp')::bigint<=(projection->>'lifetimeXp')::bigint
        and (item->>'consistencyDays')::integer<=(projection->>'consistencyDays')::integer
        and (item->>'averagePercent')::numeric<=(projection->>'averageCompletionPercent')::numeric and sadhana_xp.meets_activity_requirements(c,item,today) then
        insert into sadhana_xp.unlocks(customer_id,code,configuration_id,definition,xp_at_unlock,consistency_at_unlock,average_at_unlock)
          values(c,item->>'code',cfg.id,item,(projection->>'lifetimeXp')::bigint,(projection->>'consistencyDays')::integer,(projection->>'averageCompletionPercent')::numeric) on conflict(customer_id,code) do nothing;
      end if;
    end loop;
end $$;
create or replace function public.preview_sadhana_xp_eligibility(p_document jsonb,p_customer uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid; projection jsonb; results jsonb; tz text;
begin
  actor:=sadhana_xp.admin_actor(true,false);
  perform sadhana_xp.validate_config(p_document); perform sadhana_xp.validate_extended_rules(p_document);
  select timezone into tz from sadhana_xp.accounts where customer_id=p_customer;
  if tz is null then raise exception 'Customer must have approved reconciled history before eligibility preview'; end if;
  projection:=sadhana_xp.progress(p_customer,p_document,(now() at time zone tz)::date);
  select coalesce(jsonb_agg(jsonb_build_object('code',a->>'code','name',a->>'name',
    'eligible',(a->>'active')::boolean and (a->>'requiredLevel')::integer<=(projection->>'currentLevel')::integer
      and (a->>'requiredXp')::bigint<=(projection->>'lifetimeXp')::bigint
      and (a->>'consistencyDays')::integer<=(projection->>'consistencyDays')::integer
      and (a->>'averagePercent')::numeric<=(projection->>'averageCompletionPercent')::numeric and sadhana_xp.meets_activity_requirements(p_customer,a,(now() at time zone tz)::date),
    'criteria',a)),'[]') into results from jsonb_array_elements(p_document->'achievements') a;
  results:=jsonb_build_object('customerId',p_customer,'progress',projection,'achievements',results,'awardsGranted',0,'historicalEventsChanged',0);
  insert into sadhana_xp.eligibility_previews(customer_id,admin_id,document,result) values(p_customer,actor,p_document,results);
  insert into sadhana_xp.admin_audit(admin_id,action,detail) values(actor,'eligibility_preview',jsonb_build_object('customerId',p_customer));
  return results;
end $$;
create or replace function public.validate_sadhana_xp_configuration(p_document jsonb)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
begin
 perform sadhana_xp.admin_actor(true,false);
 begin
  perform sadhana_xp.validate_config(p_document); perform sadhana_xp.validate_extended_rules(p_document);
  return jsonb_build_object('valid',true,'historicalEventsChanged',0,'activation','blocked pending trusted source review');
 exception when others then return jsonb_build_object('valid',false,'reason',sqlerrm); end;
end $$;
create function public.admin_filter_sadhana_xp_customers(p_search text,p_page integer,p_level integer,p_from date,p_through date,p_category text)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
begin
  perform sadhana_xp.admin_actor();
  if p_page is null or p_page not between 1 and 10000 or p_search is null or length(p_search)>128 or p_from is null or p_through is null or p_from>p_through or p_through-p_from>366 or (p_level is not null and p_level not between 1 and 10) or (p_category is not null and p_category not in ('meditation','japa','mantra','gratitude','scripture_reading')) then raise exception 'Invalid directory filters'; end if;
  return (with filtered as (
    select u.id customer_id,u.firebase_uid,to_jsonb(u)->>'full_name' display_name,a.highest_level,a.balance verified_xp,
      case when a.customer_id is null then 'unreconciled' else 'approved' end reconciliation_status
    from public.users u left join sadhana_xp.accounts a on a.customer_id=u.id
    where (p_search='' or u.id::text=p_search or u.firebase_uid=p_search or position(lower(p_search) in lower(coalesce(to_jsonb(u)->>'full_name','')))>0)
      and (p_level is null or a.highest_level=p_level)
      and exists(select 1 from sadhana_xp.completions c where c.customer_id=u.id and c.local_date between p_from and p_through and (p_category is null or c.category=p_category))
  ) select jsonb_build_object('total',(select count(*) from filtered),'rows',(select coalesce(jsonb_agg(to_jsonb(q) order by customer_id),'[]') from (select * from filtered order by customer_id limit 25 offset (p_page-1)*25) q)));
end $$;

create table sadhana_xp.exports(id uuid primary key default gen_random_uuid(),admin_id uuid not null references public.admin_users(id),created_at timestamptz not null default now());
create function public.search_sadhana_xp_ledger(p_from date,p_through date,p_category text,p_customer uuid,p_page integer,p_search text)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
begin
 perform sadhana_xp.admin_actor();
 if p_page is null or p_page not between 1 and 10000 or p_from is null or p_through is null or p_from>p_through or p_through-p_from>366 or p_search is null or length(p_search)>128 or (p_category is not null and p_category not in ('meditation','japa','mantra','gratitude','scripture_reading')) then raise exception 'Invalid ledger filters'; end if;
 return (with filtered as (
  select l.*,e.source_kind,e.source_id,c.version configuration_version,
   (select min(idempotency_key::text) from sadhana_xp.requests where ledger_id=l.id) idempotency_key,
   case when l.kind='award' then 'verified' else 'admin approved' end verification_status
  from sadhana_xp.ledger l left join sadhana_xp.evidence e on e.id=l.evidence_id left join sadhana_xp.configurations c on c.id=l.configuration_id
  where l.local_date between p_from and p_through and (p_category is null or l.category=p_category) and (p_customer is null or l.customer_id=p_customer)
   and (p_search='' or position(lower(p_search) in lower(concat_ws(' ',l.id,l.customer_id,l.kind,l.reference,l.adjustment_key,e.source_kind,e.source_id,l.configuration_id)))>0 or exists(select 1 from sadhana_xp.requests r where r.ledger_id=l.id and r.idempotency_key::text=p_search))
 ) select jsonb_build_object('total',(select count(*) from filtered),'rows',(select coalesce(jsonb_agg(to_jsonb(q) order by created_at desc,id),'[]') from (select * from filtered order by created_at desc,id limit 25 offset (p_page-1)*25) q)));
end $$;
revoke all on function public.search_sadhana_xp_ledger(date,date,text,uuid,integer,text) from public,anon,authenticated,service_role;
grant execute on function public.search_sadhana_xp_ledger(date,date,text,uuid,integer,text) to authenticated;
create table sadhana_xp.export_items(export_id uuid not null references sadhana_xp.exports(id) on delete cascade,event_id uuid not null references sadhana_xp.ledger(id),primary key(export_id,event_id));
alter table sadhana_xp.exports enable row level security;
alter table sadhana_xp.export_items enable row level security;
revoke all on sadhana_xp.exports,sadhana_xp.export_items from public,anon,authenticated,service_role;
create function public.begin_sadhana_xp_export(p_from date,p_through date,p_category text,p_customer uuid,p_search text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid; token uuid; total bigint;
begin
  actor:=sadhana_xp.admin_actor();
  if p_from is null or p_through is null or p_from>p_through or p_through-p_from>366 or p_search is null or length(p_search)>128 or (p_category is not null and p_category not in ('meditation','japa','mantra','gratitude','scripture_reading')) then raise exception 'Invalid export filters'; end if;
  insert into sadhana_xp.exports(admin_id) values(actor) returning id into token;
  insert into sadhana_xp.export_items select token,l.id from sadhana_xp.ledger l left join sadhana_xp.evidence e on e.id=l.evidence_id
    where l.local_date between p_from and p_through and (p_category is null or l.category=p_category) and (p_customer is null or l.customer_id=p_customer)
      and (p_search='' or position(lower(p_search) in lower(concat_ws(' ',l.id,l.customer_id,l.kind,l.reference,l.adjustment_key,e.source_kind,e.source_id,l.configuration_id)))>0
        or exists(select 1 from sadhana_xp.requests r where r.ledger_id=l.id and r.idempotency_key::text=p_search));
  get diagnostics total=row_count;
  return jsonb_build_object('token',token,'total',total);
end $$;
create function public.read_sadhana_xp_export(p_token uuid,p_after uuid default null)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
declare actor uuid; rows jsonb; next_id uuid;
begin
  actor:=sadhana_xp.admin_actor();
  if not exists(select 1 from sadhana_xp.exports where id=p_token and admin_id=actor and created_at>now()-interval '1 hour') then raise exception 'Export unavailable or expired' using errcode='42501'; end if;
  select coalesce(jsonb_agg(to_jsonb(q) order by id),'[]'),(array_agg(q.id order by q.id desc))[1] into rows,next_id from (
    select l.*,e.source_kind,e.source_id,c.version configuration_version,
      (select min(idempotency_key::text) from sadhana_xp.requests where ledger_id=l.id) idempotency_key,
      case when l.kind='award' then 'verified' else 'admin approved' end verification_status
    from sadhana_xp.export_items x join sadhana_xp.ledger l on l.id=x.event_id left join sadhana_xp.evidence e on e.id=l.evidence_id left join sadhana_xp.configurations c on c.id=l.configuration_id
    where x.export_id=p_token and (p_after is null or l.id>p_after) order by l.id limit 500) q;
  return jsonb_build_object('rows',rows,'next',next_id);
end $$;
revoke all on function public.admin_filter_sadhana_xp_customers(text,integer,integer,date,date,text),public.begin_sadhana_xp_export(date,date,text,uuid,text),public.read_sadhana_xp_export(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.admin_filter_sadhana_xp_customers(text,integer,integer,date,date,text),public.begin_sadhana_xp_export(date,date,text,uuid,text),public.read_sadhana_xp_export(uuid,uuid) to authenticated;
revoke all on all functions in schema sadhana_xp from public,anon,authenticated,service_role;
revoke execute on function public.award_sadhana_xp(text,uuid,uuid) from public,anon,authenticated,service_role;
commit;
