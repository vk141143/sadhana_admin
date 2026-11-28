# Meditation Library Security Review

## Scope and disposition

Read-only review of the Meditation Library implementation, with emphasis on migration `supabase/migrations/021_meditation_library.sql` and the Customer Firebase-authenticated API. No application changes were made, no migration was applied, and no production data was accessed or changed.

Two medium-severity findings remain unresolved. Do not apply migration 021 to production until the legacy progress identity mapping and write authorization issues below are resolved and verified against the live policies and grants.

## Findings

### MEDIUM — Legacy progress policies may allow Firebase UID ownership claims

- **Evidence:** `supabase/migrations/021_meditation_library.sql`, lines 227–229, adds the nullable `firebase_uid` column and its unique index without changing the existing client write policies or column privileges on `public.sadhana_progress`.
- **Legacy policy evidence:** Customer repository `sadhana_progress.sql`, lines 127–132, defines insert/update policies based on `auth.uid() = user_id`. Those checks do not bind `firebase_uid` to the authenticated Supabase user.
- **Impact:** If the deployed grants and policies match these definitions, an authenticated client able to write its own progress row may set or change `firebase_uid` to another person's known Firebase UID. The service-role API then selects progress by that Firebase UID, so it could update the claimed row. The unique Firebase UID index prevents a second claim after a row exists, but does not prevent an initial claim.
- **Confidence:** 9/10.
- **Recommendation:** Make `firebase_uid` and other backend-owned progress fields unwritable to clients, or replace the legacy write path with an identity-bound server-side operation. Verify effective production grants and policies before rollout.

### MEDIUM — Existing Supabase-Auth progress is not mapped to Firebase identity

- **Evidence:** `supabase/migrations/021_meditation_library.sql`, lines 227–229, adds `firebase_uid` but does not populate it for existing rows. The migration makes `user_id` nullable while retaining its legacy relationship.
- **Legacy schema evidence:** Customer repository `sadhana_progress.sql`, lines 13–15, defines `user_id` as a non-null foreign key to `auth.users(id)`.
- **New-flow evidence:** `supabase/migrations/021_meditation_library.sql`, around lines 547–566, inserts a Firebase-keyed progress row when no row exists for the Firebase UID, then reads progress by that UID.
- **Impact:** Existing XP, streak, levels, and totals can remain in the legacy row while the Firebase-backed meditation flow creates and uses a separate row. The old row is not deleted, but its history may appear lost to the Firebase-backed customer flow. The repository does not establish a reliable mapping from an existing Supabase Auth UUID to a Firebase UID, so a safe backfill cannot be inferred from code alone.
- **Confidence:** 9/10.
- **Recommendation:** Before rollout, establish and verify a one-to-one identity mapping, reconcile any existing and duplicate progress records, and prepare a reviewed backfill. If no authoritative mapping exists, stop and decide an explicit legacy-account continuity policy rather than silently starting a separate progress record.

## Safeguards observed

- The Customer meditation API verifies Firebase ID tokens with the Firebase Admin SDK and derives the UID from the verified token; it does not rely on a client-supplied UID as the authenticated identity.
- The reviewed session-action RPC is locked down for service-role execution. Session row locking/version checks and the unique meditation-session log provide concurrency/idempotency safeguards for completion.
- Admin content policies use the existing admin authorization check.
- These safeguards do not remediate the progress-table write-policy or legacy-identity continuity findings above.

## Required production verification

1. Inspect effective production grants and RLS policies on `public.sadhana_progress`, including any policies or grants not represented by repository SQL.
2. Verify whether existing users have an authoritative mapping between `auth.users.id` and `public.users.firebase_uid`.
3. If a mapping exists, measure unmatched and duplicate identities and validate a non-destructive backfill plan before considering deployment.
4. Re-run the security and data-integrity review against the final migration and verified production schema. Do not apply migration 021 until the two findings are addressed.

## Sadhana XP security review

This section records the separate read-only review of the Sadhana XP implementation and linked Supabase project `yzsfbxvygvxcbyipjzjo`. No production migration, RLS/grant change, XP award, backfill, or balance/streak/achievement update was performed. The detailed findings, evidence, test matrix, and deployment prerequisites are in [`SADHANA_XP_SECURITY_REMEDIATION_REPORT.md`](SADHANA_XP_SECURITY_REMEDIATION_REPORT.md). The proposed `public.users` remediation is in [`supabase/proposals/028_users_identity_security.proposed.sql`](supabase/proposals/028_users_identity_security.proposed.sql), outside the migration runner.

| # | Severity | Live object / source | Finding | Confidence |
|---|---|---|---|---|
| 1 | 🔴 CRITICAL | `public.users` | Broad `anon`/`authenticated` table grants and unconditional INSERT/SELECT/UPDATE policies expose all customer rows and permit arbitrary identity mapping changes. | 10/10 |
| 2 | 🟠 HIGH | `public.sadhana_practice_log` | Authenticated INSERT checks Supabase `auth.uid()` for `user_id` but does not bind `firebase_uid`, allowing mismatched legacy XP/log rows. | 9/10 |
| 3 | 🟡 MEDIUM | `public.sadhana_progress` | An authenticated caller can update their own XP/streak snapshot; this is not trusted evidence and its policy is not Firebase identity binding. | 9/10 |
| 4 | 🟡 MEDIUM | Customer `HomeView` and `NotificationsView` | Non-XP customer UUID lookups still use email, so app-wide UID-only identity resolution is incomplete. | 9/10 |
| 5 | ⚪ LOW | `public.user_meditation_sessions` | Browser table grants are unnecessary, though the current deny-all RLS policy blocks direct browser access. | 9/10 |

### Identity, adapters, and production readiness

- The XP path verifies Firebase tokens and resolves the canonical customer through exact `public.users.firebase_uid` text to `public.users.id`; no email lookup or Firebase-UID-to-UUID cast is used in the XP path. Negative tests reject caller-supplied customer identity fields. Admin identity remains separate.
- The entire customer application is not yet email-free: the non-XP lookups above must be migrated before claiming an app-wide identity-binding invariant or removing browser access to `public.users`.
- XP is not deployed in the live project: `sadhana_xp` is absent, the XP router is disabled by default, and adapter approvals remain empty.
- Meditation and Japa remain disabled pending trusted source provenance, ownership, mappings, and reconciliation. Mantra and Gratitude lack trusted server-owned evidence. Scripture Reading remains hard-blocked until a trusted reading attestation system exists.
- The two customer regression failures were stale assertions that omitted the existing `chantTypes` field. The assertions were updated without changing the API contract; the customer-wide suite then passed 151 tests.

### Validation and blockers

- Admin/backend suite: 164 passed; focused XP backend: 10 passed; PGlite XP SQL: 21 passed.
- Customer XP integration: 32 passed; disabled XP endpoint: 1 passed; customer-wide regression: 151 passed.
- Admin typecheck/build and customer production build passed. Customer typecheck remains blocked by pre-existing worktree diagnostics, detailed in the full report.
- Native multi-session PostgreSQL concurrency validation is blocked because the local fixture listener at `127.0.0.1:55439` refused the connection.
- No production change is authorized by this review. A verified backend profile route, migration of email-based lookups, legacy progress/log write-path remediation, native concurrency results, full history reconciliation, and approved source evidence are prerequisites for any separate production change.

## Harived mobile push notification backend security review

**Review date:** 2026-11-28
**Project:** `yzsfbxvygvxcbyipjzjo`
**Firebase project:** `sanathana-bc31c`
**Scope:** Read-only review of `register-device-token`, `admin-mobile-notifications`, their shared authorization/FCM helpers, Supabase function configuration, and the customer repository's mobile-push migration. No credentials were read or changed; no functions were deployed and no migrations were applied.

### Findings

| # | Severity | File | Lines | Finding | Confidence |
|---|---|---|---|---|---|
| 1 | 🟠 HIGH | [`supabase/migrations/002_notifications.sql`](supabase/migrations/002_notifications.sql) | 18-24 | This migration defines an `anon` policy granting all operations on `public.notifications`. If applied and still active, callers using the public key can read, alter, or delete notification content and history. The customer mobile-push migration does not remove this policy; live policy state was not checked. | 10/10 |
| 2 | 🟡 MEDIUM | [`register-device-token/index.ts`](supabase/functions/register-device-token/index.ts) | 68-75 | Upserting on the unique FCM token updates `user_id`. A caller with a valid account and access to another user's token could reassign that token and redirect future push notifications. | 8/10 |

### Controls and compatibility observed

- [`_shared/fcm.ts`](supabase/functions/_shared/fcm.ts) uses FCM HTTP v1 and an RS256 OAuth assertion scoped to Firebase Messaging. It validates the configured project against `sanathana-bc31c`; service-account credentials remain server-side.
- [`admin-mobile-notifications/index.ts`](supabase/functions/admin-mobile-notifications/index.ts) is configured with gateway JWT verification enabled and uses the existing admin authorization checks. Send/test require elevated admin authorization; history is read-authorized.
- [`register-device-token/index.ts`](supabase/functions/register-device-token/index.ts) has gateway JWT verification disabled so it can accept Supabase Auth and Firebase ID tokens, but performs its own token verification. Legacy Firebase identity resolves through `users.firebase_uid` to canonical `users.id`; the IDs are not treated as interchangeable.
- The customer repository migration [`202612140001_mobile_push_notifications.sql`](../sanatana/supabase/migrations/202612140001_mobile_push_notifications.sql) creates `user_device_tokens` with a unique token and a foreign key to `users(id)`, enables RLS, and revokes client-role access. It adds the notification fields and idempotency index expected by the functions.
- The notification migration histories differ between the admin and customer repositories. The mobile-push migration does not drop the separate `anon` notification policy. Verify the live migration history and effective `public.notifications` policies before applying a migration.
- CORS is origin-allowlist based and is not an authorization control. Confirm the production values for `ADMIN_MOBILE_NOTIFICATIONS_ALLOWED_ORIGINS` and `CUSTOMER_MOBILE_ALLOWED_ORIGINS`.
- The prior session recorded that the Firebase secret names were configured. This review did not recheck their current presence and did not read or display any secret values.
- The specified Android package is `com.Harved.com`, while the existing Capacitor configuration was found to use `com.harved.com`; reconcile before producing/releasing the Android app.

### Deployment readiness

Do not deploy until the live notification-table policy is checked and any broad `anon` access is removed or restricted, and the token-reassignment risk is addressed or explicitly accepted. Confirm the production CORS origins, live migration history, and server-side secret names without displaying secret values.

After those checks, from the customer repository apply only its reviewed migration:

```powershell
npx supabase db push --project-ref yzsfbxvygvxcbyipjzjo
```

From the admin repository deploy the functions:

```powershell
npx supabase functions deploy admin-mobile-notifications --project-ref yzsfbxvygvxcbyipjzjo
npx supabase functions deploy register-device-token --project-ref yzsfbxvygvxcbyipjzjo
```

Do not pass `--no-verify-jwt` for `admin-mobile-notifications`. `register-device-token` uses `verify_jwt = false` because it performs custom Supabase/Firebase token verification.
