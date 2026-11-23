-- REVIEW ONLY: additive shared XP persistence. Run only after the catalog audit.
-- No legacy tables are changed. No reward rules are activated by this migration.
begin;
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
commit;
