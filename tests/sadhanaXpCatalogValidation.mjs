// Offline catalog reconstruction. Never connects to production.
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { openNativeDatabase } from './support/nativePostgres.mjs';
const require=createRequire(process.env.SADHANA_PGLITE_PACKAGE||new URL('../../../sanatana/package.json',import.meta.url));
const {PGlite}=require('@electric-sql/pglite');
const raw=await readFile('tests/sadhanaCatalogSnapshot.json');
const catalog=JSON.parse(raw.toString(raw[0]===255&&raw[1]===254?'utf16le':'utf8').replace(/^\uFEFF/,'')).rows[0].catalog;
const q=s=>'"'+s.replaceAll('"','""')+'"';
const statements=[];
const add=(kind,name,sql)=>statements.push({kind,name,sql});
add('fixture','Supabase auth dependencies',`do $$ begin
 if not exists(select 1 from pg_roles where rolname='anon') then create role anon; end if;
 if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
 if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role bypassrls; end if;
 end $$;
 create schema auth; create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
 create function auth.uid() returns uuid language sql stable as $$select (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid$$;
 create function auth.role() returns text language sql stable as $$select current_user::text$$;
 grant usage on schema auth,public to anon,authenticated,service_role;`);
for(const table of catalog.relations.filter(r=>r.kind==='r'&&r.schema==='public')) {
 const cols=catalog.columns.filter(c=>c.table_schema==='public'&&c.table_name===table.name).sort((a,b)=>a.ordinal_position-b.ordinal_position);
 add('table',table.name,`create table public.${q(table.name)} (${cols.map(c=>`${q(c.column_name)} ${c.data_type==='ARRAY'?q(c.udt_name.slice(1))+'[]':c.data_type}${c.column_default?' default '+c.column_default:''}${c.is_nullable==='NO'?' not null':''}`).join(',')});`);
}
for(const c of catalog.constraints) add('constraint',c.name,`alter table public.${q(c.table)} add constraint ${q(c.name)} ${c.definition};`);
for(const i of catalog.indexes.filter(i=>!catalog.constraints.some(c=>c.name===i.indexname))) add('index',i.indexname,i.indexdef+';');
for(const f of catalog.functions) add('function',f.name,f.definition+';');
for(const t of catalog.triggers) add('trigger',t.name,t.definition+';');
for(const r of catalog.relations.filter(r=>r.rls&&r.kind==='r')) add('rls',r.name,`alter table ${q(r.schema)}.${q(r.name)} enable row level security;`);
for(const p of catalog.policies) add('policy',p.policyname,`create policy ${q(p.policyname)} on ${q(p.schemaname)}.${q(p.tablename)} as ${p.permissive} for ${p.cmd} to ${p.roles.map(q).join(',')}${p.qual?' using ('+p.qual+')':''}${p.with_check?' with check ('+p.with_check+')':''};`);
for(const g of catalog.grants.filter(g=>['anon','authenticated','service_role','PUBLIC'].includes(g.grantee))) add('grant',g.table_name,`grant ${g.privilege_type} on ${q(g.table_schema)}.${q(g.table_name)} to ${g.grantee==='PUBLIC'?'PUBLIC':q(g.grantee)};`);
await writeFile('tests/support/sadhanaCatalogReconstruction.sql','-- OFFLINE PARTIAL RECONSTRUCTION; see validation JSON for omissions.\n'+statements.map(s=>s.sql).join('\n'));
const db=process.env.SADHANA_TEST_ENGINE==='postgres'?await openNativeDatabase():new PGlite();
const report={sourceInspectedAt:catalog.inspectedAt,completeProductionClone:false,engine:process.env.SADHANA_TEST_ENGINE||'pglite',passed:[],failed:[],missing:['auth schema is a fixture, not a Supabase auth clone','default privileges not present in source snapshot','column ACLs not present in source snapshot','function EXECUTE ACLs and object ownership are inventoried but not reproduced','RLS FORCE flags not present in source snapshot','extensions, role memberships, sequence definitions/ownership not fully captured','catalog snapshot may be stale; no live schema was queried','duplicate legacy migration number 012; 001–024 not replayed as canonical history']};
try {
 for(const s of statements) try {await db.exec(s.sql);report.passed.push({kind:s.kind,name:s.name});}catch(e){report.failed.push({kind:s.kind,name:s.name,message:e.message});}
 for(const file of ['025_sadhana_xp_storage.sql','026_sadhana_xp_operations.sql','027_sadhana_xp_reads.sql','028_users_identity_security.sql','029_sadhana_xp_admin.sql','031_sadhana_xp_acceptance.sql']) {
  try {await db.exec(await readFile('supabase/migrations/'+file,'utf8'));report.passed.push({kind:'migration',name:file});}
  catch(e){await db.exec('rollback');report.failed.push({kind:'migration',name:file,message:e.message});break;}
 }
} finally {await db.close();}
await writeFile(`tests/sadhanaXpCatalogValidation.${report.engine}.json`,JSON.stringify(report,null,2));
console.log(JSON.stringify({completeProductionClone:false,passed:report.passed.length,failed:report.failed.length,migrationFailures:report.failed.filter(x=>x.kind==='migration')},null,2));
if(report.failed.some(x=>x.kind==='migration')) process.exitCode=1;
