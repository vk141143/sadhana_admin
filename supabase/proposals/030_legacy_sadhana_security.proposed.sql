-- REVIEW ONLY. Requires customer reader/writer migration before deployment.
-- No historical records are modified. Catalog/practice definitions stay readable.
begin;
do $$ declare relation text; column_name text; begin
  foreach relation in array array['sadhana_practice_log','sadhana_progress','user_meditation_sessions','customer_sadhana_practice_sessions'] loop
    if to_regclass('public.'||relation) is not null then
      execute format('revoke all on table public.%I from public,anon,authenticated',relation);
      -- Table revocation alone does not revoke pre-existing column ACLs.
      for column_name in select attname from pg_attribute where attrelid=to_regclass('public.'||relation) and attnum>0 and not attisdropped loop
        execute format('revoke all (%I) on public.%I from public,anon,authenticated',column_name,relation);
      end loop;
      execute format('alter table public.%I enable row level security',relation);
      execute format('alter table public.%I force row level security',relation);
    end if;
  end loop;
end $$;
commit;
