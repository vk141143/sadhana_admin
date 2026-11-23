-- Read-only catalog evidence, safe before XP exists. No customer rows or credentials.
begin read only;
select jsonb_build_object(
 'database_version',current_setting('server_version'),
 'xp_schema_exists',to_regnamespace('sadhana_xp') is not null,
 'identity_policies',(select coalesce(jsonb_agg(to_jsonb(p)),'[]') from pg_policies p where schemaname='public' and tablename='users'),
 'identity_constraints',(select coalesce(jsonb_agg(jsonb_build_object('name',conname,'definition',pg_get_constraintdef(oid))),'[]') from pg_constraint where conrelid='public.users'::regclass),
 'identity_acl',(select relacl::text from pg_class where oid='public.users'::regclass),
 'dependencies',(select jsonb_agg(jsonb_build_object('name',name,'exists',to_regclass('public.'||name) is not null))
  from unnest(array['users','admin_users','sadhana_practices','scriptures','chapters','slokas','chant_identities','chant_sessions','user_meditation_sessions','sadhana_progress','sadhana_practice_log','customer_sadhana_practice_sessions']) name),
 'columns',(select jsonb_agg(jsonb_build_object('table',table_name,'column',column_name,'type',data_type,'nullable',is_nullable))
  from information_schema.columns where table_schema='public' and table_name in ('users','admin_users','sadhana_practices','chant_identities','chant_sessions','user_meditation_sessions','sadhana_progress','sadhana_practice_log','customer_sadhana_practice_sessions')),
 'functions',(select coalesce(jsonb_agg(jsonb_build_object('signature',p.oid::regprocedure::text,'definer',p.prosecdef,'owner',pg_get_userbyid(p.proowner),'settings',p.proconfig,'acl',p.proacl::text)),'[]')
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='sadhana_xp' or (n.nspname='public' and (p.proname like '%sadhana_xp%' or p.proname in ('record_sadhana_completion','read_verified_customer_profile','upsert_verified_customer_profile')))),
 'xp_tables',(select coalesce(jsonb_agg(jsonb_build_object('name',c.relname,'rls',c.relrowsecurity,'forced',c.relforcerowsecurity,'acl',c.relacl::text)),'[]')
  from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='sadhana_xp' and c.relkind='r'),
 'xp_policies',(select coalesce(jsonb_agg(to_jsonb(p)),'[]') from pg_policies p where schemaname='sadhana_xp'),
 'xp_triggers',(select coalesce(jsonb_agg(jsonb_build_object('table',tgrelid::regclass::text,'name',tgname,'definition',pg_get_triggerdef(t.oid))),'[]')
  from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='sadhana_xp' and not t.tgisinternal)
) as preflight;
commit;
