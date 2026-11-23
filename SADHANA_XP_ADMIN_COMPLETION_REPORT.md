# SQL Editor package prepared - 2026-11-17

Prepared `supabase/manual/SADHANA_XP_ADMIN_FIRST_INSTALL.sql` in response to the supplied schema and request for SQL. The attachment was inspected as context only, never executed. Required dependency tables are present in the attachment except the unsupported generic customer session table. Table exports cannot establish policy/grant/function compatibility or trusted profile-consumer readiness.

The generated package combines checksummed migrations 025-029 and 031-034 in one transaction, excludes 030, rejects an existing XP schema/ledger collision, records successful source versions in the existing migration ledger, verifies awards remain disabled and reloads PostgREST. No business values or existing migration sources were changed. Migration 028's profile-access cutover prerequisite is prominently documented in the SQL header and accompanying README.

New files: `scripts/build-xp-sql-editor-package.mjs`, `supabase/manual/SADHANA_XP_ADMIN_FIRST_INSTALL.sql`, its manifest and `supabase/manual/README.md`. The existing empty database installation test now has an opt-in bundle mode; default migration tests are unchanged. Both native PostgreSQL and PGlite bundle tests passed, including injected late failure with complete rollback, successful installation/ledger tracking and duplicate-install rejection. Evidence: `tests/sadhanaXpSqlBundle-{postgres,pglite}.output.txt`. No remote migration or deployment occurred. Production remains NO-GO pending clone/staging validation, profile cutover verification and authenticated browser QA.

---

# Admin integration and controlled migration result ? 2026-11-17

**Production NO-GO. SQL migration was not executed remotely.** The user explicitly identified `yzsfbxvygvxcbyipjzjo` as **live production**; the task prohibits production migration and requires a verified staging environment first. No staging target was supplied. Local remediation is complete and Deno now passes; actual Supabase staging validation and authenticated browser QA remain outstanding. This section supersedes the historical Deno-unavailable status and prior totals below.

## Source inspection and integration

Inspected/reused `src/App.tsx`, `Sidebar.tsx`, `AdminSessionBoundary.tsx`, `adminSession.ts`, `adminSessionResult.ts`, XP Admin views/configuration/reconciliation components and services/models, the Edge handler/shared XP/auth policy, migrations 025?029/031?033, proposal 030, both manifests, existing SQL/unit suites and prior reports. Existing App routing already mounts XP inside the authenticated Admin layout; it was not replaced. Navigation now clearly says **Sadhana XP**. The app uses its existing in-memory tab navigation, with login then `AdminSessionBoundary`; there is no separate unauthenticated XP URL handler. SSR tests verify the boundary does not render XP content before verification. Actual direct-URL/session-expiry browser behavior still needs authenticated QA.

Dashboard, customer directory/detail, verified streak reports, activity/level/achievement configuration, ledger, reconciliation, persisted review/publication, Super Admin audit and CSV export already existed and were reused. No XP amounts, thresholds, level names, requirements or customer reward rules changed. Streak reporting remains read-only; no unverified streak mutation was introduced.

The new task required Viewer audit access, which was missing. New migration **034** and `xpAdmin.audit(page)` provide a paginated metadata-only audit view for active Viewer, Editor and Super Admin roles. The backend checks `admin_actor()` from verified Auth/database membership, never a browser role. Existing private full-detail audit and privileged controls remain Super Admin-only; no table grant or RLS policy was relaxed. The audit tab uses the new RPC. Tests assert exact returned keys, paging limits and rejection of unauthenticated/non-Admin/API-role calls.

Persisted review remains tied to configuration ID/document/effective instant; frontend changes invalidate selection, and 033's unchanged trigger is the authoritative publication gate. Existing tests cover drafts, full/extended validation, review persistence, mismatched snapshots, Editor publication denial, privileged direct-write denial, immutable ledger/configuration, balances, identity mapping, RPC/table permissions, receipt replay/conflicts and actor-scoped CSV export.

## Files changed in this follow-up

- `src/components/Sidebar.tsx`: XP navigation label, preserving other existing changes.
- `src/services/sadhanaXpAdmin.ts`, `src/views/SadhanaXpAdminView.tsx`: authorized paginated audit-summary integration.
- `supabase/functions/_shared/sadhanaXp.ts`: narrow the backend count from unknown to validated number before comparing; fixes actual Deno TS18047 without changing XP calculation.
- `supabase/migrations/034_sadhana_xp_audit_summary.sql`: new read-only audit RPC; all existing migration bytes preserved.
- `tests/sadhanaXpAdmin.test.ts`, `tests/support/xpAdminWorkflowChecks.mjs`, `tests/sadhanaXpDatabase.test.mjs`: navigation/session-boundary/service tests, SQL role/projection tests and empty-sequence replay through 034.
- `tests/sadhanaXpMigrationPreflight.sql`: read-only pre-install catalog inspection, safe when XP schema is absent.
- `supabase/proposals/sadhana_xp_admin_package.json`: add only the new 034 hash; old checksums preserved.
- This report, `SADHANA_XP_ADMIN_MIGRATION_DEPLOYMENT_PLAN.md`, and `tests/sadhanaXpIntegration-*` evidence; existing generated final catalog/checksum artifacts refreshed by test tools.

Deno was installed only under ignored `.local-xp-test/deno-tooling`, without changing root package dependencies/lockfile. Deno's generated root lockfile was moved into the ignored test directory; subsequent checks use `--no-lock`. Customer files, unrelated functionality and unrelated working-tree edits were preserved. No Git staging/commit/reset/clean occurred.

## Deno installation and actual validation

Following the official npm installation option ([Deno installation](https://docs.deno.com/runtime/getting_started/installation/)), installed locally:

```powershell
npm install --prefix .local-xp-test/deno-tooling --no-save --package-lock=false deno
& '.local-xp-test/deno-tooling/node_modules/.bin/deno.cmd' --version
& '.local-xp-test/deno-tooling/node_modules/.bin/deno.cmd' check --no-lock supabase/functions/sadhana-management/index.ts supabase/functions/_shared/sadhanaManagement.ts supabase/functions/_shared/sadhanaXp.ts src/services/sadhanaManagementModel.ts src/services/sadhanaXpModel.ts supabase/functions/admin-session/index.ts
```

Installed Deno **2.9.6**, V8 **15.0.245.2-rusty**, TypeScript **6.0.3**. The previously documented XP check initially failed with `TS18047: expected is possibly null` at `_shared/sadhanaXp.ts:26`. Narrowing the validated count fixes the actual issue. The exact previous five-file check then passed; the expanded check above includes Admin session verification and follows shared/remote imports. Final standalone command exit **0**. This is type-check evidence, not deployed Edge runtime or authenticated HTTP acceptance. npm registry access required sandbox escalation; no credentials were printed.

## Latest regression results

| Check | Actual result | Evidence |
|---|---|---|
| `npm test` | 177 passed, 0 failed/skipped | `tests/sadhanaXpIntegration-unit.output.txt` |
| `npm run test:xp-db` | 39 passed, 0 failed/skipped | `tests/sadhanaXpIntegration-pglite.output.txt` |
| `npm run test:xp-postgres` | Final isolated rerun: 52 passed, 0 failed/skipped, PostgreSQL 18.4 | `tests/sadhanaXpIntegration-postgres.output.txt` |
| `npm run lint` | Exit 0 | `tests/sadhanaXpIntegration-typecheck.output.txt` |
| `npm run build` | Exit 0, existing large-chunk warning | `tests/sadhanaXpIntegration-build.output.txt` |
| Deno check above | Exit 0 | `tests/sadhanaXpIntegration-deno.output.txt` |
| `node scripts/review-xp-package.mjs` | 25/25 hashes match, zero mismatches | `tests/sadhanaXpIntegration-checksums.output.txt` |

Initial native run alongside the other suites had one existing concurrency subtest fail to observe overlapping lock waits within its timeout (50 passed, one failing subtest plus failed parent). Preserved in `tests/sadhanaXpIntegration-postgres-initial.output.txt`. The unchanged suite passed when run alone; no assertions/timeouts were removed or weakened. 033 concurrency/retry tests and new 034 permission tests pass. Local disposable synthetic pre-interlock fixtures exercise awards; deployed XP processing was never enabled.

## Remote identity, ledger, schema and migration decision

Read-only CLI project discovery verified the linked reference/name (Devotional, ap-south-1); user confirmation establishes it is production. The read-only ledger returned only `023 / festival_persistence_completion`. Catalog inspection found **no XP schema or XP/profile RPCs**, and expected dependencies except the unsupported generic `customer_sadhana_practice_sessions` table. `public.users` has the required UUID/Firebase/profile columns, PK/uniqueness, and the three permissive browser policies 028 removes. Thus 028 would change live customer access and cannot proceed without verified consumer cutover. Existing table presence with sparse ledger means early migrations must not be blindly replayed.

No applied XP rows exist to compare remote checksums against. All local manifest hashes match. The exact conditional candidate order is **025 ? 026 ? 027 ? 028 ? 029 ? 031 ? 032 ? 033 ? 034**, with 030 intentionally excluded. See the updated deployment plan for the observed baseline, prerequisites and per-file gates. This is not an approved production execution plan, and the actual staging ledger may differ.

Read-only evidence: `tests/sadhanaXpIntegration-production-ledger.json`, `tests/sadhanaXpIntegration-production-schema.json`. CLI output reports login-role initialization; only read-only SQL was submitted. No migration, application data mutation, migration-ledger repair, deployment, customer source activation or service-role credential disclosure occurred.

## Remaining blockers and decision

All four earlier local pre-staging blockers are now resolved, including the actual Deno check. **Local GO to begin controlled staging validation once an exact staging project is provided and verified**, subject to its schema/ledger, backup and profile-cutover checks. No staging project, dedicated role accounts or authenticated browser sessions were available, so staging migration/role validation and browser QA are **NOT TESTED**, not passed. No production SQL was migrated. Production remains **NO-GO**.

---

# Final pre-staging remediation ? 2026-11-17

**Production: NO-GO. Three of the four pre-staging blockers are resolved with local evidence; Deno validation is not testable in this environment. The four blockers are therefore not all cleared. Phase 1 is not yet unconditionally ready to proceed to actual Supabase staging validation: first complete the Deno check below.** Actual-project schema/ledger review and the existing staging prerequisites still apply. Neither Supabase staging validation nor authenticated browser QA has passed or been claimed.

This section supersedes historical findings and totals below.

| Blocker | Status | Evidence |
|---|---|---|
| Empty XP configuration arrays | Resolved with test evidence | `emptyXpDraft()` already initializes every level with both empty arrays. The form now uses the tested `emptyXpAchievement()` factory for every new achievement. Real factories are imported into both database suites: their unconfigured draft passes `validate_extended_rules`, while null/missing arrays on levels and achievements fail. Full validation passes a complete synthetic configuration with explicit empty requirements. Blank business decisions remain blank; passing extended validation alone does not imply publishability. |
| Persisted configuration review workflow | Resolved with local test evidence; authenticated browser QA remains untested | The existing parent `SadhanaXpAdminView` owns save/select/validate/review/refresh/publish orchestration; `SadhanaXpConfigurationEditor` remains its form editor. Review calls `reviewConfiguration`, then re-reads backend history. Publication requires the selected immutable ID, matching document/effective instant and backend `reviewed`/`reviewed_at`, and rechecks history immediately before publishing. Draft/date edits invalidate selection; version selection now clears pending publication confirmation and is blocked during review. Document equality now respects JSONB object key order without ignoring value or array-order changes. Busy/success/error states and the synchronous duplicate-review guard remain. Viewer/Editor/Super Admin separation is retained. |
| Migration 030 gap | Resolved with inspection and replay evidence | The migration directory intentionally omits 030; the proposal only changes legacy ACL/RLS and creates no XP Admin dependency. The deployment plan now lists 033's actual dependencies and instructs leaving 030 absent from the applied staging ledger, documenting deferral separately. Populated and empty fixtures pass without executing 030. No proposal was promoted, migration renumbered or migration SQL modified. |
| Deno Edge validation | Not testable in the current environment | `Get-Command deno -ErrorAction SilentlyContinue` finds nothing; `deno --version` fails with PowerShell `CommandNotFoundException`: ?The term 'deno' is not recognized as the name of a cmdlet, function, script file, or operable program.? `C:/Users/vishn/.deno/bin/deno.exe` is absent. No Deno pass is claimed. |

## Publication authority and 033 replay evidence

The unchanged 033 database trigger remains authoritative: an unreviewed publish RPC and a privileged direct status update both fail. Owner-only stale review fixtures with a mismatched document or effective date remain unreviewed in backend history and cannot publish. A separately created version cannot borrow a review. Editor can review but cannot publish; Viewer cannot review; Super Admin publishes only after a matching persisted review. Publication leaves awards disabled. Existing immutable-document/effective-date protections, RLS and grants are unchanged.

`tests/support/xpAdminWorkflowChecks.mjs` runs inside both SQL suites. Exact same-actor/request retries return the original approval UUID, including three additional retries after rejected requests. Different actor, changed reference/opening XP/level/report, and another-customer receipt reuse fail. Counts remain one receipt, one approval and one approval audit entry. Native concurrent identical requests use independent connections and observed lock waits, return the same UUID and leave those same single-row counts. Late receipt failure rolls back approval and audit. This is native PostgreSQL evidence, not mocked concurrency.

## Regression results

| Command | Result | Evidence |
|---|---|---|
| `npm test` | 175 passed, 0 failed/skipped; includes XP Admin, backend, export and existing unrelated unit suites | `tests/sadhanaXpPreStaging-unit.output.txt` |
| `npm run test:xp-db` | 38 passed, 0 failed/skipped; includes 033 workflows and active-sequence empty/populated replay | `tests/sadhanaXpPreStaging-pglite.output.txt` |
| `npm run test:xp-postgres` | 51 passed, 0 failed/skipped; PostgreSQL 18.4, including 033 independent-connection concurrency | `tests/sadhanaXpPreStaging-postgres.output.txt` |
| `npm run lint` | Exit 0, TypeScript check passed | `tests/sadhanaXpPreStaging-typecheck.output.txt` |
| `npm run build` | Exit 0, production build passed; existing large-chunk warning remains | `tests/sadhanaXpPreStaging-build.output.txt` |
| `node scripts/review-xp-package.mjs` | 24/24 hashes match across both manifests, including unchanged 033 and the unexecuted 030 proposal | `tests/sadhanaXpPreStaging-checksums.output.txt`, `tests/sadhanaXpFinalChecksums.json` |
| Deno | Unavailable; not passed | Exact reason above; required command below |

Initial restricted-token runs failed before testing (`uv_os_get_passwd ENOMEM` / Vite configuration loading); escalated local reruns passed. Native PostgreSQL initially refused the loopback connection. The existing test cluster was started using `pg_ctl` on `127.0.0.1:55439` after sandbox error 87; the runner creates and removes only generated disposable databases. No remote credentials or databases were used. Proposal 030 execution was removed from the test sequence; existing assertions were retained and passed.

## Required Deno validation

Import inspection identifies `supabase/functions/sadhana-management/index.ts` as the Edge entry point consuming XP, via `_shared/sadhanaManagement.ts` and `_shared/sadhanaXp.ts`. XP Admin mutation/review services call PostgreSQL RPCs directly; there is no separate XP Edge endpoint. Run from the Admin repository in a Deno-enabled environment:

```powershell
deno check supabase/functions/sadhana-management/index.ts supabase/functions/_shared/sadhanaManagement.ts supabase/functions/_shared/sadhanaXp.ts src/services/sadhanaManagementModel.ts src/services/sadhanaXpModel.ts
```

Deno follows imports, including `requireAdmin.ts`, `adminPolicy.ts` and the remote Supabase SDK. Capture the Deno version and output; fix only XP-caused errors before clearing this blocker. TypeScript/build success is not a substitute for this check.

No staging/production migrations, deployment, XP activation, Customer repository edits, credential disclosure, grant/RLS weakening or Git staging/commit/reset/clean/discard occurred. Unrelated Emotions, Healing, Sadhana Practice and media changes were preserved. All business values and existing requirements remain unchanged. Production remains **NO-GO**; actual Supabase staging and authenticated role/browser QA remain outstanding.

---

# Sadhana XP Admin implementation and acceptance report

**Latest result: focused privacy remediation, 2026-11-16. NO-GO retained.** Privacy and manifest defects are corrected in the Admin working tree and verified in disposable databases. Actual Supabase clone validation and authenticated browser QA remain **BLOCKED**. No migrations were deployed. The historical reviews below are retained; this remediation section supersedes their unresolved privacy/hash findings and test totals.

## Focused remediation acceptance

### Root cause and complete reconciliation data flow

031's private `reconciliation_calculation(uuid)` aggregates whole evidence rows with `to_jsonb(x)`. The private `reconciliation_report(uuid)` merges those rows with the legacy report. Previously the public `review_sadhana_xp_history(uuid)` returned that complete report to `xpAdmin.review()` via authenticated Supabase/PostgREST; `SadhanaXpAdminView` rendered arbitrary report keys through `Report`. RLS denied table reads, but did not prevent this SECURITY DEFINER RPC disclosure. The browser also submitted the complete report back as `p_expected_report` during approval.

New review-only migration `032_sadhana_xp_reconciliation_privacy.sql` preserves all earlier migrations, including 031. It changes that flow to:

1. Private evidence → existing private calculation/full report → immutable, RLS-protected `sadhana_xp.reconciliation_reviews.private_report` snapshot. Verification and balance calculation remain entirely in SQL.
2. `public.review_sadhana_xp_history(uuid)` checks Editor-or-Super-Admin authorization and returns only `reviewId`, `customerId`, `reviewedAt`, `expiresAt`, `status`, `proposedOpeningBalance`, `evidenceCount`, `includedCount`, `excludedCount`, and aggregate `exclusionReasons` (`reason`, `count`). Reasons are allowlisted verification categories, not source content. Reviews expire after one hour using database time. Internal reviewer identity is stored privately. Review now writes a private snapshot and is intentionally VOLATILE.
3. `public.approve_sadhana_xp_reconciliation(uuid,jsonb,bigint,integer,text)` checks Super Admin authorization, resolves the opaque UUID to its private snapshot, validates customer, expiry and exact submitted summary, then invokes the preserved approval implementation moved to `sadhana_xp.approve_reconciliation_private(...)`. Its public raw-report route no longer exists. The old grants are revoked after moving it; browsers/service role cannot call the private function.
4. The preserved approval implementation locks legacy/evidence tables and customer, compares the entire current private report with the snapshot, enforces earned-level preservation, and inserts the existing append-only approval/audit records. 031's evidence-total, overlap, stale-report and duplicate-approval trigger remains intact. Redacting the browser report does not weaken stale comparisons to just totals/counts. Successful approval still returns only an approval UUID, not a report. Existing duplicate approval rejection and award idempotency behavior are unchanged.
5. Both public reconciliation wrappers replace private SQL errors with fixed public messages and SQLSTATE 22023; authorization retains 42501. They never forward SQLERRM/DETAIL/HINT. The Admin service additionally suppresses raw reconciliation error messages. `SadhanaXpReconciliationSummary` renders only known numeric/date/status/reason fields; it does not stringify arbitrary report fields or display the opaque token. The approval-note label tells administrators not to enter private evidence.

Fields no longer returned from reconciliation review include the entire `evidence` array, `provenance_reference`, `source_system`, `source_id`, `overlap_keys`, `verified_firebase_uid`, per-evidence IDs/timestamps/XP/verification flags, raw legacy source arrays and internal diagnostics. The customer UUID is the selected Admin customer context, not a private evidence source identifier. Existing ordinary ledger source columns are unrelated to reconciliation evidence and are unchanged.

Trace inspection covered all references in `supabase/migrations`, `supabase/functions`, `server` and `src`: the only Admin reconciliation service is `sadhanaXpAdmin.ts`, consumed by `SadhanaXpAdminView.tsx`. There is no separate reconciliation HTTP/Edge endpoint to patch. `initialize_sadhana_xp_customer` remains a service-only consumer of the private approved report. Admin detail returns explicit reconciliation metadata, not `reconciliations.report`; customer report, configuration/audit, directory, analytics and export read paths do not join private reconciliation evidence/reviews. Tests verify that those responses do not contain seeded secret material after approval. No RLS policy or direct-table grant was relaxed.

### Privacy, role and concurrency evidence

Four new database regression groups run in both PGlite and native PostgreSQL:

- Exact review response key allowlist; safe evidence counts/proposed balance; Editor review allowed, Editor approval and Viewer review denied; all three API roles denied private table/helper access. Tampered summaries, wrong-customer tokens, malformed tokens and expired reviews are rejected. Super Admin approval of an Editor-generated review succeeds exactly once.
- Unique provenance/source/overlap canaries never appear in review, detail, customer-report, configuration/audit, analytics, directory, ledger-search or export responses. The final catalog artifact records `privacyFinding: false`.
- Injected private failures containing canaries in PostgreSQL message, DETAIL and HINT are replaced by safe errors; returned message/detail/hint/context do not contain the canaries. UI/service unit tests separately prove no arbitrary private fields/unknown reason text are rendered and no raw reconciliation error is surfaced.
- A legacy-row change leaving public evidence totals/counts unchanged invalidates the old snapshot. A fresh review can approve the same valid evidence, demonstrating rejection was due to stale private history rather than insufficient evidence.

Native tests still observe independent backend PIDs and overlapping lock waits. After 032, simultaneous approvals succeed once (PIDs 10448/27712), and evidence insertion while approval waits invalidates the old report (approval PID 29096, separate owner writer). Existing same-customer awards, duplicate keys, daily cap competition (20648/23908), and late-failure rollback cases pass. Award success cases remain confined to the suite's synthetic pre-interlock fixtures; the final package retains disabled processing and denied service-role award/attestation/completion execution.

### Stale checksum diagnosis and correction

The stale entry was `tests/sadhanaXpSharedManifest.json` → `server/sadhanaXp/repository.ts`. The source intentionally corrected the customer-report RPC argument from `p_firebase_uid` to the SQL-declared `p_verified_firebase_uid`; this was already documented in the earlier implementation report and asserted by `sadhanaXpBackend.test.ts`. The manifest had not been refreshed after that correction. Hashing the current bytes after reversing **only** that parameter correction reproduces the old checksum exactly:

- Old: `a8d00aee4171f74208e9adaa48ba54150d951b3516f277fa643217f0a16f81f0`.
- Correct current SHA-256: `2907c4a987b583cefa445c3004b4b58970d3b37a3ad7810d556cd4f6b4771aad`.

The repository source was not changed in this pass. Updated the shared manifest and replaced its unverified Customer-copy assertion for this entry with null and an explanatory note. The Customer repository was not inspected or modified to claim parity. Added 032 consistently to both manifests with SHA-256 `e489c9a803bb047a242f2475a36ea54c1e9a894dac71a18db6f1af28b26c3435`. All eight deployment package entries and all fourteen shared-manifest entries now match: **22/22**, zero mismatches. Original 025–029, proposal 030 and 031 hashes remain unchanged.

### Commands and final results

| Actual command | Result | Saved output |
|---|---|---|
| `npm test` | 172 passed, 0 failed/skipped/cancelled; exit 0 | `tests/sadhanaXpRemediationUnit.output.txt` |
| `npm run test:xp-db` | 31 passed, 0 failed/skipped/cancelled; exit 0 | `tests/sadhanaXpRemediationPglite.output.txt` |
| `npm run test:xp-postgres` | 43 passed, 0 failed/skipped/cancelled; PostgreSQL 18.4; exit 0 | `tests/sadhanaXpRemediationPostgres.output.txt` |
| `npm run lint` | TypeScript passed; exit 0 | `tests/sadhanaXpRemediationTypecheck.output.txt` |
| `npm run build` | Passed; exit 0; 13.22 s; existing large-chunk warning | `tests/sadhanaXpRemediationBuild.output.txt` |
| `node scripts/review-xp-package.mjs` | 22/22 hashes match; exit 0 | `tests/sadhanaXpRemediationChecksums.output.txt`, `tests/sadhanaXpFinalChecksums.json` |

The native runner explicitly sets `SADHANA_TEST_ENGINE=postgres` and uses only `127.0.0.1:55439` generated disposable databases. Started the existing cluster with `& 'C:/Program Files/PostgreSQL/18/bin/pg_ctl.exe' -D .local-xp-test/admin-phase-db -l .local-xp-test/admin-phase-postgres.log -o '-h 127.0.0.1 -p 55439' start`; stopped it successfully with the same binary and `-D .local-xp-test/admin-phase-db stop -m fast`. Outputs above use PowerShell `*>` redirection. Initial unit/build sandbox attempts hit the known Windows Node user-info/esbuild access restrictions; approved reruns passed. An initial privacy fixture failed PostgreSQL parameter inference when reusing a UUID as text; an explicit UUID cast fixed the test, and both engines passed the final run. Those failed attempts are not counted as passes.

### Remaining gates and deployment restrictions

**NO-GO remains in force.** Actual Supabase clone/schema/ownership/permissions/PostgREST validation and authenticated Viewer/Editor/Super Admin browser QA are still **BLOCKED**, not simulated. 032 is a prepared migration candidate only; existing deployed installations without it still require remediation. The staging checklist now requires 032 after 031 and schema-cache refresh before Admin ingress. Saved reviews are private append-only records with one-hour approval expiry; no automated retention cleanup was introduced. Review actual-clone volume/retention with the DBA.

No production access, staging migration deployment, Customer repository writes, deployed XP awards/activation, active-rule publication or unrelated functional rewrites occurred. Synthetic test actions stayed in disposable local databases. Original business values and source-approval gates are unchanged. See [the current staging and browser QA checklist](SADHANA_XP_FINAL_STAGING_CHECKLIST.md).

---

Date: 2026-11-15.

**Status: substantial Admin implementation delivered; full requested acceptance is NOT yet achieved. Production deployment is NOT approved or certified ready.** The remaining functionality and validation gaps below are explicit. No customer repository was edited, no production migration/policy/grant was executed, no production XP was awarded, and no unapproved configuration was published.

## Security changes

- Prepared identity lockdown migration 028 from the reviewed proposal, additionally revoking column-level browser ACLs. Anonymous and authenticated callers cannot read profiles or change Firebase mappings directly. Privileged profile RPCs preserve the existing legitimate profile fields and resolve by Firebase UID text; they do not use email as identity or cast Firebase UID to UUID.
- Prepared legacy table and column privilege revocations in proposal 030. Historical records and practice catalogs are preserved.
- Migration 029 blocks processing activation even for direct Super Admin RPC calls, revokes service-role access to customer award/completion/attestation functions, and rejects publication of active activity rules. Adapters remain inactive.
- Reconciliation exposes an explicit field projection rather than whole legacy rows, excluding private reflections. Editor review is authorized server-side; approval remains Super Admin-only.
- Approval and initialization lock legacy source tables to serialize with service writers and reject stale evidence. Historical source identity and timestamp provenance still require independent review; access lockdown cannot retroactively verify them.
- Full configuration audit is returned only to Super Admin. Existing active-role checks remain mandatory for every Admin RPC; no frontend-only security boundary was added.
- Fixed `server/sadhanaXp/repository.ts` to send the actual SQL parameter `p_verified_firebase_uid` for customer reports. This was an existing contract mismatch; customer integration remains disabled.

## Files created and modified in this task

Created:

- `supabase/migrations/028_users_identity_security.sql`
- `supabase/migrations/029_sadhana_xp_admin.sql`
- `supabase/proposals/030_legacy_sadhana_security.proposed.sql`
- `supabase/proposals/sadhana_xp_admin_package.json` (ordered SHA-256 manifest)
- `src/services/sadhanaXpAdmin.ts`
- `src/views/SadhanaXpAdminView.tsx`
- `src/views/SadhanaXpConfigurationEditor.tsx`
- `tests/sadhanaXpAdmin.test.ts`
- This report and `SADHANA_XP_ADMIN_MIGRATION_DEPLOYMENT_PLAN.md`
- Current test/build output files under `tests/sadhanaXpAdmin*.output.txt`

Extended: `src/App.tsx`, `server/sadhanaXp/repository.ts`, `tests/sadhanaXpBackend.test.ts`, `tests/sadhanaXpDatabase.test.mjs`.

The checkout already contained extensive modified and untracked work. It was preserved. Migrations 025, 026 and 027 were not edited. No commit, reset, clean, customer sync script or deployment was run.

## Admin features and integration

| Area | Implemented | Remaining acceptance gaps |
|---|---|---|
| Navigation | Existing Sadhana destinations open verified Admin management; expandable legacy audit remains available | Authenticated browser/tablet navigation validation pending |
| Overview | Registered count, verified practitioners, lifetime issued XP separate from approved openings/adjustments, today/week/month activity and XP, selected-period average, daily completion count, trends, activity coverage, highest-level distribution, rankings, failure groups | Current-level and active-streak distributions are available as tables; dedicated charts and richer period comparisons remain pending |
| Customer management | Search by name/exact UUID/UID, pagination, highest-level filter, display name, reconciliation state, verified balance, activity/unlock counts, detail, period/category-filtered ledger and attempts | Directory date/category filters intentionally apply to detail, not the directory; a full combined directory filter is not implemented |
| Detail/streaks | Verified summary, daily records, activity XP, unlocks, attempts, adjustments, reconciliation summaries, role-scoped audit; six read-only streak projections with current/longest/last date/missed days/runs/timezone | Complete historical level events cannot be reconstructed; new level-history capture starts only when 029 is installed |
| Activity management | All five explicit categories; verified completion/XP/average coverage, source/configuration versions, request aliases, daily/monthly XP trends and rejected/failed groups | Exact duplicate HTTP submission counts were not historically recorded; aliases are not labeled as a full submission counter |
| Configuration | Persistent immutable draft versions; form + JSON editing; validation; future-dated Super Admin publish; optimistic revision check; history; rollback by copying to a new version | Full financial impact simulation, per-rule effective end enforcement and daily cap processor enforcement are not implemented; those decisions are draft-only and processing is blocked |
| Daily formula | Preserved 35/35/20/10, 60% daily threshold, 80% Mantra threshold, interactive completion preview, versioned document | Arbitrary formula changes are still rejected by the existing database validator; an approved formula migration is required |
| Levels | Actual existing ten names/thresholds, descriptions, consistency/rolling-average/multiplier draft inputs, immutable published versions, future append-only level changes | Customer eligibility preview uses verified progression and records its result; separate rolling activity-count rules remain pending |
| Achievements | Draft name/code/description/icon, active state, verified XP/level/consistency/average criteria, version history; customer unlock history preserved | Unlocked-customer search by achievement code and persisted eligibility previews (including failures) are implemented; reward XP, category-count and streak-specific rules remain pending |
| Ledger | Immutable paginated date/category/customer reads, source/version/idempotency/verification information, page CSV export with spreadsheet-injection protection, Super Admin adjustment confirmation and replay-safe RPC | Full-range streaming export and richer event text search not implemented; older balances remain unavailable where not originally captured |
| Reconciliation | Explicit source report, privacy projection, Editor review, Super Admin approval, stale report checks, concurrent-writer locking, no automatic summing or opening initialization | Report flags identity conflicts, duplicate meditation references and unverified timestamps. Evidence-approved proposed balance calculation remains manual; without an approved evidence set the proposal is null |
| UI states | Loading, empty, errors, disabled authorization controls, sensitive confirmations, responsive forms and scrollable tables | Browser interaction/accessibility acceptance not run; SSR rendering tests are not equivalent |

Unavailable production RPCs produce a pending-migration error, never fake success or sample analytics. New screens use authenticated Supabase RPCs with the real Admin JWT; SQL is the authorization and transaction boundary. No service key is imported into the browser. Existing Express customer routes stay disabled.

## Database design, APIs and permissions

The existing private `sadhana_xp` schema supplies accounts, ledger, trusted evidence, completion records, daily projections, immutable configuration versions, request aliases, rejected attempts, achievement unlocks, reconciliation approvals and Admin audit. Migration 029 adds append-only `level_history` and `eligibility_previews` and triggers capturing future level changes and before/after balances. No old ledger event is rewritten to fill missing values.

New authenticated read RPCs: `admin_sadhana_xp_customers`, `admin_sadhana_xp_ledger`, `admin_sadhana_xp_overview`, `admin_sadhana_xp_detail`. New validation/preview RPCs: `validate_sadhana_xp_configuration`, `preview_sadhana_xp_eligibility`. Achievement history: `admin_sadhana_xp_achievements`. Existing draft/publish/review/approve/adjust/disable RPCs are connected to the UI.

All new SECURITY DEFINER functions fix `search_path=pg_catalog` and qualify relations. Tables retain deny-all browser RLS/grants; the new history table is similarly protected. Sensitive mutations use the existing active Super Admin check, immutable audit and transaction boundaries. Published configurations cannot be edited, and highest achieved level cannot decrease.

| Role | Read XP/configuration | Draft/validate | Review reconciliation | Publish/approve/adjust | Full audit |
|---|---|---|---|---|---|
| Viewer | Yes | No | No | No | No |
| Editor | Yes | Yes | Yes | No | No |
| Super Admin | Yes | Yes | Yes | Yes | Yes |

Processing can be disabled with an audited reason; enabling is deliberately prohibited for this phase.

## Configuration and reconciliation status

No approved XP amounts were found or invented. New draft amounts, caps, rolling windows, minimum XP and consistency values are null/unconfigured. The existing ten level names and thresholds are preserved. All five categories are inactive, including Scripture Reading. No achievement was deleted or granted. No customer history was reconciled or initialized outside disposable fixtures.

Draft-only fields must not be interpreted as operational enforcement. The UI explicitly identifies daily caps and advanced achievement rules as pending processor support. Existing formula validation preserves the current formula rather than accepting an unsupported new one.

## Validation results

Final command output is saved in `tests/sadhanaXpAdmin*.output.txt`; see those files for exact test counts. The final response records the final completed counts. Earlier failed development runs caught an ambiguous audit alias, a reserved SQL alias and a UTF-8 BOM; those were corrected and suites rerun.

- Admin/backend/UI SSR suite: passed, 168 tests, zero failures/skips on the recorded run. Includes existing role/auth/security tests and new draft/export/render checks.
- TypeScript / repository lint command (`tsc --noEmit`): passed. No separate ESLint command is configured.
- Production build: passed, with the existing large-bundle warning. Windows PowerShell records warning output as `NativeCommandError` text, but the build process exited 0.
- PGlite package checks: **24 passed, 0 failed, 0 skipped**, including empty and existing-data fixtures.
- Native PostgreSQL 18 package checks: **34 passed, 0 failed, 0 skipped**, including independently observed concurrent connections, source-writer/reconciliation lock contention and both fixtures. Results are not inferred from PGlite. The disposable server was stopped after validation.
- Full production-schema clone and complete historical migrations 001–024 replay: **not implemented/blocked by unavailable reviewed clone**. Reduced dependency fixtures are not represented as that validation.
- Authenticated browser/tablet end-to-end and accessibility checks: **not run**; no browser automation facility was available in this session.
- `git diff --check`: existing unrelated trailing whitespace remains in practice function/test files. Those pre-existing changes were preserved.

Initial sandbox attempts to run Node tests, start PostgreSQL and resolve the Vite configuration failed on Windows sandbox restrictions. Approved reruns outside the sandbox succeeded; these environment failures are not counted as application test passes.

## Deployment and remaining work

Follow `SADHANA_XP_ADMIN_MIGRATION_DEPLOYMENT_PLAN.md`. The package has an explicit order, local validation, access preconditions and forward recovery guidance, but the complete requested Admin acceptance and production-readiness conditions remain unmet because of the matrix gaps and full-schema/browser validation.

Before claiming completion, finish the pending advanced rule engines/impact simulation, approved-evidence reconciliation calculation, directory/ledger filtering and full export; validate the actual Supabase schema and authenticated UI. Approved business values and trusted source provenance are separate external prerequisites and must not be guessed to make tests pass.

Customer phase remains separate: verified profile routes, email-lookup removal, legacy consumer migration, ownership/time attestations, historical mapping review, source approvals and explicit activation authorization are required. **Customer integration has not begun or been claimed complete in this task.**
# Final staging-readiness acceptance addendum — 2026-11-16

**Decision: NOT production-ready. Staging acceptance is BLOCKED.** This addendum supersedes earlier test totals and readiness statements below; historical work is retained. No application functionality or migration SQL was rewritten. No Customer repository files were modified, no production connection was made, and no deployed XP control/rule/customer award was changed. The existing native suite exercises synthetic awards and publication only inside generated disposable local databases; these are not customer awards or deployed configuration.

## Current execution results

| Actual command | Result | Evidence |
|---|---|---|
| `npm run test:xp-postgres` (runner sets `SADHANA_TEST_ENGINE=postgres`) | Final: 39 passed, 0 failed/cancelled/skipped; PostgreSQL 18.4; 15,995.1982 ms | `tests/sadhanaXpFinalPostgres.output.txt` |
| `npm run test:xp-db` | 27 passed, 0 failed/cancelled/skipped; 10,010.6411 ms | `tests/sadhanaXpFinalPglite.output.txt` |
| `npm test` | 170 passed, 0 failed/cancelled/skipped; 10,531.579 ms; exit 0 | `tests/sadhanaXpFinalUnit.output.txt` |
| `npm run lint` | TypeScript passed; exit 0 | `tests/sadhanaXpFinalTypecheck.output.txt` |
| `npm run build` | Passed, exit 0; 15.11 s; large-chunk warning | `tests/sadhanaXpFinalBuild.output.txt` |
| `node scripts/review-xp-package.mjs` | Exit 1: 19/20 hashes match across two manifests; all 7/7 migration-package entries match | `tests/sadhanaXpFinalChecksums.json` |
| `git diff --check` | Existing trailing whitespace in practice functions/tests; preserved | Existing working-tree changes, unrelated to this review |

Initial sandbox attempts failed to start PostgreSQL (restricted token error 87/error 3), run tsx (`uv_os_get_passwd ENOMEM`) and build (esbuild configuration resolution). Approved reruns succeeded. These environment failures are not application passes. The first native run passed 38 checks; a second final run added catalog/privacy evidence and passed 39. The diagnostic privacy observation is **not** a privacy acceptance pass.

Local server command executed: `& 'C:/Program Files/PostgreSQL/18/bin/pg_ctl.exe' -D .local-xp-test/admin-phase-db -l .local-xp-test/admin-phase-postgres.log -o '-h 127.0.0.1 -p 55439' start`. Output was redirected with PowerShell `*> tests/sadhanaXpFinal<Name>.output.txt` for the test/build commands. Inspection used `git status --short`, `rg --files`, targeted `rg -n` and `Get-Content` on the Admin SQL, test runner, support files, manifests and RPC clients. No environment credential files were read. The native helper accepts only loopback port 55439, creates generated `xp_disposable_<uuid>` databases and drops them after testing.

## Native concurrency evidence

All races below use independent `pg.Client` connections, distinct backend PIDs and observed PostgreSQL lock waits. PGlite's queued single-connection check is not counted as concurrency evidence.

| Requested case | Actual result and scope |
|---|---|
| Same customer, different awards | PASS: two separate evidence awards serialize and increase balance once per event; PIDs 26812/29316 |
| Duplicate idempotency requests | PASS: same-key and different-key aliases preserve one ledger event and replay result; PIDs 30116/21896 and 30064/22188 |
| Different awards, same daily cap | PASS: after 031, two owner-fixture ledger inserts compete under the account lock; exactly one 10-XP fixture event fits the 15-XP fixture cap, other fails `Daily award limit`; PIDs 27372/20828. Control stays false and service-role award execution stays denied. Values are test fixtures, not approved business rules. |
| Simultaneous reconciliation approvals | PASS: after 031, exactly one approval succeeds for the same attested evidence/customer; PIDs 22596/28360 |
| Evidence insertion during approval | PASS: owner connection inserts uncommitted evidence, approval connection PID 23000 waits on its lock; insertion commits, stale approval is rejected, evidence count 1 and reconciliation count 0. This tests the insert-first overlapping schedule. |
| Late transaction failure | PASS: existing injected late failure rolls back ledger/balance and records safe failure; concurrent failed/valid award case leaves no partial bad event and one valid increment; PIDs 4936/26564 |

Award RPC success/duplicate/late-failure checks intentionally exercise 025–027 before the Admin interlock is installed. They do not prove that the final disabled RPC can award, nor authorize enabling it. Final 031 cap checks exercise its ledger boundary directly as disposable database owner. Reverse-order evidence insertion and every possible isolation/scheduling permutation were not exhaustively tested.

## Migration/security review

Full final function signatures, named/default arguments, owners, SECURITY DEFINER flags, search paths and ACLs are captured in `tests/sadhanaXpFinalCatalog.json`, alongside tables/RLS, trigger definitions/order, constraints and indexes. Reviewed the named Admin RPC call sites in `src/services/sadhanaXpAdmin.ts`, server adapter calls in `server/sadhanaXp/repository.ts`, and migration helper/replacement call sites. No parameter mismatch was found in those clients. SQL fixture installation validates DDL signatures, FK dependencies and grants; it does not execute every possible branch of every function or prove actual-project overload compatibility.

- Order: 025 storage → 026 operations → 027 reads → 028 identity protection → 029 Admin interlock → 031 acceptance additions. 030 is a separately gated legacy-consumer proposal; 031 has no dependency on it. Both 030-before-031 and 031-before-030 were exercised by the populated/empty fixtures. The old 028 proposal must not also execute.
- Ownership: no explicit owner reassignment; created functions inherit the migration executor and replacements retain prior owners. Local final definer functions are owned by `xp_test_owner`, use `search_path=pg_catalog`, and are not browser/service-role owned. Actual Supabase ownership, default ACLs, inherited grants and forced-RLS bypass remain a staging gate.
- Permissions: final local service-role execution is false for award, attest and completion RPCs. Private helper grants are revoked after replacement; private tables have RLS and no browser grants. The privileged profile/read/initialization APIs retained by design are not permission to activate award processing. Proposal 030 revokes table/column access and forces RLS but does not remove every legacy callable definer bypass; actual-project RPC inventory is required.
- **Privacy FAIL:** 031 `reconciliation_calculation(uuid)` aggregates `to_jsonb(x)` for entire evidence rows. Its report wrapper is returned by authenticated `review_sadhana_xp_history(uuid)` to Editor/Super Admin. `provenance_reference`, overlap keys and other private evidence fields therefore reach those browsers. Native diagnostic reproduced `privacyFinding: true`. Table denial alone is insufficient. Define and implement a reviewed safe projection/server-held approval contract before sign-off; no functionality was changed here.
- Trigger order: PostgreSQL same-kind triggers run alphabetically. Ledger `xp_capture_balances` precedes `xp_enforce_award_rules`; both lock the account before dependent calculations. Configuration Admin guard precedes immutable/extended-publication checks; no active rule bypass was introduced. Reconciliation trigger locks evidence and checks approved totals/report freshness. Future level/balance capture does not backfill historical events.
- FK/index review: customer, evidence, configuration, Admin and ledger references exist; one-opening partial uniqueness, unique evidence ledger link, request composite key, reading claims and evidence source uniqueness protect replay. Customer-history, activity/date, attempt-time and reconciliation-evidence customer indexes exist. Export items have `(export_id,event_id)` PK/FKs; no dedicated expiry-cleanup index/retention policy is supplied for exports. Real-clone query plans/volume and lock duration remain unmeasured.
- Legacy preservation: additive installation fixtures retain the existing 75-XP legacy row and ledger counts; migrations do not update historical XP. 029 intentionally changes control to disabled. Full-clone legacy row hashes are required before/after deployment; fixture checks are not proof for every real legacy record.

## Manifest findings and blockers

All seven entries in `supabase/proposals/sadhana_xp_admin_package.json` match exact current file bytes, including proposal 030 and migration 031. All six SQL entries in the shared manifest match as well. The shared manifest's `server/sadhanaXp/repository.ts` is stale: expected `a8d00aee4171f74208e9adaa48ba54150d951b3516f277fa643217f0a16f81f0`, actual `2907c4a987b583cefa445c3004b4b58970d3b37a3ad7810d556cd4f6b4771aad`. Retained the manifest unchanged so drift remains visible. Its historical `customerCopyMatches` claims were not revalidated; the Customer repository was not inspected or modified by this review.

Remaining acceptance blockers: private reconciliation evidence exposure; stale shared manifest; no reviewed actual-project staging clone/schema replay; no verified deployed staging URL or authenticated role sessions; unresolved source provenance/business approvals and customer-consumer gates. Browser QA is **BLOCKED**, not simulated or passed. No live console or responsive-layout result is claimed.

Exact DBA deployment, snapshot/backup/recovery commands, SQL order and role QA matrix are in [SADHANA_XP_FINAL_STAGING_CHECKLIST.md](SADHANA_XP_FINAL_STAGING_CHECKLIST.md). Read-only post-migration queries are in `tests/sadhanaXpStagingVerification.sql`. They were prepared, not executed against staging. Production deployment and XP activation remain **NO-GO**.

---

