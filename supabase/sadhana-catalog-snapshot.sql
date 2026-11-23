-- Metadata only. No customer rows. Read-only transaction enforced by PostgreSQL.
begin read only;
set local statement_timeout='30s';
select jsonb_build_object(
 'serverVersion',version(),'database',current_database(),'inspectedAt',now(),
 'schemas',(select jsonb_agg(nspname) from pg_namespace where nspname not like 'pg_%'),
 'relations',(select jsonb_agg(jsonb_build_object('schema',n.nspname,'name',c.relname,'kind',c.relkind,'rls',c.relrowsecurity,'owner',pg_get_userbyid(c.relowner),'acl',c.relacl)) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','sadhana_xp','supabase_migrations') and c.relkind in ('r','p','S','v')),
 'columns',(select jsonb_agg(to_jsonb(c)) from information_schema.columns c where table_schema in ('public','sadhana_xp') and (table_name like '%sadhana%' or table_name in ('user_meditation_sessions','meditation_practices','chant_sessions','chant_identities','users','admin_users'))),
 'functions',(select jsonb_agg(jsonb_build_object('schema',n.nspname,'name',p.proname,'arguments',pg_get_function_identity_arguments(p.oid),'owner',pg_get_userbyid(p.proowner),'securityDefiner',p.prosecdef,'config',p.proconfig,'acl',p.proacl,'definition',pg_get_functiondef(p.oid))) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where p.prokind='f' and (n.nspname='sadhana_xp' or (n.nspname='public' and (p.proname ilike '%xp%' or p.proname ilike '%sadhana%' or p.proname in ('meditation_session_action','chant_session_action'))))),
 'policies',(select jsonb_agg(to_jsonb(p)) from pg_policies p where schemaname in ('public','sadhana_xp')),
 'grants',(select jsonb_agg(to_jsonb(g)) from information_schema.table_privileges g where table_schema in ('public','sadhana_xp')),
 'sequenceGrants',(select jsonb_agg(to_jsonb(g)) from information_schema.usage_privileges g where object_schema in ('public','sadhana_xp')),
 'triggers',(select jsonb_agg(jsonb_build_object('table',c.relname,'name',t.tgname,'definition',pg_get_triggerdef(t.oid))) from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where not t.tgisinternal and n.nspname in ('public','sadhana_xp')),
 'indexes',(select jsonb_agg(to_jsonb(i)) from pg_indexes i where schemaname in ('public','sadhana_xp')),
 'constraints',(select jsonb_agg(jsonb_build_object('table',c.relname,'name',k.conname,'definition',pg_get_constraintdef(k.oid))) from pg_constraint k join pg_class c on c.oid=k.conrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','sadhana_xp')),
 'migrationHistory',(select jsonb_agg(jsonb_build_object('version',version,'name',name) order by version) from supabase_migrations.schema_migrations)
) as catalog;
-- SELECT is last intentionally: the management API returns only the last result.
-- Connection transaction is read-only; the API closes/rolls it back on completion.
