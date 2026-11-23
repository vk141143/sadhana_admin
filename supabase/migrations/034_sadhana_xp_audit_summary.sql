-- Staging candidate only. Depends on 025/026 and the reviewed 033 package.
-- Read-only projection; existing private audit grants and Super Admin detail stay unchanged.
begin;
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
commit;
