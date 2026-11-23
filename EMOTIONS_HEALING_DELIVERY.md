# Emotions & Healing delivery — 8 November 2026

## Follow-up: deletion enabled at the user's request

The user clarified that editing works and requested the missing Delete button. A labeled Delete button now appears in each emotion row, with confirmation before permanently deleting that record. This supersedes the original deactivation-only behavior described below. Editors and super administrators can delete through `emotions-admin`; viewers and anonymous users cannot. No RLS weakening or R2 deletion was added. The list changes only after server confirmation, failures retain the row, and repeating a completed deletion is safe.

Updated `EmotionsView.tsx`, `emotionService.ts`, `emotions-admin/index.ts` and `emotions.test.ts`. Added `tests/emotionsDeleteLiveVerification.ts` and `tests/emotionsDeleteLiveResults.json`.

Verification: 20 targeted emotion/authorization tests passed, TypeScript and production build passed, and the updated Edge Function passed Deno checking and was deployed. Live verification confirmed viewer/anonymous rejection, editor deletion and retry, and super administrator deletion. Only a new temporary fixture was deleted; all preexisting records were compared and remained unchanged. The dedicated test account was disabled. The new frontend bundle still requires normal hosting publication for hosted users.

## Result and root cause

Both Emotions and Healing Content now open the existing emotion editor and persist to `public.emotions`. `App.tsx` explicitly intercepted both routes with `UnavailableModule`. The old Healing Content component used `cmsService.healingContent` and an in-memory table unrelated to the customer emotion contract. The existing Emotions editor already exposed the relevant fields, but used direct database writes, offered deletion, ignored listing failures, and padded/truncated overcoming steps to exactly four.

The existing editor was retained and completed. No new table or parallel healing content system was introduced. Notifications, Sadhana, Festival logic and customer source files were not changed.

## Inspection and compatibility

Read-only queries against deployed project `yzsfbxvygvxcbyipjzjo` confirmed all 23 columns, their types/defaults/nullability, RLS enabled, and the original Anger record. There is no `updated_at`; the list shows `created_at`. The deployed steps are a JSON array of `{title, sub}` objects.

Inspected the adjacent customer project `sanatana`: `ExploreView.tsx` selects active emotions ordered by `sort_order`; `EmotionDetailView.tsx`, `healing/OvercomeStep.tsx`, and `healing/readingStages.ts` consume the same fields and ordered step arrays. Variable-length arrays are already supported. Existing legacy Supabase Storage image URLs remain unchanged when unrelated fields are edited. New/replacement image uploads use R2.

## Complete field mapping

All editable fields retain their database names in the form, service payload, validation and Edge Function. No renamed customer-facing shape is introduced.

| Database column | Editor / behavior |
|---|---|
| `id` | Stable UUID generated once for a new draft; retained for edit/retry |
| `name` | Basic Info: required emotion name |
| `tagline` | Basic Info: tagline |
| `card_image_url` | Images: card image upload/preview/clear |
| `banner_image_url` | Images: banner image upload/preview/clear |
| `outside_image_url` | Images: outside image upload/preview/clear |
| `gita_sanskrit` | Bhagavad Gita: Sanskrit verse |
| `gita_reference` | Bhagavad Gita: reference |
| `gita_transliteration` | Bhagavad Gita: transliteration |
| `gita_translation` | Bhagavad Gita: translation |
| `gita_image_url` | Bhagavad Gita: section image |
| `what_it_means` | What It Means: explanation |
| `means_image_url` | What It Means: illustration |
| `example_text` | Example: example text |
| `example_image_url` | Example: image |
| `how_to_overcome` | How to Overcome: add/edit/remove/move steps; JSONB `{title, sub}[]`, no truncation |
| `mantra_sanskrit` | Mantra: Sanskrit |
| `mantra_transliteration` | Mantra: transliteration |
| `mantra_meaning` | Mantra: meaning |
| `mantra_image_url` | Mantra: image |
| `is_active` | Basic Info and list activation/deactivation |
| `sort_order` | Basic Info: nonnegative integer; list sort |
| `created_at` | Database default on creation; retained on update; displayed in list |

## Persistence and interface

- Search name/tagline; sort by display order, name or newest creation.
- Create and edit all fields; confirmation comes from a returned database row.
- Activate/deactivate with a targeted status update; no delete action or delete API.
- Read-only UI for viewers, server-enforced authorization for every request.
- Loading, saving, success, failure and listing retry states.
- Synchronous busy guard prevents duplicate submissions; draft UUID makes save retry idempotent after an ambiguous response. Uploads block save/close and field edits while in progress.
- Image URLs and nullable text survive unrelated edits. Invalid JSON steps produce an error instead of silently discarding data.

## Reused R2 architecture

The existing `uploadToR2` helper calls the existing `r2-upload` Edge Function. No storage credentials are added to browser code. JPEG, PNG and WebP files must be nonempty and at most 10 MB, checked in browser and server for the emotion namespace. This matches existing image limits.

New keys use `images/banners/emotions/{cards|banners|outside|gita|means|examples|mantras}/{SHA-256}.{extension}`. Retrying the same bytes targets the same key. The returned public URL is saved only after successful upload. Replacement uses the new image's key; clearing a reference does not delete an object. The upload endpoint rejects deletes in this namespace. Existing legacy objects are never deleted by this editor.

## Authorization and necessary RLS migration

Although the task described Firebase admin login, the current admin `AuthView.tsx` uses `supabase.auth.signInWithPassword`. Firebase remains a separate customer architecture; no Firebase token or UID is treated as a Supabase identity.

Reused `AdminSessionBoundary`, `verifyAdminSession`, `requireAdmin`, and `resolveAdmin`. The server verifies the Supabase bearer token, confirmed email, and active `admin_users` membership using the verified email. Viewer can read; editor/super_admin can write. Client-supplied identity/role is not accepted. Service-role credentials remain in the Edge Function environment.

Live inspection found four existing policies (`emotions_anon_select/insert/update/delete`) granting unrestricted public access. Migration `024_emotions_access.sql` was necessary to fulfill the security requirement. It removes those policies and permits customer SELECT only for `is_active = true`; admin operations use the authorized endpoint. No columns, records or tables were removed. The exact migration was first validated with ROLLBACK and then applied with the linked SQL command. A subsequent idempotency-only addition drops the named active-read policy before recreating it when rerunning the file.

## Files

Modified:

- `src/App.tsx`: enable both routes.
- `src/views/cms/EmotionsView.tsx`: complete and secure the existing editor.
- `src/views/cms/HealingContentView.tsx`: reuse EmotionsView instead of mock CMS.
- `src/services/r2Client.ts`: emotion validation and deterministic retry keys.
- `supabase/functions/r2-upload/index.ts`: scoped validation and retention.
- `package.json`: include emotions-admin in Edge Function check command.

Added:

- `src/services/emotionValidation.ts`: schema contract, validation, step parser, list filtering/sorting.
- `src/services/emotionService.ts`: authenticated CRUD transport.
- `supabase/functions/emotions-admin/index.ts`: authorized list/save/status endpoint.
- `supabase/migrations/024_emotions_access.sql`: narrow access-policy correction.
- `tests/emotions.test.ts`: validation, sorting, service/upload and failure tests.
- `tests/emotionsAccessRollback.sql`: rollback-only policy validation.
- `tests/emotionsLiveVerification.ts`: explicit live API verifier, excluded from normal test suite.
- `tests/emotionsLiveResults.json`: live results and retained fixture ID.
- This delivery report.

## Verification

| Check | Result |
|---|---|
| Full admin automated suite | 107 passed, 0 failed |
| Existing customer healing reader tests | 3 passed; customer files unchanged |
| TypeScript `npm run lint` | Passed |
| Production `npm run build` | Passed; existing large-bundle warning remains |
| Deno checks for emotions-admin and r2-upload | Passed |
| Live deployed schema, records and policies | Inspected |
| Live authenticated list/create/edit/retry | Passed |
| All text fields and six JSON steps restored | Passed |
| All seven image uploads, public retrieval, Supabase URL persistence | Passed |
| Replacement, unrelated URL preservation, previous object retained | Passed |
| Step reorder/removal persistence | Passed |
| Active visible / inactive hidden through anonymous customer API | Passed |
| Anonymous database insert and Edge access rejected | Passed |
| Viewer read allowed; viewer write/upload rejected | Passed |
| Editor and super_admin writes allowed | Passed |
| Inactive admin denied | Passed |
| Existing emotion records byte-for-byte data comparison | Unchanged |

The live test used a real Supabase password-authenticated admin session, real Edge Functions, real R2 uploads and real database persistence. Management credentials were held only in process memory for dedicated account setup/cleanup. The fixture `05cac531-7f80-4f70-8e2a-43ca4014984b` remains inactive; its R2 objects are retained. The dedicated verification admin was disabled and banned and its password invalidated.

Browser click-through automation, visual layout review, simulated lost-success HTTP responses, and real network-outage recovery were not performed. Retry/failure paths have automated mocked-transport coverage; same-file retry was also exercised live. Customer regression tests use their existing DOM test harness, not a hosted customer-browser session.

## Deployment

Deployed `emotions-admin` and the updated `r2-upload` to the existing project and applied the emotions-only RLS migration. Existing R2 environment configuration was reused and verified by successful public uploads. No new secrets are required.

The migration was applied explicitly with `supabase db query --linked --file supabase/migrations/024_emotions_access.sql`, not by pushing all historical migrations. It is safe to reapply; migration history was not changed by that SQL command. Do not bulk-push unrelated historical migrations.

The frontend production bundle is built in `dist/`. Publishing that bundle through the project's usual frontend hosting pipeline remains necessary for hosted users to see the new UI; no frontend hosting deployment was performed in this task.
