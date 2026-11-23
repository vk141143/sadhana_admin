# Admin XP staging execution and browser acceptance — 2026-11-16

Status: BLOCKED for staging acceptance; NOT production-ready. This is an execution plan, not evidence that deployment occurred. Only an isolated clone of the actual Supabase project is in scope. No production connection is authorized. Privacy remediation is prepared in 032 and both manifests match (22/22 entries); actual-clone and authenticated-browser validation remain required before sign-off.

## DBA execution checklist

1. Provision a reviewed staging clone through the project owner's existing backup process. Obtain its explicit project reference, database name and direct database endpoint; compare them against the production denylist. Use a named libpq service `xp_staging_clone` and protected password file, not credentials in command history. Confirm that the staging frontend, Auth, Edge Functions and jobs all point to staging. Disable customer/job ingress and outbound integrations. Keep `SADHANA_XP_API_ENABLED` unset/false. Do not approve sources, publish rules, enable processing, initialize customers or run awards.
2. Record `psql "service=xp_staging_clone" -X -v ON_ERROR_STOP=1 -c "select current_database(),current_user,inet_server_addr(),inet_server_port(),version();"`. A DBA must match this identity to the approved clone before continuing. Stop on uncertainty.
3. Take an encrypted/restricted backup and pre-schema snapshot:

   ```sh
   pg_dump --dbname="service=xp_staging_clone" --format=custom --file=xp-staging-before.dump
   pg_dump --dbname="service=xp_staging_clone" --schema-only --file=xp-staging-before-schema.sql
   pg_dumpall --database="service=xp_staging_clone" --roles-only --no-role-passwords --file=xp-staging-before-roles.sql
   psql "service=xp_staging_clone" -X -v ON_ERROR_STOP=1 -c "table supabase_migrations.schema_migrations;" -o xp-staging-before-migrations.txt
   ```

   If the managed role cannot dump roles, obtain the equivalent reviewed role-membership/ownership/default-ACL snapshot from the staging administrator; do not skip it. Restore the custom backup into a separate disposable recovery database and verify it before migration. Managed Auth/storage/external configuration requires the platform's own recovery procedure in addition to SQL backup.
4. With all writers frozen, retain a deterministic ordered row export and SHA-256 for each existing legacy table: `users`, `sadhana_progress`, `sadhana_practice_log`, `user_meditation_sessions`, `customer_sadhana_practice_sessions`, `chant_identities`, `chant_sessions`, `sadhana_milestones`. For each present table, use `COPY (SELECT to_jsonb(t)::text FROM public.<reviewed_table> t ORDER BY to_jsonb(t)::text COLLATE "C") TO STDOUT` through psql and hash the output. Record absent tables explicitly. Also snapshot existing `sadhana_xp` tables if any; a partially installed package requires recovery review, not blind replay. Keep exports private.
5. Compare actual schema through 024 and its migration ledger with every dependency: `auth.uid()`, active Admin identity binding, `public.users` unique `firebase_uid`, Admin/customer/catalog/session primary keys, profile columns, scripture/chapter/sloka relationships, legacy source columns. Inventory every existing public SECURITY DEFINER overload and browser-callable legacy RPC. Review inherited grants, default privileges, table and column ACLs, RLS, triggers and owner bypass-RLS capability. 028 forces RLS on users: its function owner needs legitimate privileged access. Do not solve failures by granting browsers private access.
6. Confirm 025–029, 031 and 032 are unapplied with no numbering/signature collisions for a fresh installation. If the clone already has a verified prefix installed, compare its definitions and hashes and execute only the reviewed missing suffix; never replay committed non-idempotent files. Review 032's private snapshot table, moved internal approval function and replacement public wrappers. Run `node scripts/review-xp-package.mjs`; require all reviewed manifests to match. Re-run native tests on the reviewed bytes. Do not silently regenerate checksums to accept drift.
7. Confirm customer profile consumers have been moved to a verified backend before 028 on any clone with customer traffic. Proposal 030 separately requires legacy consumer/RPC inventory and explicit approval. It is not an automatic migration and does not secure bypassing legacy definer RPCs by itself.
8. Execute the following exact numbered order, one command at a time, recording exit status, checksum and output. Each SQL file owns its transaction; do not wrap it with `--single-transaction`. Stop immediately on error. Keep ingress closed throughout: the processing interlock arrives in 029 and reconciliation privacy protection in 032.

   ```sh
   psql "service=xp_staging_clone" -X -v ON_ERROR_STOP=1 -f supabase/migrations/025_sadhana_xp_storage.sql
   psql "service=xp_staging_clone" -X -v ON_ERROR_STOP=1 -f supabase/migrations/026_sadhana_xp_operations.sql
   psql "service=xp_staging_clone" -X -v ON_ERROR_STOP=1 -f supabase/migrations/027_sadhana_xp_reads.sql
   psql "service=xp_staging_clone" -X -v ON_ERROR_STOP=1 -f supabase/migrations/028_users_identity_security.sql
   psql "service=xp_staging_clone" -X -v ON_ERROR_STOP=1 -f supabase/migrations/029_sadhana_xp_admin.sql
   psql "service=xp_staging_clone" -X -v ON_ERROR_STOP=1 -f supabase/migrations/031_sadhana_xp_acceptance.sql
   psql "service=xp_staging_clone" -X -v ON_ERROR_STOP=1 -f supabase/migrations/032_sadhana_xp_reconciliation_privacy.sql
   ```

   031 depends on 025–029; 032 depends on 031. Neither depends on 030. Only after the separate 030 gate passes, execute `psql "service=xp_staging_clone" -X -v ON_ERROR_STOP=1 -f supabase/proposals/030_legacy_sadhana_security.proposed.sql`. Both relative positions of 030 were exercised in local fixtures. Record its separate proposal status. Never execute the superseded 028 proposal as well. Reconcile the Supabase migration ledger through the team's reviewed migration-history process; raw psql does not register migrations automatically. Do not run unrestricted `supabase db push`.
9. Run `psql "service=xp_staging_clone" -X -v ON_ERROR_STOP=1 -f tests/sadhanaXpStagingVerification.sql -o xp-staging-after-verification.txt`. Check control remains false; no active published rules, accounts, ledger rows, reconciliation or unlocks have been created by this deployment. For a pre-populated installation compare against baseline, not zero. Verify every definer owner and fixed search path, every overload's effective execute ACL, all private tables' RLS/ACLs, and trigger enablement. Specifically all three disabled award/attestation/completion functions must deny service-role execution. Ordinary authenticated users must fail Admin authorization even though Admin RPC execution is granted to `authenticated`.
10. Repeat the pre-deployment row exports and hashes with writers still frozen; require exact equality. Take a post-schema dump and review the diff. Verify FK constraints are validated, unique evidence/request/opening constraints exist and relevant indexes match the catalog artifact. Run role-specific permission checks using staging Auth sessions; inspect response bodies for private evidence, not only direct table denial. Refresh PostgREST's schema cache (`NOTIFY pgrst, 'reload schema';`) after successful installation and verify named RPC parameters resolve. Keep the customer API disabled.
11. Specifically verify 032's review RPC now returns only its ten allowlisted summary fields, with safe exclusion reason/count objects. No evidence array, provenance, source identifiers or legacy source rows may reach the browser. Review is now a POST/write RPC (private snapshot creation), not a read-only GET. Approval submits the unchanged summary/opaque review ID; invalid, expired, wrong-customer or stale snapshots must fail. Verify Editor review/Super Admin approval separation and safe message/detail/hint for failures. Keep evidence/review tables and all private helper execution inaccessible to every API role. Refresh PostgREST cache before opening Admin ingress because approval moved and was recreated. Re-review rather than reusing a pre-032 report. Do not remove 032 as a rollback shortcut.
12. Complete browser QA below and retain sanitized network/console evidence, role, URL, build revision and migration hashes. Only then consider staging acceptance. This plan grants no production deployment or XP activation authorization.

## Failure and recovery

- A failed file rolls back its own transaction; earlier files stay committed. Keep ingress closed and save SQLSTATE, failing statement and server logs. Identify the last committed file using the deployment log and catalog. Never rerun successful non-idempotent migrations blindly.
- For lock timeout/deadlock/serialization failures, stop and inspect active writers. Re-read reconciliation evidence before any later approval; never reuse a stale report. This review does not authorize actual approvals or awards.
- Prefer a reviewed forward correction tested on a fresh clone. If abandoning deployment, restore the verified pre-deployment backup into a new isolated staging clone and repoint staging only after comparison; retain the failed clone/logs for investigation. Do not truncate append-only history, delete ledger events, revoke security interlocks or restore permissive browser grants as rollback shortcuts.
- Roll back the frontend independently if needed while retaining disabled processing. Any migration drift, privacy leak, unexpected legacy row change or privilege widening blocks acceptance and production. Do not manufacture business values to make validation pass.

## Authenticated browser QA — all rows BLOCKED

No verified deployed staging URL or Viewer/Editor/Super Admin sessions were supplied or established. Local SQL/unit/render checks are not authenticated browser testing. Use separate browser profiles for each role and include inactive Admin, ordinary customer and expired-session negative checks.

| Check | Viewer | Editor | Super Admin | Status |
|---|---|---|---|---|
| Navigation/page load | Open each XP tab, refresh/deep link, back/forward | Same | Same | BLOCKED |
| Analytics/charts | Compare totals, timezone boundaries and all category/date filters to staging SQL; tooltip/legend/no-data | Same | Same | BLOCKED |
| Customer directory | Name/UUID/UID search, combined level/date/category filters, clear/reset, no matches, page boundaries and detail selection | Same | Same | BLOCKED |
| Ledger/export | Date/category/customer/text filters, stable pagination, full export >500 rows, no duplicates, CSV formula escaping, empty export | Same; cross-session export token denied | Same; expired token denied | BLOCKED |
| Drafts/validation | Controls hidden/disabled; direct mutation denied | Save/reload draft; null/invalid/cap/date/requirements errors; no invented values | Same; stale revision denied | BLOCKED |
| Levels/achievements | Ten existing levels; criteria/unlocks/history and achievement search | Eligibility preview requires verified history; grants nothing | Same | BLOCKED |
| Reconciliation | No review/approval; detail must not expose private evidence | Review allowed; approval denied via UI and direct RPC | Review permitted; missing/stale/overlapping evidence rejected; do not approve a real customer | BLOCKED |
| Publish/adjust/activation | Denied | Denied | Active publication and enable=true denied; do not publish or adjust in this review | BLOCKED |
| UI states | Slow network loading, empty data, RPC errors, unavailable migration, expired login, disabled controls | Same, draft validation feedback | Same, confirmation cancellation | BLOCKED |
| Responsive/console | 360px mobile, 768px tablet, 1440px desktop; overflow, charts, keyboard/focus and console/network errors | Same | Same | BLOCKED |

For each run record expected/actual behavior and PASS/FAIL/BLOCKED. Verify server denial with the real role token, not merely hidden buttons. Never paste credentials or private evidence into the acceptance artifact.
