# Controlled migration decision ? 2026-11-17

**Remote migration NOT EXECUTED.** The user confirmed `yzsfbxvygvxcbyipjzjo` is the live production project. The task prohibits production migration and requires staging first. No staging project was supplied or verified. `supabase projects list` confirms the linked project is Devotional, ap-south-1, PostgreSQL 17.6; other listed projects are inactive and were not assumed to be staging.

Read-only linked-project inspection used `supabase db query --linked` with explicit `begin read only` transactions. CLI output includes ?Initialising login role?; no migration, application data write, ledger repair or deployment was issued. Evidence: `tests/sadhanaXpIntegration-production-ledger.json` and `tests/sadhanaXpIntegration-production-schema.json` (PowerShell transcripts containing JSON, not standalone JSON parsers' input).

## Observed production baseline, not staging acceptance

- Applied ledger returned only `023 / festival_persistence_completion`. Do not infer that 001?022 schema objects are absent or blindly rerun them; the ledger is incomplete relative to the populated schema.
- No `sadhana_xp` schema, XP tables, XP functions, policies or triggers were found. No XP/profile RPC signature collision was observed in the inspected catalog.
- Required catalog/identity/legacy tables exist except `customer_sadhana_practice_sessions`. Its absence is handled by the inactive-source/empty-dependency fixture; it is not permission to activate that source.
- `public.users` has UUID PK `id`, unique `firebase_uid`, unique email and the expected profile columns. Its three policies exactly match the names 028 removes. Browser table grants and permissive SELECT/INSERT/UPDATE policies are currently present. 028 changes live access, so verified profile consumer cutover is a mandatory deployment prerequisite, not an optional follow-up.
- Local hashes: 25/25 match. Remote XP checksums cannot be compared because no XP migration entries exist. These observations do not prove full live-clone compatibility or authorize production execution.

## Exact candidate order for a verified staging clone of this baseline

| Order | Migration | State in inspected production ledger | Gate |
|---|---|---|---|
| 1 | 025 storage | Missing | Confirm no private schema collision; approved backup and migration owner |
| 2 | 026 operations | Missing | 025 dependencies |
| 3 | 027 reads | Missing | 025/026 dependencies |
| 4 | 028 identity security | Missing | Verify profile consumer cutover before revoking browser access |
| 5 | 029 Admin interlock | Missing | Must complete before API traffic resumes; awards remain disabled |
| ? | 030 proposal | Intentionally excluded | Never execute or mark applied |
| 6 | 031 acceptance | Missing | 025?029; no 030 dependency |
| 7 | 032 reconciliation privacy | Missing | 031 |
| 8 | 033 persisted reviews/retry receipts | Missing | 032 and documented dependencies below |
| 9 | 034 audit summary | New candidate, missing | Active Admin authorization; metadata-only Viewer/Editor/Super Admin audit RPC |

This is the candidate missing-file set for the inspected production baseline, not an executable staging plan until the actual staging ledger/schema are inspected. Do not run against the linked production project. On the supplied staging project: verify project identity, collect `tests/sadhanaXpMigrationPreflight.sql` and the migration ledger, compare each already-applied file/checksum, and stop on any collision or differing schema. Apply only missing approved files above, one transaction per file with stop-on-error, recording each successful version and exact checksum. Do not use unrestricted `db push`, repair historical entries, or execute a wildcard SQL batch. Leave 030 absent from the applied ledger.

Use a clone on the same PostgreSQL major version as Supabase (17); local native evidence is PostgreSQL 18.4 and does not substitute for that replay. Validate owner/default ACLs, all signatures/grants/RLS/triggers, legacy row hashes and identity mappings, and use dedicated role accounts and synthetic data for authenticated RPC/browser checks. Keep ingress controlled until the complete interlocked package is installed. No award activation, completion, attestation, Scripture XP or legacy-client reward source is authorized.

New 034 adds only `public.admin_read_sadhana_xp_audit(integer)` returning id/time/action/configuration_id, 25 rows per page, with database-side active Admin verification. It neither exposes audit detail/admin identity nor grants table/schema access. Existing full audit access remains Super Admin-only. Its SHA-256 is recorded in the package manifest; 025?033 and proposal 030 are byte-for-byte unchanged.

---

# Current migration sequence clarification ? 2026-11-17

This section supersedes older sequence tables below. No staging or production migration was executed during this remediation.

The actual `supabase/migrations` directory contains 025, 026, 027, 028, 029, 031, 032 and 033; it contains no 030. `supabase/proposals/030_legacy_sadhana_security.proposed.sql` is a deferred legacy-consumer access-lockdown proposal. It revokes table and column privileges and enables/forces RLS on existing legacy progress/session/log tables. It was kept outside automatic migrations because existing customer readers/writers must first be inventoried and migrated. It creates no object required by XP Admin. Its checksum in `supabase/proposals/sadhana_xp_admin_package.json` inventories a review artifact, not an applied migration or authorization to execute it.

033 depends on these existing objects and their transitive dependencies:

- 025: `sadhana_xp.configurations`, `admin_audit`, `reconciliations`, `immutable()` and the private schema; existing `public.admin_users` and `public.users` identities.
- 026: `admin_actor()` and `validate_config()`; existing draft/publication APIs remain guarded.
- 027: `customer_report()`.
- 029: `admin_read_sadhana_xp_configuration()`, `streaks()` and `level_history` (plus the disabled-processing interlock).
- 031: `validate_extended_rules()` and its publication guard, reconciliation evidence and approval constraints.
- 032: `reconciliation_reviews` and the exact public `approve_sadhana_xp_reconciliation(uuid,jsonb,bigint,integer,text)` wrapper that 033 moves into the private schema. 028 remains part of the active identity-security sequence.

No dependency comes from proposal 030. Both populated and empty local fixtures now install the active sequence without executing that proposal. The staging migration ledger must record only successfully applied active migrations, with their actual version identifiers/checksums. Leave 030 absent: do not insert a fake applied row, repair it to applied, add a placeholder migration or renumber later migrations. Record ?030 reserved/deferred legacy-consumer proposal; not applied? in the deployment checklist/change record outside the applied ledger. Inspect the actual Supabase migration history before any separately authorized staging run; stop on collisions or an unexpected 030 record.

---

# Sadhana XP Admin migration deployment plan

**Superseded execution checklist:** Use [the 2026-11-16 final staging checklist](SADHANA_XP_FINAL_STAGING_CHECKLIST.md), including 031 then privacy migration 032 and separately gated proposal 030. Privacy/hash remediation passed isolated tests; actual-clone and authenticated browser acceptance remain BLOCKED. The original sequence below is historical and incomplete without 031/032. Production is NO-GO.

Prepared 2026-11-15. **Review package only; production execution is not authorized.**

## Scope and execution order

Preserve the existing migrations and migration tracking records. Migrations 025–027 were not edited. Do not use an unrestricted `supabase db push`: 028 changes customer access and must be scheduled with the future customer cutover.

| Order | File | Purpose |
|---|---|---|
| prerequisite | Existing approved schema through 024 | Auth, admin roles, customer identities, practice/scripture catalogs and legacy session tables |
| 1 | `supabase/migrations/025_sadhana_xp_storage.sql` | Accounts, immutable ledger, evidence, requests, attempts, completion/daily projections, configuration, unlocks, reconciliation and audit |
| 2 | `supabase/migrations/026_sadhana_xp_operations.sql` | Authorization, validation, versioning, reconciliation, adjustments and original disabled-by-default processor |
| 3 | `supabase/migrations/027_sadhana_xp_reads.sql` | Scoped customer/admin reads |
| 4 | `supabase/migrations/028_users_identity_security.sql` | Identity access lockdown, including column ACLs; privileged profile RPCs |
| 5 | `supabase/migrations/029_sadhana_xp_admin.sql` | Admin reads, privacy projection, Editor review access, processing interlock, reconciliation writer locks, future level history and ledger balances |
| 6 | `supabase/proposals/030_legacy_sadhana_security.proposed.sql` | Legacy browser table/column privilege lockdown; intentionally outside automatic migrations |

028 supersedes the earlier `supabase/proposals/028_users_identity_security.proposed.sql`; do not execute both. 030 is reserved for the legacy lockdown proposal. Before deployment, compare these numbers with the target's actual migration history. Stop on collision or an unexpected schema; do not overwrite deployed migrations.

The ordered SHA-256 manifest is `supabase/proposals/sadhana_xp_admin_package.json`. Recompute and compare each file before staging/deployment. A changed checksum requires review and revalidation, not silently accepting the old test evidence.

Execute each file with a PostgreSQL client configured to stop on the first SQL error, using a separately approved staging connection first. Every file has its own transaction. Record each successful file and checksum; do not rerun successful non-idempotent `CREATE` statements. Keep API ingress in maintenance mode until the entire reviewed package succeeds: the strong Admin-phase interlock is installed by 029, not 025.

## Mandatory pre-deployment checks

1. Obtain separate production deployment authorization and a reviewed backup/restore checkpoint. This task did not make production connections or changes.
2. Compare the live schema with the reviewed catalog snapshot: columns, constraints, RLS, table and column ACLs, inherited roles, owners, function signatures, triggers, default privileges and migration history. Validate the complete real schema in an isolated staging clone. The included fixtures model dependencies; they are not a complete production clone or an end-to-end replay of migrations 001–024.
3. Confirm the migration owner can perform the intended privileged RPC operations under forced RLS. Do not grant browser access to `sadhana_xp` tables/schema to make a failing deployment work.
4. Move all direct customer profile readers/writers behind verified Firebase server infrastructure before deploying 028. Token verification must enforce project, issuer, subject and revocation. Only the verified UID supplies `p_firebase_uid`; email is profile information, never the identity key. Keep service credentials server-side. This customer work is deliberately outside this phase.
5. Inventory and replace direct legacy browser readers/writers before deploying 030. Verify no callable legacy SECURITY DEFINER RPC can bypass the intended restrictions. Retain legitimate profile functionality through the new privileged profile RPCs and trusted server routes.
6. Freeze legacy XP writers, including service jobs. Reconciliation approval and initialization take SHARE locks on the inspected legacy tables; provision short transaction timeouts and retry deadlocks/serialization failures by re-reading the report. Never approve an older report after a mismatch.
7. Review existing identity mappings independently: historical browser-writable mappings are not made trustworthy merely by revoking grants. Resolve missing/ambiguous mappings and overlapping rewards without summing legacy totals.
8. Verify `SADHANA_XP_API_ENABLED` is false/unset, source deployment approvals are empty, control is disabled, and no configuration publication or backfill is part of the deployment.
9. Run the current unit, SQL, native concurrency, typecheck and build checks. Complete authenticated browser/tablet acceptance separately. Review remaining limitations in the completion report before calling the package production-ready.

## Local validation

Commands run only in the Admin checkout:

```text
npm test
npm run test:xp-db
npm run test:xp-postgres
npm run lint
npm run build
```

Native tests use `127.0.0.1:55439`, user `xp_test_owner`, and generated `xp_disposable_<uuid>` databases. The runner rejects arbitrary target URLs and closes/drops only its generated database. PostgreSQL 18 was initialized under ignored `.local-xp-test/admin-phase-db`. Its trust authentication is for this loopback disposable test cluster only; it is not a production configuration.

Both engines test an empty dependency fixture and an existing-data fixture. Native tests additionally use independently observed connections and lock waits. PGlite is single-connection and does not replace those tests. The existing PGlite runner resolves its installed dependency from the adjacent checkout; it does not edit that checkout. For isolated CI, install PGlite in the Admin test environment and set `SADHANA_PGLITE_PACKAGE` to that package manifest.

Evidence: `tests/sadhanaXpAdmin{Unit,Pglite,Postgres,Typecheck,Build}.output.txt`.

## Post-deployment verification (future authorized deployment only)

- Confirm customer counts and legacy record checksums are unchanged. No initial customer balance, achievement or inferred level history should have been created by the migrations.
- Test anonymous and ordinary authenticated users: profile/log/progress table access and column updates fail; Admin RPCs fail without active Admin authorization.
- Test Viewer, Editor, inactive Admin and Super Admin separately. Viewer reads configuration without full audit. Editor can create drafts and review reconciliation but cannot publish, approve adjustments/reconciliation, or toggle processing. Super Admin operations are audited.
- Confirm all five award sources remain inactive and service-role execution of attestation, completion and award RPCs is revoked by 029. A direct attempt to enable processing must fail. An active activity rule cannot be published in this Admin phase.
- Verify future adjustments capture before/after balances, replay returns the original result, changed-payload replay fails, and updates/deletes to immutable history fail.
- Verify report/analytics responses contain no reflection or journal content. Check real token/session expiration and RPC errors in the browser.

## Rollback and recovery

- A failing file rolls back its transaction. Stop immediately; earlier committed files remain installed. Diagnose against staging before resuming at the first unapplied file.
- Prefer forward fixes. Roll back the frontend independently while retaining disabled processing and protected data.
- Do **not** restore anonymous/unrestricted identity grants or remove ledger/audit/history tables as a rollback shortcut.
- A configuration rollback means loading an earlier document and saving/publishing a new version with a future effective instant. It never changes old ledger rows or unlock definitions.
- An incorrect financial-like XP correction requires a new Super Admin adjustment with a reason and fresh idempotency key. Preserve the original correction and audit event.
- A bad reconciliation must be reviewed with the current evidence and corrected through an approved procedure; never truncate accounts, remove an opening event, or reset historical level/unlock state.
- If customer consumers are not ready for access revocation, postpone deployment rather than reverting to exposed identity mappings. Restore from backup only under a separate incident-recovery approval with the append-only audit preserved/exported.

## Customer phase handoff

Do not remove the processing interlock as part of Admin deployment. Customer phase needs independently approved source evidence, profile and legacy-consumer cutover, mapping review, trusted time/ownership measurements, capped and dated rule enforcement, and explicit adapter approval. Scripture requires a real trusted reading verifier. Existing adapter code is not approval.
# Final review notice — 2026-11-16

Use [SADHANA_XP_FINAL_STAGING_CHECKLIST.md](SADHANA_XP_FINAL_STAGING_CHECKLIST.md) for the exact current DBA sequence, including 031, separately gated proposal 030, backup/snapshot commands, read-only checks, recovery and BLOCKED authenticated QA. The earlier plan below is retained as historical context. Current decision: **NOT production-ready; staging acceptance BLOCKED** by privacy exposure, shared-manifest drift and unavailable actual-clone/browser validation. See the final addendum in `SADHANA_XP_ADMIN_COMPLETION_REPORT.md`.

