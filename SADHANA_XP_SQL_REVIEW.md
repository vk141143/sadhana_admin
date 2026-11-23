# Sadhana XP SQL review ? pending deployment approval

No production migration, backfill, configuration publication or XP activation was performed. The existing customer/admin application paths remain unchanged. This package is **not ready for production activation** until the blockers below are resolved.

## Updated migrations and exact changes from the preceding draft

Apply only in an approved isolated/staging database, in order: `025_sadhana_xp_storage.sql`, `026_sadhana_xp_operations.sql`, `027_sadhana_xp_reads.sql`. Each file is transactional. These are revised, unapplied proposals, not upgrade migrations for a database that already ran the old versions. They deliberately fail on existing object names; do not drop an existing schema to make them pass.

| File | Change from preceding draft |
| --- | --- |
| 025 | Adds immutable `completions` and `reconciliations`; RLS and deny-all grants cover both. Removes daily reward-configuration dependency, adds fixed formula version and formula/threshold constraints. Adds adjustment key uniqueness and before/after columns. Guards account timezone, identity, historical start, reconciliation reference and highest earned level against rewriting. |
| 026 | Fixes CASE syntax and ambiguous `code` variable found by actual execution. Adds `record_sadhana_completion` independent of XP eligibility/activation; award now requires existing completion and never changes daily flags. Dates/caps use recorded completion day. Completion refreshes level/unlock eligibility even when XP is disabled. Adds read-only history report, explicit Super Admin reconciliation approval, stale-report detection, highest-level preservation, and approval-bound initialization. Rejects pre-initialization session timestamps. Scripture attestations and active Scripture configurations are hard blocked. Adjustment signature gains required UUID key, replay/conflict handling, target validation, longer reason and before/after audit. |
| 027 | Customer progress is available without an XP configuration, using a labelled fallback 30-day average and no proposed level rules. Daily records now reflect independently recorded completion. Existing customer/admin scoped read boundaries remain. |

Fixed daily formula: Meditation 35%, Japa 35%, Mantra 20%, Gratitude 10%; complete at >=60%. Scripture contributes zero. Practice completion uses full measured target except Mantra at 80%; changing reward eligibility does not rewrite completion. Dates use the account's approved IANA timezone, fixed for this initial implementation. A timezone-change request must be rejected; a separately reviewed, prospective transition design is required before supporting changes. No historical date remapping occurs.

## Backend source-verification contract

Browser calls must go to a trusted backend, never to service-role SQL RPCs directly. The browser may send a source ID and stable request UUID; it cannot choose verified UID, measured duration/count, target, verifier version, opening balance or local date.

1. Verify Firebase ID token using Admin SDK with revocation checking, expected project/audience and issuer. Resolve `public.users.firebase_uid` from the decoded UID, never email or browser-supplied UID. The adjacent customer prototype `server/sadhana/processor.ts` already demonstrates token verification but is unmounted and has no production repository adapter.
2. Resolve source ownership and practice/catalogue mapping on the server. Meditation uses a different practice catalogue; chant identity UUIDs are not public customer UUIDs. Validate active practice, actual completed source, server-authoritative measurement and replay exclusion. Client-writable completed status is insufficient for every category.
3. Call `attest_sadhana_xp_source` only after independent verification. Its source/ownership checks are defense in depth, not a replacement for a verifier. Persist a backend audit correlation record containing source ID, UID, verifier version, evidence digest, receipt time, ownership and eligibility decisions. No production verifier is installed by these migrations.
4. Call `record_sadhana_completion(uid,evidenceId)` independently and commit it. It records daily completion with awards disabled or category XP inactive. Incomplete evidence cannot complete a practice. Do not wrap completion and award in a shared outer transaction if a failed award would roll completion back.
5. Separately call `award_sadhana_xp(uid,evidenceId,requestKey)`. Customer row locking serializes balance/caps/replay; one evidence has at most one award. Retry with the same key; aliases return the original response. Backend must log network failures/outer rollback: a SQL audit insert cannot survive rollback of its outer transaction.
6. Customer reads use the same verified Firebase identity and the service-only read RPC. Administrator requests use Supabase Auth and active `admin_users` membership. Never accept an admin role from request JSON.

### Scripture evidence: unavailable, therefore inactive

Inspected adjacent customer sources: `src/components/ScriptureReader.tsx` (progress autosave around line 243; explicit client buttons around 743), `src/services/sadhana/practiceSessions.ts` (client reading_progress persistence), `src/services/sadhana/practiceReading.ts`, and the unmounted `server/sadhana` prototype. Opening a verse, scrolling, bookmark changes, saved reading position, loaded chapter count and ?Mark this verse/chapter read? callbacks do **not** prove completion. Session-local completedUnits are not a durable trusted attestation. The general session table is also absent from the supplied database export.

Before a future migration can remove the hard block, implement a server-owned reading verifier and durable attestations with:

- Verified Firebase UID/customer and practice/source identity; entitlement/access decision and access-policy version where restricted content applies.
- Published scripture ID, chapter ID, verse ID (or exact chapter verse set), content revision, and completion unit type. Chapter evidence must cover every published verse in the frozen chapter revision, not just compare the number loaded in the client.
- Independently validated completion evidence, policy/verifier version, server verification timestamp, evidence digest and unique attestation ID. Product must approve what constitutes sufficient evidence; elapsed time or a client callback alone is not sufficient.
- Immutable per-customer completed-verse claims reserved transactionally for both verse and chapter units. A repeated verse, repeated chapter, verse after chapter or chapter overlapping any previously claimed verse must reject duplicate rewards. Customer lock plus `(customer_id, verse_id)` uniqueness must enforce races. Chapter bonus rewards are not assumed.
- Separate completion claims from XP claims so disabled rewards cannot erase valid completion. A new SQL migration and adversarial tests are required to install this pipeline. Existing `reading_claims` is a dormant reward-side structure, not a completed verifier.

Current tests verify rejection for verse/chapter callbacks and active reading configuration. Positive reading validation and overlap/concurrency verification remain blocked by missing infrastructure; they are not claimed to pass.

## Historical reconciliation plan

`review_sadhana_xp_history(customerId)` is Super Admin only. It captures original progress snapshots (current/total/today XP and levels), practice logs, meditation records including rewarded/synced markers, chant records through chant identities, and repeated meditation log references. Totals remain explicitly UNRESOLVED; missing tables, UUID-only achievements and overlapping counters are not guessed. Snapshots are retained exactly in the approved report.

For each customer, the operator must produce an external evidence-backed reconciliation record listing: confirmed opening XP, previously rewarded source IDs, duplicate candidates, unexplained differences, highest earned level, achievement identity mapping and unreconciled records. Do not sum current_xp, total_xp, log XP and meditation XP together. Chant completion has no authoritative historical XP value. Preserve original tables and achievements even when they cannot be imported. Unknown identities or totals block approval; zero is not a substitute for unknown. The SQL report is review input, not an automatic reconciler or a complete achievement migration.

Freeze all legacy reward writers before taking the final report and keep them frozen through cutover. A customer-row lock does not lock legacy applications. `approve_sadhana_xp_reconciliation` requires exact expected report, a meaningful external review reference, explicit balance and highest level, and authenticated Super Admin. It rejects stale reports and levels below existing snapshot levels. Initialization requires that immutable review UUID and matching values and rechecks the snapshot. Account PK plus the one-opening partial unique index prevent a second opening. No routine edits opening/history. The newly initialized account starts verified streak history at cutover; it does not fabricate historical daily flags. Existing highest level is preserved, and existing achievements remain in their original storage until independently reconciled.

Cutover source timestamps must be server-owned. The SQL timestamp check cannot stop a legacy client from modifying an old source row to look new. Freeze/secure those write paths and implement durable historical source exclusions in the production adapter before activation. This is a deployment blocker, not evidence that history is fully reconciled.

## RLS and security report

All new tables have RLS enabled, zero permissive policies, no direct table or sequence grants to anon/authenticated/service_role, and append-only guards for ledger/evidence/completions/reviews/audits/claims/unlocks/requests. Service role receives only explicit trusted customer operation RPCs. Authenticated receives admin RPC execution, each guarded by active admin mapping; reconciliation, activation, publishing and adjustments require Super Admin. Viewers can read admin reports but cannot publish or adjust. Customer identity never uses the admin email mapping.

Every SECURITY DEFINER function fixes search_path to pg_catalog and fully qualifies application relations. Functions inherit the trusted migration executor as owner; execute migrations only as the approved non-browser migration owner (normally postgres), and verify ownership with the inspection SQL. Test assertions reject browser/service ownership. Owner/superuser can bypass RLS and disable triggers: this is not protection against a compromised database administrator. A compromised backend service credential can invoke trusted RPCs, so provenance verification and backend credential isolation are mandatory.

Static search of current browser source found no service-role credential use; service-role references in SQL scripts are not browser credentials. No secrets were printed. This is not a scan of deployed bundles or external secret stores. Existing tables/RLS/functions were not weakened. Supplied export lacks production grants, policies, trigger/function definitions and migration history; complete the live read-only inspection before approval. The inspection script now includes those catalog queries and discovers migration-history availability.

## Actual SQL test output

Run `npm run test:xp-db` or `node --test tests/sadhanaXpDatabase.test.mjs`. The runner executes the actual three SQL files in order inside a fresh PGlite PostgreSQL/WASM database with minimal Supabase-style auth/role and legacy schema fixtures. It does not accept a production database URL. It reuses installed PGlite 0.5.10 from the adjacent customer checkout; standalone CI must install that dependency and set SADHANA_PGLITE_PACKAGE to the absolute package.json path.

Latest output: `tests/sadhanaXpDatabase.output.txt`: **20 tests passed, 0 failed** (19 subtests plus parent). Coverage includes migration execution, unchanged legacy sentinel, RLS/grants/definer paths, browser/admin rejection, opening once, stale history and highest-level protection, fixed formula constraints, disabled XP, inactive category completion, short/full averages, first/missed/incomplete day, DST date boundaries, rejected timezone mutation, request aliases, queued duplicate requests, forced award rollback, immutable ledger/config/unlocks, adjustments and scoped reads.

The test temporarily enables XP only inside its disposable fixture. No production activity was changed. Earlier runs failed syntax and a variable/column ambiguity; both were corrected before this result.

PGlite uses one connection: its queued duplicate test is **not** a multi-session concurrency test. Local Docker check failed: `dockerDesktopLinuxEngine` named pipe not found. True concurrent transaction tests, production Supabase/PostgREST integration, Firebase backend integration, complete production schema compatibility and positive trusted Scripture tests have not run. These limitations remain explicit blockers. Re-run in a disposable full PostgreSQL/Supabase environment with two independent sessions issuing the same request and different keys for the same evidence, then assert one award and one balance increment; also race opening initialization, chapter/verse claims once implemented, configuration publication and adjustment keys.

## Remaining blockers / approval boundary

- Full isolated PostgreSQL/Supabase multi-connection run and full-schema compatibility/security audit.
- Live read-only catalog and applied-migration audit; resolve any existing equivalent ledger/functions before deploying these additive names.
- Trusted source adapters, server-owned source timestamps/measurements and historical source exclusions; Firebase-to-SQL repository integration remains unmounted.
- Customer-by-customer reconciled evidence, legacy writer freeze, uncertain totals/achievement identity resolution; no historical approval was performed here.
- Trusted reading infrastructure and its positive/overlap tests. Scripture stays hard blocked.
- Product approval of XP amounts, consistency and rolling-average level requirements, all ten levels and achievements. No production configuration is seeded.
- Reviewed timezone-transition workflow if timezone changes must be supported.

Do not execute these migrations in production or enable awards on the basis of the isolated results alone.
