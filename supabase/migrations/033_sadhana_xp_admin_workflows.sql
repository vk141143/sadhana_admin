-- Local candidate. Verify target migration ledger before staging. Never activate XP.
begin;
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
commit;
