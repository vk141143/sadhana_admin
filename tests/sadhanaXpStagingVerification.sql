-- Read-only DBA evidence collection. Execute ONLY against the approved staging clone.
\set ON_ERROR_STOP on
select current_database(),current_user,inet_server_addr(),inet_server_port(),version();
-- 032 required; do not print any private snapshot/evidence contents.
select 'sadhana_xp.reconciliation_reviews'::regclass;
select 'sadhana_xp.approve_reconciliation_private(uuid,jsonb,bigint,integer,text)'::regprocedure;
-- Expected zero rows: API roles cannot execute private calculation/report/approval helpers.
select r.role_name,p.oid::regprocedure from pg_proc p
cross join (values ('anon'),('authenticated'),('service_role')) r(role_name)
where p.pronamespace='sadhana_xp'::regnamespace and has_function_privilege(r.role_name,p.oid,'EXECUTE');
select * from sadhana_xp.control;
select status,count(*) from sadhana_xp.configurations group by status;
select c.id,r.key from sadhana_xp.configurations c cross join lateral jsonb_each(c.document->'rules') r
where c.status='published' and r.value->>'active'='true';
-- Expected: zero rows. Effective privileges include inherited grants and PUBLIC.
select role_name,p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace
cross join (values ('anon'),('authenticated'),('service_role')) roles(role_name)
where n.nspname='public' and p.proname in ('award_sadhana_xp','attest_sadhana_xp_source','record_sadhana_completion')
and has_function_privilege(role_name,p.oid,'execute');
-- Expected: no browser schema/table/column access; investigate every returned row.
select r.role_name,c.oid::regclass from pg_class c join pg_namespace n on n.oid=c.relnamespace
cross join (values ('anon'),('authenticated')) r(role_name)
where n.nspname='sadhana_xp' and c.relkind='r' and
(has_table_privilege(r.role_name,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
or has_any_column_privilege(r.role_name,c.oid,'SELECT,INSERT,UPDATE,REFERENCES'));
select rolname from pg_roles where rolname in ('anon','authenticated','service_role') and has_schema_privilege(rolname,'sadhana_xp','USAGE');
select c.oid::regclass,c.relrowsecurity,c.relforcerowsecurity,c.relacl from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='sadhana_xp' and c.relkind='r';
select * from pg_policies where schemaname='sadhana_xp';
select p.oid::regprocedure,pg_get_function_arguments(p.oid),pg_get_userbyid(p.proowner) owner,p.prosecdef,p.proconfig,p.proacl
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname='sadhana_xp' or (n.nspname='public' and (p.proname like '%sadhana_xp%' or p.proname in ('record_sadhana_completion','read_verified_customer_profile','upsert_verified_customer_profile'))) order by 1;
select tgrelid::regclass,tgname,tgenabled,pg_get_triggerdef(oid) from pg_trigger where not tgisinternal and tgrelid in (select c.oid from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='sadhana_xp') order by 1,2;
select conrelid::regclass,conname,convalidated,pg_get_constraintdef(oid) from pg_constraint where connamespace='sadhana_xp'::regnamespace order by 1,2;
select * from pg_indexes where schemaname='sadhana_xp' order by tablename,indexname;
select count(*) accounts from sadhana_xp.accounts;
select kind,count(*),sum(xp_amount) from sadhana_xp.ledger group by kind;
select count(*) reconciliations from sadhana_xp.reconciliations;
select count(*) unlocks from sadhana_xp.unlocks;
