# Admin-to-Customer XP contract — prepared, not activated

Phase 1 artifact, 2026-11-16. Phase 2 has **not** started. No Customer repository changes are included. These interfaces describe the current disabled Admin-owned backend contracts; they are not permission to enable endpoints, grants, sources or rules. Production remains NO-GO.

## Identity and authorization

Customer HTTP calls use `Authorization: Bearer <Firebase ID token>`. `server/sadhanaXp/auth.ts` verifies the token with Firebase Admin, checks revocation, exact configured project/audience/issuer, nonempty UID and UID=subject. UID comes exclusively from the decoded token, never a query parameter, request body or email. No Customer XP endpoint accepts a customer UUID.

The trusted backend resolves `public.users.firebase_uid = decoded.uid` to `public.users.id`. For Japa, separately resolve `chant_identities.firebase_uid` then use its ID for `chant_sessions.user_id`. Meditation catalog IDs require reviewed mapping from `meditation_practices` to `sadhana_practices`. Supabase `auth.users.id` is a separate identity used by Admin JWTs and some legacy records; it must not be treated as the customer UUID. Admin endpoints forward the actual Supabase Auth JWT and SQL validates the active role. A service-role client must never impersonate an Admin.

The supplied context schema requires a unique, non-null profile email, while the profile upsert can receive null email. Phase 2 must resolve that profile-provisioning prerequisite explicitly; do not infer an email, create identity by email matching, or award to an unmatched user.

## HTTP transport

The mountable Express router is `server/sadhanaXp/router.ts`. Paths below are relative to its eventual mount (the shared client examples use `/api/sadhana-xp`). This pass does not mount it into the Customer application.

All responses have `Cache-Control: no-store`. Requests use bearer tokens, JSON, no browser cookies, and an 8 KiB body limit. `SADHANA_XP_API_ENABLED` must remain unset/false: the router currently returns HTTP 503 `{ "code": "XP_INTEGRATION_NOT_ENABLED" }` before calling any database. Even setting that flag cannot approve sources or restore revoked database award grants. `deploymentApprovals` remains empty.

### Submit completion (future verified source only)

`POST /v1/completions`

```json
{
  "category": "japa",
  "sourceId": "<persisted source UUID>",
  "idempotencyKey": "<stable request UUID>"
}
```

Only those three fields are allowed. Category is one of `meditation`, `japa`, `mantra`, `gratitude`, `scripture_reading`. A recognized category is **not** an enabled source. XP amounts, metrics, customer IDs, dates, configuration versions and claimed eligibility supplied by the Customer are rejected as extra fields.

The adapter checks persisted ownership against the decoded UID, source completion/time, independently approved provenance, previously rewarded status and reviewed catalog mapping. It loads measured/target values itself. Current stores do not establish trusted Mantra/Gratitude measurements; their adapters reject. Scripture always rejects until a new verifier attests immutable published revision and exact verse set, ownership, time, duplicate and chapter/verse overlap prevention under concurrency. Existing bookmark, scroll, position or open events are never valid XP evidence.

After source approval in a separate future release, the server sequence is:

1. `attest_sadhana_xp_source(...)`: server-only source identity/measurements → immutable evidence UUID.
2. `record_sadhana_completion(verified_uid,evidence_id)`: persist verified completion/daily projection.
3. `award_sadhana_xp(verified_uid,evidence_id,idempotency_key)`: account-row lock, original request/evidence replay, event-time published configuration, effective interval, limits/cap, ledger/requests/balance/level/unlock transaction.

These are separate committed RPCs. Award failure does not erase a valid completion. The current Admin migrations revoke service-role execution of all three; no Phase 1 request can use this sequence in deployment.

Successful future envelope (schematic fields, not fabricated business values):

```text
{
  completion: "confirmed",
  evidenceId: UUID,
  award: {
    status: "confirmed", transactionId: UUID, xpAwarded: integer,
    lifetimeXp: integer, configurationVersion: integer,
    localDate: YYYY-MM-DD, timezone: IANA timezone,
    progress: { currentLevel, consistencyDays, averageCompletionPercent, ... },
    replayed: boolean
  }
}
```

Database rejections may instead return `award: {status:"rejected", code:...}`; failed atomic awards return `status:"failed"`. A transport exception after completion returns `award: {status:"pending",code:"RETRY_SAME_REQUEST"}` because the backend cannot know whether the award committed. The Customer must retain the same key and retry; it must not optimistically change its balance.

Same customer/key/evidence replays the stored event response. Same key with changed evidence returns `IDEMPOTENCY_CONFLICT`. Different keys for the same evidence alias one ledger event. Two different awards share the account lock, so balance changes and daily caps serialize. Completion/event time and the reconciled account's IANA timezone determine local dates; never substitute browser clock/UTC. Balances and permanent unlocks come only from protected database results.

### Read balance, levels, achievements, streaks and history

`GET /v1/report?from=YYYY-MM-DD&through=YYYY-MM-DD&page=1&category=japa`

`from`/`through` are required valid dates, ordered, at most 366 days apart; `page` defaults to 1 and must be 1–10000; category is optional and must be one of the five supported categories. Extra query fields are rejected. The decoded UID is supplied to SQL as **`p_verified_firebase_uid`**.

The server-only `read_customer_sadhana_xp(text,date,date,text,integer)` returns:

- Unreconciled: `{available:false, reason:"Customer history is not reconciled"}`. Never substitute legacy snapshot XP as verified balance.
- Available: customer UUID, reconciled timezone/history-start, as-of instant, `lifetimeXp`, current/highest earned level, today/week/month issued XP, verified `progress`, category XP, paginated `transactions` (25/page) and `transactionCount`, Scripture XP, immutable `achievements`, safe `attempts`, and verified `daily` records.
- 033 adds `streaks`: category (`daily_sadhana` plus the five activities), timezone, current/longest streak, last successful date, missed days in the requested range, and verified contiguous history runs. Level history exposes only `recorded_at` and `achieved_level`; it begins when the capture trigger was installed, with no invented historical events.

This report never returns private reconciliation evidence, review snapshots, provenance, approval payloads or Admin audit. Standard ledger source/evidence UUIDs identify the authorized customer's events; they are not a grant to read private evidence tables. The browser may read only its authenticated backend response, not invoke the service-only SQL RPC or query XP tables directly.

### Admin-only contracts

Admin UI calls Supabase RPCs with its real authenticated session. Viewer reads permitted summaries/exports; Editor creates drafts, validates and records configuration reviews and generates reconciliation summaries; Super Admin publishes reviewed configurations, approves reconciliation and performs adjustments. SQL enforces roles, not button visibility.

Configuration: `draft_sadhana_xp_configuration(document,effective_at)` creates an immutable new draft; `validate_sadhana_xp_configuration(document)` reports validation; `review_sadhana_xp_configuration(version_uuid)` persists validated review; `publish_sadhana_xp_configuration(version_uuid,expected_revision)` requires Super Admin, current review, future effective date and revision match. Inactive sources remain mandatory; publication cannot enable XP. Prior versions are restored only by creating/reviewing a new future version.

Reconciliation: `review_sadhana_xp_history(customer_uuid)` returns only review/customer IDs, timestamps/expiry, status, proposed balance, evidence/included/excluded counts and allowlisted reason/count aggregates. Approval uses the unchanged summary plus opening XP, preserved level and approval note; private comparison material stays in the database. With 033, the review UUID is the retry key: the same Super Admin and exact request return the original approval UUID, even after a committed result's review expiry; changed requests or a different actor are rejected. A distinct review cannot approve the customer again. Locks, stale-evidence checks, totals and audit are still enforced before the first commit. Do not put private provenance in approval notes.

Exports use `begin_sadhana_xp_export(...)` → fixed event-ID snapshot token/total, then `read_sadhana_xp_export(token,after_uuid)` → up to 500 rows and next UUID. Only the initiating active Admin may read the token; it expires after one hour. Continue until an empty page and verify the total before reporting success. No direct export table access. CSV formula neutralization is handled in the Admin exporter.

## Error contract

| HTTP/code | Meaning and client action |
|---|---|
| 503 `XP_INTEGRATION_NOT_ENABLED` | Expected Phase 1 state; show unavailable, do not retry awards in a loop |
| 401 `AUTH_REQUIRED`, `AUTH_INVALID` | Sign in/refresh legitimate token; never send a UID substitute |
| 503 `AUTH_UNAVAILABLE`, `XP_SERVER_NOT_CONFIGURED` | Trusted server configuration unavailable |
| 400 `INVALID_REQUEST`, `INVALID_REPORT_FILTERS` | Correct request; no extra fields or XP amounts |
| 404 `SOURCE_NOT_FOUND` | Missing/not-owned source; do not reveal another customer's record |
| 409 `SOURCE_INCOMPLETE`, `LEGACY_REWARD_UNRECONCILED` | Source cannot be awarded; require trusted resolution |
| 503 `SOURCE_VERIFIER_UNAPPROVED`, `SOURCE_EVIDENCE_UNAVAILABLE`, `PRACTICE_MAPPING_UNAPPROVED`, `READING_VERIFIER_UNAVAILABLE` | Unsupported/unapproved source; remain inactive |
| 503 `SOURCE_STORE_UNAVAILABLE`, `XP_DATABASE_UNAVAILABLE`, `XP_SERVICE_UNAVAILABLE` | Safe service failure; raw SQL/provenance is never returned |
| 401/403 `ADMIN_AUTH_REQUIRED`, `ADMIN_AUTH_INVALID`, `ADMIN_FORBIDDEN` | Disabled server Admin route authorization failures |
| award `AWARDS_DISABLED`, `CONFIGURATION_UNAVAILABLE`, `RULE_INACTIVE`, `SOURCE_VERIFIER_UNAPPROVED`, `COMPLETION_REQUIRED`, `NOT_ELIGIBLE`, `IDEMPOTENCY_CONFLICT` | No confirmed award; display safe status, do not calculate one locally |
| award `AWARD_TRANSACTION_FAILED` | Atomic award rolled back; inspect safe server diagnostics and retry only according to the same-key contract |
| RPC SQLSTATE 42501 / 22023 / 40001 | Authorization denial / safe invalid reconciliation request / configuration revision conflict; refresh and re-review as appropriate |

Reading claim errors (`READING_ALREADY_RECORDED`, `READING_UNIT_UNAPPROVED`, `READING_SCOPE_INVALID`, `READING_SCOPE_INCOMPLETE`) exist in the disabled SQL design, not an enabled Scripture contract. No reading verifier approval is implied.

## Phase 2 prerequisites (not executed)

Actual-project schema/permissions/ownership/legacy-consumer audit; verified profile backend and identity mapping; approved opening-history provenance; real server-owned source metrics/time; reviewed catalog mappings and source cutovers; Scripture revision/set verification; business-approved non-null values; explicit source approval, grant/cutover migration and activation authorization; authenticated Customer integration tests. The context-only attachment supplies none of those approvals. Do not run the existing Customer sync script in Phase 1.
