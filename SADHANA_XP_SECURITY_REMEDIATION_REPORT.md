# Sadhana XP Security Remediation and Production Readiness

## Executive status

**Not ready for production activation.** The linked Supabase project has an exploitable `public.users` exposure that permits unauthenticated profile disclosure and identity-mapping changes. Several legacy browser-write paths also make their XP/progress data unsuitable as trusted award evidence. The XP API remains disabled, all adapter approvals are empty, and the live project has no `sadhana_xp` schema.

The Supabase project `yzsfbxvygvxcbyipjzjo` was inspected using catalog `SELECT` queries only. No production migration, policy/grant change, XP award, backfill, balance/streak/achievement update, or adapter activation was performed.

## Findings

| # | Severity | Live object / source | Evidence | Vulnerability and exploitability | Confidence |
|---|----------|----------------------|----------|----------------------------------|------------|
| 1 | 🔴 CRITICAL | Live `public.users` | Policies below; table ACL | `anon` and `authenticated` can read every customer row and update any row, including `id` and `firebase_uid`; they can also insert arbitrary mappings. An unauthenticated caller can disclose profile PII and change identity bindings. | 10/10 |
| 2 | 🟠 HIGH | Live `public.sadhana_practice_log` | Authenticated INSERT policy | The row policy binds `user_id` to `auth.uid()` but does not bind `firebase_uid` to that identity. An authenticated Supabase user can insert a row under their own Auth UUID while naming another customer’s Firebase UID and supplying legacy XP/log values. This can poison customer-specific history and reconciliation; it does not grant UPDATE/DELETE under the inspected policies. | 9/10 |
| 3 | 🟡 MEDIUM | Live `public.sadhana_progress` | Own-row policies; customer direct write path at `src/services/sadhana/SadhanaProgressEngine.ts:189-215` | A Supabase-authenticated user can update their own progress snapshot, including XP/streak fields. The policy checks Supabase `auth.uid()` against `user_id`, not a Firebase-to-`public.users.id` mapping. This is not a cross-row write under the inspected policy, but it is client-writable, non-authoritative XP state and must not be used as evidence or an opening balance without reconciliation. | 9/10 |
| 4 | 🟡 MEDIUM | Customer UI: [`HomeView.tsx`](../sanatana/src/components/HomeView.tsx), [`NotificationsView.tsx`](../sanatana/src/components/NotificationsView.tsx) | `HomeView.tsx:144-145,310-311`; `NotificationsView.tsx:229-236` | These non-XP lookups resolve customer UUIDs by email. This does not affect the XP router’s UID binding, but it means the wider customer application does not yet satisfy an app-wide “no email-based customer lookup” requirement. Replace before claiming that global invariant or removing browser access to `public.users`. | 9/10 |
| 5 | ⚪ LOW | Live `public.user_meditation_sessions` | Broad browser ACL; `meditation_sessions_no_client_access` policy | `anon`/`authenticated` have unnecessary table privileges, but the only browser RLS policy is `USING (false) WITH CHECK (false)`. Direct browser reads/writes are denied under the inspected configuration; revoke the grants as defense in depth. | 9/10 |

### Exact live `public.users` policy and privilege findings

Live catalog inspection found the table owned by `postgres`, RLS enabled but **not forced**, and no column-level ACL entries. The table ACL grants `anon` and `authenticated` table-wide privileges (`arwdDxtm`), including INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, and MAINTAIN on servers that expose that privilege.

The three permissive policies are:

| Policy | Command / roles | Predicate | Actual effect |
|---|---|---|---|
| `"Anon can insert users"` | INSERT; `anon, authenticated` | `WITH CHECK (true)` | Any caller can insert an arbitrary customer row or identity mapping. |
| `"Anon can read users"` | SELECT; `anon, authenticated` | `USING (true)` | Any caller can read every row, including email/mobile and profile fields. |
| `"Anon can update users"` | UPDATE; `anon, authenticated` | `USING (true) WITH CHECK (true)` | Any caller can update any row, including UUID `id` and unique text `firebase_uid`. No ownership predicate exists. |

The unique constraints on `id`, `firebase_uid`, and `email` only prevent duplicate values; they do not bind a row to its owner. DELETE has a table grant but no applicable DELETE policy, so ordinary RLS-enforced DELETE is denied. TRUNCATE is not controlled by RLS; its grant should be revoked. `FORCE ROW LEVEL SECURITY` is not set; the table owner/superuser can bypass RLS regardless, so privileged backend credentials remain sensitive.

### Other tables, RLS, and functions

- `public.sadhana_practice_log` has broad browser grants. Its INSERT/SELECT policies compare `user_id` to `auth.uid()`; the INSERT check does **not** compare the separately stored Firebase UID to the authenticated customer. No browser UPDATE/DELETE policy was found. Anonymous inserts fail because `auth.uid()` is null, but authenticated Supabase users can write mismatched Firebase identity and legacy values.
- `public.sadhana_progress` has broad browser grants and own-row policies using `auth.uid() = user_id`. These stop cross-row writes by ordinary authenticated users, but permit changing a caller’s own progress snapshot. The separate `firebase_uid` column is not an ownership proof. The client engine directly upserts this snapshot; do not treat it as trusted XP evidence.
- `public.user_meditation_sessions` has broad browser grants but its `ALL` policy, `"meditation_sessions_no_client_access"`, has `USING (false)` and `WITH CHECK (false)`. Browser DML is denied by RLS today. Other inspected meditation catalogue tables are intentionally public-read-only.
- The chant identity/session tables are not browser-writable. The inspected chant `SECURITY DEFINER` RPCs (`chant_customer_totals`, `chant_session_action`, `chant_analytics`) accept customer-related identifiers but are executable only by `service_role`/owner, not `anon` or `authenticated`. Existing server `/me` paths resolve the customer through the verified Firebase identity. This is not a direct browser exploit in the inspected configuration; preserve this server-side identity derivation and harden function search paths in a reviewed change.
- `admin_dashboard_metrics(integer)` is `SECURITY DEFINER`, has `search_path = pg_catalog, public`, and is service-role-only. It returns aggregates rather than customer-scoped rows.
- `handle_new_admin_auth_user()` is a `SECURITY DEFINER` trigger function on `auth.users`; it assigns new admins the `viewer` role and inactive state. No trigger writing to `public.users` was found other than the timestamp trigger. The timestamp trigger function is not `SECURITY DEFINER`.
- `handle_new_user()` exists as a `SECURITY DEFINER` function without a fixed search path, but no active trigger on `auth.users` or `public.users` was found for it. It is not shown to be a current `public.users` path. Revoke unnecessary direct EXECUTE grants and review any out-of-scope trigger dependencies before changing it.
- The reviewed `SECURITY DEFINER` customer XP functions are **local-only**. The live project has no `sadhana_xp` schema or XP tables; these local migrations have not been deployed.

## Customer identity verification

**XP path: verified in code and isolated SQL tests. App-wide: not yet verified.**

1. Firebase Admin token verification checks revocation, project audience and issuer, and requires `uid === sub` in [`server/sadhanaXp/auth.ts`](server/sadhanaXp/auth.ts).
2. The source store resolves the customer by exact `public.users.firebase_uid = verifiedUid`, then uses the mapped `public.users.id`; it does not look up by email or cast Firebase UID to UUID. Japa source ownership is filtered through the server-resolved `chant_identities.id`. The SQL RPCs accept Firebase UID as text and resolve the customer UUID internally.
3. The submission parser accepts only activity category, source ID, and idempotency key. Negative tests reject caller-provided `customerId`, `customer_id`, `user_id`, and `email`; measurements, XP amounts, and completion claims are not accepted from request JSON.
4. The source adapter requires the persisted source row to match the verified UID and submitted source ID. SQL evidence/ledger uniqueness and idempotency checks prevent duplicate awards in the isolated test database. Admin authentication and `admin_users` authorization remain separate from customer identity checks.
5. The customer-wide application still has the email-based UUID lookups listed above. The profile client also accesses `public.users` directly; after the proposed access lock-down it must move to a Firebase-verified backend path. Thus the XP route is UID-bound, but the entire application has not yet been migrated to that contract.

## Source adapter readiness

`deploymentApprovals` is empty, the router returns `503 XP_INTEGRATION_NOT_ENABLED` unless explicitly enabled, and no adapter should be activated as part of this review.

| Activity | Readiness | Reason |
|---|---|---|
| Meditation | **Disabled** | No deployed authoritative `meditation_session_action` evidence path was verified. Elapsed-time provenance, catalogue mapping, and legacy reward reconciliation remain unapproved. Do not trust client-writable practice-session progress. |
| Japa | **Disabled** | Persisted server-managed chant counts/status and ownership filtering exist, but identity policy, practice mapping, historical reward exclusion, and reconciliation/cutover are not approved. |
| Mantra | **Blocked** | No server-owned listening attestation exists; general-session progress is client-writable. |
| Gratitude | **Blocked** | No server-validated saved-entry evidence exists; client `submitted_entries` is not trusted evidence. |
| Scripture Reading | **Hard blocked** | No trusted server-owned reading attestation exists. The adapter and local SQL reject Scripture award evidence. |

All adapters require trusted persisted evidence, verified ownership, server-derived measurements, and duplicate-award protection before approval. Unsupported evidence fails closed. The local XP migrations have not created any live award capability.

## Customer regression and API contract

The two failures were stale expectations, not an API regression. The existing `/api/chant/me` route and response type include `chantTypes`; XP routing did not remove or alter that field. Updated the two assertions to retain `chantTypes` rather than changing the API. The customer-wide suite then passed **151 tests, 0 failures**.

## Validation results

| Validation | Result |
|---|---|
| Admin/backend full test suite | **164 passed, 0 failed** |
| Focused XP backend tests | **10 passed, 0 failed** |
| PGlite XP SQL tests | **21 passed, 0 failed** |
| Customer XP integration tests | **32 passed, 0 failed** |
| Customer disabled XP endpoint | **1 passed, 0 failed** |
| Customer-wide regression suite | **151 passed, 0 failed** |
| Admin TypeScript check | **Passed** |
| Admin production build | **Passed** (existing large-chunk warning) |
| Customer production build | **Passed** (existing chunk/import and CJS `import.meta` warnings) |
| Customer TypeScript check | **Failed on existing worktree diagnostics**, including `ChantExperienceContent.tsx`, `FestivalDetailView.tsx`, `GratitudeModal.tsx`, `SacredScroll.tsx`, `SadhanaPracticesView.tsx`, `ScriptureReader.tsx`, `SadhanaProgressEngine.ts`, and `tests/sacredScroll.test.tsx`. None are in the test assertions changed for this audit. The worktree already contained broad unrelated changes, so this report does not claim a clean-branch baseline. |
| Native PostgreSQL concurrency runner | **Blocked**: current rerun failed at connection setup with `ECONNREFUSED 127.0.0.1:55439`; no local fixture listener was available. A prior saved 30-test output is not counted as the current run. |

The XP PGlite tests are single-connection tests and do not substitute for multi-session PostgreSQL concurrency validation. Production builds and tests did not apply any migration to the linked Supabase project.

## Proposed remediation SQL

Review-only SQL is in [`supabase/proposals/028_users_identity_security.proposed.sql`](supabase/proposals/028_users_identity_security.proposed.sql), deliberately outside `supabase/migrations/`. It:

- removes the three unconditional `public.users` policies and fails closed if unexpected policies remain;
- revokes direct browser table privileges and forces RLS;
- provides service-role-only profile read/upsert RPCs keyed by an exact Firebase UID supplied only after Firebase Admin verification; the upsert does not allow changing the UID mapping on conflict;
- preserves legitimate profile fields used by the current profile client without exposing XP, streak, identity, or arbitrary row updates.

It is **not applied or production-ready** until the customer profile client is moved behind a Firebase-verified backend route. That route must verify token revocation/project/issuer and only pass the verified UID and verified email claim to the RPCs.

Additional legacy corrections are gated on replacing current readers/writers and confirming all consumers:

```sql
-- Candidate: preserve own-row log reads for authenticated users, remove anon access
-- and all browser write/DDL-like grants. Apply only after consumer review.
REVOKE ALL ON TABLE public.sadhana_practice_log FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.sadhana_practice_log TO authenticated;

-- Candidate: remove browser access to client-writable progress after a trusted
-- Firebase-verified progress service replaces the existing direct upsert path.
REVOKE ALL ON TABLE public.sadhana_progress FROM PUBLIC, anon, authenticated;

-- Defense in depth: RLS already denies browser access to this session table.
REVOKE ALL ON TABLE public.user_meditation_sessions FROM PUBLIC, anon, authenticated;
```

The progress revocation must not be applied until the current `SadhanaProgressEngine` read/write flow is migrated. Existing legacy logs/progress must not be deleted, rewritten, summed into XP, or used as verified award evidence.

The proposed `public.users` SQL was executed against a disposable PGlite fixture matching the inspected profile columns: browser table access was denied, and the service-role profile RPCs remained usable. This is a syntax/behavior check, not a production schema or Supabase integration test.

## Remaining blockers and deployment prerequisites

1. Review and approve the proposed `public.users` lock-down; do not apply it until a verified backend profile route replaces direct browser access.
2. Replace the remaining email-based UUID lookups in `HomeView` and `NotificationsView`; verify identity using the Firebase UID and a backend-owned customer mapping.
3. Review all callers before revoking legacy log/progress browser grants; migrate progress reads/writes to a trusted service and freeze legacy award writers before reconciliation.
4. Resolve the legacy `sadhana_practice_log` Firebase UID mismatch and authenticate customer ownership for all customer-owned records.
5. Harden reviewed `SECURITY DEFINER` functions with fixed safe search paths and qualified relations; preserve service-role-only access for UUID-accepting RPCs.
6. Run native multi-session PostgreSQL concurrency tests in an isolated fixture and verify behavior against a full Supabase-compatible schema.
7. Complete customer-by-customer legacy reconciliation and history cutover review; approve source timestamps, measurement provenance, catalog mappings, and historical duplicate exclusions.
8. Implement trusted server-owned Meditation/Japa evidence where appropriate. Keep Meditation disabled until its evidence source and legacy reconciliation are approved. Keep Mantra, Gratitude, and Scripture disabled until trusted evidence systems exist.
9. Keep XP feature flags off, do not publish award configuration, and do not backfill or change balances, streaks, or achievements until a separate reviewed production change is explicitly approved.
