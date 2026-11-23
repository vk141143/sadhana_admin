import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';

// Generate an explicit first-install package, never discover SQL using a wildcard.
const versions = ['025','026','027','028','029','031','032','033','034'];
const manifest = JSON.parse(await readFile('supabase/proposals/sadhana_xp_admin_package.json','utf8'));
const files = [];
for (const version of versions) {
  const entry = manifest.files.find(f => f.path.startsWith(`supabase/migrations/${version}_`));
  if (!entry) throw Error(`Missing manifest entry ${version}`);
  const bytes = await readFile(entry.path);
  if (createHash('sha256').update(bytes).digest('hex') !== entry.sha256) throw Error(`Checksum mismatch: ${entry.path}`);
  const source = bytes.toString('utf8');
  if ((source.match(/^begin;\s*$/gm) ?? []).length !== 1 || (source.match(/^commit;\s*$/gm) ?? []).length !== 1) throw Error(`Unexpected transaction structure: ${entry.path}`);
  files.push({ ...entry, version, source, body: source.replace(/^begin;\s*$/m,'').replace(/^commit;\s*$/m,'') });
}
const sqlString = value => "'" + value.replaceAll("'", "''") + "'";
const header = `-- SANATANA XP ADMIN: FIRST INSTALL ONLY. Generated from checksummed migrations.
-- Paste this WHOLE file into Supabase SQL Editor; do not run the context-only schema.
-- IMPORTANT: 028 removes browser access to public.users. Verify the trusted profile
-- backend/customer cutover first. Production readiness is NOT established by this file.
-- No customer XP is activated; 030 is deliberately excluded.
-- One transaction: any failure rolls back ALL changes, including migration records.
begin;
set local lock_timeout = '10s';
set local statement_timeout = '120s';
do $xp_preflight$
declare relation text;
begin
 if to_regnamespace('sadhana_xp') is not null then
  raise exception 'XP schema already exists. Stop: this is a first-install package, not an upgrade.';
 end if;
 foreach relation in array array['auth.users','public.admin_users','public.users','public.sadhana_practices','public.scriptures','public.chapters','public.slokas','public.chant_identities','public.chant_sessions','public.user_meditation_sessions','public.sadhana_progress','public.sadhana_practice_log'] loop
  if to_regclass(relation) is null then raise exception 'Missing prerequisite table: %',relation; end if;
 end loop;
 if to_regclass('supabase_migrations.schema_migrations') is null then
  raise exception 'Migration ledger is missing. Inspect project migration history before installing.';
 end if;
 if exists(select 1 from supabase_migrations.schema_migrations where version in ('025','026','027','028','029','031','032','033','034')) then
  raise exception 'One or more XP versions are already recorded. Review ledger/schema instead of replaying.';
 end if;
end $xp_preflight$;
`;
let sql = header;
for (const file of files) {
  sql += `\n-- SOURCE: ${file.path}\n-- SHA256: ${file.sha256}\n${file.body}\n`;
}
sql += `
-- Record only the exact migrations installed successfully in this transaction.
-- The statements array preserves source SQL; hashes are in the accompanying manifest.
`;
for (const file of files) {
  const name = file.path.split('/').at(-1).replace(/^\d+_/, '').replace(/\.sql$/, '');
  // No transaction commands in recorded statements, so future replay can manage its transaction.
  sql += `insert into supabase_migrations.schema_migrations(version,name,statements) values (${sqlString(file.version)},${sqlString(name)},ARRAY[${sqlString(file.body)}]);\n`;
}
sql += `
do $xp_verify$
begin
 if (select awards_enabled from sadhana_xp.control where id=1) is distinct from false then raise exception 'XP must remain disabled'; end if;
 if exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname in ('award_sadhana_xp','attest_sadhana_xp_source','record_sadhana_completion')
  and has_function_privilege('service_role',p.oid,'execute')) then raise exception 'Award interlock missing'; end if;
end $xp_verify$;
notify pgrst, 'reload schema';
commit;
select 'XP Admin installed; customer XP remains disabled' as result, awards_enabled from sadhana_xp.control where id=1;
`;
await mkdir('supabase/manual', {recursive:true});
await writeFile('supabase/manual/SADHANA_XP_ADMIN_FIRST_INSTALL.sql', sql);
await writeFile('supabase/manual/SADHANA_XP_ADMIN_FIRST_INSTALL.manifest.json', JSON.stringify({
  firstInstallOnly:true, excludedProposal:'030', sha256:createHash('sha256').update(sql).digest('hex'),
  sources:files.map(({path,sha256,version})=>({path,sha256,version})),
}, null, 2)+'\n');
console.log(`Generated first-install SQL: ${files.length} migrations; 030 excluded; ${Buffer.byteLength(sql)} bytes.`);
