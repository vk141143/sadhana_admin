# Phase 1 audit — 2026-11-14

Completed before drafting SQL. Evidence: the user's attached context schema, this checkout's migrations 001–024, the adjacent `../../sanatana` migrations and server/reader sources, and the earlier zero-row live schema probes. The attached schema is documentation, **not executable migration SQL**.

## Findings

| Area | Verified from supplied/local sources | Consequence |
| --- | --- | --- |
| Customer identity | `public.users.id` is a UUID PK; `firebase_uid` is unique text. | Reference `users.id`; resolve only by exact verified Firebase UID. Never use email or cast the UID. |
| Legacy progress | `sadhana_progress.user_id` is nullable and references `auth.users`; `firebase_uid` separately references public users. Includes current/total/today XP, ten-level snapshot, streak fields. | Keep all legacy rows unchanged. A snapshot is not an immutable ledger or safe opening balance without reconciliation. |
| Legacy log | `user_id` remains NOT NULL and points to Supabase Auth. Category check allows only meditation/japa/mantra/gratitude. Firebase UID and meditation session link are optional. | Do not insert Firebase-only records or Scripture XP into this legacy table. No version/request uniqueness or append-only history is supplied. |
| Milestones | `sadhana_milestones` references Supabase Auth IDs with streak days. | Not a verified Firebase permanent-unlock store. No inferred migration of earned records. |
| Practices | Five categories, active/archive state and category JSON. | Reuse catalogue IDs; do not create another practice catalogue. |
| Meditation | Sessions FK to users by Firebase UID; completed status, duration, XP/sync flags. Reflections are a separate table. | Source ownership can be checked. Server measurement provenance and legacy-award reconciliation still need verification. Never read reflection text for XP reporting. |
| Chant | Sessions reference `chant_identities.id`; identities have unique Firebase UID. Local chant migration has a server RPC with row locking and replay/version checks. | Resolve the explicit identity; chant IDs are not public-user IDs. Chant completion alone is not proof of target eligibility or a Sadhana practice mapping. |
| General practice sessions | Customer migration defines `customer_sadhana_practice_sessions`; not in attached schema and previous live probe returned PGRST205. Client supplies progress/completed status. | Optional source only; do not create a duplicate table. Its presence does not make its counters trusted. |
| Scripture | Existing scriptures → chapters → slokas. Reader autosaves position and separately emits explicit unit-completion callbacks. Unit callbacks are in-memory/client evidence. | Opening/scrolling/bookmark/position are not eligible events. Server-verified, stable content-unit attestations are required. |
| Unified ledger | No equivalent table appears in the supplied schema or inspected migrations. Customer defines `XpLedgerEvent`/repository interfaces, but processor is unmounted and has no production repository. | An additive persistence contract is justified against this supplied snapshot, conditional on a final live catalog audit for equivalents. |
| Levels | Ten XP thresholds confirmed. Proposed server processor also requires consistency and rolling averages; its config is explicitly unapproved. | Seed no active config or speculative consistency values. Require explicit full approval before publishing. Preserve highest previously reconciled level. |
| Admin | Supabase Auth + active `admin_users` viewer/editor/super_admin. Existing `requireAdmin` verifies confirmed Auth email and maps to admin profile. No reusable general SQL publisher helper was found. | New SQL helper may reproduce that existing administrator mapping against `auth.users`; never use it for customer identity. |

## Functions, policies and history

Local migrations define `admin_dashboard_metrics`, practice updated-at functions and existing admin/published-content policies; customer chant migration defines `chant_session_action`. Customer meditation backend calls `meditation_session_action`, but its deployed body is not supplied here. The legacy browser `SadhanaProgressEngine` computes XP and writes snapshots; the newer server `processor.ts` is unmounted and checks trusted evidence, approval, ownership and replay. No existing function is safe to call blindly as a unified award RPC.

The attached table export omits function bodies, triggers, most indexes, grants, RLS and migration ledger. Consequently it cannot prove deployed source provenance, absence of another ledger, idempotency constraints, or effective permissions. Previous live probes confirmed selected columns only and denied anonymous chant access; no authenticated live audit was performed. Migration numbering also includes two local `012` files, so filenames are not proof of production order.

Run `supabase/sadhana-management-inspection.sql` as an authorized operator before deployment; it now includes triggers, grants, function definitions and migration-history discovery. Review the results for existing equivalents and unsafe old write paths. The new migration package will not drop/replace existing objects, weaken existing policies, backfill guessed identities or replay historical counters.

## Decisions for the SQL proposal

- Isolate new persistence in `sadhana_xp` with public RPC wrappers. Keep all existing tables untouched.
- Use one append-only award/adjustment/opening ledger; no duplicate admin ledger or browser calculator.
- Keep all configurations and source adapters inactive initially. No production amounts are invented or seeded.
- Only a Firebase-verifying trusted backend may submit source attestations or customer award/read RPCs. Native Supabase JWTs authenticate administrators only. New tables have RLS enabled and no browser table grants; do not use permissive policies.
- SQL is the proposed authoritative transactional award boundary. The unmounted TypeScript prototype must delegate to it at activation, not run another parallel award path.
- Test the proposed SQL in an isolated in-memory PostgreSQL engine. Production execution requires explicit approval plus the live audit and source-adapter review.
