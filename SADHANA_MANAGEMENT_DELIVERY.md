# Sadhana Management delivery — 2026-11-14

Implemented locally, not deployed. The seven navigation destinations and read-only management endpoint are implemented. Shared reward configuration publishing, authoritative unified analytics and permanent achievement management are **blocked**, not completed. No production migrations, customer updates, XP awards or streak corrections were performed.

## Files created

- `src/services/sadhanaManagementModel.ts`: read contracts, strict filter/response validation, source-record summaries, customer-source reference levels and a hypothetical weight preview.
- `src/services/sadhanaManagementService.ts`: authenticated Edge Function requests and error handling.
- `src/views/SadhanaManagementView.tsx`: seven management destinations, filters, charts, customer tables/history and unavailable states.
- `supabase/functions/_shared/sadhanaManagement.ts`: injectable read-only handler with bounded database pagination and explicit column selection.
- `supabase/functions/sadhana-management/index.ts`: existing `requireAdmin` integration.
- `supabase/sadhana-management-inspection.sql`: operator-run **read-only** schema, RLS, index and constraint inspection.
- `tests/sadhanaManagement.test.ts`: backend/model/security regression tests.
- `tests/sadhanaManagementView.test.ts`: server-rendered UI checks.
- `tests/sadhanaManagementSchemaProbe.mjs`: public-key, zero-row live schema probe.
- This report.

## Files modified by this task

- `src/App.tsx`: routes the new management tabs within the existing authenticated boundary.
- `src/components/Sidebar.tsx`: adds Sadhana Management and seven destinations.
- `src/types.ts`: adds the management tab union.
- `package.json`: adds the new endpoint to the existing `check:edge` command, preserving the existing command entries.
- `src/components/StepMedia.tsx`: type-only `Array.from<File>` annotation to fix the existing festival upload TypeScript errors. No runtime behavior change.

The checkout already contained extensive uncommitted practice, emotion and media changes. Those were retained. The pre-existing mocked achievement/streak routes remain unavailable; they were not repurposed as real customer data. No customer-project files were changed.

## Implemented features and limits

| Destination | Implemented | Explicit limits |
| --- | --- | --- |
| Overview | Saved session counts, per-source participants, activity charts, stored snapshot coverage, stored level/streak distributions | No cross-source totals or claim of authoritative daily participation/completion |
| Customer Progress | Search authorized profile names/emails/Firebase UIDs, date/category filters, deterministic sorting, 25-row server pagination, snapshot detail, paged session history | Search returns snapshots, not all registered users; unavailable profile fields are labeled; Scripture has no legacy snapshot flag |
| Practice Analytics | Separate meditation, four general-practice category sources and chant catalogue; period/custom filters; charts and activity tables | Missing practice-session table means those four sources are currently unavailable; stored customer reports are not accepted reward evidence |
| Streak Management | Stored current/longest daily Sadhana streaks with last completed date and customer drill-down | No manual edits, fabricated history, category streak inference or active-streak recalculation |
| XP & Levels | All ten inspected customer-source thresholds and stored customer counts by level | Stored XP is not labeled lifetime XP; no level eligibility calculation; no Level 11 or editable unapproved requirements |
| Achievements | Dedicated destination describing the unavailable authoritative definitions/unlock ledger | No fabricated counts, mock definitions, editing, publication, deactivation or notification reset |
| Configuration | Links to existing persisted five-category practice configuration; four-weight/threshold validation and sample-day preview; viewer cannot edit weights | Preview is unsaved memory only. No draft persistence, audit/version history, publish or claim of live active configuration |

Loading skeletons, empty/error states, retries, accessible field labels, responsive grids and horizontally scrollable tables are included. Successful reads refresh the displayed data. There is no mutation success notification or publication confirmation dialog because this module has no enabled publication operation. A disabled control explains the blocker instead of simulating publication.

The existing practice screen/API remains the path for editing practice names, descriptions, targets, completion rules, XP eligibility, order and category-specific content. This does not implement a new global category switch or change the reward processor.

Reports are on-screen only. Inspection of the existing Reports view did not establish an authorized, functional CSV export contract; no new customer-data export permission was invented.

## Architecture and schema evidence

Admin architecture: React/Vite SPA tabs, existing gold/dark UI, Supabase Auth, `AdminSessionBoundary`, `admin-session`, and server-side `requireAdmin`/`resolveAdmin`. Existing roles are `viewer`, `editor`, `super_admin`; no roles were added. The existing administrator email mapping is retained. It is never used to infer a **customer** identity.

Customer source inspected at `../../sanatana`:

- `src/services/sadhana/progressConfig.ts`: four weights 35/35/20/10, 60% threshold and ten XP thresholds.
- `src/services/sadhana/integration/README.md`, `contracts.ts`, `client.ts`: unified boundary is explicitly preparation-only with an unconfigured gateway, not a deployed persistence service.
- `server/sadhana/contract.ts`, `processor.ts`, `projection.ts`, `proposedConfiguration.ts`: the proposed processor includes consistency and rolling-average eligibility; configuration explicitly has `approved: false`. Its requirements were not promoted to live configuration or duplicated into an admin calculation engine.
- `src/components/sadhana/useSadhanaOverview.ts`: existing customer reads use meditation history and chant `/me` separately.
- Customer migrations `202610180001_chant.sql`, `202610180002_chant_analytics.sql`, `202611080001_customer_sadhana_practice_sessions.sql` establish local chant identity/session and general-practice contracts.
- Admin `src/db/schema.sql` and migrations `016`, `017`–`019`, `021` establish local progress, practice, meditation and Firebase UID contracts. The legacy `sadhana_milestones.user_id` references Supabase Auth and was **not** guessed to be a Firebase identity or permanent achievement ledger.

Live read-only probe on 2026-11-14 used `select=<explicit columns>&limit=0`. It retrieved **no customer records**:

| Source | Live probe result | Usage |
| --- | --- | --- |
| `sadhana_progress` | HTTP 200, selected columns accepted | Stored snapshots; only non-null Firebase UID rows |
| `user_meditation_sessions` | HTTP 200, selected columns accepted | Saved meditation source history and counts |
| `users` | HTTP 200, selected profile columns accepted | Authorized server-side profile search/join by Firebase UID |
| `customer_sadhana_practice_sessions` | HTTP 404 / PGRST205, absent from schema cache | Runtime optional source; failure shown as unavailable |
| `chant_sessions` | HTTP 401 / 42501, anonymous permission denied | Local migration contract; runtime optional privileged source |
| `chant_identities` | HTTP 401 / 42501, anonymous permission denied | Explicit UID-to-chant-ID mapping; no inferred mapping |

HTTP 200 with zero requested rows is **not** proof of RLS correctness, authenticated row access or deployed constraints. Local migration policies/indexes/constraints were inspected; live catalog inspection remains pending. The included inspection SQL provides the exact operator queries. `user_meditation_reflections`, chant reflection text, general-practice `reflection_entries`, passwords and arbitrary JSON content are never selected.

## Security, identity and date behavior

- The new endpoint authenticates before data access through existing `requireAdmin`; all three active approved roles may read. Invalid/inactive/unknown-role users are rejected by the existing shared policy.
- `POST` is used as an authenticated query envelope. Only `summary`, `customers`, `customer` are accepted. There is no update/delete/insert/RPC or reward path. Unknown write actions are rejected for every role.
- The service-role client exists only in the existing server authorization helper. No credentials were added to browser code.
- Customer profile joins use `users.firebase_uid`. Chant history first resolves `chant_identities.firebase_uid -> id`, then filters `chant_sessions.user_id`. There are no customer email identity joins or UID-to-UUID casts.
- Search wildcard characters are escaped, sort/category names are allowlisted, search matches are bounded and exact-count checked, and customer page size is fixed at 25.
- Source reads page in 500-row batches up to 10,000 rows. Failures/overflow invalidate that source instead of presenting partial totals. Large installations need server aggregation; all-time snapshot coverage cannot be rescued simply by narrowing session filters.
- Session charts use explicitly labeled UTC **start timestamps**, as operational source reports only. They do not define customer practice days. Snapshot dates are shown exactly as stored. The inspected legacy sources have inconsistent day conventions and no verified shared timezone reader, so customer-local completion, streak recomputation and weekly/monthly progress are blocked.
- Source participant counts are never summed across sources. General-practice records are labeled customer-reported and are not trusted as XP/completion evidence.
- No historical progress, permanent achievements, unlock uniqueness or presentation acknowledgements are modified. No RLS policy/grant is changed.

## Remaining infrastructure and additive implementation plan

No migration was created or applied. The following is a proposal, **not a deployed contract**. Reinspect the target database first and reuse any equivalent structures found there.

1. **General practice source availability.** Review the existing customer migration `../../sanatana/supabase/migrations/202611080001_customer_sadhana_practice_sessions.sql` and its client write provenance. If still absent, obtain explicit migration approval and deploy the existing customer structure once; do not create a second admin session table. Its rows remain reports, not authoritative rewards.
2. **Authoritative repository adapter.** Implement the repository/transaction interfaces already defined by the customer `server/sadhana/contract.ts`. Verify persisted source ownership, server-validated evidence, persisted customer timezone, legacy reward reconciliation and source uniqueness. Do not trust the general session table's browser-supplied counts as sufficient award evidence. Activate the existing processor only after its approved configuration and source validation are complete.
3. **Shared configuration versions.** Design an immutable configuration-version store plus a single active pointer, unless equivalent structures already exist. Persist draft author, creation time, approval status, version, effective timestamp and publication actor. Validate four weights totaling 100%, threshold, ten levels, consistency/rolling-average requirements, category rules and approved achievement criteria on the server. Do not copy the unapproved consistency values into production. Scripture remains outside daily weighting unless explicitly approved.
4. **Secure configuration operations.** Add `read configuration`, `save draft` (editor/super admin) and `publish` (super admin) operations to the same shared service. Publication must lock/check the expected active version, append an immutable audit event and update the active pointer atomically. Reject stale revisions and support idempotent retry. Capture actor from verified auth. Published versions cannot be edited/deleted; pausing future publication must not hide the active version. Build a review/confirmation dialog only against this real operation.
5. **Customer activation.** Implement the customer's existing gateway and secure config loading flow together. Return the active version/effective timestamp and pin accepted activity/XP events to that version. Preserve historical events and previous configuration. Roll back by publishing a new version, not rewriting old customer history. Verify timezone and late-event rules before enabling daily/weekly/monthly reports.
6. **Permanent unlocks.** Use the shared server's permanent unlock storage with uniqueness on customer + achievement code. Version definitions/display metadata separately. Deactivation affects future eligibility only. Preserve unlock IDs, earned criteria snapshots and presentation acknowledgements. Do not reinterpret `sadhana_milestones` as the permanent unlock table.
7. **Admin projections.** Expose bounded, role-checked aggregate and customer-detail operations over the same authoritative snapshots/ledger. Return explicit availability, source/version/as-of metadata and persisted local dates. This unlocks active practitioners, true lifetime XP, completion trends, category streaks, retention, inactivity, levels and achievement reports without another calculation engine.
8. **Verification before activation.** Test concurrent publish conflict, unauthorized writes, rollback/version retention, customer refresh, source replay, earned-unlock permanence, acknowledged notifications, timezone/DST/grace boundaries and missing configuration. Review RLS with anonymous, customer, viewer, editor, super-admin and inactive-admin credentials in staging.

## Verification performed

- `npm test`: **131/131 passed** after the management model/backend additions and runtime response validation.
- Subsequently `node --import tsx --test tests/sadhanaManagement.test.ts tests/sadhanaManagementView.test.ts`: **22/22 passed**, including four new screen-render checks and the updated backend tests.
- `npm run lint`: **passed**. This repository's lint script is `tsc --noEmit`; there is no separate ESLint script. The pre-existing festival uploader type issue was fixed with the type-only annotation noted above.
- `npm run build`: **passed**; Vite reports its existing large-bundle warning (main chunk exceeds 500 kB).
- `npm run check:edge`: **could not run** because `deno` is not installed/on PATH. The shared handler is imported and exercised by the TypeScript/Node tests, but this does not replace Deno validation of the entry point and remote imports.
- Read-only live schema probe: results above. Sandbox network access was blocked; the same zero-row probe succeeded after an approved escalation.
- No authenticated live customer verification, live SQL/RLS audit, real configuration publication, browser interaction test or deployment was performed. UI tests are server rendering, not browser end-to-end tests.
- The overall checkout has pre-existing whitespace warnings in unrelated modified files. Those files were not normalized or overwritten.

## Exact deployment steps

1. Review this change against the existing dirty checkout; commit/select only intended changes. Keep existing customer and admin databases unchanged.
2. Install/enable Deno in the operator environment, then run `npm run check:edge`. Run `npm test`, `npm run lint`, and `npm run build` from this admin checkout. Resolve any Deno errors before release.
3. Run `supabase/sadhana-management-inspection.sql` using an authorized read-only database inspection session. Check the target project, selected columns, Firebase uniqueness/FKs, service-role read access and existing RLS. Investigate absent structures; **do not** apply migrations as a shortcut.
4. With the Supabase CLI authenticated to the intended project, deploy only this function: `supabase functions deploy sadhana-management --project-ref <verified-project-ref>`. Keep normal JWT verification enabled; do not use `--no-verify-jwt`. Use the project's existing server-managed `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY`; never copy secrets into the frontend.
5. In staging, sign in as approved viewer/editor/super admin and exercise Overview, search, paging, categories, customer details and unavailable source states. Confirm anonymous, ordinary customer, inactive admin and invalid tokens are rejected. Send a `publish`/`award-xp` action to verify it is rejected. Confirm no reflection fields appear in responses. Snapshot table writes/row counts must remain unchanged.
6. Publish the generated `dist/` through the existing admin hosting pipeline. No Sites registration or new hosting destination is required. Verify mobile navigation, filters, empty/error/loading states and session expiry in a real browser.
7. The new UI remains useful with optional sources unavailable. Do not enable publication or label reward reports authoritative until the additive shared-backend work above has been approved, implemented and tested. Any production migration requires your separate explicit approval.
8. Rollback of this delivery is the previous frontend artifact and removal/rollback of the new read-only function. There is no database migration to reverse and no customer history to restore.
