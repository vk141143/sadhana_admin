-- READ ONLY. Run as an authorized database operator before deployment.
-- Includes policies/constraints because a PostgREST limit=0 probe cannot verify them.
select table_name, column_name, data_type, is_nullable
from information_schema.columns
where table_schema = 'public' and table_name in (
  'sadhana_progress','sadhana_practice_log','sadhana_milestones','sadhana_practices',
  'customer_sadhana_practice_sessions','user_meditation_sessions','chant_sessions',
  'chant_identities','users','admin_users')
order by table_name, ordinal_position;

select c.relname, c.relrowsecurity, c.relforcerowsecurity
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname in (
  'sadhana_progress','sadhana_practice_log','customer_sadhana_practice_sessions','user_meditation_sessions',
  'chant_sessions','chant_identities','users','admin_users');

select tablename, policyname, roles, cmd, qual, with_check from pg_policies
where schemaname = 'public' and tablename in (
  'sadhana_progress','sadhana_practice_log','customer_sadhana_practice_sessions','user_meditation_sessions',
  'chant_sessions','chant_identities','users','admin_users');

select c.relname, con.conname, pg_get_constraintdef(con.oid)
from pg_constraint con join pg_class c on c.oid = con.conrelid
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname in (
  'sadhana_progress','sadhana_practice_log','customer_sadhana_practice_sessions','user_meditation_sessions',
  'chant_sessions','chant_identities','users','admin_users');

select tablename, indexname, indexdef from pg_indexes
where schemaname = 'public' and tablename in (
  'sadhana_progress','sadhana_practice_log','customer_sadhana_practice_sessions','user_meditation_sessions',
  'chant_sessions','chant_identities','users');

-- Discover existing XP structures before proposing any new ledger or configuration table.
select table_name, column_name, data_type
from information_schema.columns
where table_schema = 'public' and (
  column_name ilike '%xp%' or column_name in ('idempotency_key', 'configuration_version', 'rule_version')
)
order by table_name, ordinal_position;

select p.proname, pg_get_function_identity_arguments(p.oid) as arguments
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and (
  p.proname ilike '%sadhana%' or p.proname ilike '%xp%' or p.proname = 'meditation_session_action'
)
order by p.proname;

-- Read-only catalog evidence: owner, SECURITY DEFINER, fixed search_path and ACL.
select n.nspname,p.proname,pg_get_function_identity_arguments(p.oid) arguments,
  pg_get_userbyid(p.proowner) owner,p.prosecdef,p.proconfig,p.proacl,
  pg_get_functiondef(p.oid) definition
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where p.prokind='f' and (n.nspname='sadhana_xp' or
  (n.nspname='public' and (p.proname ilike '%sadhana%' or p.proname ilike '%xp%')));
select event_object_schema,event_object_table,trigger_name,action_statement
from information_schema.triggers where event_object_schema in ('public','sadhana_xp');
select grantee,table_schema,table_name,privilege_type from information_schema.table_privileges
where table_schema='sadhana_xp' or table_name in ('sadhana_progress','sadhana_practice_log','user_meditation_sessions','chant_sessions');
select schemaname,tablename,policyname,roles,cmd,qual,with_check from pg_policies where schemaname='sadhana_xp';
-- Inspect existence first; export supabase_migrations.schema_migrations separately
-- only if present. Local filenames are not evidence of applied migration history.
select to_regclass('supabase_migrations.schema_migrations') migration_history;
