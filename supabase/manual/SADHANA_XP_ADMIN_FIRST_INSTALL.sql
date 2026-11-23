-- SANATANA XP ADMIN: FIRST INSTALL ONLY. Generated from checksummed migrations.
-- Paste this WHOLE file into Supabase SQL Editor; do not run the context-only schema.
-- IMPORTANT: 028 removes browser access to public.users. Verify the trusted profile
-- backend/customer cutover first. Production readiness is NOT established by this file.
-- No customer XP is activated; 030 is deliberately excluded.
-- One transaction: any failure rolls back ALL changes, including migration records.
begin;
set local lock_timeout = '10s';
set local statement_timeout = '120s';
do $xp_preflight$
declare relation text;
begin
 if to_regnamespace('sadhana_xp') is not null then
  raise exception 'XP schema already exists. Stop: this is a first-install package, not an upgrade.';
 end if;
 foreach relation in array array['auth.users','public.admin_users','public.users','public.sadhana_practices','public.scriptures','public.chapters','public.slokas','public.chant_identities','public.chant_sessions','public.user_meditation_sessions','public.sadhana_progress','public.sadhana_practice_log'] loop
  if to_regclass(relation) is null then raise exception 'Missing prerequisite table: %',relation; end if;
 end loop;
 if to_regclass('supabase_migrations.schema_migrations') is null then
  raise exception 'Migration ledger is missing. Inspect project migration history before installing.';
 end if;
 if exists(select 1 from supabase_migrations.schema_migrations where version in ('025','026','027','028','029','031','032','033','034')) then
  raise exception 'One or more XP versions are already recorded. Review ledger/schema instead of replaying.';
 end if;
end $xp_preflight$;

-- SOURCE: supabase/migrations/025_sadhana_xp_storage.sql
-- SHA256: fc7e3db22772559428513119080c362e69cde3cd4b445573ee87b5ea1f5759f8
-- REVIEW ONLY: additive shared XP persistence. Run only after the catalog audit.
-- No legacy tables are changed. No reward rules are activated by this migration.

create schema sadhana_xp;
revoke all on schema sadhana_xp from public, anon, authenticated, service_role;

create table sadhana_xp.configurations (
  id uuid primary key default gen_random_uuid(),
  version bigint generated always as identity unique,
  status text not null default 'draft' check (status in ('draft','published')),
  document jsonb not null check (jsonb_typeof(document) = 'object'),
  effective_at timestamptz not null,
  created_by uuid not null references public.admin_users(id),
  created_at timestamptz not null default now(),
  published_by uuid references public.admin_users(id),
  published_at timestamptz,
  check ((status='published') = (published_by is not null and published_at is not null))
);
create unique index xp_configuration_effective on sadhana_xp.configurations(effective_at) where status='published';
create table sadhana_xp.control (
  id integer primary key check (id=1), revision bigint not null default 0,
  awards_enabled boolean not null default false
);
insert into sadhana_xp.control(id) values(1);
create table sadhana_xp.admin_audit (
  id uuid primary key default gen_random_uuid(), admin_id uuid not null references public.admin_users(id),
  action text not null, configuration_id uuid references sadhana_xp.configurations(id),
  detail jsonb not null default '{}', created_at timestamptz not null default now()
);
create table sadhana_xp.accounts (
  customer_id uuid primary key references public.users(id),
  timezone text not null, history_start date not null,
  reconciliation_reference text not null check(length(btrim(reconciliation_reference)) between 1 and 500),
  balance bigint not null default 0 check(balance between 0 and 9007199254740991),
  highest_level integer not null default 1 check(highest_level between 1 and 10),
  created_at timestamptz not null default now()
);
-- Trusted attestations, NOT another session catalogue. A source adapter must verify
-- Firebase auth + persisted ownership + server measurement provenance before calling.
create table sadhana_xp.evidence (
  id uuid primary key default gen_random_uuid(), customer_id uuid not null references public.users(id),
  source_kind text not null check(source_kind in ('meditation_session','chant_session','sadhana_session')),
  source_id uuid not null, practice_id uuid not null references public.sadhana_practices(id),
  category text not null check(category in ('meditation','japa','mantra','gratitude','scripture_reading')),
  method text not null check(method in ('duration','repetitions','listening','entries','reading')),
  measured numeric not null check(measured>=0 and measured<='9007199254740991'),
  target numeric not null check(target>0 and target<='9007199254740991'),
  reading_units jsonb not null default '[]' check(jsonb_typeof(reading_units)='array' and jsonb_array_length(reading_units)<=1000),
  verifier_version text not null check(length(btrim(verifier_version)) between 1 and 100),
  verified_at timestamptz not null default now(),
  unique(customer_id,source_kind,source_id)
);
create table sadhana_xp.ledger (
  id uuid primary key default gen_random_uuid(), customer_id uuid not null references public.users(id),
  kind text not null check(kind in ('award','opening','adjustment')),
  category text check(category in ('meditation','japa','mantra','gratitude','scripture_reading')),
  evidence_id uuid unique references sadhana_xp.evidence(id),
  configuration_id uuid references sadhana_xp.configurations(id),
  xp_amount bigint not null check(xp_amount between -9007199254740991 and 9007199254740991),
  timezone text not null, local_date date not null, created_at timestamptz not null default now(),
  adjustment_key uuid unique, balance_before bigint, balance_after bigint,
  reference text, adjustment_of uuid references sadhana_xp.ledger(id), admin_id uuid references public.admin_users(id),
  check ((kind='award' and category is not null and evidence_id is not null and configuration_id is not null and xp_amount>=0 and adjustment_of is null and admin_id is null and reference is null)
    or (kind='opening' and category is null and evidence_id is null and configuration_id is null and xp_amount>=0 and reference is not null and adjustment_of is null and admin_id is null)
    or (kind='adjustment' and category is null and evidence_id is null and configuration_id is null and xp_amount<>0 and length(btrim(reference))>=10 and adjustment_of is not null and admin_id is not null and adjustment_key is not null and balance_before is not null and balance_after=balance_before+xp_amount))
);
create unique index xp_one_opening on sadhana_xp.ledger(customer_id) where kind='opening';
create index xp_customer_history on sadhana_xp.ledger(customer_id,created_at desc,id);
create index xp_activity_history on sadhana_xp.ledger(category,local_date) where kind='award';
-- Request aliases point to the original immutable result; rejected attempts do not
-- consume retry keys. A transaction can therefore retry once prerequisites are fixed.
create table sadhana_xp.requests (
  customer_id uuid not null references public.users(id), idempotency_key uuid not null,
  evidence_id uuid not null references sadhana_xp.evidence(id), ledger_id uuid not null references sadhana_xp.ledger(id),
  response jsonb not null, created_at timestamptz not null default now(), primary key(customer_id,idempotency_key)
);
create table sadhana_xp.attempts (
  id uuid primary key default gen_random_uuid(), customer_id uuid not null references public.users(id),
  idempotency_key uuid, source_id uuid, status text not null check(status in ('rejected','failed')),
  code text not null, created_at timestamptz not null default now()
);
create index xp_attempts_customer_time on sadhana_xp.attempts(customer_id,created_at desc);
-- Verse claims are used for BOTH chapter and verse completion. This conservative
-- non-overlap rule prevents chapter/verse double rewards until a bonus rule is approved.
create table sadhana_xp.reading_claims (
  customer_id uuid not null references public.users(id), sloka_id uuid not null references public.slokas(id),
  scripture_id uuid not null references public.scriptures(id), chapter_id uuid not null references public.chapters(id),
  ledger_id uuid not null references sadhana_xp.ledger(id), primary key(customer_id,sloka_id)
);
create index xp_reading_scripture on sadhana_xp.reading_claims(scripture_id,customer_id);
create table sadhana_xp.daily (
  customer_id uuid not null references public.users(id), local_date date not null,
  meditation boolean not null default false, japa boolean not null default false,
  mantra boolean not null default false, gratitude boolean not null default false,
  scripture_reading boolean not null default false,
  completion integer not null check(completion between 0 and 100),
  complete boolean not null, formula_version integer not null default 1 check(formula_version=1),
  check(completion=(case when meditation then 35 else 0 end)+(case when japa then 35 else 0 end)+(case when mantra then 20 else 0 end)+(case when gratitude then 10 else 0 end)),
  check(complete=(completion>=60)),
  primary key(customer_id,local_date)
);
create table sadhana_xp.unlocks (
  id uuid primary key default gen_random_uuid(), customer_id uuid not null references public.users(id),
  code text not null check(length(code) between 1 and 100),
  configuration_id uuid not null references sadhana_xp.configurations(id), definition jsonb not null,
  xp_at_unlock bigint not null check(xp_at_unlock>=0), consistency_at_unlock integer not null check(consistency_at_unlock>=0),
  average_at_unlock numeric not null check(average_at_unlock between 0 and 100),
  created_at timestamptz not null default now(), unique(customer_id,code)
);

create table sadhana_xp.completions (
  evidence_id uuid primary key references sadhana_xp.evidence(id),
  customer_id uuid not null references public.users(id), category text not null,
  timezone text not null, local_date date not null, recorded_at timestamptz not null default now()
);
create table sadhana_xp.reconciliations (
  id uuid primary key default gen_random_uuid(), customer_id uuid not null references public.users(id),
  report jsonb not null, opening_xp bigint not null check(opening_xp between 0 and 9007199254740991),
  highest_level integer not null check(highest_level between 1 and 10),
  reference text not null check(length(btrim(reference))>=20),
  approved_by uuid not null references public.admin_users(id), cutoff timestamptz not null default now()
);

create function sadhana_xp.immutable() returns trigger language plpgsql
set search_path=pg_catalog as $$ begin raise exception 'XP audit records are append-only' using errcode='55000'; end $$;
create function sadhana_xp.guard_configuration() returns trigger language plpgsql
set search_path=pg_catalog as $$
begin
  if tg_op='DELETE' then raise exception 'Configuration history cannot be deleted'; end if;
  if old.status<>'draft' or new.status<>'published' or new.document is distinct from old.document
    or new.id<>old.id or new.version<>old.version or new.effective_at<>old.effective_at
    or new.created_by<>old.created_by or new.created_at<>old.created_at then
    raise exception 'Create a new immutable draft version instead';
  end if;
  return new;
end $$;
create function sadhana_xp.guard_account_identity() returns trigger language plpgsql set search_path=pg_catalog as $$
begin
  if new.customer_id<>old.customer_id or new.timezone<>old.timezone or new.history_start<>old.history_start
    or new.reconciliation_reference<>old.reconciliation_reference or new.created_at<>old.created_at
    or new.highest_level<old.highest_level then raise exception 'Historical identity, timezone and earned level cannot be rewritten'; end if;
  return new;
end $$;
create trigger xp_account_identity before update on sadhana_xp.accounts for each row execute function sadhana_xp.guard_account_identity();
create trigger xp_config_immutable before update or delete on sadhana_xp.configurations for each row execute function sadhana_xp.guard_configuration();
do $$ declare t text; begin
  foreach t in array array['completions','reconciliations','configurations','control','admin_audit','accounts','evidence','ledger','requests','attempts','reading_claims','daily','unlocks'] loop
    execute format('alter table sadhana_xp.%I enable row level security',t);
    execute format('revoke all on sadhana_xp.%I from public,anon,authenticated,service_role',t);
  end loop;
  foreach t in array array['completions','reconciliations','admin_audit','evidence','ledger','requests','attempts','reading_claims','unlocks'] loop
    execute format('create trigger xp_append_only before update or delete on sadhana_xp.%I for each row execute function sadhana_xp.immutable()',t);
  end loop;
end $$;
revoke all on all sequences in schema sadhana_xp from public,anon,authenticated,service_role;
revoke all on all functions in schema sadhana_xp from public,anon,authenticated,service_role;
-- Intentional deny-all RLS: no browser table grants/policies. Access is through
-- scoped SECURITY DEFINER RPCs only. Service_role also gets no direct new-table DML.


-- SOURCE: supabase/migrations/026_sadhana_xp_operations.sql
-- SHA256: d224c47f9059a9a1e41392c1e2cef5f672259193102ed02b2df418f0731a1804
-- REVIEW ONLY. Depends on 025. No functions replace existing application functions.

create function sadhana_xp.admin_actor(p_write boolean default false,p_publish boolean default false)
returns uuid language plpgsql stable security definer set search_path=pg_catalog as $$
declare a public.admin_users%rowtype;
begin
  -- Same existing ADMIN mapping as requireAdmin, against verified Supabase Auth.
  -- Customer identity NEVER uses this email mapping.
  select ad.* into a from public.admin_users ad join auth.users au on lower(au.email)=ad.email
    where au.id=auth.uid() and au.email_confirmed_at is not null and ad.is_active;
  if a.id is null or a.role not in ('viewer','editor','super_admin')
    or (p_write and a.role not in ('editor','super_admin')) or (p_publish and a.role<>'super_admin') then
    raise exception 'Approved administrator required' using errcode='42501';
  end if;
  return a.id;
end $$;

create function sadhana_xp.validate_config(d jsonb) returns void language plpgsql set search_path=pg_catalog as $$
declare c text; r jsonb; l jsonb; i integer:=0; thresholds bigint[]:=array[0,100,300,700,1500,3000,6000,12000,25000,100000];
  names text[]:=array['Temple Entrance','Sacred Garden','Lotus Courtyard','Temple Hall','Sacred Mandapam','Inner Corridor','Divine Sanctum','Garbhagriha','Divine Light','Eternal Seeker'];
  codes text[]:='{}';
begin
  if d is null or jsonb_typeof(d)<>'object' or jsonb_typeof(d->'rules') is distinct from 'object'
    or jsonb_typeof(d->'levels') is distinct from 'array' or jsonb_array_length(d->'levels')<>10
    or jsonb_typeof(d->'achievements') is distinct from 'array'
    or (d->>'averageWindowDays') is null or (d->>'averageWindowDays')::integer not between 1 and 366
    or (d->>'minimumXp') is null or (d->>'minimumXp')::integer not between 0 and 100000
    or d->'weights' is distinct from '{"meditation":35,"japa":35,"mantra":20,"gratitude":10}'::jsonb
    or d->'completionThreshold' is distinct from '60'::jsonb then
    raise exception 'Incomplete configuration or changed unapproved daily formula';
  end if;
  foreach c in array array['meditation','japa','mantra','gratitude','scripture_reading'] loop
    r:=d->'rules'->c;
    if r is null or jsonb_typeof(r->'active') is distinct from 'boolean' then raise exception 'Five explicit activity rules required'; end if;
    if (r->>'active')::boolean then
      if r->>'amount' is null or (r->>'amount')::integer not between 0 and 100000
        or r->>'maxPerDay' is null or (r->>'maxPerDay')::integer not between 1 and 1000
        or r->>'repeatPolicy' is distinct from 'never'
        or coalesce(length(r->>'verifierVersion'),0) not between 1 and 100
        or r->>'minimumRatio' is null or (r->>'minimumRatio')::numeric not between 0.01 and 1 then raise exception 'Active rule is not fully approved'; end if;
      if c='scripture_reading' then raise exception 'Trusted reading verifier unavailable: Scripture XP must remain inactive'; end if;
      if c='scripture_reading' and coalesce(r->>'readingUnit','') not in ('verse','chapter') then raise exception 'Only verified verse/chapter rules are supported; milestone/streak rules remain drafts'; end if;
      if c='mantra' and (r->>'minimumRatio')::numeric<>0.8 then raise exception 'Preserve the approved mantra listening threshold'; end if;
      if c in ('japa','gratitude','scripture_reading') and (r->>'minimumRatio')::numeric<>1 then raise exception 'Full verified completion is required'; end if;
    end if;
  end loop;
  for l in select value from jsonb_array_elements(d->'levels') loop
    i:=i+1;
    if (l->>'level')::integer is distinct from i or (l->>'name') is distinct from names[i]
      or (l->>'requiredXp')::bigint is distinct from thresholds[i]
      or l->>'consistencyDays' is null or (l->>'consistencyDays')::integer not between 0 and 10000
      or l->>'averagePercent' is null or (l->>'averagePercent')::numeric not between 0 and 100
      or l->>'multiplier' is null or (l->>'multiplier')::numeric not between 0 and 1 then raise exception 'Ten complete approved level requirements are required'; end if;
  end loop;
  for l in select value from jsonb_array_elements(d->'achievements') loop
    if coalesce(l->>'code','') !~ '^[a-z0-9][a-z0-9_-]{0,99}$' or (l->>'code')=any(codes)
      or coalesce(length(l->>'name'),0) not between 1 and 120 or jsonb_typeof(l->'active') is distinct from 'boolean'
      or l->>'requiredLevel' is null or (l->>'requiredLevel')::integer not between 1 and 10
      or l->>'requiredXp' is null or (l->>'requiredXp')::bigint not between 0 and 9007199254740991
      or l->>'consistencyDays' is null or (l->>'consistencyDays')::integer not between 0 and 10000
      or l->>'averagePercent' is null or (l->>'averagePercent')::numeric not between 0 and 100 then raise exception 'Invalid achievement definition'; end if;
    codes:=array_append(codes,l->>'code');
  end loop;
end $$;

create function public.draft_sadhana_xp_configuration(p_document jsonb,p_effective_at timestamptz)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare a uuid; v uuid;
begin
  a:=sadhana_xp.admin_actor(true,false);
  if p_document is null or jsonb_typeof(p_document)<>'object' or pg_column_size(p_document)>100000 or p_effective_at is null then raise exception 'Invalid draft'; end if;
  -- Drafts may be incomplete; full validation is mandatory at publication.
  insert into sadhana_xp.configurations(document,effective_at,created_by) values(p_document,p_effective_at,a) returning id into v;
  insert into sadhana_xp.admin_audit(admin_id,action,configuration_id) values(a,'draft_created',v);
  return v;
end $$;
create function public.publish_sadhana_xp_configuration(p_version uuid,p_expected_revision bigint)
returns bigint language plpgsql security definer set search_path=pg_catalog as $$
declare a uuid; r bigint; cfg sadhana_xp.configurations%rowtype;
begin
  a:=sadhana_xp.admin_actor(true,true);
  select revision into r from sadhana_xp.control where id=1 for update;
  if r is distinct from p_expected_revision then raise exception 'Configuration changed; reload before publishing' using errcode='40001'; end if;
  select * into cfg from sadhana_xp.configurations where id=p_version for update;
  if cfg.id is null or cfg.status<>'draft' or cfg.effective_at<statement_timestamp() then raise exception 'Choose a draft and future effective instant'; end if;
  perform sadhana_xp.validate_config(cfg.document);
  update sadhana_xp.configurations set status='published',published_by=a,published_at=now() where id=p_version;
  update sadhana_xp.control set revision=revision+1 where id=1;
  insert into sadhana_xp.admin_audit(admin_id,action,configuration_id) values(a,'published',p_version);
  return r+1;
end $$;
create function public.set_sadhana_xp_enabled(p_enabled boolean,p_reason text)
returns void language plpgsql security definer set search_path=pg_catalog as $$
declare a uuid;
begin
  a:=sadhana_xp.admin_actor(true,true);
  if p_enabled is null or coalesce(length(btrim(p_reason)),0)<10 then raise exception 'An audited activation reason is required'; end if;
  update sadhana_xp.control set awards_enabled=p_enabled,revision=revision+1 where id=1;
  insert into sadhana_xp.admin_audit(admin_id,action,detail) values(a,'activation_changed',jsonb_build_object('enabled',p_enabled,'reason',p_reason));
end $$;

-- Read-only legacy snapshot. JSON preserves ambiguous totals instead of summing them.
create function sadhana_xp.reconciliation_report(p_customer uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
declare uid text; result jsonb; rows jsonb; relation text;
begin
  select firebase_uid into strict uid from public.users where id=p_customer;
  result:=jsonb_build_object('customerId',p_customer,'historicalXp','UNRESOLVED',
    'highestPreviouslyEarnedLevel','REQUIRES_REVIEW','uncertainTotals',true,
    'warnings',jsonb_build_array('Snapshots and event XP may overlap: never sum automatically',
    'UUID-only milestones require independently proven identity mapping',
    'Legacy writers must be frozen before approval; timestamps are not proof of no prior reward'));
  foreach relation in array array['sadhana_progress','sadhana_practice_log','user_meditation_sessions'] loop
    if to_regclass('public.'||relation) is null then rows:=jsonb_build_object('unavailable',true);
    else
      execute format('select coalesce(jsonb_agg(to_jsonb(t)),''[]''::jsonb) from public.%I t where to_jsonb(t)->>''firebase_uid''=$1',relation) into rows using uid;
    end if;
    result:=result||jsonb_build_object(relation,rows);
  end loop;
  result:=result||jsonb_build_object(
    'historicalXpSnapshots',(select coalesce(jsonb_agg(jsonb_build_object('id',x->'id','currentXp',x->'current_xp','totalXp',x->'total_xp','todayXp',x->'today_xp','highestLevel',x->'highest_level','levelNumber',x->'level_number')),'[]') from jsonb_array_elements(case when jsonb_typeof(result->'sadhana_progress')='array' then result->'sadhana_progress' else '[]'::jsonb end) x),
    'previouslyRewardedMeditations',(select coalesce(jsonb_agg(x),'[]') from jsonb_array_elements(case when jsonb_typeof(result->'user_meditation_sessions')='array' then result->'user_meditation_sessions' else '[]'::jsonb end) x where coalesce((x->>'xp_awarded')::numeric,0)>0 or coalesce((x->>'sadhana_synced')::boolean,false)),
    'duplicateMeditationLogReferences',(select coalesce(jsonb_agg(to_jsonb(q)),'[]') from (select x->>'meditation_session_id' source_id,count(*) records from jsonb_array_elements(case when jsonb_typeof(result->'sadhana_practice_log')='array' then result->'sadhana_practice_log' else '[]'::jsonb end) x where x->>'meditation_session_id' is not null group by 1 having count(*)>1) q));
  select coalesce(jsonb_agg(to_jsonb(s)),'[]') into rows from public.chant_sessions s join public.chant_identities i on i.id=s.user_id where i.firebase_uid=uid;
  return result||jsonb_build_object('chant_sessions',rows,'unmappedAchievements','Manual identity audit required; no automatic migration',
    'potentialDuplicateRewards','Review repeated meditation_session_id, source IDs, dates/categories, xp_awarded and sadhana_synced in snapshot');
end $$;
create function public.review_sadhana_xp_history(p_customer uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
begin perform sadhana_xp.admin_actor(true,true); return sadhana_xp.reconciliation_report(p_customer); end $$;
create function public.approve_sadhana_xp_reconciliation(p_customer uuid,p_expected_report jsonb,p_opening_xp bigint,p_highest_level integer,p_reference text)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare a uuid; r jsonb; v uuid; historical_level integer;
begin
  a:=sadhana_xp.admin_actor(true,true);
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
revoke all on function public.review_sadhana_xp_history(uuid),public.approve_sadhana_xp_reconciliation(uuid,jsonb,bigint,integer,text) from public,anon,authenticated,service_role;
grant execute on function public.review_sadhana_xp_history(uuid),public.approve_sadhana_xp_reconciliation(uuid,jsonb,bigint,integer,text) to authenticated;

-- Service role only. UID/timezone/history values MUST come from the trusted
-- verifier/reconciliation workflow, never directly from a browser request.
create function public.initialize_sadhana_xp_customer(p_firebase_uid text,p_timezone text,p_opening_xp bigint,p_highest_level integer,p_reconciliation_reference text)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare c uuid; approved sadhana_xp.reconciliations%rowtype;
begin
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

create function public.attest_sadhana_xp_source(p_firebase_uid text,p_source_kind text,p_source_id uuid,p_practice_id uuid,
  p_category text,p_method text,p_measured numeric,p_target numeric,p_reading_units jsonb,p_verifier_version text)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare c uuid; source_ok boolean:=false; e uuid; previous sadhana_xp.evidence%rowtype;
begin
  select id into c from public.users where firebase_uid=p_firebase_uid;
  if c is null or not exists(select 1 from sadhana_xp.accounts where customer_id=c) then raise exception 'Reconciled customer required'; end if;
  if p_category='scripture_reading' then raise exception 'Trusted reading completion infrastructure unavailable'; end if;
  perform 1 from sadhana_xp.accounts where customer_id=c for update;
  select * into previous from sadhana_xp.evidence where customer_id=c and source_kind=p_source_kind and source_id=p_source_id;
  if previous.id is not null then
    if previous.practice_id is distinct from p_practice_id or previous.category is distinct from p_category
      or previous.method is distinct from p_method or previous.measured is distinct from p_measured
      or previous.target is distinct from p_target or previous.reading_units is distinct from p_reading_units
      or previous.verifier_version is distinct from p_verifier_version then raise exception 'Attestation replay conflict'; end if;
    return previous.id;
  end if;
  if not exists(select 1 from public.sadhana_practices where id=p_practice_id and category=p_category and is_active and archived_at is null) then raise exception 'Practice unavailable'; end if;
  if p_source_kind='meditation_session' and p_category='meditation' and p_method='duration' then
    select exists(select 1 from public.user_meditation_sessions where id=p_source_id and firebase_uid=p_firebase_uid
      and status='completed' and completed_at is not null and xp_awarded=0 and not sadhana_synced
      and planned_duration_seconds=p_target and elapsed_duration_seconds>=p_measured) into source_ok;
  elsif p_source_kind='chant_session' and p_category='japa' and p_method='repetitions' then
    select exists(select 1 from public.chant_sessions s join public.chant_identities i on i.id=s.user_id
      where s.id=p_source_id and i.firebase_uid=p_firebase_uid and s.status='completed' and s.completed_at is not null
      and s.target_count=p_target and s.current_count>=p_measured) into source_ok;
  elsif p_source_kind='sadhana_session' and p_category in ('japa','mantra','gratitude','scripture_reading') then
    if to_regclass('public.customer_sadhana_practice_sessions') is not null then
      execute 'select exists(select 1 from public.customer_sadhana_practice_sessions where id=$1 and firebase_uid=$2 and practice_id=$3 and category=$4 and status=''completed'' and completed_at is not null)'
        into source_ok using p_source_id,p_firebase_uid,p_practice_id,p_category;
    end if;
  end if;
  if source_ok then
    -- Never import pre-cutover sessions as new awards. Source completion timestamps alone are insufficient.
    if p_source_kind='meditation_session' then select completed_at>(select created_at from sadhana_xp.accounts where customer_id=c) into source_ok from public.user_meditation_sessions where id=p_source_id;
    elsif p_source_kind='chant_session' then select completed_at>(select created_at from sadhana_xp.accounts where customer_id=c) into source_ok from public.chant_sessions where id=p_source_id;
    else execute 'select completed_at>$2 from public.customer_sadhana_practice_sessions where id=$1' into source_ok using p_source_id,(select created_at from sadhana_xp.accounts where customer_id=c); end if;
  end if;
  if not coalesce(source_ok,false) then raise exception 'Source ownership/completion not verified or already rewarded'; end if;
  -- For general sessions, caller must independently verify server evidence. Checking
  -- this client-writable source row is necessary for ownership, NOT sufficient proof.
  if p_method is distinct from (case p_category when 'meditation' then 'duration' when 'japa' then 'repetitions' when 'mantra' then 'listening' when 'gratitude' then 'entries' else 'reading' end)
    or (p_category<>'scripture_reading' and p_reading_units is distinct from '[]'::jsonb)
    or (p_category='scripture_reading' and (p_reading_units is null or jsonb_array_length(p_reading_units)=0)) then raise exception 'Invalid source attestation'; end if;
  if p_category in ('japa','gratitude') and (p_measured<>trunc(p_measured) or p_target<>trunc(p_target)) then raise exception 'Integer count evidence required'; end if;
  if p_category='scripture_reading' and jsonb_array_length(p_reading_units)<>1 then raise exception 'One verified reading unit per source event is required'; end if;
  insert into sadhana_xp.evidence(customer_id,source_kind,source_id,practice_id,category,method,measured,target,reading_units,verifier_version)
    values(c,p_source_kind,p_source_id,p_practice_id,p_category,p_method,p_measured,p_target,p_reading_units,p_verifier_version) returning id into e;
  return e;
end $$;

create function sadhana_xp.progress(p_customer uuid,p_config jsonb,p_today date)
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
      and (l->>'consistencyDays')::integer<=streak and (l->>'averagePercent')::numeric<=avg_percent;
  return jsonb_build_object('lifetimeXp',a.balance,'currentLevel',level_no,'consistencyDays',streak,'averageCompletionPercent',avg_percent,
    'historyStartDate',a.history_start,'timezone',a.timezone,'levels',p_config->'levels');
end $$;

create function public.award_sadhana_xp(p_firebase_uid text,p_evidence_id uuid,p_idempotency_key uuid)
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
    select * into cfg from sadhana_xp.configurations where status='published' and effective_at<=now() order by effective_at desc limit 1;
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
        and (item->>'averagePercent')::numeric<=(projection->>'averageCompletionPercent')::numeric then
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

create function sadhana_xp.refresh_progress(c uuid,today date) returns void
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
        and (item->>'averagePercent')::numeric<=(projection->>'averageCompletionPercent')::numeric then
        insert into sadhana_xp.unlocks(customer_id,code,configuration_id,definition,xp_at_unlock,consistency_at_unlock,average_at_unlock)
          values(c,item->>'code',cfg.id,item,(projection->>'lifetimeXp')::bigint,(projection->>'consistencyDays')::integer,(projection->>'averageCompletionPercent')::numeric) on conflict(customer_id,code) do nothing;
      end if;
    end loop;
end $$;

create function public.record_sadhana_completion(p_firebase_uid text,p_evidence_id uuid)
returns void language plpgsql security definer set search_path=pg_catalog as $$
declare c uuid; a sadhana_xp.accounts%rowtype; e sadhana_xp.evidence%rowtype; day date;
begin
  select id into c from public.users where firebase_uid=p_firebase_uid;
  select * into strict a from sadhana_xp.accounts where customer_id=c for update;
  select * into strict e from sadhana_xp.evidence where id=p_evidence_id and customer_id=c;
  if e.category='scripture_reading' then raise exception 'Trusted reading completion infrastructure unavailable'; end if;
  if e.measured/e.target < (case when e.category='mantra' then 0.8 else 1 end) then raise exception 'Verified practice incomplete'; end if;
  if exists(select 1 from sadhana_xp.completions where evidence_id=e.id) then return; end if;
  day:=(e.verified_at at time zone a.timezone)::date;
  insert into sadhana_xp.completions values(e.id,c,e.category,a.timezone,day,now());
  insert into sadhana_xp.daily(customer_id,local_date,completion,complete) values(c,day,0,false) on conflict do nothing;
  -- Compute all columns in one update so formula constraints hold at every statement.
  update sadhana_xp.daily d set meditation=q.m,japa=q.j,mantra=q.n,gratitude=q.g,
    completion=q.score,complete=q.score>=60
  from (select m,j,n,g,35*m::int+35*j::int+20*n::int+10*g::int score from
    (select bool_or(category='meditation') m,bool_or(category='japa') j,
      bool_or(category='mantra') n,bool_or(category='gratitude') g
     from sadhana_xp.completions where customer_id=c and local_date=day) flags) q
  where d.customer_id=c and d.local_date=day;
  perform sadhana_xp.refresh_progress(c,day);
end $$;

create function public.adjust_sadhana_xp(p_transaction uuid,p_delta bigint,p_reason text,p_idempotency_key uuid)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare a uuid; c uuid; z text; v uuid; before_balance bigint; prior sadhana_xp.ledger%rowtype;
begin
  a:=sadhana_xp.admin_actor(true,true);
  if p_idempotency_key is null or p_delta is null or p_delta=0 or coalesce(length(btrim(p_reason)),0)<20 then raise exception 'Unique key and meaningful correction reason required'; end if;
  select customer_id into c from sadhana_xp.ledger where id=p_transaction;
  if c is null then raise exception 'Valid target transaction required'; end if;
  select timezone,balance into strict z,before_balance from sadhana_xp.accounts where customer_id=c for update;
  select * into prior from sadhana_xp.ledger where adjustment_key=p_idempotency_key;
  if prior.id is not null then
    if prior.adjustment_of is distinct from p_transaction or prior.xp_amount<>p_delta or prior.reference<>p_reason or prior.admin_id<>a then raise exception 'Adjustment idempotency conflict'; end if;
    return prior.id;
  end if;
  insert into sadhana_xp.ledger(customer_id,kind,xp_amount,timezone,local_date,reference,adjustment_of,admin_id,adjustment_key,balance_before,balance_after)
    values(c,'adjustment',p_delta,z,(now() at time zone z)::date,p_reason,p_transaction,a,p_idempotency_key,before_balance,before_balance+p_delta) returning id into v;
  update sadhana_xp.accounts set balance=balance+p_delta where customer_id=c;
  insert into sadhana_xp.admin_audit(admin_id,action,detail) values(a,'xp_adjustment',jsonb_build_object('transactionId',v,'targetTransaction',p_transaction,'reason',p_reason,'beforeBalance',before_balance,'afterBalance',before_balance+p_delta,'idempotencyKey',p_idempotency_key));
  return v;
end $$;

revoke all on all functions in schema sadhana_xp from public,anon,authenticated,service_role;
revoke all on function public.draft_sadhana_xp_configuration(jsonb,timestamptz),public.publish_sadhana_xp_configuration(uuid,bigint),public.set_sadhana_xp_enabled(boolean,text),public.adjust_sadhana_xp(uuid,bigint,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.draft_sadhana_xp_configuration(jsonb,timestamptz),public.publish_sadhana_xp_configuration(uuid,bigint),public.set_sadhana_xp_enabled(boolean,text),public.adjust_sadhana_xp(uuid,bigint,text,uuid) to authenticated;
revoke all on function public.record_sadhana_completion(text,uuid),public.initialize_sadhana_xp_customer(text,text,bigint,integer,text),public.attest_sadhana_xp_source(text,text,uuid,uuid,text,text,numeric,numeric,jsonb,text),public.award_sadhana_xp(text,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.record_sadhana_completion(text,uuid),public.initialize_sadhana_xp_customer(text,text,bigint,integer,text),public.attest_sadhana_xp_source(text,text,uuid,uuid,text,text,numeric,numeric,jsonb,text),public.award_sadhana_xp(text,uuid,uuid) to service_role;


-- SOURCE: supabase/migrations/027_sadhana_xp_reads.sql
-- SHA256: 6df94fde70aa587f3026acce4630f4e428ebe8d47a637b43d5abbbabcd384290
-- REVIEW ONLY. All new reads are scoped RPCs; no reflection columns are queried.

create function sadhana_xp.customer_report(p_customer uuid,p_from date,p_through date,p_category text,p_page integer)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
declare a sadhana_xp.accounts%rowtype; cfg sadhana_xp.configurations%rowtype; today date; result jsonb;
begin
  if p_from is null or p_through is null or p_from>p_through or p_through-p_from>366 or p_page is null or p_page not between 1 and 10000
    or (p_category is not null and p_category not in ('meditation','japa','mantra','gratitude','scripture_reading')) then raise exception 'Invalid report filters'; end if;
  select * into a from sadhana_xp.accounts where customer_id=p_customer;
  if a.customer_id is null then return jsonb_build_object('available',false,'reason','Customer history is not reconciled'); end if;
  today:=(now() at time zone a.timezone)::date;
  select * into cfg from sadhana_xp.configurations where status='published' and effective_at<=now() order by effective_at desc limit 1;
  select jsonb_build_object('available',true,'customerId',p_customer,'timezone',a.timezone,'asOf',now(),
    'lifetimeXp',a.balance,'historyStartDate',a.history_start,'highestEarnedLevel',a.highest_level,
    'currentLevel',sadhana_xp.progress(p_customer,coalesce(cfg.document,'{"averageWindowDays":30,"levels":[]}'::jsonb),today)->'currentLevel',
    'progress',sadhana_xp.progress(p_customer,coalesce(cfg.document,'{"averageWindowDays":30,"levels":[]}'::jsonb),today),
    'todayXp',coalesce(sum(xp_amount) filter(where local_date=today),0),
    'weekXp',coalesce(sum(xp_amount) filter(where local_date>=date_trunc('week',today::timestamp)::date and local_date<=today),0),
    'monthXp',coalesce(sum(xp_amount) filter(where local_date>=date_trunc('month',today::timestamp)::date and local_date<=today),0)) into result
    from sadhana_xp.ledger where customer_id=p_customer and kind='award' and (p_category is null or category=p_category);
  return result || jsonb_build_object(
    'activityXp',(select coalesce(jsonb_agg(jsonb_build_object('category',cat,'xp',coalesce(xp,0)) order by cat),'[]')
      from unnest(array['meditation','japa','mantra','gratitude','scripture_reading']) cat
      left join (select category,sum(xp_amount) xp from sadhana_xp.ledger where customer_id=p_customer and kind='award'
        and local_date between p_from and p_through group by category) q on q.category=cat where p_category is null or cat=p_category),
    'transactions',(select coalesce(jsonb_agg(to_jsonb(q) order by q.created_at desc,q.id),'[]') from (
      select l.*,e.source_kind,e.source_id,(select min(r.idempotency_key::text) from sadhana_xp.requests r where r.ledger_id=l.id) idempotency_key
      from sadhana_xp.ledger l left join sadhana_xp.evidence e on e.id=l.evidence_id where l.customer_id=p_customer
      and l.local_date between p_from and p_through and (p_category is null or l.category=p_category)
      order by l.created_at desc,l.id limit 25 offset (p_page-1)*25) q),
    'transactionCount',(select count(*) from sadhana_xp.ledger where customer_id=p_customer and local_date between p_from and p_through and (p_category is null or category=p_category)),
    'scriptureXp',(select coalesce(jsonb_agg(to_jsonb(q)),'[]') from (
      select scripture_id,sum(xp_amount) xp from (
        select distinct r.scripture_id,l.id,l.xp_amount from sadhana_xp.reading_claims r join sadhana_xp.ledger l on l.id=r.ledger_id
        where l.customer_id=p_customer and l.local_date between p_from and p_through
          and (p_category is null or p_category='scripture_reading')) x group by scripture_id) q),
    'achievements',(select coalesce(jsonb_agg(to_jsonb(u) order by u.created_at,u.id),'[]') from sadhana_xp.unlocks u where customer_id=p_customer),
    'attempts',(select coalesce(jsonb_agg(to_jsonb(q) order by q.created_at desc,q.id),'[]') from (
      select t.* from sadhana_xp.attempts t left join sadhana_xp.evidence e on e.id=t.source_id where t.customer_id=p_customer
        and (t.created_at at time zone a.timezone)::date between p_from and p_through and (p_category is null or e.category=p_category)
      order by t.created_at desc,t.id limit 25 offset (p_page-1)*25) q),
    'daily',(select coalesce(jsonb_agg(to_jsonb(d) order by d.local_date),'[]') from sadhana_xp.daily d where customer_id=p_customer and local_date between p_from and p_through)
  );
end $$;
create function public.read_customer_sadhana_xp(p_verified_firebase_uid text,p_from date,p_through date,p_category text default null,p_page integer default 1)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
declare c uuid;
begin
  select id into c from public.users where firebase_uid=p_verified_firebase_uid;
  if c is null then raise exception 'Verified customer not found'; end if;
  return sadhana_xp.customer_report(c,p_from,p_through,p_category,p_page);
end $$;
create function public.admin_read_customer_sadhana_xp(p_firebase_uid text,p_from date,p_through date,p_category text default null,p_page integer default 1)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
begin
  perform sadhana_xp.admin_actor();
  return public.read_customer_sadhana_xp(p_firebase_uid,p_from,p_through,p_category,p_page);
end $$;
create function public.admin_sadhana_xp_analytics(p_from date,p_through date,p_category text default null,p_firebase_uid text default null)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
declare c uuid;
begin
  perform sadhana_xp.admin_actor();
  if p_from is null or p_through is null or p_from>p_through or p_through-p_from>366
    or (p_category is not null and p_category not in ('meditation','japa','mantra','gratitude','scripture_reading')) then raise exception 'Invalid analytics filters'; end if;
  if p_firebase_uid is not null then
    select id into c from public.users where firebase_uid=p_firebase_uid;
    if c is null then raise exception 'Customer not found'; end if;
  end if;
  return (with filtered as (
    select * from sadhana_xp.ledger where kind='award' and local_date between p_from and p_through
      and (p_category is null or category=p_category) and (c is null or customer_id=c)
  ) select jsonb_build_object('asOf',now(),'dateBasis','persisted customer local date',
    'distributedXp',coalesce(sum(xp_amount),0),
    'activities',(select coalesce(jsonb_agg(to_jsonb(q)),'[]') from (select category,sum(xp_amount) xp from filtered group by category) q),
    'daily',(select coalesce(jsonb_agg(to_jsonb(q) order by q.period),'[]') from (select local_date period,sum(xp_amount) xp from filtered group by 1) q),
    'weekly',(select coalesce(jsonb_agg(to_jsonb(q) order by q.period),'[]') from (select date_trunc('week',local_date::timestamp)::date period,sum(xp_amount) xp from filtered group by 1) q),
    'monthly',(select coalesce(jsonb_agg(to_jsonb(q) order by q.period),'[]') from (select date_trunc('month',local_date::timestamp)::date period,sum(xp_amount) xp from filtered group by 1) q),
    'topCustomers',(select coalesce(jsonb_agg(to_jsonb(q) order by q.xp desc,q.customer_id),'[]') from (select customer_id,sum(xp_amount) xp from filtered group by customer_id order by xp desc,customer_id limit 100) q),
    'levels',(select coalesce(jsonb_agg(to_jsonb(q)),'[]') from (select highest_level,count(*) customers from sadhana_xp.accounts where c is null or customer_id=c group by highest_level) q),
    'attemptCounts',(select coalesce(jsonb_agg(to_jsonb(q)),'[]') from (
      select t.status,t.code,count(*) attempts from sadhana_xp.attempts t join sadhana_xp.accounts a on a.customer_id=t.customer_id
      left join sadhana_xp.evidence e on e.id=t.source_id
      where (t.created_at at time zone a.timezone)::date between p_from and p_through and (c is null or t.customer_id=c)
      and (p_category is null or e.category=p_category) group by t.status,t.code) q)
  ) from filtered);
end $$;
create function public.admin_read_sadhana_xp_configuration()
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
begin
  perform sadhana_xp.admin_actor();
  return jsonb_build_object('control',(select to_jsonb(c) from sadhana_xp.control c where id=1),
    'versions',(select coalesce(jsonb_agg(to_jsonb(c) order by version desc),'[]') from sadhana_xp.configurations c),
    'audit',(select coalesce(jsonb_agg(to_jsonb(a) order by created_at desc,id),'[]') from sadhana_xp.admin_audit a));
end $$;
create function public.read_active_sadhana_xp_configuration()
returns jsonb language sql stable security definer set search_path=pg_catalog as $$
  select jsonb_build_object('version',version,'id',id,'effectiveAt',effective_at,'document',document)
    from sadhana_xp.configurations where status='published' and effective_at<=now() order by effective_at desc limit 1
$$;
revoke all on all functions in schema sadhana_xp from public,anon,authenticated,service_role;
revoke all on function public.read_customer_sadhana_xp(text,date,date,text,integer),public.read_active_sadhana_xp_configuration() from public,anon,authenticated,service_role;
grant execute on function public.read_customer_sadhana_xp(text,date,date,text,integer),public.read_active_sadhana_xp_configuration() to service_role;
revoke all on function public.admin_read_customer_sadhana_xp(text,date,date,text,integer),public.admin_sadhana_xp_analytics(date,date,text,text),public.admin_read_sadhana_xp_configuration() from public,anon,authenticated,service_role;
grant execute on function public.admin_read_customer_sadhana_xp(text,date,date,text,integer),public.admin_sadhana_xp_analytics(date,date,text,text),public.admin_read_sadhana_xp_configuration() to authenticated;


-- SOURCE: supabase/migrations/028_users_identity_security.sql
-- SHA256: bcd0943eb98f97eabcac488bad158c2ac72672385598e18c6c4f45ebf8b22eb0
-- REVIEW ONLY. Promoted deployment candidate; NOT authorized for production.
-- Do not apply until a Firebase-verified profile backend replaces browser
-- access to public.users and the remaining browser consumers are migrated.
-- Execute only after reviewing the live catalog again; no production changes
-- have been made by preparing this proposal.


drop policy if exists "Anon can insert users" on public.users;
drop policy if exists "Anon can read users" on public.users;
drop policy if exists "Anon can update users" on public.users;

do $$
begin
  if exists (
    select 1
    from pg_catalog.pg_policies
    where schemaname = 'public'
      and tablename = 'users'
  ) then
    raise exception 'Unexpected public.users policy remains; review it before proceeding';
  end if;
end
$$;

revoke all on table public.users from public, anon, authenticated;
do $$ declare c text; begin
  for c in select attname from pg_attribute where attrelid='public.users'::regclass and attnum>0 and not attisdropped loop
    execute format('revoke all (%I) on public.users from public,anon,authenticated',c);
  end loop;
end $$;
alter table public.users enable row level security;
alter table public.users force row level security;

create function public.read_verified_customer_profile(p_firebase_uid text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $function$
begin
  if p_firebase_uid is null or pg_catalog.btrim(p_firebase_uid) = '' then
    raise exception 'Verified Firebase UID is required' using errcode = '22023';
  end if;

  return (
    select pg_catalog.jsonb_build_object(
      'id', u.id,
      'full_name', u.full_name,
      'email', u.email,
      'mobile', u.mobile,
      'avatar_url', u.avatar_url,
      'day_streak', u.day_streak,
      'books_read', u.books_read,
      'events_count', u.events_count,
      'chant_count', u.chant_count
    )
    from public.users as u
    where u.firebase_uid = p_firebase_uid
  );
end
$function$;

create function public.upsert_verified_customer_profile(
  p_firebase_uid text,
  p_verified_email text,
  p_full_name text,
  p_mobile text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  result jsonb;
begin
  if p_firebase_uid is null or pg_catalog.btrim(p_firebase_uid) = '' then
    raise exception 'Verified Firebase UID is required' using errcode = '22023';
  end if;

  insert into public.users (firebase_uid, email, full_name, mobile)
  values (
    p_firebase_uid,
    nullif(pg_catalog.btrim(p_verified_email), ''),
    pg_catalog.btrim(coalesce(p_full_name, '')),
    pg_catalog.btrim(coalesce(p_mobile, ''))
  )
  on conflict (firebase_uid) do update
  set email = excluded.email,
      full_name = excluded.full_name,
      mobile = excluded.mobile
  returning pg_catalog.jsonb_build_object(
    'id', id,
    'full_name', full_name,
    'email', email,
    'mobile', mobile,
    'avatar_url', avatar_url,
    'day_streak', day_streak,
    'books_read', books_read,
    'events_count', events_count,
    'chant_count', chant_count
  )
  into result;

  return result;
end
$function$;

revoke all on function public.read_verified_customer_profile(text)
  from public, anon, authenticated;
revoke all on function public.upsert_verified_customer_profile(text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.read_verified_customer_profile(text) to service_role;
grant execute on function public.upsert_verified_customer_profile(text, text, text, text) to service_role;



-- SOURCE: supabase/migrations/029_sadhana_xp_admin.sql
-- SHA256: 835ed3a56605a328c6e7a5068930b31cddd2700e131ceec4a2ad10913d63dd74
-- LOCAL VALIDATION / REVIEW ONLY. No production execution authorized.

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


-- SOURCE: supabase/migrations/031_sadhana_xp_acceptance.sql
-- SHA256: d34330d648622e2b64131e15c6c48ebba91ad5e4d92d107b25601423e9f4aa4e
-- Review/staging only. 030 remains a separately gated customer-consumer proposal.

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


-- SOURCE: supabase/migrations/032_sadhana_xp_reconciliation_privacy.sql
-- SHA256: e489c9a803bb047a242f2475a36ea54c1e9a894dac71a18db6f1af28b26c3435
-- Review/staging candidate only. No deployment or XP activation authorized.
-- Full reconciliation material never crosses the browser boundary.

create table sadhana_xp.reconciliation_reviews (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.users(id),
  reviewed_by uuid not null references public.admin_users(id),
  reviewed_at timestamptz not null default now(),
  expires_at timestamptz not null default (now()+interval '1 hour'),
  private_report jsonb not null,
  summary jsonb not null
);
alter table sadhana_xp.reconciliation_reviews enable row level security;
revoke all on sadhana_xp.reconciliation_reviews from public,anon,authenticated,service_role;
create index xp_reconciliation_reviews_customer on sadhana_xp.reconciliation_reviews(customer_id,reviewed_at desc);
create trigger xp_reconciliation_reviews_immutable before update or delete on sadhana_xp.reconciliation_reviews
for each row execute function sadhana_xp.immutable();

create or replace function public.review_sadhana_xp_history(p_customer uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid; report jsonb; summary jsonb; token uuid:=gen_random_uuid();
begin
  actor:=sadhana_xp.admin_actor(true,false);
  begin
    -- One statement snapshot supplies both private comparison material and summary.
    report:=sadhana_xp.reconciliation_report(p_customer);
    select jsonb_build_object(
      'reviewId',token,'customerId',p_customer,'reviewedAt',now(),'expiresAt',now()+interval '1 hour',
      'status',case when report->>'sufficient'='true' then 'ready_for_approval' else 'evidence_required' end,
      'proposedOpeningBalance',report->'proposedOpeningBalance',
      'evidenceCount',count(*),'includedCount',count(*) filter(where e->>'disposition'='included'),
      'excludedCount',count(*) filter(where e->>'disposition'<>'included'),
      'exclusionReasons',coalesce((select jsonb_agg(jsonb_build_object('reason',reason,'count',n) order by reason)
        from (select case when x->>'disposition' in ('identity_unverified','client_writable','timestamp_uncertain','previously_rewarded','overlapping_evidence')
            then x->>'disposition' else 'verification_required' end reason,count(*) n
          from jsonb_array_elements(report->'evidence') x where x->>'disposition'<>'included' group by 1) reasons),'[]'::jsonb)
    ) into summary from jsonb_array_elements(report->'evidence') e;
    insert into sadhana_xp.reconciliation_reviews(id,customer_id,reviewed_by,private_report,summary)
      values(token,p_customer,actor,report,summary);
    return summary;
  exception when others then
    -- Never forward SQLERRM/DETAIL from private queries to PostgREST.
    raise exception 'Reconciliation review unavailable' using errcode='22023';
  end;
end $$;

-- Preserve the complete existing authorization, locking, stale-report, earned-level,
-- append-only approval and audit implementation, but remove its public RPC route.
alter function public.approve_sadhana_xp_reconciliation(uuid,jsonb,bigint,integer,text) set schema sadhana_xp;
alter function sadhana_xp.approve_sadhana_xp_reconciliation(uuid,jsonb,bigint,integer,text) rename to approve_reconciliation_private;
revoke all on function sadhana_xp.approve_reconciliation_private(uuid,jsonb,bigint,integer,text) from public,anon,authenticated,service_role;

create function public.approve_sadhana_xp_reconciliation(p_customer uuid,p_expected_report jsonb,p_opening_xp bigint,p_highest_level integer,p_reference text)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare review sadhana_xp.reconciliation_reviews%rowtype;
begin
  perform sadhana_xp.admin_actor(true,true);
  begin
    select * into review from sadhana_xp.reconciliation_reviews
      where id=(p_expected_report->>'reviewId')::uuid and customer_id=p_customer and expires_at>now();
    if review.id is null or review.summary is distinct from p_expected_report then
      raise exception 'Invalid review';
    end if;
    return sadhana_xp.approve_reconciliation_private(p_customer,review.private_report,p_opening_xp,p_highest_level,p_reference);
  exception when others then
    raise exception 'Reconciliation approval rejected; review current evidence and approval requirements again' using errcode='22023';
  end;
end $$;
revoke all on function public.review_sadhana_xp_history(uuid),public.approve_sadhana_xp_reconciliation(uuid,jsonb,bigint,integer,text) from public,anon,authenticated,service_role;
grant execute on function public.review_sadhana_xp_history(uuid),public.approve_sadhana_xp_reconciliation(uuid,jsonb,bigint,integer,text) to authenticated;
revoke all on all functions in schema sadhana_xp from public,anon,authenticated,service_role;


-- SOURCE: supabase/migrations/033_sadhana_xp_admin_workflows.sql
-- SHA256: b813705da6a39843797d8735b4f0bb06f98389561dbd5e88e536192692bd9bf7
-- Local candidate. Verify target migration ledger before staging. Never activate XP.

create table sadhana_xp.configuration_reviews (
 id uuid primary key default gen_random_uuid(), configuration_id uuid not null references sadhana_xp.configurations(id),
 document jsonb not null, effective_at timestamptz not null,
 reviewed_by uuid not null references public.admin_users(id), reviewed_at timestamptz not null default now()
);
alter table sadhana_xp.configuration_reviews enable row level security;
revoke all on sadhana_xp.configuration_reviews from public,anon,authenticated,service_role;
create index xp_configuration_review_version on sadhana_xp.configuration_reviews(configuration_id,reviewed_at desc);
create trigger xp_configuration_review_immutable before update or delete on sadhana_xp.configuration_reviews for each row execute function sadhana_xp.immutable();

create function public.review_sadhana_xp_configuration(p_version uuid) returns uuid
language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid; cfg sadhana_xp.configurations%rowtype; review_id uuid;
begin
 actor:=sadhana_xp.admin_actor(true,false);
 select * into cfg from sadhana_xp.configurations where id=p_version for update;
 if cfg.id is null or cfg.status<>'draft' or not isfinite(cfg.effective_at) or cfg.effective_at<=statement_timestamp() then raise exception 'Review requires a draft with a future effective instant'; end if;
 perform sadhana_xp.validate_config(cfg.document); perform sadhana_xp.validate_extended_rules(cfg.document);
 insert into sadhana_xp.configuration_reviews(configuration_id,document,effective_at,reviewed_by)
 values(cfg.id,cfg.document,cfg.effective_at,actor) returning id into review_id;
 insert into sadhana_xp.admin_audit(admin_id,action,configuration_id,detail)
 values(actor,'configuration_reviewed',cfg.id,jsonb_build_object('reviewId',review_id));
 return review_id;
end $$;

create function sadhana_xp.require_configuration_review() returns trigger
language plpgsql set search_path=pg_catalog as $$
begin
 if new.status='published' and (tg_op='INSERT' or old.status is distinct from 'published') then
  if not exists(select 1 from sadhana_xp.configuration_reviews r where r.configuration_id=new.id and r.document=new.document and r.effective_at=new.effective_at) then
   raise exception 'A current validated configuration review is required before publication';
  end if;
 end if;
 return new;
end $$;
create trigger xp_require_configuration_review before insert or update on sadhana_xp.configurations for each row execute function sadhana_xp.require_configuration_review();

-- Read the existing role-scoped configuration/audit response and add review metadata.
alter function public.admin_read_sadhana_xp_configuration() set schema sadhana_xp;
alter function sadhana_xp.admin_read_sadhana_xp_configuration() rename to configuration_history_before_033;
create function public.admin_read_sadhana_xp_configuration() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare result jsonb;
begin
 perform sadhana_xp.admin_actor();
 result:=sadhana_xp.configuration_history_before_033();
 return result||jsonb_build_object('versions',(select coalesce(jsonb_agg(v||jsonb_build_object(
  'reviewed',exists(select 1 from sadhana_xp.configuration_reviews r where r.configuration_id=(v->>'id')::uuid and r.document=v->'document' and r.effective_at=(v->>'effective_at')::timestamptz),
  'reviewed_at',(select max(reviewed_at) from sadhana_xp.configuration_reviews r where r.configuration_id=(v->>'id')::uuid and r.document=v->'document' and r.effective_at=(v->>'effective_at')::timestamptz)
 ) order by (v->>'version')::bigint desc),'[]') from jsonb_array_elements(result->'versions') v));
end $$;

-- A review UUID is also the retry key. Never repeat a committed approval/audit.
create table sadhana_xp.reconciliation_receipts (
 review_id uuid primary key references sadhana_xp.reconciliation_reviews(id),
 approval_id uuid not null unique references sadhana_xp.reconciliations(id),
 request jsonb not null, approved_by uuid not null references public.admin_users(id), created_at timestamptz not null default now()
);
alter table sadhana_xp.reconciliation_receipts enable row level security;
revoke all on sadhana_xp.reconciliation_receipts from public,anon,authenticated,service_role;
create trigger xp_reconciliation_receipt_immutable before update or delete on sadhana_xp.reconciliation_receipts for each row execute function sadhana_xp.immutable();
alter function public.approve_sadhana_xp_reconciliation(uuid,jsonb,bigint,integer,text) set schema sadhana_xp;
alter function sadhana_xp.approve_sadhana_xp_reconciliation(uuid,jsonb,bigint,integer,text) rename to approve_reconciliation_before_033;
create function public.approve_sadhana_xp_reconciliation(p_customer uuid,p_expected_report jsonb,p_opening_xp bigint,p_highest_level integer,p_reference text)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid; v_review_id uuid; receipt sadhana_xp.reconciliation_receipts%rowtype; request jsonb; approval uuid;
begin
 actor:=sadhana_xp.admin_actor(true,true);
 begin
  request:=jsonb_build_object('customer',p_customer,'report',p_expected_report,'opening',p_opening_xp,'level',p_highest_level,'reference',p_reference);
  select id into v_review_id from sadhana_xp.reconciliation_reviews where id=(p_expected_report->>'reviewId')::uuid and customer_id=p_customer for update;
  if v_review_id is null then raise exception 'Invalid review'; end if;
  select * into receipt from sadhana_xp.reconciliation_receipts where reconciliation_receipts.review_id=v_review_id;
  if receipt.approval_id is not null then
   if receipt.request is distinct from request or receipt.approved_by<>actor then raise exception 'Conflicting retry'; end if;
   return receipt.approval_id;
  end if;
  approval:=sadhana_xp.approve_reconciliation_before_033(p_customer,p_expected_report,p_opening_xp,p_highest_level,p_reference);
  insert into sadhana_xp.reconciliation_receipts(review_id,approval_id,request,approved_by) values(v_review_id,approval,request,actor);
  return approval;
 exception when others then
  raise exception 'Reconciliation approval rejected; review current evidence and approval requirements again' using errcode='22023';
 end;
end $$;

-- Phase 2 read contract includes the same verified local-date streak projection
-- used by Admin detail. This does not grant browser execution or activate sources.
create or replace function public.read_customer_sadhana_xp(p_verified_firebase_uid text,p_from date,p_through date,p_category text default null,p_page integer default 1)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
declare customer uuid; result jsonb;
begin
 select id into customer from public.users where firebase_uid=p_verified_firebase_uid;
 if customer is null then raise exception 'Verified customer not found'; end if;
 result:=sadhana_xp.customer_report(customer,p_from,p_through,p_category,p_page);
 if result->>'available'='true' then
  result:=result||jsonb_build_object('streaks',sadhana_xp.streaks(customer,p_from,p_through),
   'levelHistory',(select coalesce(jsonb_agg(jsonb_build_object('recorded_at',h.recorded_at,'achieved_level',h.achieved_level) order by h.recorded_at),'[]') from sadhana_xp.level_history h where h.customer_id=customer));
 end if;
 return result;
end $$;
revoke all on function public.read_customer_sadhana_xp(text,date,date,text,integer) from public,anon,authenticated,service_role;
grant execute on function public.read_customer_sadhana_xp(text,date,date,text,integer) to service_role;
revoke all on all functions in schema sadhana_xp from public,anon,authenticated,service_role;
revoke all on function public.review_sadhana_xp_configuration(uuid),public.admin_read_sadhana_xp_configuration(),public.approve_sadhana_xp_reconciliation(uuid,jsonb,bigint,integer,text) from public,anon,authenticated,service_role;
grant execute on function public.review_sadhana_xp_configuration(uuid),public.admin_read_sadhana_xp_configuration(),public.approve_sadhana_xp_reconciliation(uuid,jsonb,bigint,integer,text) to authenticated;


-- SOURCE: supabase/migrations/034_sadhana_xp_audit_summary.sql
-- SHA256: 2b334dc31eeb93bf65c1263804cc15f7d49ac3d83924dd893019b98bf7878ffa
-- Staging candidate only. Depends on 025/026 and the reviewed 033 package.
-- Read-only projection; existing private audit grants and Super Admin detail stay unchanged.

create function public.admin_read_sadhana_xp_audit(p_page integer default 1)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
begin
 perform sadhana_xp.admin_actor();
 if p_page is null or p_page < 1 or p_page > 1000000 then raise exception 'Invalid audit page'; end if;
 return jsonb_build_object(
  'total',(select count(*) from sadhana_xp.admin_audit),
  'rows',(select coalesce(jsonb_agg(to_jsonb(q) order by q.created_at desc,q.id),'[]'::jsonb)
   from (select id,created_at,action,configuration_id from sadhana_xp.admin_audit
    order by created_at desc,id limit 25 offset (p_page-1)*25) q));
end $$;
revoke all on function public.admin_read_sadhana_xp_audit(integer) from public,anon,authenticated,service_role;
grant execute on function public.admin_read_sadhana_xp_audit(integer) to authenticated;


-- Record only the exact migrations installed successfully in this transaction.
-- The statements array preserves source SQL; hashes are in the accompanying manifest.
insert into supabase_migrations.schema_migrations(version,name,statements) values ('025','sadhana_xp_storage',ARRAY['-- REVIEW ONLY: additive shared XP persistence. Run only after the catalog audit.
-- No legacy tables are changed. No reward rules are activated by this migration.

create schema sadhana_xp;
revoke all on schema sadhana_xp from public, anon, authenticated, service_role;

create table sadhana_xp.configurations (
  id uuid primary key default gen_random_uuid(),
  version bigint generated always as identity unique,
  status text not null default ''draft'' check (status in (''draft'',''published'')),
  document jsonb not null check (jsonb_typeof(document) = ''object''),
  effective_at timestamptz not null,
  created_by uuid not null references public.admin_users(id),
  created_at timestamptz not null default now(),
  published_by uuid references public.admin_users(id),
  published_at timestamptz,
  check ((status=''published'') = (published_by is not null and published_at is not null))
);
create unique index xp_configuration_effective on sadhana_xp.configurations(effective_at) where status=''published'';
create table sadhana_xp.control (
  id integer primary key check (id=1), revision bigint not null default 0,
  awards_enabled boolean not null default false
);
insert into sadhana_xp.control(id) values(1);
create table sadhana_xp.admin_audit (
  id uuid primary key default gen_random_uuid(), admin_id uuid not null references public.admin_users(id),
  action text not null, configuration_id uuid references sadhana_xp.configurations(id),
  detail jsonb not null default ''{}'', created_at timestamptz not null default now()
);
create table sadhana_xp.accounts (
  customer_id uuid primary key references public.users(id),
  timezone text not null, history_start date not null,
  reconciliation_reference text not null check(length(btrim(reconciliation_reference)) between 1 and 500),
  balance bigint not null default 0 check(balance between 0 and 9007199254740991),
  highest_level integer not null default 1 check(highest_level between 1 and 10),
  created_at timestamptz not null default now()
);
-- Trusted attestations, NOT another session catalogue. A source adapter must verify
-- Firebase auth + persisted ownership + server measurement provenance before calling.
create table sadhana_xp.evidence (
  id uuid primary key default gen_random_uuid(), customer_id uuid not null references public.users(id),
  source_kind text not null check(source_kind in (''meditation_session'',''chant_session'',''sadhana_session'')),
  source_id uuid not null, practice_id uuid not null references public.sadhana_practices(id),
  category text not null check(category in (''meditation'',''japa'',''mantra'',''gratitude'',''scripture_reading'')),
  method text not null check(method in (''duration'',''repetitions'',''listening'',''entries'',''reading'')),
  measured numeric not null check(measured>=0 and measured<=''9007199254740991''),
  target numeric not null check(target>0 and target<=''9007199254740991''),
  reading_units jsonb not null default ''[]'' check(jsonb_typeof(reading_units)=''array'' and jsonb_array_length(reading_units)<=1000),
  verifier_version text not null check(length(btrim(verifier_version)) between 1 and 100),
  verified_at timestamptz not null default now(),
  unique(customer_id,source_kind,source_id)
);
create table sadhana_xp.ledger (
  id uuid primary key default gen_random_uuid(), customer_id uuid not null references public.users(id),
  kind text not null check(kind in (''award'',''opening'',''adjustment'')),
  category text check(category in (''meditation'',''japa'',''mantra'',''gratitude'',''scripture_reading'')),
  evidence_id uuid unique references sadhana_xp.evidence(id),
  configuration_id uuid references sadhana_xp.configurations(id),
  xp_amount bigint not null check(xp_amount between -9007199254740991 and 9007199254740991),
  timezone text not null, local_date date not null, created_at timestamptz not null default now(),
  adjustment_key uuid unique, balance_before bigint, balance_after bigint,
  reference text, adjustment_of uuid references sadhana_xp.ledger(id), admin_id uuid references public.admin_users(id),
  check ((kind=''award'' and category is not null and evidence_id is not null and configuration_id is not null and xp_amount>=0 and adjustment_of is null and admin_id is null and reference is null)
    or (kind=''opening'' and category is null and evidence_id is null and configuration_id is null and xp_amount>=0 and reference is not null and adjustment_of is null and admin_id is null)
    or (kind=''adjustment'' and category is null and evidence_id is null and configuration_id is null and xp_amount<>0 and length(btrim(reference))>=10 and adjustment_of is not null and admin_id is not null and adjustment_key is not null and balance_before is not null and balance_after=balance_before+xp_amount))
);
create unique index xp_one_opening on sadhana_xp.ledger(customer_id) where kind=''opening'';
create index xp_customer_history on sadhana_xp.ledger(customer_id,created_at desc,id);
create index xp_activity_history on sadhana_xp.ledger(category,local_date) where kind=''award'';
-- Request aliases point to the original immutable result; rejected attempts do not
-- consume retry keys. A transaction can therefore retry once prerequisites are fixed.
create table sadhana_xp.requests (
  customer_id uuid not null references public.users(id), idempotency_key uuid not null,
  evidence_id uuid not null references sadhana_xp.evidence(id), ledger_id uuid not null references sadhana_xp.ledger(id),
  response jsonb not null, created_at timestamptz not null default now(), primary key(customer_id,idempotency_key)
);
create table sadhana_xp.attempts (
  id uuid primary key default gen_random_uuid(), customer_id uuid not null references public.users(id),
  idempotency_key uuid, source_id uuid, status text not null check(status in (''rejected'',''failed'')),
  code text not null, created_at timestamptz not null default now()
);
create index xp_attempts_customer_time on sadhana_xp.attempts(customer_id,created_at desc);
-- Verse claims are used for BOTH chapter and verse completion. This conservative
-- non-overlap rule prevents chapter/verse double rewards until a bonus rule is approved.
create table sadhana_xp.reading_claims (
  customer_id uuid not null references public.users(id), sloka_id uuid not null references public.slokas(id),
  scripture_id uuid not null references public.scriptures(id), chapter_id uuid not null references public.chapters(id),
  ledger_id uuid not null references sadhana_xp.ledger(id), primary key(customer_id,sloka_id)
);
create index xp_reading_scripture on sadhana_xp.reading_claims(scripture_id,customer_id);
create table sadhana_xp.daily (
  customer_id uuid not null references public.users(id), local_date date not null,
  meditation boolean not null default false, japa boolean not null default false,
  mantra boolean not null default false, gratitude boolean not null default false,
  scripture_reading boolean not null default false,
  completion integer not null check(completion between 0 and 100),
  complete boolean not null, formula_version integer not null default 1 check(formula_version=1),
  check(completion=(case when meditation then 35 else 0 end)+(case when japa then 35 else 0 end)+(case when mantra then 20 else 0 end)+(case when gratitude then 10 else 0 end)),
  check(complete=(completion>=60)),
  primary key(customer_id,local_date)
);
create table sadhana_xp.unlocks (
  id uuid primary key default gen_random_uuid(), customer_id uuid not null references public.users(id),
  code text not null check(length(code) between 1 and 100),
  configuration_id uuid not null references sadhana_xp.configurations(id), definition jsonb not null,
  xp_at_unlock bigint not null check(xp_at_unlock>=0), consistency_at_unlock integer not null check(consistency_at_unlock>=0),
  average_at_unlock numeric not null check(average_at_unlock between 0 and 100),
  created_at timestamptz not null default now(), unique(customer_id,code)
);

create table sadhana_xp.completions (
  evidence_id uuid primary key references sadhana_xp.evidence(id),
  customer_id uuid not null references public.users(id), category text not null,
  timezone text not null, local_date date not null, recorded_at timestamptz not null default now()
);
create table sadhana_xp.reconciliations (
  id uuid primary key default gen_random_uuid(), customer_id uuid not null references public.users(id),
  report jsonb not null, opening_xp bigint not null check(opening_xp between 0 and 9007199254740991),
  highest_level integer not null check(highest_level between 1 and 10),
  reference text not null check(length(btrim(reference))>=20),
  approved_by uuid not null references public.admin_users(id), cutoff timestamptz not null default now()
);

create function sadhana_xp.immutable() returns trigger language plpgsql
set search_path=pg_catalog as $$ begin raise exception ''XP audit records are append-only'' using errcode=''55000''; end $$;
create function sadhana_xp.guard_configuration() returns trigger language plpgsql
set search_path=pg_catalog as $$
begin
  if tg_op=''DELETE'' then raise exception ''Configuration history cannot be deleted''; end if;
  if old.status<>''draft'' or new.status<>''published'' or new.document is distinct from old.document
    or new.id<>old.id or new.version<>old.version or new.effective_at<>old.effective_at
    or new.created_by<>old.created_by or new.created_at<>old.created_at then
    raise exception ''Create a new immutable draft version instead'';
  end if;
  return new;
end $$;
create function sadhana_xp.guard_account_identity() returns trigger language plpgsql set search_path=pg_catalog as $$
begin
  if new.customer_id<>old.customer_id or new.timezone<>old.timezone or new.history_start<>old.history_start
    or new.reconciliation_reference<>old.reconciliation_reference or new.created_at<>old.created_at
    or new.highest_level<old.highest_level then raise exception ''Historical identity, timezone and earned level cannot be rewritten''; end if;
  return new;
end $$;
create trigger xp_account_identity before update on sadhana_xp.accounts for each row execute function sadhana_xp.guard_account_identity();
create trigger xp_config_immutable before update or delete on sadhana_xp.configurations for each row execute function sadhana_xp.guard_configuration();
do $$ declare t text; begin
  foreach t in array array[''completions'',''reconciliations'',''configurations'',''control'',''admin_audit'',''accounts'',''evidence'',''ledger'',''requests'',''attempts'',''reading_claims'',''daily'',''unlocks''] loop
    execute format(''alter table sadhana_xp.%I enable row level security'',t);
    execute format(''revoke all on sadhana_xp.%I from public,anon,authenticated,service_role'',t);
  end loop;
  foreach t in array array[''completions'',''reconciliations'',''admin_audit'',''evidence'',''ledger'',''requests'',''attempts'',''reading_claims'',''unlocks''] loop
    execute format(''create trigger xp_append_only before update or delete on sadhana_xp.%I for each row execute function sadhana_xp.immutable()'',t);
  end loop;
end $$;
revoke all on all sequences in schema sadhana_xp from public,anon,authenticated,service_role;
revoke all on all functions in schema sadhana_xp from public,anon,authenticated,service_role;
-- Intentional deny-all RLS: no browser table grants/policies. Access is through
-- scoped SECURITY DEFINER RPCs only. Service_role also gets no direct new-table DML.
']);
insert into supabase_migrations.schema_migrations(version,name,statements) values ('026','sadhana_xp_operations',ARRAY['-- REVIEW ONLY. Depends on 025. No functions replace existing application functions.

create function sadhana_xp.admin_actor(p_write boolean default false,p_publish boolean default false)
returns uuid language plpgsql stable security definer set search_path=pg_catalog as $$
declare a public.admin_users%rowtype;
begin
  -- Same existing ADMIN mapping as requireAdmin, against verified Supabase Auth.
  -- Customer identity NEVER uses this email mapping.
  select ad.* into a from public.admin_users ad join auth.users au on lower(au.email)=ad.email
    where au.id=auth.uid() and au.email_confirmed_at is not null and ad.is_active;
  if a.id is null or a.role not in (''viewer'',''editor'',''super_admin'')
    or (p_write and a.role not in (''editor'',''super_admin'')) or (p_publish and a.role<>''super_admin'') then
    raise exception ''Approved administrator required'' using errcode=''42501'';
  end if;
  return a.id;
end $$;

create function sadhana_xp.validate_config(d jsonb) returns void language plpgsql set search_path=pg_catalog as $$
declare c text; r jsonb; l jsonb; i integer:=0; thresholds bigint[]:=array[0,100,300,700,1500,3000,6000,12000,25000,100000];
  names text[]:=array[''Temple Entrance'',''Sacred Garden'',''Lotus Courtyard'',''Temple Hall'',''Sacred Mandapam'',''Inner Corridor'',''Divine Sanctum'',''Garbhagriha'',''Divine Light'',''Eternal Seeker''];
  codes text[]:=''{}'';
begin
  if d is null or jsonb_typeof(d)<>''object'' or jsonb_typeof(d->''rules'') is distinct from ''object''
    or jsonb_typeof(d->''levels'') is distinct from ''array'' or jsonb_array_length(d->''levels'')<>10
    or jsonb_typeof(d->''achievements'') is distinct from ''array''
    or (d->>''averageWindowDays'') is null or (d->>''averageWindowDays'')::integer not between 1 and 366
    or (d->>''minimumXp'') is null or (d->>''minimumXp'')::integer not between 0 and 100000
    or d->''weights'' is distinct from ''{"meditation":35,"japa":35,"mantra":20,"gratitude":10}''::jsonb
    or d->''completionThreshold'' is distinct from ''60''::jsonb then
    raise exception ''Incomplete configuration or changed unapproved daily formula'';
  end if;
  foreach c in array array[''meditation'',''japa'',''mantra'',''gratitude'',''scripture_reading''] loop
    r:=d->''rules''->c;
    if r is null or jsonb_typeof(r->''active'') is distinct from ''boolean'' then raise exception ''Five explicit activity rules required''; end if;
    if (r->>''active'')::boolean then
      if r->>''amount'' is null or (r->>''amount'')::integer not between 0 and 100000
        or r->>''maxPerDay'' is null or (r->>''maxPerDay'')::integer not between 1 and 1000
        or r->>''repeatPolicy'' is distinct from ''never''
        or coalesce(length(r->>''verifierVersion''),0) not between 1 and 100
        or r->>''minimumRatio'' is null or (r->>''minimumRatio'')::numeric not between 0.01 and 1 then raise exception ''Active rule is not fully approved''; end if;
      if c=''scripture_reading'' then raise exception ''Trusted reading verifier unavailable: Scripture XP must remain inactive''; end if;
      if c=''scripture_reading'' and coalesce(r->>''readingUnit'','''') not in (''verse'',''chapter'') then raise exception ''Only verified verse/chapter rules are supported; milestone/streak rules remain drafts''; end if;
      if c=''mantra'' and (r->>''minimumRatio'')::numeric<>0.8 then raise exception ''Preserve the approved mantra listening threshold''; end if;
      if c in (''japa'',''gratitude'',''scripture_reading'') and (r->>''minimumRatio'')::numeric<>1 then raise exception ''Full verified completion is required''; end if;
    end if;
  end loop;
  for l in select value from jsonb_array_elements(d->''levels'') loop
    i:=i+1;
    if (l->>''level'')::integer is distinct from i or (l->>''name'') is distinct from names[i]
      or (l->>''requiredXp'')::bigint is distinct from thresholds[i]
      or l->>''consistencyDays'' is null or (l->>''consistencyDays'')::integer not between 0 and 10000
      or l->>''averagePercent'' is null or (l->>''averagePercent'')::numeric not between 0 and 100
      or l->>''multiplier'' is null or (l->>''multiplier'')::numeric not between 0 and 1 then raise exception ''Ten complete approved level requirements are required''; end if;
  end loop;
  for l in select value from jsonb_array_elements(d->''achievements'') loop
    if coalesce(l->>''code'','''') !~ ''^[a-z0-9][a-z0-9_-]{0,99}$'' or (l->>''code'')=any(codes)
      or coalesce(length(l->>''name''),0) not between 1 and 120 or jsonb_typeof(l->''active'') is distinct from ''boolean''
      or l->>''requiredLevel'' is null or (l->>''requiredLevel'')::integer not between 1 and 10
      or l->>''requiredXp'' is null or (l->>''requiredXp'')::bigint not between 0 and 9007199254740991
      or l->>''consistencyDays'' is null or (l->>''consistencyDays'')::integer not between 0 and 10000
      or l->>''averagePercent'' is null or (l->>''averagePercent'')::numeric not between 0 and 100 then raise exception ''Invalid achievement definition''; end if;
    codes:=array_append(codes,l->>''code'');
  end loop;
end $$;

create function public.draft_sadhana_xp_configuration(p_document jsonb,p_effective_at timestamptz)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare a uuid; v uuid;
begin
  a:=sadhana_xp.admin_actor(true,false);
  if p_document is null or jsonb_typeof(p_document)<>''object'' or pg_column_size(p_document)>100000 or p_effective_at is null then raise exception ''Invalid draft''; end if;
  -- Drafts may be incomplete; full validation is mandatory at publication.
  insert into sadhana_xp.configurations(document,effective_at,created_by) values(p_document,p_effective_at,a) returning id into v;
  insert into sadhana_xp.admin_audit(admin_id,action,configuration_id) values(a,''draft_created'',v);
  return v;
end $$;
create function public.publish_sadhana_xp_configuration(p_version uuid,p_expected_revision bigint)
returns bigint language plpgsql security definer set search_path=pg_catalog as $$
declare a uuid; r bigint; cfg sadhana_xp.configurations%rowtype;
begin
  a:=sadhana_xp.admin_actor(true,true);
  select revision into r from sadhana_xp.control where id=1 for update;
  if r is distinct from p_expected_revision then raise exception ''Configuration changed; reload before publishing'' using errcode=''40001''; end if;
  select * into cfg from sadhana_xp.configurations where id=p_version for update;
  if cfg.id is null or cfg.status<>''draft'' or cfg.effective_at<statement_timestamp() then raise exception ''Choose a draft and future effective instant''; end if;
  perform sadhana_xp.validate_config(cfg.document);
  update sadhana_xp.configurations set status=''published'',published_by=a,published_at=now() where id=p_version;
  update sadhana_xp.control set revision=revision+1 where id=1;
  insert into sadhana_xp.admin_audit(admin_id,action,configuration_id) values(a,''published'',p_version);
  return r+1;
end $$;
create function public.set_sadhana_xp_enabled(p_enabled boolean,p_reason text)
returns void language plpgsql security definer set search_path=pg_catalog as $$
declare a uuid;
begin
  a:=sadhana_xp.admin_actor(true,true);
  if p_enabled is null or coalesce(length(btrim(p_reason)),0)<10 then raise exception ''An audited activation reason is required''; end if;
  update sadhana_xp.control set awards_enabled=p_enabled,revision=revision+1 where id=1;
  insert into sadhana_xp.admin_audit(admin_id,action,detail) values(a,''activation_changed'',jsonb_build_object(''enabled'',p_enabled,''reason'',p_reason));
end $$;

-- Read-only legacy snapshot. JSON preserves ambiguous totals instead of summing them.
create function sadhana_xp.reconciliation_report(p_customer uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
declare uid text; result jsonb; rows jsonb; relation text;
begin
  select firebase_uid into strict uid from public.users where id=p_customer;
  result:=jsonb_build_object(''customerId'',p_customer,''historicalXp'',''UNRESOLVED'',
    ''highestPreviouslyEarnedLevel'',''REQUIRES_REVIEW'',''uncertainTotals'',true,
    ''warnings'',jsonb_build_array(''Snapshots and event XP may overlap: never sum automatically'',
    ''UUID-only milestones require independently proven identity mapping'',
    ''Legacy writers must be frozen before approval; timestamps are not proof of no prior reward''));
  foreach relation in array array[''sadhana_progress'',''sadhana_practice_log'',''user_meditation_sessions''] loop
    if to_regclass(''public.''||relation) is null then rows:=jsonb_build_object(''unavailable'',true);
    else
      execute format(''select coalesce(jsonb_agg(to_jsonb(t)),''''[]''''::jsonb) from public.%I t where to_jsonb(t)->>''''firebase_uid''''=$1'',relation) into rows using uid;
    end if;
    result:=result||jsonb_build_object(relation,rows);
  end loop;
  result:=result||jsonb_build_object(
    ''historicalXpSnapshots'',(select coalesce(jsonb_agg(jsonb_build_object(''id'',x->''id'',''currentXp'',x->''current_xp'',''totalXp'',x->''total_xp'',''todayXp'',x->''today_xp'',''highestLevel'',x->''highest_level'',''levelNumber'',x->''level_number'')),''[]'') from jsonb_array_elements(case when jsonb_typeof(result->''sadhana_progress'')=''array'' then result->''sadhana_progress'' else ''[]''::jsonb end) x),
    ''previouslyRewardedMeditations'',(select coalesce(jsonb_agg(x),''[]'') from jsonb_array_elements(case when jsonb_typeof(result->''user_meditation_sessions'')=''array'' then result->''user_meditation_sessions'' else ''[]''::jsonb end) x where coalesce((x->>''xp_awarded'')::numeric,0)>0 or coalesce((x->>''sadhana_synced'')::boolean,false)),
    ''duplicateMeditationLogReferences'',(select coalesce(jsonb_agg(to_jsonb(q)),''[]'') from (select x->>''meditation_session_id'' source_id,count(*) records from jsonb_array_elements(case when jsonb_typeof(result->''sadhana_practice_log'')=''array'' then result->''sadhana_practice_log'' else ''[]''::jsonb end) x where x->>''meditation_session_id'' is not null group by 1 having count(*)>1) q));
  select coalesce(jsonb_agg(to_jsonb(s)),''[]'') into rows from public.chant_sessions s join public.chant_identities i on i.id=s.user_id where i.firebase_uid=uid;
  return result||jsonb_build_object(''chant_sessions'',rows,''unmappedAchievements'',''Manual identity audit required; no automatic migration'',
    ''potentialDuplicateRewards'',''Review repeated meditation_session_id, source IDs, dates/categories, xp_awarded and sadhana_synced in snapshot'');
end $$;
create function public.review_sadhana_xp_history(p_customer uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
begin perform sadhana_xp.admin_actor(true,true); return sadhana_xp.reconciliation_report(p_customer); end $$;
create function public.approve_sadhana_xp_reconciliation(p_customer uuid,p_expected_report jsonb,p_opening_xp bigint,p_highest_level integer,p_reference text)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare a uuid; r jsonb; v uuid; historical_level integer;
begin
  a:=sadhana_xp.admin_actor(true,true);
  perform 1 from public.users where id=p_customer for update;
  if exists(select 1 from sadhana_xp.accounts where customer_id=p_customer) then raise exception ''Already initialized''; end if;
  r:=sadhana_xp.reconciliation_report(p_customer);
  if r is distinct from p_expected_report then raise exception ''Legacy history changed: review again''; end if;
  select max(greatest(coalesce((x->>''highest_level'')::integer,1),coalesce((x->>''level_number'')::integer,1))) into historical_level
    from jsonb_array_elements(case when jsonb_typeof(r->''sadhana_progress'')=''array'' then r->''sadhana_progress'' else ''[]''::jsonb end) x;
  if p_highest_level<coalesce(historical_level,1) then raise exception ''Previously earned level must be preserved''; end if;
  -- Approval is an explicit human adjudication, never an inferred historical sum.
  insert into sadhana_xp.reconciliations(customer_id,report,opening_xp,highest_level,reference,approved_by)
    values(p_customer,r,p_opening_xp,p_highest_level,p_reference,a) returning id into v;
  insert into sadhana_xp.admin_audit(admin_id,action,detail) values(a,''reconciliation_approved'',jsonb_build_object(''reviewId'',v,''customerId'',p_customer,''reference'',p_reference));
  return v;
end $$;
revoke all on function public.review_sadhana_xp_history(uuid),public.approve_sadhana_xp_reconciliation(uuid,jsonb,bigint,integer,text) from public,anon,authenticated,service_role;
grant execute on function public.review_sadhana_xp_history(uuid),public.approve_sadhana_xp_reconciliation(uuid,jsonb,bigint,integer,text) to authenticated;

-- Service role only. UID/timezone/history values MUST come from the trusted
-- verifier/reconciliation workflow, never directly from a browser request.
create function public.initialize_sadhana_xp_customer(p_firebase_uid text,p_timezone text,p_opening_xp bigint,p_highest_level integer,p_reconciliation_reference text)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare c uuid; approved sadhana_xp.reconciliations%rowtype;
begin
  select id into c from public.users where firebase_uid=p_firebase_uid;
  if c is null then raise exception ''Verified customer not found''; end if;
  if not exists(select 1 from pg_timezone_names where name=p_timezone) or p_opening_xp is null or p_opening_xp not between 0 and 9007199254740991 or p_highest_level is null or p_highest_level not between 1 and 10 then raise exception ''Invalid reconciliation''; end if;
  select * into approved from sadhana_xp.reconciliations where customer_id=c and id::text=p_reconciliation_reference;
  if approved.id is null or approved.opening_xp<>p_opening_xp or approved.highest_level<>p_highest_level then raise exception ''Explicit approved reconciliation required''; end if;
  if approved.report is distinct from sadhana_xp.reconciliation_report(c) then raise exception ''Legacy history changed after approval''; end if;
  -- Fail on repeat initialization; opening balances can never be overwritten.
  insert into sadhana_xp.accounts(customer_id,timezone,history_start,reconciliation_reference,balance,highest_level)
    values(c,p_timezone,(now() at time zone p_timezone)::date,p_reconciliation_reference,p_opening_xp,p_highest_level);
  insert into sadhana_xp.ledger(customer_id,kind,xp_amount,timezone,local_date,reference)
    values(c,''opening'',p_opening_xp,p_timezone,(now() at time zone p_timezone)::date,p_reconciliation_reference);
  return c;
end $$;

create function public.attest_sadhana_xp_source(p_firebase_uid text,p_source_kind text,p_source_id uuid,p_practice_id uuid,
  p_category text,p_method text,p_measured numeric,p_target numeric,p_reading_units jsonb,p_verifier_version text)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare c uuid; source_ok boolean:=false; e uuid; previous sadhana_xp.evidence%rowtype;
begin
  select id into c from public.users where firebase_uid=p_firebase_uid;
  if c is null or not exists(select 1 from sadhana_xp.accounts where customer_id=c) then raise exception ''Reconciled customer required''; end if;
  if p_category=''scripture_reading'' then raise exception ''Trusted reading completion infrastructure unavailable''; end if;
  perform 1 from sadhana_xp.accounts where customer_id=c for update;
  select * into previous from sadhana_xp.evidence where customer_id=c and source_kind=p_source_kind and source_id=p_source_id;
  if previous.id is not null then
    if previous.practice_id is distinct from p_practice_id or previous.category is distinct from p_category
      or previous.method is distinct from p_method or previous.measured is distinct from p_measured
      or previous.target is distinct from p_target or previous.reading_units is distinct from p_reading_units
      or previous.verifier_version is distinct from p_verifier_version then raise exception ''Attestation replay conflict''; end if;
    return previous.id;
  end if;
  if not exists(select 1 from public.sadhana_practices where id=p_practice_id and category=p_category and is_active and archived_at is null) then raise exception ''Practice unavailable''; end if;
  if p_source_kind=''meditation_session'' and p_category=''meditation'' and p_method=''duration'' then
    select exists(select 1 from public.user_meditation_sessions where id=p_source_id and firebase_uid=p_firebase_uid
      and status=''completed'' and completed_at is not null and xp_awarded=0 and not sadhana_synced
      and planned_duration_seconds=p_target and elapsed_duration_seconds>=p_measured) into source_ok;
  elsif p_source_kind=''chant_session'' and p_category=''japa'' and p_method=''repetitions'' then
    select exists(select 1 from public.chant_sessions s join public.chant_identities i on i.id=s.user_id
      where s.id=p_source_id and i.firebase_uid=p_firebase_uid and s.status=''completed'' and s.completed_at is not null
      and s.target_count=p_target and s.current_count>=p_measured) into source_ok;
  elsif p_source_kind=''sadhana_session'' and p_category in (''japa'',''mantra'',''gratitude'',''scripture_reading'') then
    if to_regclass(''public.customer_sadhana_practice_sessions'') is not null then
      execute ''select exists(select 1 from public.customer_sadhana_practice_sessions where id=$1 and firebase_uid=$2 and practice_id=$3 and category=$4 and status=''''completed'''' and completed_at is not null)''
        into source_ok using p_source_id,p_firebase_uid,p_practice_id,p_category;
    end if;
  end if;
  if source_ok then
    -- Never import pre-cutover sessions as new awards. Source completion timestamps alone are insufficient.
    if p_source_kind=''meditation_session'' then select completed_at>(select created_at from sadhana_xp.accounts where customer_id=c) into source_ok from public.user_meditation_sessions where id=p_source_id;
    elsif p_source_kind=''chant_session'' then select completed_at>(select created_at from sadhana_xp.accounts where customer_id=c) into source_ok from public.chant_sessions where id=p_source_id;
    else execute ''select completed_at>$2 from public.customer_sadhana_practice_sessions where id=$1'' into source_ok using p_source_id,(select created_at from sadhana_xp.accounts where customer_id=c); end if;
  end if;
  if not coalesce(source_ok,false) then raise exception ''Source ownership/completion not verified or already rewarded''; end if;
  -- For general sessions, caller must independently verify server evidence. Checking
  -- this client-writable source row is necessary for ownership, NOT sufficient proof.
  if p_method is distinct from (case p_category when ''meditation'' then ''duration'' when ''japa'' then ''repetitions'' when ''mantra'' then ''listening'' when ''gratitude'' then ''entries'' else ''reading'' end)
    or (p_category<>''scripture_reading'' and p_reading_units is distinct from ''[]''::jsonb)
    or (p_category=''scripture_reading'' and (p_reading_units is null or jsonb_array_length(p_reading_units)=0)) then raise exception ''Invalid source attestation''; end if;
  if p_category in (''japa'',''gratitude'') and (p_measured<>trunc(p_measured) or p_target<>trunc(p_target)) then raise exception ''Integer count evidence required''; end if;
  if p_category=''scripture_reading'' and jsonb_array_length(p_reading_units)<>1 then raise exception ''One verified reading unit per source event is required''; end if;
  insert into sadhana_xp.evidence(customer_id,source_kind,source_id,practice_id,category,method,measured,target,reading_units,verifier_version)
    values(c,p_source_kind,p_source_id,p_practice_id,p_category,p_method,p_measured,p_target,p_reading_units,p_verifier_version) returning id into e;
  return e;
end $$;

create function sadhana_xp.progress(p_customer uuid,p_config jsonb,p_today date)
returns jsonb language plpgsql stable set search_path=pg_catalog as $$
declare a sadhana_xp.accounts%rowtype; cursor_day date; streak integer:=0; avg_percent numeric; level_no integer; end_day date;
begin
  select * into strict a from sadhana_xp.accounts where customer_id=p_customer;
  if exists(select 1 from sadhana_xp.daily where customer_id=p_customer and local_date=p_today and complete) then end_day:=p_today; else end_day:=p_today-1; end if;
  cursor_day:=end_day;
  while exists(select 1 from sadhana_xp.daily where customer_id=p_customer and local_date=cursor_day and complete) loop streak:=streak+1; cursor_day:=cursor_day-1; end loop;
  select coalesce(avg(coalesce(d.completion,0)),0) into avg_percent
    from generate_series(0,(p_config->>''averageWindowDays'')::integer-1) n
    left join sadhana_xp.daily d on d.customer_id=p_customer and d.local_date=end_day-n
    where end_day-n>=a.history_start;
  select greatest(a.highest_level,coalesce(max((l->>''level'')::integer),1)) into level_no
    from jsonb_array_elements(p_config->''levels'') l where (l->>''requiredXp'')::bigint<=a.balance
      and (l->>''consistencyDays'')::integer<=streak and (l->>''averagePercent'')::numeric<=avg_percent;
  return jsonb_build_object(''lifetimeXp'',a.balance,''currentLevel'',level_no,''consistencyDays'',streak,''averageCompletionPercent'',avg_percent,
    ''historyStartDate'',a.history_start,''timezone'',a.timezone,''levels'',p_config->''levels'');
end $$;

create function public.award_sadhana_xp(p_firebase_uid text,p_evidence_id uuid,p_idempotency_key uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare c uuid; a sadhana_xp.accounts%rowtype; e sadhana_xp.evidence%rowtype; cfg sadhana_xp.configurations%rowtype;
  old_request sadhana_xp.requests%rowtype; old_event uuid; r jsonb; result jsonb; projection jsonb; xp bigint; event_id uuid;
  today date; used integer; unit jsonb; verses uuid[]:=''{}''; ids uuid[]; v uuid; ch uuid; expected integer;
  item jsonb; failure_code text; error_code text;
begin
  select id into c from public.users where firebase_uid=p_firebase_uid;
  if c is null or p_evidence_id is null or p_idempotency_key is null then raise exception ''Verified identity and request required'' using errcode=''22023''; end if;
  select * into a from sadhana_xp.accounts where customer_id=c for update;
  if a.customer_id is null then raise exception ''Historical reconciliation required''; end if;
  -- Same customer lock serializes aliases, category caps, content claims and balances.
  select * into old_request from sadhana_xp.requests where customer_id=c and idempotency_key=p_idempotency_key;
  if old_request.customer_id is not null then
    if old_request.evidence_id<>p_evidence_id then error_code:=''IDEMPOTENCY_CONFLICT'';
    else return old_request.response || ''{"replayed":true}''::jsonb; end if;
  end if;
  if error_code is null then
    select * into e from sadhana_xp.evidence where id=p_evidence_id and customer_id=c;
    if e.id is null then error_code:=''SOURCE_NOT_FOUND'';
    elsif not exists(select 1 from sadhana_xp.completions where evidence_id=e.id and customer_id=c) then error_code:=''COMPLETION_REQUIRED''; end if;
  end if;
  if error_code is null then
    select id into old_event from sadhana_xp.ledger where evidence_id=e.id;
    if old_event is not null then
      select response into result from sadhana_xp.requests where ledger_id=old_event limit 1;
      insert into sadhana_xp.requests values(c,p_idempotency_key,e.id,old_event,result,now());
      return result || ''{"replayed":true}''::jsonb;
    end if;
    select * into cfg from sadhana_xp.configurations where status=''published'' and effective_at<=now() order by effective_at desc limit 1;
    if not (select awards_enabled from sadhana_xp.control where id=1) then error_code:=''AWARDS_DISABLED'';
    elsif cfg.id is null then error_code:=''CONFIGURATION_UNAVAILABLE'';
    else
      r:=cfg.document->''rules''->e.category;
      if not (r->>''active'')::boolean then error_code:=''RULE_INACTIVE'';
      elsif r->>''verifierVersion'' is distinct from e.verifier_version then error_code:=''SOURCE_VERIFIER_UNAPPROVED'';
      elsif e.measured/e.target<(r->>''minimumRatio'')::numeric then error_code:=''NOT_ELIGIBLE''; end if;
    end if;
  end if;
  if error_code is not null then
    insert into sadhana_xp.attempts(customer_id,idempotency_key,source_id,status,code) values(c,p_idempotency_key,p_evidence_id,''rejected'',error_code);
    return jsonb_build_object(''status'',''rejected'',''code'',error_code);
  end if;
  select local_date into today from sadhana_xp.completions where evidence_id=e.id;
  -- Inner exception block rolls back all attempted writes but retains a safe audit
  -- row outside that subtransaction. Network/outer transaction aborts require backend logs.
  begin
    if e.category=''scripture_reading'' then
      for unit in select value from jsonb_array_elements(e.reading_units) loop
        if unit->>''kind'' is distinct from r->>''readingUnit'' then raise exception ''READING_UNIT_UNAPPROVED'' using errcode=''P0001''; end if;
        ch:=(unit->>''chapterId'')::uuid;
        if unit->>''kind''=''verse'' then
          select array_agg(s.id) into ids from public.slokas s join public.chapters h on h.id=s.chapter_id join public.scriptures b on b.id=h.scripture_id
            where s.id=(unit->>''verseId'')::uuid and h.id=ch and s.status=''Published'' and h.status=''Published'' and b.status=''Published'';
        else
          select array_agg(s.id) into ids from public.slokas s join public.chapters h on h.id=s.chapter_id join public.scriptures b on b.id=h.scripture_id
            where h.id=ch and s.status=''Published'' and h.status=''Published'' and b.status=''Published'';
          select sloka_count into expected from public.chapters where id=ch;
          if cardinality(ids) is distinct from expected then raise exception ''READING_SCOPE_INCOMPLETE''; end if;
        end if;
        if coalesce(cardinality(ids),0)=0 then raise exception ''READING_SCOPE_INVALID''; end if;
        verses:=verses||ids;
      end loop;
      if cardinality(verses)<>(select count(distinct x) from unnest(verses) x)
        or exists(select 1 from sadhana_xp.reading_claims where customer_id=c and sloka_id=any(verses)) then raise exception ''READING_ALREADY_RECORDED''; end if;
    end if;
    projection:=sadhana_xp.progress(c,cfg.document,today);
    select count(*) into used from sadhana_xp.ledger where customer_id=c and kind=''award'' and category=e.category and local_date=today and xp_amount>0;
    xp:=case when used>=(r->>''maxPerDay'')::integer or (r->>''amount'')::integer=0 then 0
      else greatest((cfg.document->>''minimumXp'')::integer,round((r->>''amount'')::numeric * (cfg.document->''levels''->((projection->>''currentLevel'')::integer-1)->>''multiplier'')::numeric)::bigint) end;
    insert into sadhana_xp.ledger(customer_id,kind,category,evidence_id,configuration_id,xp_amount,timezone,local_date)
      values(c,''award'',e.category,e.id,cfg.id,xp,a.timezone,today) returning id into event_id;
    if e.category=''scripture_reading'' then
      insert into sadhana_xp.reading_claims(customer_id,sloka_id,scripture_id,chapter_id,ledger_id)
        select c,s.id,h.scripture_id,h.id,event_id from public.slokas s join public.chapters h on h.id=s.chapter_id where s.id=any(verses);
    end if;
    update sadhana_xp.accounts set balance=balance+xp where customer_id=c;
    projection:=sadhana_xp.progress(c,cfg.document,today);
    update sadhana_xp.accounts set highest_level=(projection->>''currentLevel'')::integer where customer_id=c;
    for item in select value from jsonb_array_elements(cfg.document->''achievements'') loop
      if (item->>''active'')::boolean and (item->>''requiredLevel'')::integer<=(projection->>''currentLevel'')::integer
        and (item->>''requiredXp'')::bigint<=(projection->>''lifetimeXp'')::bigint
        and (item->>''consistencyDays'')::integer<=(projection->>''consistencyDays'')::integer
        and (item->>''averagePercent'')::numeric<=(projection->>''averageCompletionPercent'')::numeric then
        insert into sadhana_xp.unlocks(customer_id,code,configuration_id,definition,xp_at_unlock,consistency_at_unlock,average_at_unlock)
          values(c,item->>''code'',cfg.id,item,(projection->>''lifetimeXp'')::bigint,(projection->>''consistencyDays'')::integer,(projection->>''averageCompletionPercent'')::numeric) on conflict(customer_id,code) do nothing;
      end if;
    end loop;
    result:=jsonb_build_object(''status'',''confirmed'',''transactionId'',event_id,''xpAwarded'',xp,''lifetimeXp'',projection->''lifetimeXp'',
      ''configurationVersion'',cfg.version,''localDate'',today,''timezone'',a.timezone,''progress'',projection,''replayed'',false);
    insert into sadhana_xp.requests(customer_id,idempotency_key,evidence_id,ledger_id,response) values(c,p_idempotency_key,e.id,event_id,result);
    return result;
  exception when others then
    failure_code:=case when sqlerrm in (''READING_ALREADY_RECORDED'',''READING_UNIT_UNAPPROVED'',''READING_SCOPE_INVALID'',''READING_SCOPE_INCOMPLETE'') then sqlerrm else ''AWARD_TRANSACTION_FAILED'' end;
    insert into sadhana_xp.attempts(customer_id,idempotency_key,source_id,status,code) values(c,p_idempotency_key,e.id,case when failure_code=''AWARD_TRANSACTION_FAILED'' then ''failed'' else ''rejected'' end,failure_code);
    return jsonb_build_object(''status'',case when failure_code=''AWARD_TRANSACTION_FAILED'' then ''failed'' else ''rejected'' end,''code'',failure_code);
  end;
end $$;

create function sadhana_xp.refresh_progress(c uuid,today date) returns void
language plpgsql set search_path=pg_catalog as $$
declare cfg sadhana_xp.configurations%rowtype; projection jsonb; item jsonb;
begin
  select * into cfg from sadhana_xp.configurations where status=''published'' and effective_at<=now() order by effective_at desc limit 1;
  if cfg.id is null then return; end if;
    projection:=sadhana_xp.progress(c,cfg.document,today);
    update sadhana_xp.accounts set highest_level=(projection->>''currentLevel'')::integer where customer_id=c;
    for item in select value from jsonb_array_elements(cfg.document->''achievements'') loop
      if (item->>''active'')::boolean and (item->>''requiredLevel'')::integer<=(projection->>''currentLevel'')::integer
        and (item->>''requiredXp'')::bigint<=(projection->>''lifetimeXp'')::bigint
        and (item->>''consistencyDays'')::integer<=(projection->>''consistencyDays'')::integer
        and (item->>''averagePercent'')::numeric<=(projection->>''averageCompletionPercent'')::numeric then
        insert into sadhana_xp.unlocks(customer_id,code,configuration_id,definition,xp_at_unlock,consistency_at_unlock,average_at_unlock)
          values(c,item->>''code'',cfg.id,item,(projection->>''lifetimeXp'')::bigint,(projection->>''consistencyDays'')::integer,(projection->>''averageCompletionPercent'')::numeric) on conflict(customer_id,code) do nothing;
      end if;
    end loop;
end $$;

create function public.record_sadhana_completion(p_firebase_uid text,p_evidence_id uuid)
returns void language plpgsql security definer set search_path=pg_catalog as $$
declare c uuid; a sadhana_xp.accounts%rowtype; e sadhana_xp.evidence%rowtype; day date;
begin
  select id into c from public.users where firebase_uid=p_firebase_uid;
  select * into strict a from sadhana_xp.accounts where customer_id=c for update;
  select * into strict e from sadhana_xp.evidence where id=p_evidence_id and customer_id=c;
  if e.category=''scripture_reading'' then raise exception ''Trusted reading completion infrastructure unavailable''; end if;
  if e.measured/e.target < (case when e.category=''mantra'' then 0.8 else 1 end) then raise exception ''Verified practice incomplete''; end if;
  if exists(select 1 from sadhana_xp.completions where evidence_id=e.id) then return; end if;
  day:=(e.verified_at at time zone a.timezone)::date;
  insert into sadhana_xp.completions values(e.id,c,e.category,a.timezone,day,now());
  insert into sadhana_xp.daily(customer_id,local_date,completion,complete) values(c,day,0,false) on conflict do nothing;
  -- Compute all columns in one update so formula constraints hold at every statement.
  update sadhana_xp.daily d set meditation=q.m,japa=q.j,mantra=q.n,gratitude=q.g,
    completion=q.score,complete=q.score>=60
  from (select m,j,n,g,35*m::int+35*j::int+20*n::int+10*g::int score from
    (select bool_or(category=''meditation'') m,bool_or(category=''japa'') j,
      bool_or(category=''mantra'') n,bool_or(category=''gratitude'') g
     from sadhana_xp.completions where customer_id=c and local_date=day) flags) q
  where d.customer_id=c and d.local_date=day;
  perform sadhana_xp.refresh_progress(c,day);
end $$;

create function public.adjust_sadhana_xp(p_transaction uuid,p_delta bigint,p_reason text,p_idempotency_key uuid)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare a uuid; c uuid; z text; v uuid; before_balance bigint; prior sadhana_xp.ledger%rowtype;
begin
  a:=sadhana_xp.admin_actor(true,true);
  if p_idempotency_key is null or p_delta is null or p_delta=0 or coalesce(length(btrim(p_reason)),0)<20 then raise exception ''Unique key and meaningful correction reason required''; end if;
  select customer_id into c from sadhana_xp.ledger where id=p_transaction;
  if c is null then raise exception ''Valid target transaction required''; end if;
  select timezone,balance into strict z,before_balance from sadhana_xp.accounts where customer_id=c for update;
  select * into prior from sadhana_xp.ledger where adjustment_key=p_idempotency_key;
  if prior.id is not null then
    if prior.adjustment_of is distinct from p_transaction or prior.xp_amount<>p_delta or prior.reference<>p_reason or prior.admin_id<>a then raise exception ''Adjustment idempotency conflict''; end if;
    return prior.id;
  end if;
  insert into sadhana_xp.ledger(customer_id,kind,xp_amount,timezone,local_date,reference,adjustment_of,admin_id,adjustment_key,balance_before,balance_after)
    values(c,''adjustment'',p_delta,z,(now() at time zone z)::date,p_reason,p_transaction,a,p_idempotency_key,before_balance,before_balance+p_delta) returning id into v;
  update sadhana_xp.accounts set balance=balance+p_delta where customer_id=c;
  insert into sadhana_xp.admin_audit(admin_id,action,detail) values(a,''xp_adjustment'',jsonb_build_object(''transactionId'',v,''targetTransaction'',p_transaction,''reason'',p_reason,''beforeBalance'',before_balance,''afterBalance'',before_balance+p_delta,''idempotencyKey'',p_idempotency_key));
  return v;
end $$;

revoke all on all functions in schema sadhana_xp from public,anon,authenticated,service_role;
revoke all on function public.draft_sadhana_xp_configuration(jsonb,timestamptz),public.publish_sadhana_xp_configuration(uuid,bigint),public.set_sadhana_xp_enabled(boolean,text),public.adjust_sadhana_xp(uuid,bigint,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.draft_sadhana_xp_configuration(jsonb,timestamptz),public.publish_sadhana_xp_configuration(uuid,bigint),public.set_sadhana_xp_enabled(boolean,text),public.adjust_sadhana_xp(uuid,bigint,text,uuid) to authenticated;
revoke all on function public.record_sadhana_completion(text,uuid),public.initialize_sadhana_xp_customer(text,text,bigint,integer,text),public.attest_sadhana_xp_source(text,text,uuid,uuid,text,text,numeric,numeric,jsonb,text),public.award_sadhana_xp(text,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.record_sadhana_completion(text,uuid),public.initialize_sadhana_xp_customer(text,text,bigint,integer,text),public.attest_sadhana_xp_source(text,text,uuid,uuid,text,text,numeric,numeric,jsonb,text),public.award_sadhana_xp(text,uuid,uuid) to service_role;
']);
insert into supabase_migrations.schema_migrations(version,name,statements) values ('027','sadhana_xp_reads',ARRAY['-- REVIEW ONLY. All new reads are scoped RPCs; no reflection columns are queried.

create function sadhana_xp.customer_report(p_customer uuid,p_from date,p_through date,p_category text,p_page integer)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
declare a sadhana_xp.accounts%rowtype; cfg sadhana_xp.configurations%rowtype; today date; result jsonb;
begin
  if p_from is null or p_through is null or p_from>p_through or p_through-p_from>366 or p_page is null or p_page not between 1 and 10000
    or (p_category is not null and p_category not in (''meditation'',''japa'',''mantra'',''gratitude'',''scripture_reading'')) then raise exception ''Invalid report filters''; end if;
  select * into a from sadhana_xp.accounts where customer_id=p_customer;
  if a.customer_id is null then return jsonb_build_object(''available'',false,''reason'',''Customer history is not reconciled''); end if;
  today:=(now() at time zone a.timezone)::date;
  select * into cfg from sadhana_xp.configurations where status=''published'' and effective_at<=now() order by effective_at desc limit 1;
  select jsonb_build_object(''available'',true,''customerId'',p_customer,''timezone'',a.timezone,''asOf'',now(),
    ''lifetimeXp'',a.balance,''historyStartDate'',a.history_start,''highestEarnedLevel'',a.highest_level,
    ''currentLevel'',sadhana_xp.progress(p_customer,coalesce(cfg.document,''{"averageWindowDays":30,"levels":[]}''::jsonb),today)->''currentLevel'',
    ''progress'',sadhana_xp.progress(p_customer,coalesce(cfg.document,''{"averageWindowDays":30,"levels":[]}''::jsonb),today),
    ''todayXp'',coalesce(sum(xp_amount) filter(where local_date=today),0),
    ''weekXp'',coalesce(sum(xp_amount) filter(where local_date>=date_trunc(''week'',today::timestamp)::date and local_date<=today),0),
    ''monthXp'',coalesce(sum(xp_amount) filter(where local_date>=date_trunc(''month'',today::timestamp)::date and local_date<=today),0)) into result
    from sadhana_xp.ledger where customer_id=p_customer and kind=''award'' and (p_category is null or category=p_category);
  return result || jsonb_build_object(
    ''activityXp'',(select coalesce(jsonb_agg(jsonb_build_object(''category'',cat,''xp'',coalesce(xp,0)) order by cat),''[]'')
      from unnest(array[''meditation'',''japa'',''mantra'',''gratitude'',''scripture_reading'']) cat
      left join (select category,sum(xp_amount) xp from sadhana_xp.ledger where customer_id=p_customer and kind=''award''
        and local_date between p_from and p_through group by category) q on q.category=cat where p_category is null or cat=p_category),
    ''transactions'',(select coalesce(jsonb_agg(to_jsonb(q) order by q.created_at desc,q.id),''[]'') from (
      select l.*,e.source_kind,e.source_id,(select min(r.idempotency_key::text) from sadhana_xp.requests r where r.ledger_id=l.id) idempotency_key
      from sadhana_xp.ledger l left join sadhana_xp.evidence e on e.id=l.evidence_id where l.customer_id=p_customer
      and l.local_date between p_from and p_through and (p_category is null or l.category=p_category)
      order by l.created_at desc,l.id limit 25 offset (p_page-1)*25) q),
    ''transactionCount'',(select count(*) from sadhana_xp.ledger where customer_id=p_customer and local_date between p_from and p_through and (p_category is null or category=p_category)),
    ''scriptureXp'',(select coalesce(jsonb_agg(to_jsonb(q)),''[]'') from (
      select scripture_id,sum(xp_amount) xp from (
        select distinct r.scripture_id,l.id,l.xp_amount from sadhana_xp.reading_claims r join sadhana_xp.ledger l on l.id=r.ledger_id
        where l.customer_id=p_customer and l.local_date between p_from and p_through
          and (p_category is null or p_category=''scripture_reading'')) x group by scripture_id) q),
    ''achievements'',(select coalesce(jsonb_agg(to_jsonb(u) order by u.created_at,u.id),''[]'') from sadhana_xp.unlocks u where customer_id=p_customer),
    ''attempts'',(select coalesce(jsonb_agg(to_jsonb(q) order by q.created_at desc,q.id),''[]'') from (
      select t.* from sadhana_xp.attempts t left join sadhana_xp.evidence e on e.id=t.source_id where t.customer_id=p_customer
        and (t.created_at at time zone a.timezone)::date between p_from and p_through and (p_category is null or e.category=p_category)
      order by t.created_at desc,t.id limit 25 offset (p_page-1)*25) q),
    ''daily'',(select coalesce(jsonb_agg(to_jsonb(d) order by d.local_date),''[]'') from sadhana_xp.daily d where customer_id=p_customer and local_date between p_from and p_through)
  );
end $$;
create function public.read_customer_sadhana_xp(p_verified_firebase_uid text,p_from date,p_through date,p_category text default null,p_page integer default 1)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
declare c uuid;
begin
  select id into c from public.users where firebase_uid=p_verified_firebase_uid;
  if c is null then raise exception ''Verified customer not found''; end if;
  return sadhana_xp.customer_report(c,p_from,p_through,p_category,p_page);
end $$;
create function public.admin_read_customer_sadhana_xp(p_firebase_uid text,p_from date,p_through date,p_category text default null,p_page integer default 1)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
begin
  perform sadhana_xp.admin_actor();
  return public.read_customer_sadhana_xp(p_firebase_uid,p_from,p_through,p_category,p_page);
end $$;
create function public.admin_sadhana_xp_analytics(p_from date,p_through date,p_category text default null,p_firebase_uid text default null)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
declare c uuid;
begin
  perform sadhana_xp.admin_actor();
  if p_from is null or p_through is null or p_from>p_through or p_through-p_from>366
    or (p_category is not null and p_category not in (''meditation'',''japa'',''mantra'',''gratitude'',''scripture_reading'')) then raise exception ''Invalid analytics filters''; end if;
  if p_firebase_uid is not null then
    select id into c from public.users where firebase_uid=p_firebase_uid;
    if c is null then raise exception ''Customer not found''; end if;
  end if;
  return (with filtered as (
    select * from sadhana_xp.ledger where kind=''award'' and local_date between p_from and p_through
      and (p_category is null or category=p_category) and (c is null or customer_id=c)
  ) select jsonb_build_object(''asOf'',now(),''dateBasis'',''persisted customer local date'',
    ''distributedXp'',coalesce(sum(xp_amount),0),
    ''activities'',(select coalesce(jsonb_agg(to_jsonb(q)),''[]'') from (select category,sum(xp_amount) xp from filtered group by category) q),
    ''daily'',(select coalesce(jsonb_agg(to_jsonb(q) order by q.period),''[]'') from (select local_date period,sum(xp_amount) xp from filtered group by 1) q),
    ''weekly'',(select coalesce(jsonb_agg(to_jsonb(q) order by q.period),''[]'') from (select date_trunc(''week'',local_date::timestamp)::date period,sum(xp_amount) xp from filtered group by 1) q),
    ''monthly'',(select coalesce(jsonb_agg(to_jsonb(q) order by q.period),''[]'') from (select date_trunc(''month'',local_date::timestamp)::date period,sum(xp_amount) xp from filtered group by 1) q),
    ''topCustomers'',(select coalesce(jsonb_agg(to_jsonb(q) order by q.xp desc,q.customer_id),''[]'') from (select customer_id,sum(xp_amount) xp from filtered group by customer_id order by xp desc,customer_id limit 100) q),
    ''levels'',(select coalesce(jsonb_agg(to_jsonb(q)),''[]'') from (select highest_level,count(*) customers from sadhana_xp.accounts where c is null or customer_id=c group by highest_level) q),
    ''attemptCounts'',(select coalesce(jsonb_agg(to_jsonb(q)),''[]'') from (
      select t.status,t.code,count(*) attempts from sadhana_xp.attempts t join sadhana_xp.accounts a on a.customer_id=t.customer_id
      left join sadhana_xp.evidence e on e.id=t.source_id
      where (t.created_at at time zone a.timezone)::date between p_from and p_through and (c is null or t.customer_id=c)
      and (p_category is null or e.category=p_category) group by t.status,t.code) q)
  ) from filtered);
end $$;
create function public.admin_read_sadhana_xp_configuration()
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
begin
  perform sadhana_xp.admin_actor();
  return jsonb_build_object(''control'',(select to_jsonb(c) from sadhana_xp.control c where id=1),
    ''versions'',(select coalesce(jsonb_agg(to_jsonb(c) order by version desc),''[]'') from sadhana_xp.configurations c),
    ''audit'',(select coalesce(jsonb_agg(to_jsonb(a) order by created_at desc,id),''[]'') from sadhana_xp.admin_audit a));
end $$;
create function public.read_active_sadhana_xp_configuration()
returns jsonb language sql stable security definer set search_path=pg_catalog as $$
  select jsonb_build_object(''version'',version,''id'',id,''effectiveAt'',effective_at,''document'',document)
    from sadhana_xp.configurations where status=''published'' and effective_at<=now() order by effective_at desc limit 1
$$;
revoke all on all functions in schema sadhana_xp from public,anon,authenticated,service_role;
revoke all on function public.read_customer_sadhana_xp(text,date,date,text,integer),public.read_active_sadhana_xp_configuration() from public,anon,authenticated,service_role;
grant execute on function public.read_customer_sadhana_xp(text,date,date,text,integer),public.read_active_sadhana_xp_configuration() to service_role;
revoke all on function public.admin_read_customer_sadhana_xp(text,date,date,text,integer),public.admin_sadhana_xp_analytics(date,date,text,text),public.admin_read_sadhana_xp_configuration() from public,anon,authenticated,service_role;
grant execute on function public.admin_read_customer_sadhana_xp(text,date,date,text,integer),public.admin_sadhana_xp_analytics(date,date,text,text),public.admin_read_sadhana_xp_configuration() to authenticated;
']);
insert into supabase_migrations.schema_migrations(version,name,statements) values ('028','users_identity_security',ARRAY['-- REVIEW ONLY. Promoted deployment candidate; NOT authorized for production.
-- Do not apply until a Firebase-verified profile backend replaces browser
-- access to public.users and the remaining browser consumers are migrated.
-- Execute only after reviewing the live catalog again; no production changes
-- have been made by preparing this proposal.


drop policy if exists "Anon can insert users" on public.users;
drop policy if exists "Anon can read users" on public.users;
drop policy if exists "Anon can update users" on public.users;

do $$
begin
  if exists (
    select 1
    from pg_catalog.pg_policies
    where schemaname = ''public''
      and tablename = ''users''
  ) then
    raise exception ''Unexpected public.users policy remains; review it before proceeding'';
  end if;
end
$$;

revoke all on table public.users from public, anon, authenticated;
do $$ declare c text; begin
  for c in select attname from pg_attribute where attrelid=''public.users''::regclass and attnum>0 and not attisdropped loop
    execute format(''revoke all (%I) on public.users from public,anon,authenticated'',c);
  end loop;
end $$;
alter table public.users enable row level security;
alter table public.users force row level security;

create function public.read_verified_customer_profile(p_firebase_uid text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $function$
begin
  if p_firebase_uid is null or pg_catalog.btrim(p_firebase_uid) = '''' then
    raise exception ''Verified Firebase UID is required'' using errcode = ''22023'';
  end if;

  return (
    select pg_catalog.jsonb_build_object(
      ''id'', u.id,
      ''full_name'', u.full_name,
      ''email'', u.email,
      ''mobile'', u.mobile,
      ''avatar_url'', u.avatar_url,
      ''day_streak'', u.day_streak,
      ''books_read'', u.books_read,
      ''events_count'', u.events_count,
      ''chant_count'', u.chant_count
    )
    from public.users as u
    where u.firebase_uid = p_firebase_uid
  );
end
$function$;

create function public.upsert_verified_customer_profile(
  p_firebase_uid text,
  p_verified_email text,
  p_full_name text,
  p_mobile text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  result jsonb;
begin
  if p_firebase_uid is null or pg_catalog.btrim(p_firebase_uid) = '''' then
    raise exception ''Verified Firebase UID is required'' using errcode = ''22023'';
  end if;

  insert into public.users (firebase_uid, email, full_name, mobile)
  values (
    p_firebase_uid,
    nullif(pg_catalog.btrim(p_verified_email), ''''),
    pg_catalog.btrim(coalesce(p_full_name, '''')),
    pg_catalog.btrim(coalesce(p_mobile, ''''))
  )
  on conflict (firebase_uid) do update
  set email = excluded.email,
      full_name = excluded.full_name,
      mobile = excluded.mobile
  returning pg_catalog.jsonb_build_object(
    ''id'', id,
    ''full_name'', full_name,
    ''email'', email,
    ''mobile'', mobile,
    ''avatar_url'', avatar_url,
    ''day_streak'', day_streak,
    ''books_read'', books_read,
    ''events_count'', events_count,
    ''chant_count'', chant_count
  )
  into result;

  return result;
end
$function$;

revoke all on function public.read_verified_customer_profile(text)
  from public, anon, authenticated;
revoke all on function public.upsert_verified_customer_profile(text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.read_verified_customer_profile(text) to service_role;
grant execute on function public.upsert_verified_customer_profile(text, text, text, text) to service_role;

']);
insert into supabase_migrations.schema_migrations(version,name,statements) values ('029','sadhana_xp_admin',ARRAY['-- LOCAL VALIDATION / REVIEW ONLY. No production execution authorized.

-- Phase-one processing interlock applies even to direct RPC calls.
create or replace function public.set_sadhana_xp_enabled(p_enabled boolean,p_reason text)
returns void language plpgsql security definer set search_path=pg_catalog as $$
declare a uuid;
begin
  a:=sadhana_xp.admin_actor(true,true);
  if p_enabled is distinct from false then raise exception ''Customer phase and trusted source approval required''; end if;
  if coalesce(length(btrim(p_reason)),0)<10 then raise exception ''Reason required''; end if;
  update sadhana_xp.control set awards_enabled=false,revision=revision+1 where id=1;
  insert into sadhana_xp.admin_audit(admin_id,action,detail) values(a,''activation_disabled'',jsonb_build_object(''reason'',p_reason));
end $$;
update sadhana_xp.control set awards_enabled=false where id=1;
-- No customer-facing award or completion capability in the Admin phase.
revoke execute on function public.attest_sadhana_xp_source(text,text,uuid,uuid,text,text,numeric,numeric,jsonb,text),public.record_sadhana_completion(text,uuid),public.award_sadhana_xp(text,uuid,uuid) from service_role;

create function sadhana_xp.guard_admin_phase_publication() returns trigger language plpgsql set search_path=pg_catalog as $$
begin
  if new.status=''published'' and exists(select 1 from jsonb_each(new.document->''rules'') r where r.value->>''active''=''true'') then
    raise exception ''Trusted activity sources are not approved; publish inactive rules only'';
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
  result:=jsonb_build_object(''customerId'',p_customer,''historicalXp'',''UNRESOLVED'',''uncertainTotals'',true,
    ''warnings'',jsonb_build_array(''Legacy evidence is unverified; never sum snapshots and logs'',''Freeze legacy writers before approval'',''Timestamps and identity mappings require independent review''));
  foreach relation in array array[''sadhana_progress'',''sadhana_practice_log'',''user_meditation_sessions''] loop
    if to_regclass(''public.''||relation) is null then rows:=jsonb_build_object(''unavailable'',true);
    else
      execute format(''select coalesce(jsonb_agg(jsonb_build_object(
        ''''id'''',to_jsonb(t)->''''id'''',''''user_id'''',to_jsonb(t)->''''user_id'''',
        ''''firebase_uid'''',to_jsonb(t)->''''firebase_uid'''',''''current_xp'''',to_jsonb(t)->''''current_xp'''',
        ''''total_xp'''',to_jsonb(t)->''''total_xp'''',''''xp_awarded'''',to_jsonb(t)->''''xp_awarded'''',
        ''''highest_level'''',to_jsonb(t)->''''highest_level'''',''''level_number'''',to_jsonb(t)->''''level_number'''',
        ''''meditation_session_id'''',to_jsonb(t)->''''meditation_session_id'''',
        ''''logged_at'''',to_jsonb(t)->''''logged_at'''',''''updated_at'''',to_jsonb(t)->''''updated_at'''',
        ''''completed_at'''',to_jsonb(t)->''''completed_at'''',''''status'''',to_jsonb(t)->''''status'''',
        ''''sadhana_synced'''',to_jsonb(t)->''''sadhana_synced''''
      ) order by to_jsonb(t)->>''''id''''),''''[]''''::jsonb) from public.%I t
      where to_jsonb(t)->>''''firebase_uid''''=$1 or to_jsonb(t)->>''''user_id''''=$2'',relation) into rows using uid,p_customer::text;
    end if;
    result:=result||jsonb_build_object(relation,rows);
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object(''id'',s.id,''status'',s.status,''completed_at'',s.completed_at,
    ''target_count'',s.target_count,''current_count'',s.current_count) order by s.id),''[]'') into rows
    from public.chant_sessions s join public.chant_identities i on i.id=s.user_id where i.firebase_uid=uid;
  return result||jsonb_build_object(''chant_sessions'',rows,''unmappedAchievements'',''Independent identity review required'',
    ''proposedOpeningBalance'',null,''approvedEvidenceAvailable'',false,
    ''diagnostics'',jsonb_build_object(
      ''identityConflicts'',(select coalesce(jsonb_agg(jsonb_build_object(''source'',r.key,''id'',x->''id'',''reason'',''Firebase mapping missing or different'')),''[]'')
        from jsonb_each(result) r cross join lateral jsonb_array_elements(case when jsonb_typeof(r.value)=''array'' then r.value else ''[]''::jsonb end) x
        where r.key in (''sadhana_progress'',''sadhana_practice_log'',''user_meditation_sessions'') and x->>''firebase_uid'' is distinct from uid),
      ''duplicateMeditationReferences'',(select coalesce(jsonb_agg(to_jsonb(d)),''[]'') from (
        select x->>''meditation_session_id'' source_id,count(*) records from jsonb_array_elements(case when jsonb_typeof(result->''sadhana_practice_log'')=''array'' then result->''sadhana_practice_log'' else ''[]''::jsonb end) x
        where x->>''meditation_session_id'' is not null group by 1 having count(*)>1) d),
      ''timestampVerification'',''All legacy timestamps are unverified until independent provenance approval; presence alone is insufficient'',
      ''balanceDecision'',''No approved deduplicated evidence set exists; no opening balance is inferred''));
end $$;
create or replace function public.review_sadhana_xp_history(p_customer uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
begin perform sadhana_xp.admin_actor(true,false); return sadhana_xp.reconciliation_report(p_customer); end $$;

-- Serialize historical adjudication with every legacy writer, including service jobs.
create function sadhana_xp.lock_legacy_history() returns void language plpgsql set search_path=pg_catalog as $$
declare relation text;
begin
  foreach relation in array array[''sadhana_progress'',''sadhana_practice_log'',''user_meditation_sessions'',''chant_identities'',''chant_sessions''] loop
    if to_regclass(''public.''||relation) is not null then execute format(''lock table public.%I in share mode'',relation); end if;
  end loop;
end $$;
revoke all on function sadhana_xp.lock_legacy_history() from public,anon,authenticated,service_role;

create or replace function public.admin_read_sadhana_xp_configuration()
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
declare a uuid; is_super boolean;
begin
  a:=sadhana_xp.admin_actor();
  select role=''super_admin'' into is_super from public.admin_users where id=a;
  return jsonb_build_object(''control'',(select to_jsonb(c) from sadhana_xp.control c where id=1),
    ''versions'',(select coalesce(jsonb_agg(to_jsonb(c) order by version desc),''[]'') from sadhana_xp.configurations c),
    ''audit'',case when is_super then (select coalesce(jsonb_agg(to_jsonb(audit_row) order by created_at desc,id),''[]'') from sadhana_xp.admin_audit audit_row) else ''[]''::jsonb end);
end $$;

create function public.validate_sadhana_xp_configuration(p_document jsonb)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
begin
  perform sadhana_xp.admin_actor(true,false);
  begin
    perform sadhana_xp.validate_config(p_document);
    return jsonb_build_object(''valid'',true,''historicalEventsChanged'',0,''activation'',''blocked pending trusted source review'');
  exception when others then return jsonb_build_object(''valid'',false,''reason'',sqlerrm); end;
end $$;

create function public.admin_sadhana_xp_customers(p_search text default '''',p_page integer default 1,p_level integer default null)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
begin
  perform sadhana_xp.admin_actor();
  if p_page is null or p_page not between 1 and 10000 or p_search is null or length(p_search)>128
    or (p_level is not null and p_level not between 1 and 10) then raise exception ''Invalid filters''; end if;
  return (with filtered as (
    select u.id customer_id,u.firebase_uid,to_jsonb(u)->>''full_name'' display_name,a.balance verified_xp,
      a.highest_level,a.timezone,a.history_start,
      case when a.customer_id is null then ''unreconciled'' else ''approved'' end reconciliation_status,
      (select max(recorded_at) from sadhana_xp.completions where customer_id=u.id) last_activity,
      (select count(*) from sadhana_xp.unlocks where customer_id=u.id) achievement_count
    from public.users u left join sadhana_xp.accounts a on a.customer_id=u.id
    where (p_search='''' or u.id::text=p_search or u.firebase_uid=p_search or position(lower(p_search) in lower(coalesce(to_jsonb(u)->>''full_name'','''')))>0)
      and (p_level is null or a.highest_level=p_level)
  ) select jsonb_build_object(''total'',(select count(*) from filtered),''rows'',
    (select coalesce(jsonb_agg(to_jsonb(q) order by q.customer_id),''[]'') from (select * from filtered order by customer_id limit 25 offset (p_page-1)*25) q)));
end $$;

create function public.admin_sadhana_xp_ledger(p_from date,p_through date,p_category text default null,p_customer uuid default null,p_page integer default 1)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
begin
  perform sadhana_xp.admin_actor();
  if p_from is null or p_through is null or p_from>p_through or p_through-p_from>366 or p_page is null or p_page not between 1 and 10000
    or (p_category is not null and p_category not in (''meditation'',''japa'',''mantra'',''gratitude'',''scripture_reading'')) then raise exception ''Invalid ledger filters''; end if;
  return (with filtered as (
    select l.*,e.source_kind,e.source_id,c.version configuration_version,
      (select min(idempotency_key::text) from sadhana_xp.requests where ledger_id=l.id) idempotency_key,
      case when l.kind=''award'' then ''verified'' else ''admin approved'' end verification_status
    from sadhana_xp.ledger l left join sadhana_xp.evidence e on e.id=l.evidence_id left join sadhana_xp.configurations c on c.id=l.configuration_id
    where l.local_date between p_from and p_through and (p_category is null or l.category=p_category) and (p_customer is null or l.customer_id=p_customer)
  ) select jsonb_build_object(''total'',(select count(*) from filtered),''rows'',
    (select coalesce(jsonb_agg(to_jsonb(q) order by created_at desc,id),''[]'') from (select * from filtered order by created_at desc,id limit 25 offset (p_page-1)*25) q)));
end $$;

create function public.admin_sadhana_xp_overview(p_from date,p_through date,p_category text default null)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
declare result jsonb;
begin
  result:=public.admin_sadhana_xp_analytics(p_from,p_through,p_category,null);
  return result||jsonb_build_object(
    ''registeredCustomers'',(select count(*) from public.users),
    ''verifiedPractitioners'',(select count(distinct customer_id) from sadhana_xp.completions),
    ''verifiedLifetimeIssued'',(select coalesce(sum(xp_amount),0) from sadhana_xp.ledger where kind=''award''),
    ''approvedOpeningXp'',(select coalesce(sum(xp_amount),0) from sadhana_xp.ledger where kind=''opening''),
    ''adjustmentXp'',(select coalesce(sum(xp_amount),0) from sadhana_xp.ledger where kind=''adjustment''),
    ''averageXpPerActiveCustomer'',(select coalesce(sum(xp_amount)::numeric/nullif((select count(distinct customer_id) from sadhana_xp.completions where local_date between p_from and p_through and (p_category is null or category=p_category)),0),0) from sadhana_xp.ledger where kind=''award'' and local_date between p_from and p_through and (p_category is null or category=p_category)),
    ''activityCoverage'',(select jsonb_agg(jsonb_build_object(''category'',cat,
      ''verifiedCompletions'',(select count(*) from sadhana_xp.completions where category=cat and local_date between p_from and p_through),
      ''verifiedXp'',(select coalesce(sum(xp_amount),0) from sadhana_xp.ledger where kind=''award'' and category=cat and local_date between p_from and p_through),
      ''averageAwardXp'',(select avg(xp_amount) from sadhana_xp.ledger where kind=''award'' and category=cat and local_date between p_from and p_through),
      ''sourceVersions'',(select coalesce(jsonb_agg(to_jsonb(q)),''[]'') from (select distinct e.source_kind,e.verifier_version,l.configuration_id from sadhana_xp.evidence e join sadhana_xp.ledger l on l.evidence_id=e.id where l.category=cat and l.local_date between p_from and p_through) q),
      ''duplicateRequestAliases'',(select count(*) from sadhana_xp.requests r join sadhana_xp.ledger l on l.id=r.ledger_id where l.category=cat and l.local_date between p_from and p_through)-(select count(*) from sadhana_xp.ledger l where l.kind=''award'' and l.category=cat and l.local_date between p_from and p_through),
      ''processingStatus'',''disabled pending trusted source approval'') order by cat)
      from unnest(array[''meditation'',''japa'',''mantra'',''gratitude'',''scripture_reading'']) cat where p_category is null or cat=p_category),
    ''xpPeriods'',(select jsonb_build_object(
      ''today'',coalesce(sum(l.xp_amount) filter(where l.local_date=(now() at time zone a.timezone)::date),0),
      ''week'',coalesce(sum(l.xp_amount) filter(where l.local_date between date_trunc(''week'',now() at time zone a.timezone)::date and (now() at time zone a.timezone)::date),0),
      ''month'',coalesce(sum(l.xp_amount) filter(where l.local_date between date_trunc(''month'',now() at time zone a.timezone)::date and (now() at time zone a.timezone)::date),0)
    ) from sadhana_xp.ledger l join sadhana_xp.accounts a using(customer_id) where l.kind=''award'' and (p_category is null or l.category=p_category)),
    ''completedDailySadhana'',(select count(*) from sadhana_xp.daily where complete and local_date between p_from and p_through),
    ''currentLevelDistribution'',(select coalesce(jsonb_agg(to_jsonb(q)),''[]'') from (
      select sadhana_xp.progress(a.customer_id,coalesce((select document from sadhana_xp.configurations where status=''published'' and effective_at<=now() order by effective_at desc limit 1),''{"averageWindowDays":30,"levels":[]}''::jsonb),(now() at time zone a.timezone)::date)->''currentLevel'' level,count(*) customers from sadhana_xp.accounts a group by 1) q),
    ''activeStreakDistribution'',(select coalesce(jsonb_agg(to_jsonb(q)),''[]'') from (
      select s->>''category'' category,s->''currentStreak'' days,count(*) customers from sadhana_xp.accounts a cross join lateral jsonb_array_elements(sadhana_xp.streaks(a.customer_id,p_from,p_through)) s where p_category is null or s->>''category''=p_category group by 1,2) q),
    ''periods'',(select jsonb_build_object(
      ''activeToday'',count(distinct c.customer_id) filter(where c.local_date=(now() at time zone a.timezone)::date),
      ''activeWeek'',count(distinct c.customer_id) filter(where c.local_date between date_trunc(''week'',now() at time zone a.timezone)::date and (now() at time zone a.timezone)::date),
      ''activeMonth'',count(distinct c.customer_id) filter(where c.local_date between date_trunc(''month'',now() at time zone a.timezone)::date and (now() at time zone a.timezone)::date)
    ) from sadhana_xp.completions c join sadhana_xp.accounts a using(customer_id) where p_category is null or c.category=p_category));
end $$;

create or replace function public.approve_sadhana_xp_reconciliation(p_customer uuid,p_expected_report jsonb,p_opening_xp bigint,p_highest_level integer,p_reference text)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare a uuid; r jsonb; v uuid; historical_level integer;
begin
  a:=sadhana_xp.admin_actor(true,true); perform sadhana_xp.lock_legacy_history();
  perform 1 from public.users where id=p_customer for update;
  if exists(select 1 from sadhana_xp.accounts where customer_id=p_customer) then raise exception ''Already initialized''; end if;
  r:=sadhana_xp.reconciliation_report(p_customer);
  if r is distinct from p_expected_report then raise exception ''Legacy history changed: review again''; end if;
  select max(greatest(coalesce((x->>''highest_level'')::integer,1),coalesce((x->>''level_number'')::integer,1))) into historical_level
    from jsonb_array_elements(case when jsonb_typeof(r->''sadhana_progress'')=''array'' then r->''sadhana_progress'' else ''[]''::jsonb end) x;
  if p_highest_level<coalesce(historical_level,1) then raise exception ''Previously earned level must be preserved''; end if;
  -- Approval is an explicit human adjudication, never an inferred historical sum.
  insert into sadhana_xp.reconciliations(customer_id,report,opening_xp,highest_level,reference,approved_by)
    values(p_customer,r,p_opening_xp,p_highest_level,p_reference,a) returning id into v;
  insert into sadhana_xp.admin_audit(admin_id,action,detail) values(a,''reconciliation_approved'',jsonb_build_object(''reviewId'',v,''customerId'',p_customer,''reference'',p_reference));
  return v;
end $$;
create or replace function public.initialize_sadhana_xp_customer(p_firebase_uid text,p_timezone text,p_opening_xp bigint,p_highest_level integer,p_reconciliation_reference text)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare c uuid; approved sadhana_xp.reconciliations%rowtype;
begin
  perform sadhana_xp.lock_legacy_history();
  select id into c from public.users where firebase_uid=p_firebase_uid;
  if c is null then raise exception ''Verified customer not found''; end if;
  if not exists(select 1 from pg_timezone_names where name=p_timezone) or p_opening_xp is null or p_opening_xp not between 0 and 9007199254740991 or p_highest_level is null or p_highest_level not between 1 and 10 then raise exception ''Invalid reconciliation''; end if;
  select * into approved from sadhana_xp.reconciliations where customer_id=c and id::text=p_reconciliation_reference;
  if approved.id is null or approved.opening_xp<>p_opening_xp or approved.highest_level<>p_highest_level then raise exception ''Explicit approved reconciliation required''; end if;
  if approved.report is distinct from sadhana_xp.reconciliation_report(c) then raise exception ''Legacy history changed after approval''; end if;
  -- Fail on repeat initialization; opening balances can never be overwritten.
  insert into sadhana_xp.accounts(customer_id,timezone,history_start,reconciliation_reference,balance,highest_level)
    values(c,p_timezone,(now() at time zone p_timezone)::date,p_reconciliation_reference,p_opening_xp,p_highest_level);
  insert into sadhana_xp.ledger(customer_id,kind,xp_amount,timezone,local_date,reference)
    values(c,''opening'',p_opening_xp,p_timezone,(now() at time zone p_timezone)::date,p_reconciliation_reference);
  return c;
end $$;
-- Read-only streak projection uses verified daily records, never legacy snapshots.
create function sadhana_xp.streaks(p_customer uuid,p_from date,p_through date)
returns jsonb language sql stable set search_path=pg_catalog as $$
  with categories(category) as (values (''daily_sadhana''),(''meditation''),(''japa''),(''mantra''),(''gratitude''),(''scripture_reading'')),
  days as (
    select c.category,d.local_date,d.local_date-(row_number() over(partition by c.category order by d.local_date))::integer island
    from sadhana_xp.daily d cross join categories c where d.customer_id=p_customer
      and case when c.category=''daily_sadhana'' then d.complete else (to_jsonb(d)->>c.category)::boolean end
  ), runs as (select category,min(local_date) first_day,max(local_date) last_day,count(*) days from days group by category,island),
  today as (select timezone,history_start,(now() at time zone timezone)::date as local_today from sadhana_xp.accounts where customer_id=p_customer)
  select coalesce(jsonb_agg(jsonb_build_object(''category'',c.category,''timezone'',t.timezone,
    ''currentStreak'',coalesce((select days from runs r where r.category=c.category and r.last_day between t.local_today-1 and t.local_today order by last_day desc limit 1),0),
    ''longestStreak'',coalesce((select max(days) from runs r where r.category=c.category),0),
    ''lastSuccessfulDate'',(select max(last_day) from runs r where r.category=c.category),
    ''missedDaysInRange'',(select count(*) from generate_series(greatest(p_from,t.history_start)::timestamp,least(p_through,t.local_today-1)::timestamp,interval ''1 day'') d where not exists(select 1 from days x where x.category=c.category and x.local_date=d::date)),
    ''history'',(select coalesce(jsonb_agg(to_jsonb(r) order by r.last_day desc),''[]'') from runs r where r.category=c.category and r.last_day>=p_from and r.first_day<=p_through)
  ) order by c.category),''[]'') from categories c cross join today t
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
  if tg_op=''INSERT'' then insert into sadhana_xp.level_history(customer_id,achieved_level) values(new.customer_id,new.highest_level);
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
  select role=''super_admin'' into super_admin from public.admin_users where id=actor;
  select id into strict customer from public.users where firebase_uid=p_firebase_uid;
  result:=sadhana_xp.customer_report(customer,p_from,p_through,p_category,p_page);
  return result||jsonb_build_object(''customerId'',customer,''firebaseUid'',p_firebase_uid,
    ''streaks'',sadhana_xp.streaks(customer,p_from,p_through),
    ''levelHistory'',(select coalesce(jsonb_agg(to_jsonb(h) order by h.recorded_at desc),''[]'') from sadhana_xp.level_history h where h.customer_id=customer),
    ''reconciliations'',(select coalesce(jsonb_agg(jsonb_build_object(''id'',r.id,''approved_by'',r.approved_by,''cutoff'',r.cutoff,''opening_xp'',r.opening_xp,''highest_level'',r.highest_level) order by cutoff desc),''[]'') from sadhana_xp.reconciliations r where customer_id=customer),
    ''adjustments'',(select coalesce(jsonb_agg(to_jsonb(q) order by created_at desc,id),''[]'') from (select * from sadhana_xp.ledger where customer_id=customer and kind=''adjustment'' order by created_at desc,id limit 25 offset (p_page-1)*25) q),
    ''audit'',case when super_admin then (select coalesce(jsonb_agg(to_jsonb(q) order by created_at desc,id),''[]'') from (
      select * from sadhana_xp.admin_audit where detail->>''customerId''=customer::text or detail->>''transactionId'' in (select id::text from sadhana_xp.ledger where customer_id=customer) order by created_at desc,id limit 25 offset (p_page-1)*25) q) else ''[]''::jsonb end);
end $$;
revoke all on function public.admin_sadhana_xp_detail(text,date,date,text,integer) from public,anon,authenticated,service_role;
grant execute on function public.admin_sadhana_xp_detail(text,date,date,text,integer) to authenticated;

-- Capture balances for future events; do not rewrite existing ledger rows.
create function sadhana_xp.capture_balances() returns trigger language plpgsql set search_path=pg_catalog as $$
begin
  if new.kind=''opening'' then new.balance_before:=0;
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
  if tz is null then raise exception ''Customer must have approved reconciled history before eligibility preview''; end if;
  projection:=sadhana_xp.progress(p_customer,p_document,(now() at time zone tz)::date);
  select coalesce(jsonb_agg(jsonb_build_object(''code'',a->>''code'',''name'',a->>''name'',
    ''eligible'',(a->>''active'')::boolean and (a->>''requiredLevel'')::integer<=(projection->>''currentLevel'')::integer
      and (a->>''requiredXp'')::bigint<=(projection->>''lifetimeXp'')::bigint
      and (a->>''consistencyDays'')::integer<=(projection->>''consistencyDays'')::integer
      and (a->>''averagePercent'')::numeric<=(projection->>''averageCompletionPercent'')::numeric,
    ''criteria'',a)),''[]'') into results from jsonb_array_elements(p_document->''achievements'') a;
  results:=jsonb_build_object(''customerId'',p_customer,''progress'',projection,''achievements'',results,''awardsGranted'',0,''historicalEventsChanged'',0);
  insert into sadhana_xp.eligibility_previews(customer_id,admin_id,document,result) values(p_customer,actor,p_document,results);
  insert into sadhana_xp.admin_audit(admin_id,action,detail) values(actor,''eligibility_preview'',jsonb_build_object(''customerId'',p_customer));
  return results;
end $$;
create function public.admin_sadhana_xp_achievements(p_code text default '''',p_page integer default 1)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
begin
  perform sadhana_xp.admin_actor();
  if p_code is null or length(p_code)>100 or p_page is null or p_page not between 1 and 10000 then raise exception ''Invalid achievement filters''; end if;
  return jsonb_build_object(''total'',(select count(*) from sadhana_xp.unlocks where p_code='''' or code=p_code),
    ''rows'',(select coalesce(jsonb_agg(to_jsonb(q) order by created_at desc,id),''[]'') from (select * from sadhana_xp.unlocks where p_code='''' or code=p_code order by created_at desc,id limit 25 offset (p_page-1)*25) q),
    ''eligibilityChecks'',(select coalesce(jsonb_agg(to_jsonb(q) order by created_at desc,id),''[]'') from (select id,customer_id,created_at,result from sadhana_xp.eligibility_previews where p_code='''' or exists(select 1 from jsonb_array_elements(result->''achievements'') a where a->>''code''=p_code) order by created_at desc,id limit 25 offset (p_page-1)*25) q));
end $$;
revoke all on function public.preview_sadhana_xp_eligibility(jsonb,uuid),public.admin_sadhana_xp_achievements(text,integer) from public,anon,authenticated,service_role;
grant execute on function public.preview_sadhana_xp_eligibility(jsonb,uuid),public.admin_sadhana_xp_achievements(text,integer) to authenticated;

revoke all on function public.validate_sadhana_xp_configuration(jsonb),public.admin_sadhana_xp_customers(text,integer,integer),public.admin_sadhana_xp_ledger(date,date,text,uuid,integer),public.admin_sadhana_xp_overview(date,date,text) from public,anon,authenticated,service_role;
grant execute on function public.validate_sadhana_xp_configuration(jsonb),public.admin_sadhana_xp_customers(text,integer,integer),public.admin_sadhana_xp_ledger(date,date,text,uuid,integer),public.admin_sadhana_xp_overview(date,date,text) to authenticated;
']);
insert into supabase_migrations.schema_migrations(version,name,statements) values ('031','sadhana_xp_acceptance',ARRAY['-- Review/staging only. 030 remains a separately gated customer-consumer proposal.

-- Requirements are explicit arrays. Missing arrays mean unconfigured, not zero.
create function sadhana_xp.meets_activity_requirements(c uuid,rule jsonb,day date)
returns boolean language plpgsql stable set search_path=pg_catalog as $$
declare req jsonb; n bigint; cursor_day date; streak integer;
begin
  if jsonb_typeof(rule->''activityRequirements'') is distinct from ''array'' or jsonb_typeof(rule->''streakRequirements'') is distinct from ''array'' then return false; end if;
  for req in select value from jsonb_array_elements(rule->''activityRequirements'') loop
    if req->>''category'' is null or req->>''windowDays'' is null or req->>''count'' is null then return false; end if;
    select count(*) into n from sadhana_xp.completions where customer_id=c and category=req->>''category''
      and local_date between day-(req->>''windowDays'')::integer+1 and day;
    if n<(req->>''count'')::integer then return false; end if;
  end loop;
  for req in select value from jsonb_array_elements(rule->''streakRequirements'') loop
    streak:=0; cursor_day:=day;
    if not exists(select 1 from sadhana_xp.daily d where customer_id=c and local_date=cursor_day and
      case when req->>''category''=''daily_sadhana'' then complete else coalesce((to_jsonb(d)->>(req->>''category''))::boolean,false) end) then cursor_day:=day-1; end if;
    while exists(select 1 from sadhana_xp.daily d where customer_id=c and local_date=cursor_day and
      case when req->>''category''=''daily_sadhana'' then complete else coalesce((to_jsonb(d)->>(req->>''category''))::boolean,false) end) loop
      streak:=streak+1; cursor_day:=cursor_day-1;
    end loop;
    if req->>''days'' is null or streak<(req->>''days'')::integer then return false; end if;
  end loop;
  return true;
end $$;

create function sadhana_xp.validate_extended_rules(d jsonb) returns void language plpgsql set search_path=pg_catalog as $$
declare r jsonb; req jsonb;
begin
  for r in select value from jsonb_each(d->''rules'') loop
    if (r->>''active'')::boolean and (r->>''dailyXpCap'' is null or r->>''effectiveStart'' is null) then raise exception ''Active rules require approved cap and effective start''; end if;
    if r->>''dailyXpCap'' is not null and ((r->>''dailyXpCap'')::numeric not between 0 and 9007199254740991 or (r->>''dailyXpCap'')::numeric<>trunc((r->>''dailyXpCap'')::numeric)) then raise exception ''Invalid daily XP cap''; end if;
    if (r->>''effectiveStart'')::timestamptz is not null and not isfinite((r->>''effectiveStart'')::timestamptz) then raise exception ''Invalid effective start''; end if;
    if r->>''effectiveEnd'' is not null and ((r->>''effectiveStart'') is null or not isfinite((r->>''effectiveEnd'')::timestamptz) or (r->>''effectiveEnd'')::timestamptz<=(r->>''effectiveStart'')::timestamptz) then raise exception ''Invalid effective end''; end if;
  end loop;
  for r in select value from jsonb_array_elements(d->''levels'') union all select value from jsonb_array_elements(d->''achievements'') loop
    if jsonb_typeof(r->''activityRequirements'') is distinct from ''array'' or jsonb_typeof(r->''streakRequirements'') is distinct from ''array'' then raise exception ''Explicit approved activity and streak requirements required (empty arrays mean none)''; end if;
    for req in select value from jsonb_array_elements(r->''activityRequirements'') loop
      if coalesce(req->>''category'','''') not in (''meditation'',''japa'',''mantra'',''gratitude'',''scripture_reading'') or req->>''windowDays'' is null or (req->>''windowDays'')::integer not between 1 and 366 or req->>''count'' is null or (req->>''count'')::numeric not between 0 and 1000000 or (req->>''count'')::numeric<>trunc((req->>''count'')::numeric) then raise exception ''Invalid activity requirement''; end if;
    end loop;
    for req in select value from jsonb_array_elements(r->''streakRequirements'') loop
      if coalesce(req->>''category'','''') not in (''daily_sadhana'',''meditation'',''japa'',''mantra'',''gratitude'',''scripture_reading'') or req->>''days'' is null or (req->>''days'')::numeric not between 0 and 10000 or (req->>''days'')::numeric<>trunc((req->>''days'')::numeric) then raise exception ''Invalid streak requirement''; end if;
    end loop;
  end loop;
end $$;
create function sadhana_xp.guard_extended_publication() returns trigger language plpgsql set search_path=pg_catalog as $$
begin if new.status=''published'' then perform sadhana_xp.validate_extended_rules(new.document); end if; return new; end $$;
create trigger xp_extended_publication before insert or update on sadhana_xp.configurations for each row execute function sadhana_xp.guard_extended_publication();

-- Defense in depth at the ledger boundary; concurrent awards serialize on account.
create function sadhana_xp.enforce_award_rules() returns trigger language plpgsql set search_path=pg_catalog as $$
declare event_time timestamptz; cfg sadhana_xp.configurations%rowtype; rule jsonb; spent numeric; awards bigint; completion sadhana_xp.completions%rowtype;
begin
  if new.kind<>''award'' then return new; end if;
  perform 1 from sadhana_xp.accounts where customer_id=new.customer_id for update;
  select * into strict completion from sadhana_xp.completions where evidence_id=new.evidence_id and customer_id=new.customer_id;
  event_time:=completion.recorded_at;
  select * into cfg from sadhana_xp.configurations where status=''published'' and effective_at<=event_time and published_at<=event_time order by effective_at desc limit 1;
  if cfg.id is null or cfg.id is distinct from new.configuration_id or completion.category<>new.category or completion.local_date<>new.local_date then raise exception ''Event-time configuration or completion mismatch''; end if;
  rule:=cfg.document->''rules''->new.category;
  if (rule->>''active'')::boolean is distinct from true or rule->>''dailyXpCap'' is null or rule->>''maxPerDay'' is null or rule->>''effectiveStart'' is null then raise exception ''Rule unconfigured''; end if;
  if event_time<(rule->>''effectiveStart'')::timestamptz or (rule->>''effectiveEnd'' is not null and event_time>=(rule->>''effectiveEnd'')::timestamptz) then raise exception ''Rule outside effective interval''; end if;
  select coalesce(sum(xp_amount),0),count(*) into spent,awards from sadhana_xp.ledger where customer_id=new.customer_id and category=new.category and kind=''award'' and local_date=new.local_date;
  if spent+new.xp_amount>(rule->>''dailyXpCap'')::numeric or awards>=(rule->>''maxPerDay'')::integer then raise exception ''Daily award limit exceeded''; end if;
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
      when not identity_verified or verified_firebase_uid is distinct from (select firebase_uid from public.users where id=c) then ''identity_unverified''
      when not server_owned then ''client_writable''
      when not timestamp_verified or not isfinite(event_at) or event_at>now() then ''timestamp_uncertain''
      when previously_rewarded then ''previously_rewarded''
      when exists(select 1 from sadhana_xp.reconciliation_evidence x where x.customer_id=c and x.id<>e.id and x.overlap_keys && e.overlap_keys) then ''overlapping_evidence''
      else ''included'' end disposition
    from sadhana_xp.reconciliation_evidence e where customer_id=c
  ) select jsonb_build_object(''evidence'',(select coalesce(jsonb_agg(to_jsonb(x) order by id),''[]'') from candidates x),
    ''sufficient'',count(*)>0 and count(*) filter(where disposition<>''included'')=0,
    ''proposedOpeningBalance'',case when count(*)>0 and count(*) filter(where disposition<>''included'')=0 then sum(xp) else null end,
    ''legacyPolicy'',''Raw legacy rows excluded: no independent identity/time/source/overlap attestation'') from candidates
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
  if exists(select 1 from sadhana_xp.reconciliations where customer_id=new.customer_id) then raise exception ''Customer reconciliation already approved''; end if;
  calculation:=sadhana_xp.reconciliation_calculation(new.customer_id);
  if (calculation->>''sufficient'')::boolean is distinct from true or (calculation->>''proposedOpeningBalance'')::numeric is distinct from new.opening_xp::numeric then raise exception ''Sufficient independently attested evidence required''; end if;
  if new.report is distinct from sadhana_xp.reconciliation_report(new.customer_id) then raise exception ''Stale reconciliation evidence''; end if;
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
    from generate_series(0,(p_config->>''averageWindowDays'')::integer-1) n
    left join sadhana_xp.daily d on d.customer_id=p_customer and d.local_date=end_day-n
    where end_day-n>=a.history_start;
  select greatest(a.highest_level,coalesce(max((l->>''level'')::integer),1)) into level_no
    from jsonb_array_elements(p_config->''levels'') l where (l->>''requiredXp'')::bigint<=a.balance
      and (l->>''consistencyDays'')::integer<=streak and (l->>''averagePercent'')::numeric<=avg_percent and sadhana_xp.meets_activity_requirements(p_customer,l,p_today);
  return jsonb_build_object(''lifetimeXp'',a.balance,''currentLevel'',level_no,''consistencyDays'',streak,''averageCompletionPercent'',avg_percent,
    ''historyStartDate'',a.history_start,''timezone'',a.timezone,''levels'',p_config->''levels'');
end $$;
create or replace function public.award_sadhana_xp(p_firebase_uid text,p_evidence_id uuid,p_idempotency_key uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare c uuid; a sadhana_xp.accounts%rowtype; e sadhana_xp.evidence%rowtype; cfg sadhana_xp.configurations%rowtype;
  old_request sadhana_xp.requests%rowtype; old_event uuid; r jsonb; result jsonb; projection jsonb; xp bigint; event_id uuid;
  today date; used integer; unit jsonb; verses uuid[]:=''{}''; ids uuid[]; v uuid; ch uuid; expected integer;
  item jsonb; failure_code text; error_code text;
begin
  select id into c from public.users where firebase_uid=p_firebase_uid;
  if c is null or p_evidence_id is null or p_idempotency_key is null then raise exception ''Verified identity and request required'' using errcode=''22023''; end if;
  select * into a from sadhana_xp.accounts where customer_id=c for update;
  if a.customer_id is null then raise exception ''Historical reconciliation required''; end if;
  -- Same customer lock serializes aliases, category caps, content claims and balances.
  select * into old_request from sadhana_xp.requests where customer_id=c and idempotency_key=p_idempotency_key;
  if old_request.customer_id is not null then
    if old_request.evidence_id<>p_evidence_id then error_code:=''IDEMPOTENCY_CONFLICT'';
    else return old_request.response || ''{"replayed":true}''::jsonb; end if;
  end if;
  if error_code is null then
    select * into e from sadhana_xp.evidence where id=p_evidence_id and customer_id=c;
    if e.id is null then error_code:=''SOURCE_NOT_FOUND'';
    elsif not exists(select 1 from sadhana_xp.completions where evidence_id=e.id and customer_id=c) then error_code:=''COMPLETION_REQUIRED''; end if;
  end if;
  if error_code is null then
    select id into old_event from sadhana_xp.ledger where evidence_id=e.id;
    if old_event is not null then
      select response into result from sadhana_xp.requests where ledger_id=old_event limit 1;
      insert into sadhana_xp.requests values(c,p_idempotency_key,e.id,old_event,result,now());
      return result || ''{"replayed":true}''::jsonb;
    end if;
    select * into cfg from sadhana_xp.configurations where status=''published'' and effective_at<=(select recorded_at from sadhana_xp.completions where evidence_id=e.id) and published_at<=(select recorded_at from sadhana_xp.completions where evidence_id=e.id) order by effective_at desc limit 1;
    if not (select awards_enabled from sadhana_xp.control where id=1) then error_code:=''AWARDS_DISABLED'';
    elsif cfg.id is null then error_code:=''CONFIGURATION_UNAVAILABLE'';
    else
      r:=cfg.document->''rules''->e.category;
      if not (r->>''active'')::boolean then error_code:=''RULE_INACTIVE'';
      elsif r->>''verifierVersion'' is distinct from e.verifier_version then error_code:=''SOURCE_VERIFIER_UNAPPROVED'';
      elsif e.measured/e.target<(r->>''minimumRatio'')::numeric then error_code:=''NOT_ELIGIBLE''; end if;
    end if;
  end if;
  if error_code is not null then
    insert into sadhana_xp.attempts(customer_id,idempotency_key,source_id,status,code) values(c,p_idempotency_key,p_evidence_id,''rejected'',error_code);
    return jsonb_build_object(''status'',''rejected'',''code'',error_code);
  end if;
  select local_date into today from sadhana_xp.completions where evidence_id=e.id;
  -- Inner exception block rolls back all attempted writes but retains a safe audit
  -- row outside that subtransaction. Network/outer transaction aborts require backend logs.
  begin
    if e.category=''scripture_reading'' then
      for unit in select value from jsonb_array_elements(e.reading_units) loop
        if unit->>''kind'' is distinct from r->>''readingUnit'' then raise exception ''READING_UNIT_UNAPPROVED'' using errcode=''P0001''; end if;
        ch:=(unit->>''chapterId'')::uuid;
        if unit->>''kind''=''verse'' then
          select array_agg(s.id) into ids from public.slokas s join public.chapters h on h.id=s.chapter_id join public.scriptures b on b.id=h.scripture_id
            where s.id=(unit->>''verseId'')::uuid and h.id=ch and s.status=''Published'' and h.status=''Published'' and b.status=''Published'';
        else
          select array_agg(s.id) into ids from public.slokas s join public.chapters h on h.id=s.chapter_id join public.scriptures b on b.id=h.scripture_id
            where h.id=ch and s.status=''Published'' and h.status=''Published'' and b.status=''Published'';
          select sloka_count into expected from public.chapters where id=ch;
          if cardinality(ids) is distinct from expected then raise exception ''READING_SCOPE_INCOMPLETE''; end if;
        end if;
        if coalesce(cardinality(ids),0)=0 then raise exception ''READING_SCOPE_INVALID''; end if;
        verses:=verses||ids;
      end loop;
      if cardinality(verses)<>(select count(distinct x) from unnest(verses) x)
        or exists(select 1 from sadhana_xp.reading_claims where customer_id=c and sloka_id=any(verses)) then raise exception ''READING_ALREADY_RECORDED''; end if;
    end if;
    projection:=sadhana_xp.progress(c,cfg.document,today);
    select count(*) into used from sadhana_xp.ledger where customer_id=c and kind=''award'' and category=e.category and local_date=today and xp_amount>0;
    xp:=case when used>=(r->>''maxPerDay'')::integer or (r->>''amount'')::integer=0 then 0
      else greatest((cfg.document->>''minimumXp'')::integer,round((r->>''amount'')::numeric * (cfg.document->''levels''->((projection->>''currentLevel'')::integer-1)->>''multiplier'')::numeric)::bigint) end;
    insert into sadhana_xp.ledger(customer_id,kind,category,evidence_id,configuration_id,xp_amount,timezone,local_date)
      values(c,''award'',e.category,e.id,cfg.id,xp,a.timezone,today) returning id into event_id;
    if e.category=''scripture_reading'' then
      insert into sadhana_xp.reading_claims(customer_id,sloka_id,scripture_id,chapter_id,ledger_id)
        select c,s.id,h.scripture_id,h.id,event_id from public.slokas s join public.chapters h on h.id=s.chapter_id where s.id=any(verses);
    end if;
    update sadhana_xp.accounts set balance=balance+xp where customer_id=c;
    projection:=sadhana_xp.progress(c,cfg.document,today);
    update sadhana_xp.accounts set highest_level=(projection->>''currentLevel'')::integer where customer_id=c;
    for item in select value from jsonb_array_elements(cfg.document->''achievements'') loop
      if (item->>''active'')::boolean and (item->>''requiredLevel'')::integer<=(projection->>''currentLevel'')::integer
        and (item->>''requiredXp'')::bigint<=(projection->>''lifetimeXp'')::bigint
        and (item->>''consistencyDays'')::integer<=(projection->>''consistencyDays'')::integer
        and (item->>''averagePercent'')::numeric<=(projection->>''averageCompletionPercent'')::numeric and sadhana_xp.meets_activity_requirements(c,item,today) then
        insert into sadhana_xp.unlocks(customer_id,code,configuration_id,definition,xp_at_unlock,consistency_at_unlock,average_at_unlock)
          values(c,item->>''code'',cfg.id,item,(projection->>''lifetimeXp'')::bigint,(projection->>''consistencyDays'')::integer,(projection->>''averageCompletionPercent'')::numeric) on conflict(customer_id,code) do nothing;
      end if;
    end loop;
    result:=jsonb_build_object(''status'',''confirmed'',''transactionId'',event_id,''xpAwarded'',xp,''lifetimeXp'',projection->''lifetimeXp'',
      ''configurationVersion'',cfg.version,''localDate'',today,''timezone'',a.timezone,''progress'',projection,''replayed'',false);
    insert into sadhana_xp.requests(customer_id,idempotency_key,evidence_id,ledger_id,response) values(c,p_idempotency_key,e.id,event_id,result);
    return result;
  exception when others then
    failure_code:=case when sqlerrm in (''READING_ALREADY_RECORDED'',''READING_UNIT_UNAPPROVED'',''READING_SCOPE_INVALID'',''READING_SCOPE_INCOMPLETE'') then sqlerrm else ''AWARD_TRANSACTION_FAILED'' end;
    insert into sadhana_xp.attempts(customer_id,idempotency_key,source_id,status,code) values(c,p_idempotency_key,e.id,case when failure_code=''AWARD_TRANSACTION_FAILED'' then ''failed'' else ''rejected'' end,failure_code);
    return jsonb_build_object(''status'',case when failure_code=''AWARD_TRANSACTION_FAILED'' then ''failed'' else ''rejected'' end,''code'',failure_code);
  end;
end $$;
create or replace function sadhana_xp.refresh_progress(c uuid,today date) returns void
language plpgsql set search_path=pg_catalog as $$
declare cfg sadhana_xp.configurations%rowtype; projection jsonb; item jsonb;
begin
  select * into cfg from sadhana_xp.configurations where status=''published'' and effective_at<=now() order by effective_at desc limit 1;
  if cfg.id is null then return; end if;
    projection:=sadhana_xp.progress(c,cfg.document,today);
    update sadhana_xp.accounts set highest_level=(projection->>''currentLevel'')::integer where customer_id=c;
    for item in select value from jsonb_array_elements(cfg.document->''achievements'') loop
      if (item->>''active'')::boolean and (item->>''requiredLevel'')::integer<=(projection->>''currentLevel'')::integer
        and (item->>''requiredXp'')::bigint<=(projection->>''lifetimeXp'')::bigint
        and (item->>''consistencyDays'')::integer<=(projection->>''consistencyDays'')::integer
        and (item->>''averagePercent'')::numeric<=(projection->>''averageCompletionPercent'')::numeric and sadhana_xp.meets_activity_requirements(c,item,today) then
        insert into sadhana_xp.unlocks(customer_id,code,configuration_id,definition,xp_at_unlock,consistency_at_unlock,average_at_unlock)
          values(c,item->>''code'',cfg.id,item,(projection->>''lifetimeXp'')::bigint,(projection->>''consistencyDays'')::integer,(projection->>''averageCompletionPercent'')::numeric) on conflict(customer_id,code) do nothing;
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
  if tz is null then raise exception ''Customer must have approved reconciled history before eligibility preview''; end if;
  projection:=sadhana_xp.progress(p_customer,p_document,(now() at time zone tz)::date);
  select coalesce(jsonb_agg(jsonb_build_object(''code'',a->>''code'',''name'',a->>''name'',
    ''eligible'',(a->>''active'')::boolean and (a->>''requiredLevel'')::integer<=(projection->>''currentLevel'')::integer
      and (a->>''requiredXp'')::bigint<=(projection->>''lifetimeXp'')::bigint
      and (a->>''consistencyDays'')::integer<=(projection->>''consistencyDays'')::integer
      and (a->>''averagePercent'')::numeric<=(projection->>''averageCompletionPercent'')::numeric and sadhana_xp.meets_activity_requirements(p_customer,a,(now() at time zone tz)::date),
    ''criteria'',a)),''[]'') into results from jsonb_array_elements(p_document->''achievements'') a;
  results:=jsonb_build_object(''customerId'',p_customer,''progress'',projection,''achievements'',results,''awardsGranted'',0,''historicalEventsChanged'',0);
  insert into sadhana_xp.eligibility_previews(customer_id,admin_id,document,result) values(p_customer,actor,p_document,results);
  insert into sadhana_xp.admin_audit(admin_id,action,detail) values(actor,''eligibility_preview'',jsonb_build_object(''customerId'',p_customer));
  return results;
end $$;
create or replace function public.validate_sadhana_xp_configuration(p_document jsonb)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
begin
 perform sadhana_xp.admin_actor(true,false);
 begin
  perform sadhana_xp.validate_config(p_document); perform sadhana_xp.validate_extended_rules(p_document);
  return jsonb_build_object(''valid'',true,''historicalEventsChanged'',0,''activation'',''blocked pending trusted source review'');
 exception when others then return jsonb_build_object(''valid'',false,''reason'',sqlerrm); end;
end $$;
create function public.admin_filter_sadhana_xp_customers(p_search text,p_page integer,p_level integer,p_from date,p_through date,p_category text)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
begin
  perform sadhana_xp.admin_actor();
  if p_page is null or p_page not between 1 and 10000 or p_search is null or length(p_search)>128 or p_from is null or p_through is null or p_from>p_through or p_through-p_from>366 or (p_level is not null and p_level not between 1 and 10) or (p_category is not null and p_category not in (''meditation'',''japa'',''mantra'',''gratitude'',''scripture_reading'')) then raise exception ''Invalid directory filters''; end if;
  return (with filtered as (
    select u.id customer_id,u.firebase_uid,to_jsonb(u)->>''full_name'' display_name,a.highest_level,a.balance verified_xp,
      case when a.customer_id is null then ''unreconciled'' else ''approved'' end reconciliation_status
    from public.users u left join sadhana_xp.accounts a on a.customer_id=u.id
    where (p_search='''' or u.id::text=p_search or u.firebase_uid=p_search or position(lower(p_search) in lower(coalesce(to_jsonb(u)->>''full_name'','''')))>0)
      and (p_level is null or a.highest_level=p_level)
      and exists(select 1 from sadhana_xp.completions c where c.customer_id=u.id and c.local_date between p_from and p_through and (p_category is null or c.category=p_category))
  ) select jsonb_build_object(''total'',(select count(*) from filtered),''rows'',(select coalesce(jsonb_agg(to_jsonb(q) order by customer_id),''[]'') from (select * from filtered order by customer_id limit 25 offset (p_page-1)*25) q)));
end $$;

create table sadhana_xp.exports(id uuid primary key default gen_random_uuid(),admin_id uuid not null references public.admin_users(id),created_at timestamptz not null default now());
create function public.search_sadhana_xp_ledger(p_from date,p_through date,p_category text,p_customer uuid,p_page integer,p_search text)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
begin
 perform sadhana_xp.admin_actor();
 if p_page is null or p_page not between 1 and 10000 or p_from is null or p_through is null or p_from>p_through or p_through-p_from>366 or p_search is null or length(p_search)>128 or (p_category is not null and p_category not in (''meditation'',''japa'',''mantra'',''gratitude'',''scripture_reading'')) then raise exception ''Invalid ledger filters''; end if;
 return (with filtered as (
  select l.*,e.source_kind,e.source_id,c.version configuration_version,
   (select min(idempotency_key::text) from sadhana_xp.requests where ledger_id=l.id) idempotency_key,
   case when l.kind=''award'' then ''verified'' else ''admin approved'' end verification_status
  from sadhana_xp.ledger l left join sadhana_xp.evidence e on e.id=l.evidence_id left join sadhana_xp.configurations c on c.id=l.configuration_id
  where l.local_date between p_from and p_through and (p_category is null or l.category=p_category) and (p_customer is null or l.customer_id=p_customer)
   and (p_search='''' or position(lower(p_search) in lower(concat_ws('' '',l.id,l.customer_id,l.kind,l.reference,l.adjustment_key,e.source_kind,e.source_id,l.configuration_id)))>0 or exists(select 1 from sadhana_xp.requests r where r.ledger_id=l.id and r.idempotency_key::text=p_search))
 ) select jsonb_build_object(''total'',(select count(*) from filtered),''rows'',(select coalesce(jsonb_agg(to_jsonb(q) order by created_at desc,id),''[]'') from (select * from filtered order by created_at desc,id limit 25 offset (p_page-1)*25) q)));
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
  if p_from is null or p_through is null or p_from>p_through or p_through-p_from>366 or p_search is null or length(p_search)>128 or (p_category is not null and p_category not in (''meditation'',''japa'',''mantra'',''gratitude'',''scripture_reading'')) then raise exception ''Invalid export filters''; end if;
  insert into sadhana_xp.exports(admin_id) values(actor) returning id into token;
  insert into sadhana_xp.export_items select token,l.id from sadhana_xp.ledger l left join sadhana_xp.evidence e on e.id=l.evidence_id
    where l.local_date between p_from and p_through and (p_category is null or l.category=p_category) and (p_customer is null or l.customer_id=p_customer)
      and (p_search='''' or position(lower(p_search) in lower(concat_ws('' '',l.id,l.customer_id,l.kind,l.reference,l.adjustment_key,e.source_kind,e.source_id,l.configuration_id)))>0
        or exists(select 1 from sadhana_xp.requests r where r.ledger_id=l.id and r.idempotency_key::text=p_search));
  get diagnostics total=row_count;
  return jsonb_build_object(''token'',token,''total'',total);
end $$;
create function public.read_sadhana_xp_export(p_token uuid,p_after uuid default null)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
declare actor uuid; rows jsonb; next_id uuid;
begin
  actor:=sadhana_xp.admin_actor();
  if not exists(select 1 from sadhana_xp.exports where id=p_token and admin_id=actor and created_at>now()-interval ''1 hour'') then raise exception ''Export unavailable or expired'' using errcode=''42501''; end if;
  select coalesce(jsonb_agg(to_jsonb(q) order by id),''[]''),(array_agg(q.id order by q.id desc))[1] into rows,next_id from (
    select l.*,e.source_kind,e.source_id,c.version configuration_version,
      (select min(idempotency_key::text) from sadhana_xp.requests where ledger_id=l.id) idempotency_key,
      case when l.kind=''award'' then ''verified'' else ''admin approved'' end verification_status
    from sadhana_xp.export_items x join sadhana_xp.ledger l on l.id=x.event_id left join sadhana_xp.evidence e on e.id=l.evidence_id left join sadhana_xp.configurations c on c.id=l.configuration_id
    where x.export_id=p_token and (p_after is null or l.id>p_after) order by l.id limit 500) q;
  return jsonb_build_object(''rows'',rows,''next'',next_id);
end $$;
revoke all on function public.admin_filter_sadhana_xp_customers(text,integer,integer,date,date,text),public.begin_sadhana_xp_export(date,date,text,uuid,text),public.read_sadhana_xp_export(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.admin_filter_sadhana_xp_customers(text,integer,integer,date,date,text),public.begin_sadhana_xp_export(date,date,text,uuid,text),public.read_sadhana_xp_export(uuid,uuid) to authenticated;
revoke all on all functions in schema sadhana_xp from public,anon,authenticated,service_role;
revoke execute on function public.award_sadhana_xp(text,uuid,uuid) from public,anon,authenticated,service_role;
']);
insert into supabase_migrations.schema_migrations(version,name,statements) values ('032','sadhana_xp_reconciliation_privacy',ARRAY['-- Review/staging candidate only. No deployment or XP activation authorized.
-- Full reconciliation material never crosses the browser boundary.

create table sadhana_xp.reconciliation_reviews (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.users(id),
  reviewed_by uuid not null references public.admin_users(id),
  reviewed_at timestamptz not null default now(),
  expires_at timestamptz not null default (now()+interval ''1 hour''),
  private_report jsonb not null,
  summary jsonb not null
);
alter table sadhana_xp.reconciliation_reviews enable row level security;
revoke all on sadhana_xp.reconciliation_reviews from public,anon,authenticated,service_role;
create index xp_reconciliation_reviews_customer on sadhana_xp.reconciliation_reviews(customer_id,reviewed_at desc);
create trigger xp_reconciliation_reviews_immutable before update or delete on sadhana_xp.reconciliation_reviews
for each row execute function sadhana_xp.immutable();

create or replace function public.review_sadhana_xp_history(p_customer uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid; report jsonb; summary jsonb; token uuid:=gen_random_uuid();
begin
  actor:=sadhana_xp.admin_actor(true,false);
  begin
    -- One statement snapshot supplies both private comparison material and summary.
    report:=sadhana_xp.reconciliation_report(p_customer);
    select jsonb_build_object(
      ''reviewId'',token,''customerId'',p_customer,''reviewedAt'',now(),''expiresAt'',now()+interval ''1 hour'',
      ''status'',case when report->>''sufficient''=''true'' then ''ready_for_approval'' else ''evidence_required'' end,
      ''proposedOpeningBalance'',report->''proposedOpeningBalance'',
      ''evidenceCount'',count(*),''includedCount'',count(*) filter(where e->>''disposition''=''included''),
      ''excludedCount'',count(*) filter(where e->>''disposition''<>''included''),
      ''exclusionReasons'',coalesce((select jsonb_agg(jsonb_build_object(''reason'',reason,''count'',n) order by reason)
        from (select case when x->>''disposition'' in (''identity_unverified'',''client_writable'',''timestamp_uncertain'',''previously_rewarded'',''overlapping_evidence'')
            then x->>''disposition'' else ''verification_required'' end reason,count(*) n
          from jsonb_array_elements(report->''evidence'') x where x->>''disposition''<>''included'' group by 1) reasons),''[]''::jsonb)
    ) into summary from jsonb_array_elements(report->''evidence'') e;
    insert into sadhana_xp.reconciliation_reviews(id,customer_id,reviewed_by,private_report,summary)
      values(token,p_customer,actor,report,summary);
    return summary;
  exception when others then
    -- Never forward SQLERRM/DETAIL from private queries to PostgREST.
    raise exception ''Reconciliation review unavailable'' using errcode=''22023'';
  end;
end $$;

-- Preserve the complete existing authorization, locking, stale-report, earned-level,
-- append-only approval and audit implementation, but remove its public RPC route.
alter function public.approve_sadhana_xp_reconciliation(uuid,jsonb,bigint,integer,text) set schema sadhana_xp;
alter function sadhana_xp.approve_sadhana_xp_reconciliation(uuid,jsonb,bigint,integer,text) rename to approve_reconciliation_private;
revoke all on function sadhana_xp.approve_reconciliation_private(uuid,jsonb,bigint,integer,text) from public,anon,authenticated,service_role;

create function public.approve_sadhana_xp_reconciliation(p_customer uuid,p_expected_report jsonb,p_opening_xp bigint,p_highest_level integer,p_reference text)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare review sadhana_xp.reconciliation_reviews%rowtype;
begin
  perform sadhana_xp.admin_actor(true,true);
  begin
    select * into review from sadhana_xp.reconciliation_reviews
      where id=(p_expected_report->>''reviewId'')::uuid and customer_id=p_customer and expires_at>now();
    if review.id is null or review.summary is distinct from p_expected_report then
      raise exception ''Invalid review'';
    end if;
    return sadhana_xp.approve_reconciliation_private(p_customer,review.private_report,p_opening_xp,p_highest_level,p_reference);
  exception when others then
    raise exception ''Reconciliation approval rejected; review current evidence and approval requirements again'' using errcode=''22023'';
  end;
end $$;
revoke all on function public.review_sadhana_xp_history(uuid),public.approve_sadhana_xp_reconciliation(uuid,jsonb,bigint,integer,text) from public,anon,authenticated,service_role;
grant execute on function public.review_sadhana_xp_history(uuid),public.approve_sadhana_xp_reconciliation(uuid,jsonb,bigint,integer,text) to authenticated;
revoke all on all functions in schema sadhana_xp from public,anon,authenticated,service_role;
']);
insert into supabase_migrations.schema_migrations(version,name,statements) values ('033','sadhana_xp_admin_workflows',ARRAY['-- Local candidate. Verify target migration ledger before staging. Never activate XP.

create table sadhana_xp.configuration_reviews (
 id uuid primary key default gen_random_uuid(), configuration_id uuid not null references sadhana_xp.configurations(id),
 document jsonb not null, effective_at timestamptz not null,
 reviewed_by uuid not null references public.admin_users(id), reviewed_at timestamptz not null default now()
);
alter table sadhana_xp.configuration_reviews enable row level security;
revoke all on sadhana_xp.configuration_reviews from public,anon,authenticated,service_role;
create index xp_configuration_review_version on sadhana_xp.configuration_reviews(configuration_id,reviewed_at desc);
create trigger xp_configuration_review_immutable before update or delete on sadhana_xp.configuration_reviews for each row execute function sadhana_xp.immutable();

create function public.review_sadhana_xp_configuration(p_version uuid) returns uuid
language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid; cfg sadhana_xp.configurations%rowtype; review_id uuid;
begin
 actor:=sadhana_xp.admin_actor(true,false);
 select * into cfg from sadhana_xp.configurations where id=p_version for update;
 if cfg.id is null or cfg.status<>''draft'' or not isfinite(cfg.effective_at) or cfg.effective_at<=statement_timestamp() then raise exception ''Review requires a draft with a future effective instant''; end if;
 perform sadhana_xp.validate_config(cfg.document); perform sadhana_xp.validate_extended_rules(cfg.document);
 insert into sadhana_xp.configuration_reviews(configuration_id,document,effective_at,reviewed_by)
 values(cfg.id,cfg.document,cfg.effective_at,actor) returning id into review_id;
 insert into sadhana_xp.admin_audit(admin_id,action,configuration_id,detail)
 values(actor,''configuration_reviewed'',cfg.id,jsonb_build_object(''reviewId'',review_id));
 return review_id;
end $$;

create function sadhana_xp.require_configuration_review() returns trigger
language plpgsql set search_path=pg_catalog as $$
begin
 if new.status=''published'' and (tg_op=''INSERT'' or old.status is distinct from ''published'') then
  if not exists(select 1 from sadhana_xp.configuration_reviews r where r.configuration_id=new.id and r.document=new.document and r.effective_at=new.effective_at) then
   raise exception ''A current validated configuration review is required before publication'';
  end if;
 end if;
 return new;
end $$;
create trigger xp_require_configuration_review before insert or update on sadhana_xp.configurations for each row execute function sadhana_xp.require_configuration_review();

-- Read the existing role-scoped configuration/audit response and add review metadata.
alter function public.admin_read_sadhana_xp_configuration() set schema sadhana_xp;
alter function sadhana_xp.admin_read_sadhana_xp_configuration() rename to configuration_history_before_033;
create function public.admin_read_sadhana_xp_configuration() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare result jsonb;
begin
 perform sadhana_xp.admin_actor();
 result:=sadhana_xp.configuration_history_before_033();
 return result||jsonb_build_object(''versions'',(select coalesce(jsonb_agg(v||jsonb_build_object(
  ''reviewed'',exists(select 1 from sadhana_xp.configuration_reviews r where r.configuration_id=(v->>''id'')::uuid and r.document=v->''document'' and r.effective_at=(v->>''effective_at'')::timestamptz),
  ''reviewed_at'',(select max(reviewed_at) from sadhana_xp.configuration_reviews r where r.configuration_id=(v->>''id'')::uuid and r.document=v->''document'' and r.effective_at=(v->>''effective_at'')::timestamptz)
 ) order by (v->>''version'')::bigint desc),''[]'') from jsonb_array_elements(result->''versions'') v));
end $$;

-- A review UUID is also the retry key. Never repeat a committed approval/audit.
create table sadhana_xp.reconciliation_receipts (
 review_id uuid primary key references sadhana_xp.reconciliation_reviews(id),
 approval_id uuid not null unique references sadhana_xp.reconciliations(id),
 request jsonb not null, approved_by uuid not null references public.admin_users(id), created_at timestamptz not null default now()
);
alter table sadhana_xp.reconciliation_receipts enable row level security;
revoke all on sadhana_xp.reconciliation_receipts from public,anon,authenticated,service_role;
create trigger xp_reconciliation_receipt_immutable before update or delete on sadhana_xp.reconciliation_receipts for each row execute function sadhana_xp.immutable();
alter function public.approve_sadhana_xp_reconciliation(uuid,jsonb,bigint,integer,text) set schema sadhana_xp;
alter function sadhana_xp.approve_sadhana_xp_reconciliation(uuid,jsonb,bigint,integer,text) rename to approve_reconciliation_before_033;
create function public.approve_sadhana_xp_reconciliation(p_customer uuid,p_expected_report jsonb,p_opening_xp bigint,p_highest_level integer,p_reference text)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid; v_review_id uuid; receipt sadhana_xp.reconciliation_receipts%rowtype; request jsonb; approval uuid;
begin
 actor:=sadhana_xp.admin_actor(true,true);
 begin
  request:=jsonb_build_object(''customer'',p_customer,''report'',p_expected_report,''opening'',p_opening_xp,''level'',p_highest_level,''reference'',p_reference);
  select id into v_review_id from sadhana_xp.reconciliation_reviews where id=(p_expected_report->>''reviewId'')::uuid and customer_id=p_customer for update;
  if v_review_id is null then raise exception ''Invalid review''; end if;
  select * into receipt from sadhana_xp.reconciliation_receipts where reconciliation_receipts.review_id=v_review_id;
  if receipt.approval_id is not null then
   if receipt.request is distinct from request or receipt.approved_by<>actor then raise exception ''Conflicting retry''; end if;
   return receipt.approval_id;
  end if;
  approval:=sadhana_xp.approve_reconciliation_before_033(p_customer,p_expected_report,p_opening_xp,p_highest_level,p_reference);
  insert into sadhana_xp.reconciliation_receipts(review_id,approval_id,request,approved_by) values(v_review_id,approval,request,actor);
  return approval;
 exception when others then
  raise exception ''Reconciliation approval rejected; review current evidence and approval requirements again'' using errcode=''22023'';
 end;
end $$;

-- Phase 2 read contract includes the same verified local-date streak projection
-- used by Admin detail. This does not grant browser execution or activate sources.
create or replace function public.read_customer_sadhana_xp(p_verified_firebase_uid text,p_from date,p_through date,p_category text default null,p_page integer default 1)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
declare customer uuid; result jsonb;
begin
 select id into customer from public.users where firebase_uid=p_verified_firebase_uid;
 if customer is null then raise exception ''Verified customer not found''; end if;
 result:=sadhana_xp.customer_report(customer,p_from,p_through,p_category,p_page);
 if result->>''available''=''true'' then
  result:=result||jsonb_build_object(''streaks'',sadhana_xp.streaks(customer,p_from,p_through),
   ''levelHistory'',(select coalesce(jsonb_agg(jsonb_build_object(''recorded_at'',h.recorded_at,''achieved_level'',h.achieved_level) order by h.recorded_at),''[]'') from sadhana_xp.level_history h where h.customer_id=customer));
 end if;
 return result;
end $$;
revoke all on function public.read_customer_sadhana_xp(text,date,date,text,integer) from public,anon,authenticated,service_role;
grant execute on function public.read_customer_sadhana_xp(text,date,date,text,integer) to service_role;
revoke all on all functions in schema sadhana_xp from public,anon,authenticated,service_role;
revoke all on function public.review_sadhana_xp_configuration(uuid),public.admin_read_sadhana_xp_configuration(),public.approve_sadhana_xp_reconciliation(uuid,jsonb,bigint,integer,text) from public,anon,authenticated,service_role;
grant execute on function public.review_sadhana_xp_configuration(uuid),public.admin_read_sadhana_xp_configuration(),public.approve_sadhana_xp_reconciliation(uuid,jsonb,bigint,integer,text) to authenticated;
']);
insert into supabase_migrations.schema_migrations(version,name,statements) values ('034','sadhana_xp_audit_summary',ARRAY['-- Staging candidate only. Depends on 025/026 and the reviewed 033 package.
-- Read-only projection; existing private audit grants and Super Admin detail stay unchanged.

create function public.admin_read_sadhana_xp_audit(p_page integer default 1)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
begin
 perform sadhana_xp.admin_actor();
 if p_page is null or p_page < 1 or p_page > 1000000 then raise exception ''Invalid audit page''; end if;
 return jsonb_build_object(
  ''total'',(select count(*) from sadhana_xp.admin_audit),
  ''rows'',(select coalesce(jsonb_agg(to_jsonb(q) order by q.created_at desc,q.id),''[]''::jsonb)
   from (select id,created_at,action,configuration_id from sadhana_xp.admin_audit
    order by created_at desc,id limit 25 offset (p_page-1)*25) q));
end $$;
revoke all on function public.admin_read_sadhana_xp_audit(integer) from public,anon,authenticated,service_role;
grant execute on function public.admin_read_sadhana_xp_audit(integer) to authenticated;
']);

do $xp_verify$
begin
 if (select awards_enabled from sadhana_xp.control where id=1) is distinct from false then raise exception 'XP must remain disabled'; end if;
 if exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname in ('award_sadhana_xp','attest_sadhana_xp_source','record_sadhana_completion')
  and has_function_privilege('service_role',p.oid,'execute')) then raise exception 'Award interlock missing'; end if;
end $xp_verify$;
notify pgrst, 'reload schema';
commit;
select 'XP Admin installed; customer XP remains disabled' as result, awards_enabled from sadhana_xp.control where id=1;
