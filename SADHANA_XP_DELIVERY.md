# Sadhana XP monitoring extension — 2026-11-14

Implemented locally; not deployed. This extends the existing Sadhana Management module without creating another XP engine or ledger. **All five activities are represented, but verified five-activity lifetime XP and Scripture Reading awards are not available from the inspected backend.** Existing legacy XP logs can now be reviewed separately and are never presented as authoritative transactions.

## 1. Implemented activity-wise tracking

- New **Sadhana Management → XP Analytics** destination.
- New **XP** view within each customer detail page, alongside Progress & history.
- Five activity coverage cards, with explicit unavailable states for Scripture Reading and excluded/unreadable sources.
- Read-only legacy XP log reporting through the existing authenticated `sadhana-management` function (`action: "xp"`).
- Date range, activity and exact Firebase customer filters. Customer detail fixes the UID on the server request; a search value cannot override it.
- Daily, Monday-based weekly and calendar-month audit trends; accessible table alternative; customer rankings by selected legacy logs.
- 25-record history pages with log ID, customer UID, category, recorded amount, log timestamp and explicitly persisted meditation-session reference. No inferred event IDs.
- Rule version, award timestamp/status, idempotency key, lifetime balance, customer-local today/week/month totals, achievement XP and failure statistics remain unavailable. The legacy log does not establish these facts.
- Stored customer level/XP and the next threshold from the inspected ten-level source reference are shown separately. No remaining XP, progress percentage or eligibility is calculated from legacy logs. Existing consistency/rolling-average requirements are preserved by not overriding them.
- A role-gated **unsaved XP rule proposal** form under Configuration supports all five activities, optional maximum awards, repeat-policy review, eligibility description and proposed effective date. Reading proposals cover sloka, chapter, milestone and streak events. Amounts start blank, not at invented defaults. The form does not save, publish or activate a rule; publication is disabled with the missing-backend reason.

Audit totals are sums of stored database log values, computed on the server. They are explicitly **legacy/unverified**, not earned XP confirmation, total XP distributed, or lifetime XP. No browser counters are used. The report reads one source only; it does not add meditation-session XP to practice-log XP and risk double counting.

The query reads only Firebase-linked legacy logs. Original Supabase-UUID-only records remain untouched and excluded until a real identity mapping exists. UTC labels describe operational log timestamps only; they do not introduce a customer practice-day convention. Boundary weeks/months are partial when the selected date range is partial.

## 2. Scripture Reading inspection and status

The adjacent customer checkout at `../../sanatana` was inspected without modification:

| Source | Observed behavior / consequence |
| --- | --- |
| `src/components/ScriptureReader.tsx` | A 1.5-second debounced callback saves scripture/chapter/verse position when the selected verse changes. This is navigation state, not completion evidence. |
| Same reader, explicit completion controls | “Mark this verse read” and “Mark this chapter read” call `onUnitComplete`. The chapter button checks that published sloka count matches the loaded list; it does not prove that every verse was completed on the server. |
| `src/components/SadhanaPracticesView.tsx` | Explicit reading units are kept in component state/ref, deduplicated in memory, and passed to the unified completion client. They are not a durable server ledger and do not establish cross-device uniqueness. |
| `src/services/sadhana/practiceSessions.ts` | General practice status, completion timestamp and `reading_progress` are customer-supplied database updates. They are not trusted XP evidence. |
| `src/services/sadhana/practiceReading.ts` | Resolves published scripture/chapter/sloka references and eligible ranges. Catalogue validation is necessary but insufficient to prove completion. |
| `server/sadhana/contract.ts` | Already defines `ValidatedSource`, `XpLedgerEvent`, `HistoricalState`, `CustomerTransaction` and `SadhanaRepository`. Reuse these; do not create an admin award engine. |
| `server/sadhana/processor.ts` | Explicitly unmounted with no production repository. Requires trusted source provenance, owner binding, approved config and reconciled historical rewards. Uses persisted server time/timezone; rejects duplicate source/request/content in its contract. |
| `server/sadhana/proposedConfiguration.ts` | `approved: false`, `baseXp.scripture_reading: null`, `readingRewardUnit: null`. Milestone/streak reading rewards have no approved contract here. |

**Reading XP remains inactive.** Opening, scrolling, selecting a verse, restoring position, bookmarking or submitting a client completion claim never yields admin-inferred XP. Scripture-wise XP contribution is unavailable, not zero. No repeated-read reward policy is assumed. Scripture stays outside the four-category weighted daily formula.

## 3. Existing infrastructure reused and live evidence

Reused `requireAdmin` / `resolveAdmin`, existing Supabase Auth administrator mapping, the existing management endpoint, profile/snapshot detail flow, tab navigation and dark/gold UI. Existing roles remain viewer/editor/super_admin. No service key was added to client code and no RLS/grant was changed.

The zero-row schema probe was extended and rerun against the configured Supabase project:

- `sadhana_practice_log`: HTTP 200 for `id,firebase_uid,practice_type,xp_awarded,logged_at,meditation_session_id`.
- `user_meditation_sessions`: HTTP 200 including `xp_awarded,sadhana_synced`; these counters are **not combined** with log data.
- `sadhana_progress`, `users`: HTTP 200 for existing selected columns.
- `customer_sadhana_practice_sessions`: HTTP 404 / PGRST205, absent from the schema cache.
- `chant_sessions`, `chant_identities`: HTTP 401 / 42501, anonymous reads denied.

The probe requested `limit=0`, returned no customer records and proves only the stated schema/permission responses. It does not establish an authoritative deployed ledger, live constraints/RLS correctness, authenticated report access or server reward provenance. Local schema and customer code were also inspected. A privileged live catalog audit remains a deployment prerequisite.

The legacy `SadhanaProgressEngine.ts` contains client-side XP computations and direct progress updates. That is why `xp_awarded` and `current_xp` are not upgraded to trusted financial-style ledger facts merely because columns exist. Customer meditation routes call `meditation_session_action`, but its deployed reward transaction/ledger behavior was not verified in this task. No per-session counter was relabeled as a unified award event.

## 4. Missing infrastructure

1. A deployed, reviewed implementation of the **existing customer repository contract**, including append-only XP events, a reconciled opening balance, accepted reading units and atomic projections.
2. Server-side verification of reading completion evidence and catalogue scope. The client position/completion flows are insufficient.
3. Database-enforced source/request/content idempotency and transactional customer locking. The existing processor tests use a fake repository; they do not prove production constraints.
4. Approved reading amounts, verse/chapter overlap policy, milestone/streak criteria, maximum-award scope and any repeat window.
5. Shared immutable configuration versions, draft storage, publication audit, effective-time semantics and customer secure loading/activation.
6. Persisted authoritative customer timezone and level projections for today/week/month totals, remaining XP, consistency, rolling averages and current eligibility.
7. Permanent unlock and failure/rejection read models, if approved. The current `XpLedgerEvent` is an accepted-event contract; it does not contain rejected transaction statuses or scripture IDs. Those must come from verified accepted reading-unit/catalogue relationships and separate attempt history, not invented fields.

## 5. Proposed migrations and RPCs — design only

**No migration or RPC was created, executed or deployed.** Inspect all live public tables/functions first using the read-only inspection SQL before choosing names. If equivalent structures exist, adapt the existing repository to them. The following describes one shared implementation, not a parallel admin ledger.

### Repository storage and atomic commit

- Persist the existing `XpLedgerEvent` fields: event ID, verified Firebase project + UID, source kind/ID, practice ID, category, request key, amount, approved configuration version, server accepted timestamp, persisted timezone and local date. Restrict amounts/categories/types with constraints and reference the approved immutable version.
- Store accepted reading units as normalized content references attached to the accepted activity. Verify scripture → chapter → sloka membership using stable database IDs. Do not use display verse labels or names as uniqueness keys.
- Enforce unique `(firebase_project_id, firebase_uid, source_kind, source_id)` for source awards and `(firebase_project_id, firebase_uid, idempotency_key)` for immutable request bindings. Preserve alias requests that refer to the same source and return the original result.
- Enforce unique `(firebase_project_id, firebase_uid, unit_kind, chapter_id, verse_id)` for never-repeat verse awards and an equivalent non-null/partial uniqueness constraint for chapter awards. Do not include configuration version in the never-repeat key: publishing a new version must not allow old content to earn again. Explicit repeat policies require an approved server-derived repeat-scope key.
- Chapter/sloka overlap must be decided explicitly: either one replaces the other or a separately approved chapter bonus is allowed. A chapter-open or whole-chapter click must not bypass verified-unit completion. Milestone/streak reward uniqueness must bind to the approved achievement code and server-derived qualifying occurrence/window.
- The implementation of `SadhanaRepository.transaction` must use one PostgreSQL transaction/secure server operation: lock customer, load request/source results, verify source ownership, load approved version and history, run the existing processor, append event/activity/request binding/reading units, update projection and insert permanent unlocks atomically. Any failure rolls back all writes. A chain of independent Supabase REST inserts is insufficient.
- Proposed operation name for review: `commit_sadhana_completion`. Its external input is a verified-source completion request, **not a client XP amount or arbitrary eligibility result**. Any trusted internal commit payload must be callable only by the verified server adapter. Revoke direct event writes from anon/customer/admin browser roles. No UPDATE/DELETE/upsert of earned ledger events; append-only enforcement and audit are required.
- Reconcile historical opening XP and legacy meditation awards once with provenance before activation. Do not replay old logs as new awards or assume an empty ledger means zero lifetime XP.

### Configuration publication and monitoring

- Proposed operations for review: `read_sadhana_configuration`, `save_sadhana_configuration_draft`, `publish_sadhana_configuration(expected_active_version, draft_id)` and `read_sadhana_xp_report(filters)` / `read_customer_sadhana_xp(firebase_uid, filters)`.
- Editor/super-admin may save permitted drafts; only super-admin may publish. All authorization is derived from verified server auth. Draft validation does not imply publication or approval.
- Publishing must compare/lock the active revision, validate the complete rule set, append actor/timestamp audit, retain previous versions and atomically set effective version. Confirm the exact change and effective time in the UI. Pause future changes independently from reading the active version. Customer and admin must consume the same version.
- Proposed reading rule fields: event type, approved XP amount, server eligibility condition/version, max-award count **and scope**, repeat policy/scope, effective instant/timezone, enabled state. Milestones/streaks require approved criteria and persistence beyond the current verse/chapter contract. No defaults are activated by this proposal form.
- Preserve the existing ten levels and their approved XP/consistency/rolling-average checks. Read level/progress from the same server projection; do not recalculate eligibility in admin. Do not add Level 11.
- Use unique permanent customer+achievement-code unlocks. Definition changes and deactivation cannot remove earned unlocks or notification acknowledgements.
- For failures, add separately approved append-only attempt/audit records linked to request/source when permitted; rejected attempts must not appear as earned events. Redact sensitive reflections and authentication data.
- Aggregate admin reports server-side over verified events/projections, with availability/completeness metadata, exact customer identity and persisted local dates. Connect the current unavailable UI fields only after this shared contract is verified.

## 6. Tests and checks

- Admin `npm test`: **154/154 passed**, including 19 new XP tests.
- Customer `node --import tsx --test tests/sadhanaProcessor.test.ts tests/sadhanaPractices.test.ts`: **29/29 passed** in the adjacent customer checkout. No customer source changes.
- `npm run lint` (`tsc --noEmit`): **passed**.
- `npm run build`: **passed**, 731 modules transformed. Vite reported the existing large-chunk warning (main bundle approximately 1.40 MB before gzip).
- `npm run check:edge`: attempted; **blocked because Deno is not installed/on PATH**.

New tests cover per-activity legacy sums, zero versus unavailable, date grouping/filter bounds, exact UID selection, pagination/provider caps, oversized/changing datasets, malformed responses, duplicate log IDs, historical input preservation, read authorization, write rejection, all reading proposal events and server-rendered UI states.

Existing customer tests exercise the actual existing processor with fake approved fixtures: Japa/meditation/mantra/gratitude/reading eligibility, server-evidence versus client claims, unapproved config rejection, request/source replay, reading-unit replay through a different source, transactional rollback, historical balance/permanent unlock preservation, ten-level consistency/rolling averages and DST behavior. **These are not live database idempotency, RLS or authenticated end-to-end tests.** No production award or policy change occurred.

## 7. Files and deployment

Created:

- `src/services/sadhanaXpModel.ts`
- `src/views/SadhanaXpView.tsx`
- `supabase/functions/_shared/sadhanaXp.ts`
- `tests/sadhanaXp.test.ts`
- This report.

Extended:

- `src/App.tsx`, `src/components/Sidebar.tsx`: XP route/navigation.
- `src/services/sadhanaManagementModel.ts`: XP section identifier.
- `src/services/sadhanaManagementService.ts`: XP query/response validation.
- `src/views/SadhanaManagementView.tsx`: customer XP tab and proposal form in Configuration.
- `supabase/functions/_shared/sadhanaManagement.ts`: authenticated read-only XP action.
- `tests/sadhanaManagementSchemaProbe.mjs`: XP column probe.
- `supabase/sadhana-management-inspection.sql`: XP-related catalog inspection additions.

Deployment steps:

1. Review only intended changes in the existing dirty checkout. Run `npm test`, `npm run lint`, `npm run build`; install Deno in the operator environment and pass `npm run check:edge` before releasing the function.
2. Run the read-only catalog inspection as an authorized operator and verify log/Firebase columns, access grants, constraints and RLS. Identify any existing ledger before implementing the proposal above. Do not apply migrations automatically.
3. Redeploy the existing function with `supabase functions deploy sadhana-management --project-ref <verified-project-ref>`, keeping JWT verification enabled and existing server-managed secrets. No new function or migration is required for the legacy monitoring extension.
4. Publish `dist/` through the existing admin hosting pipeline. In staging test all three approved roles, expired/inactive/non-admin sessions, global and customer XP filters, pagination, source failures, the Scripture unavailable state and disabled publication. Confirm requests cannot edit XP and no private reflections are returned.
5. Complete an authenticated browser and live RLS test before production. This task performed server-render checks and a zero-row public schema probe, not those verifications.
6. Obtain explicit migration/rule approval and implement the shared backend proposal before enabling authoritative Scripture awards, configuration publication or lifetime/period XP metrics. Do not relabel legacy audit totals as verified rewards during deployment.
7. Roll back this extension with the previous frontend artifact/function version; no customer history needs restoration because no history was modified.
