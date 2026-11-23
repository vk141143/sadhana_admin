-- Review/staging candidate only. No deployment or XP activation authorized.
-- Full reconciliation material never crosses the browser boundary.
begin;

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
commit;
