-- REVIEW ONLY. All new reads are scoped RPCs; no reflection columns are queried.
begin;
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
commit;
