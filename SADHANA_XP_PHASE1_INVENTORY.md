# Phase 1 inventory against attached task and schema

2026-11-16. Inspected before implementation: Admin views/configuration editor/reconciliation summary, Admin RPC client, read models, export utility, disabled server adapters/auth/contracts/repository/router, migrations 025–032, manifests, acceptance report, staging checklist and both SQL test engines. Existing unrelated Git changes are retained.

| Requirement | Existing implementation | Gap/action in this pass |
|---|---|---|
| Storage/transactions | 025 private accounts, immutable ledger, requests, evidence, daily/completions, unlocks, audit; unique evidence/request/opening constraints | Preserve |
| Processor | 026 transactions/account locks, idempotency; 029 balances/history/interlock; 031 event-time configuration/caps/advanced criteria | Preserve disabled contracts; do not approve sources |
| Configuration | Versioned drafts/publication, fixed formula/levels, validation, revision lock, future dates, JSON editor | Add persistent reviewed state/publication gate and form controls for already supported effective dates/activity/streak requirements |
| Levels | Ten exact names/thresholds; verified progression; per-customer history; criteria previews | Expose additional requirements in form; no invented thresholds |
| Achievements | Versioned definitions, active flag, immutable unlock history, exact-code search and previews | Expose classification and existing activity/streak conditions in form |
| Streaks | Six verified local-date projections including all five requested streaks, histories/runs/current/longest | Preserve; expose supported streak eligibility conditions; no synthetic streak rules |
| Customer Admin | Search, combined filters, detail, ledger pagination/export, adjustments, audit, analytics | Fix filter pagination feedback and missing detail pagination |
| Reconciliation | 032 private snapshot + safe summary, Editor/Super Admin separation, stale checks/locks/expiry | Add replay receipt for exact successful retries; preserve distinct-request duplicate rejection |
| Security | Deny private schema/table access, fixed definer search paths, role checks; awards/attestation/completion revoked from service role | Preserve; add privacy/role/concurrency/export regressions for new workflows |
| Phase 2 contract | Disabled route/parser/verifier/source contracts exist | Consolidate exact request/response/error/identity documentation without Customer edits |
| Real environment acceptance | No verified staging clone or authenticated browser sessions | BLOCKED; attachment is context, not executed schema or acceptance evidence |

## Attached schema findings

Reference: user attachment `242f5e13-b51a-4e37-b3de-1ff63d6d60fd/Pasted text.txt`. It explicitly says not to execute it. It was read only.

- `public.users.id` is a customer UUID; `firebase_uid` is unique text. `auth.users.id` is a distinct Supabase identity. Legacy `sadhana_progress.user_id`, `sadhana_practice_log.user_id` and milestones reference **auth.users**, not public.users. A coincident UUID is not an approved identity mapping. Firebase-linked legacy rows remain untrusted evidence until independent mapping verification.
- `chant_sessions.user_id` references `chant_identities.id`; resolve the verified Firebase UID through that table. Never substitute the customer UUID or match customers by email.
- `user_meditation_sessions.practice_id` references `meditation_practices`, whereas XP evidence references `sadhana_practices`. A reviewed catalog mapping is required. Existing default session fields/timestamps do not attest server ownership.
- The supplied schema includes users/Admin, chants/identities, meditation sessions/catalogs, Sadhana definitions, scriptures/chapters/slokas. It does **not** include `customer_sadhana_practice_sessions`, private `sadhana_xp` tables, trusted source provenance, revision/verse-set reading attestation, migration history, functions, policies, ACLs, indexes beyond constraints, or actual configured XP values.
- `ARRAY` placeholders and out-of-order foreign keys make this context SQL unsuitable as a runnable clone. Do not create a missing customer session table to pretend the source exists; its adapters stay blocked. Generic source completion branches require a separately reviewed Phase 2 source schema. The Admin-only package can install without executing those disabled branches, but actual-clone checks must confirm that behavior.
- `public.users.email` is NOT NULL/UNIQUE: the existing privileged profile upsert cannot create an email-less customer in this schema. Phase 2 must validate the identity/profile contract rather than invent an email or use email matching.
- No additional approved XP amounts/caps/achievement definitions were supplied. New criteria remain null until explicitly configured. Fixed 35/35/20/10, 60%, Mantra 80%, Scripture exclusion and existing ten thresholds remain unchanged.

Local migrations stop at 032. The attachment has no migration ledger and production access is prohibited. 033 is therefore a **local candidate**, with target numbering/definition collision checks mandatory before any separately authorized staging execution. Earlier migrations are unchanged. No staging validation is inferred from this attachment.
