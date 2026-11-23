# Pravachanalu management delivery

Implemented in the existing admin and sibling `../../sanatana` customer application. No live SQL, deployment, R2 upload, or customer data mutation was performed. Deployment and real-service acceptance remain required before calling this production-verified.

## Files

New admin files:

- `src/views/PravachanaluView.tsx`: dashboard, server-paginated tables, dedicated create/edit routes, category/speaker screens, uploads and native audio preview.
- `src/services/pravachanaluModel.ts`: shared validation, media signatures, types and formatting.
- `src/services/pravachanaluService.ts`: authenticated API and XHR progress uploads.
- `supabase/functions/pravachanalu-admin/index.ts`: identity authorization, CRUD, uploads, storage verification and cleanup.
- `supabase/migrations/035_pravachanalu_management.sql`: complete reviewable, manually executable migration.
- `supabase/manual/PRAVACHANALU_ROLLBACK.sql`: non-destructive feature disable.
- `tests/pravachanalu.test.ts`, `tests/pravachanaluDatabase.test.mjs`, `tests/pravachanaluUi.test.mjs`.
- `integration/pravachanalu/*.txt`: exact customer source handoff copies.

Modified admin files: `src/App.tsx`, `src/components/Sidebar.tsx`, `src/types.ts`, `supabase/functions/r2-upload/index.ts`.

Customer files: modified `../../sanatana/src/components/PravachanaluView.tsx`; added `../../sanatana/src/services/pravachanaluService.ts`. Existing customer CSS, Supabase client and navigation were reused. Changes in other modules that were present before this task were retained.

## Admin behavior

The microphone sidebar item follows Scriptures. Hash routes retain the existing admin layout and session boundary and support back/forward, including `#pravachanalu/discourses`, `/discourses/new`, `/discourses/edit/<uuid>`, `/categories`, and `/speakers`.

The dashboard retrieves aggregate counts, audio bytes and duration from SQL. Search, category/speaker/language/status filters, date sorting, page sizes and pagination execute on the server. Forms cover descriptions, language, metadata, duration correction, episodes, tags, featured status, ordering, draft/publication status and dates. Future publication dates delay public visibility. Native audio controls provide play/pause, seeking, time and volume where supported by the browser.

Category and speaker management includes images, active status, descriptions, biographies and primary language. Category deletion is blocked while **any** discourse references it, including drafts and soft-deleted records; this is stricter than published-only protection. Reassign the records before deleting, or deactivate the category. Deactivating a category/speaker removes its discourses from public queries.

## Database and authorization

Repository migrations and existing server helpers were inspected. `is_content_admin()` and `requireAdmin()` currently map by email; they were not silently replaced across unrelated modules. The new module reuses the same `admin_users` roles and active flag, adding a unique `auth_user_id` foreign key. Its helper checks the authenticated UUID, verified Auth account, existing role and active status. It does not match emails. Existing global sign-in/session behavior remains in place.

Only the server can mutate the new tables. RLS grants public read access only to active categories/speakers and published, non-deleted, publication-date-eligible discourses with active parents. Linked viewers can inspect admin data but cannot mutate it; linked editors and super administrators can mutate it. Customers cannot invoke the service-only save RPCs or inspect upload leases. Identity linkage cannot be changed through ordinary authenticated table writes.

Tables:

| Table | Purpose |
| --- | --- |
| `pravachana_categories` | Names, slugs, descriptions, images, ordering and active status |
| `pravachana_speakers` | Names, slugs, biographies, descriptions, profile images and language |
| `pravachana_languages` | Extensible language names |
| `pravachanas` | Discourse metadata, audio URL/key/filename/bytes, thumbnail URL/key, publication and audit fields |
| `pravachana_uploads` | Server-owned upload identities, ownership, expiry, attachment state and cleanup failures |

The migration adds foreign keys, constraints, indexes, timestamps, RLS, transactional save RPCs and cleanup triggers. Eight requested categories and the two requested real speakers are seeded with conflict handling; there are no fake audio records, photos or biographies. Slugs for discourses use their stable UUID; category/speaker slugs derive from names.

## R2 architecture

This implementation uses the request's allowed **secure backend upload** approach and existing R2 environment variables. It does not expose storage credentials or accept arbitrary object keys.

1. Admin requests an upload lease with a UUID, filename, MIME type and byte count.
2. Backend verifies the existing admin role through its explicit Auth UUID link, validates the file declaration and looks up category/speaker slugs.
3. Backend allocates `pravachanalu/<category-slug>/<speaker-slug>/<uuid>.<extension>` for audio, or `pravachanalu/images/<uuid>.<extension>` for images.
4. Browser sends bytes with its access token using XHR. Progress reaches 95% while the backend validates/uploads/verifies; 100% means verified completion.
5. Backend bounds the request stream, validates actual size and file signature, writes with `IfNoneMatch: '*'`, then checks R2 HEAD size and content type.
6. A transaction consumes only unexpired, ready uploads owned by this admin, saves metadata and marks the lease attached. Concurrent edits require the last `updated_at` value.
7. Replaced media is queued in that transaction and deleted only after commit. Deleting a discourse soft-deletes its row and queues its media in the same transaction.

Cleanup takes keys only from server-owned lease records under the expected prefix. The generic `r2-upload` endpoint now rejects this prefix for both upload and deletion; deploy that protection alongside the new endpoint. Cleanup failures remain visible in `pravachana_uploads.cleanup_error` and return a UI warning. Use **Retry media cleanup** to retry. Save/delete operations also run a bounded cleanup batch. Unattached/abandoned uploads expire after 24 hours; cleanup sweeps them on the next cleanup run. A failed database save preserves the current media and retains the new lease for retry until expiration. Failed media validation/upload immediately queues cleanup.

The proxy has a **32 MiB hard ceiling**, defaulting to that ceiling; the environment setting can reduce it. This bounds Edge Function buffering. Images are limited to 10 MiB. For recordings exceeding 32 MiB, a presigned multipart architecture is a future infrastructure change, not supported by this upload form. WebP uploads are accepted; existing JPEG/PNG files are not silently recompressed.

Playback uses the existing **public HTTPS R2 domain**. Database drafts are private under RLS, but a person who already has a public object URL can play that object even after unpublishing. This is the public-playback mode requested as an option, not private signed playback. Use Cloudflare cache invalidation if immediate removal of already-cached deleted media is required.

## Manual Supabase steps

1. Back up the database. Confirm the target is the intended project and inspect `public.admin_users` for `id uuid`, `role`, and `is_active`. Inspect any existing `pravachana_*`/`pravachanas` tables before running; the repository contains no prior equivalent schema. Live schema was not queried during this task. Resolve incompatible pre-existing tables/policies before applying this migration.
2. Review the **entire** `supabase/migrations/035_pravachanalu_management.sql`, then run it in Supabase SQL Editor as the database owner. It is one transaction, does not drop tables or delete customer data, and supports repeat application. Do not run the rollback file as part of installation.
3. Manually verify each administrator's identity in Supabase Authentication and link the existing admin row by exact UUIDs, not by an automated email match:

   ```sql
   update public.admin_users
   set auth_user_id = '<verified-auth-users-id>'::uuid
   where id = '<existing-approved-admin-users-id>'::uuid
     and auth_user_id is null;
   ```

   Keep existing approved `editor`/`super_admin`/`viewer` roles. Confirm the correct row was affected. Never put a service-role key in a browser.
4. Add the server secrets below in Supabase Edge Functions secrets. Supabase supplies its own URL/anon/service-role environment variables to deployed functions.
5. Deploy both functions from this checkout with the Supabase CLI (or equivalent reviewed deployment pipeline):

   ```text
   supabase functions deploy pravachanalu-admin
   supabase functions deploy r2-upload
   ```

   Keep JWT verification enabled. The endpoint also verifies the token and database role itself. No function was deployed by this task.
6. Deploy the admin build and the sibling customer's frontend build using their existing hosting workflows. Confirm both clients use the same Supabase project. The admin uses its existing configured client; the customer uses `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
7. Additional languages can be added without frontend changes:

   ```sql
   insert into public.pravachana_languages(name) values ('Marathi') on conflict do nothing;
   ```

8. Run the live acceptance checklist below before enabling editors. Run **Retry media cleanup** regularly and after abandoned uploads; for unattended maintenance, schedule an approved operational caller of that action using a linked administrator's authenticated session. No scheduler or privileged credential was installed by this task.

## Manual Cloudflare configuration

Use the existing bucket and a bucket-scoped R2 credential with object read/write/delete access. Attach/verify the existing public custom domain and HTTPS certificate. Preserve existing object data and rules. Ensure Cloudflare rules permit audio range requests and do not rewrite MIME types. No direct browser PUT CORS is necessary because uploads go through Supabase. Public image/audio GETs must be reachable from both applications; configure GET/HEAD and Range CORS if your domain rules require it. Validate seek behavior using a real uploaded file.

| Server variable | Requirement |
| --- | --- |
| `R2_ACCOUNT_ID` | Existing Cloudflare account ID |
| `R2_ACCESS_KEY_ID` | Server-only bucket-scoped access key |
| `R2_SECRET_ACCESS_KEY` | Server-only secret |
| `R2_BUCKET` | Existing media bucket |
| `R2_PUBLIC_URL` | Existing HTTPS public custom domain, without an object path |
| `PRAVACHANALU_MAX_AUDIO_BYTES` | Optional; default/hard maximum `33554432` (32 MiB) |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | Supabase-managed function environment; never copied into frontend code as service credentials |

## Customer integration

The existing customer page now queries active categories/speakers and published discourses from Supabase. It supports category selection, speaker selection, search, 12-item pagination, images, descriptions, language, duration and audio controls. Queries explicitly filter publication, deletion, publication date and active parents, in addition to RLS. Refresh, returning focus to the tab, or reopening the page retrieves newly published content without a code change. There is no realtime subscription or offline download feature.

## Rollback

Disable the new Edge Function and revert only this feature's UI wiring using a reviewed patch; do not reset the working tree, which contains unrelated user changes. Run `supabase/manual/PRAVACHANALU_ROLLBACK.sql` to revoke feature access without deleting content. Keep the generic R2 prefix guard. The rollback deliberately retains the tables, media and Auth identity links. Rerunning the reviewed migration restores grants. Removing tables or R2 objects permanently is not part of this rollback.

## Verification

- Admin `npm run lint`: passed.
- Admin `npm run build`: passed; existing large-chunk warning remains.
- Admin `npm test`: **179 passed**, including new file/input validation tests.
- `node --test tests/pravachanaluDatabase.test.mjs`: passed in isolated PGlite PostgreSQL; no live connection. Covers migration reruns, UUID roles, identity-link write protection, draft visibility, customer write denial, publish visibility, inactive parent filtering, deletion restrictions, concurrent-edit rejection, ownership rejection, failed-save preservation and cleanup transitions.
- `node --test tests/pravachanaluUi.test.mjs`: both tests passed; JSDOM with a mocked API checks rendered table, category filtering requests, edit routing and audio preview. The actual customer query service is also tested against a mocked Supabase transport for publication, active-parent, category/speaker, search and pagination constraints. Does not claim browser audio decoding or live R2 playback.
- Deno check of `pravachanalu-admin` and `r2-upload`: passed using existing local Deno tooling.
- Customer `npm run build:frontend`: passed; existing bundle warnings remain.
- Customer full `npm run lint`: blocked by existing errors in AchievementsView, FestivalDetailView, GratitudeModal, SacredScroll, SadhanaPracticesView, ScriptureReader, streakEngine tests (missing vitest), customerXp tests and sacredScroll tests. No errors reference the new Pravachanalu files.
- Browser visual/mobile QA and live uploads were not performed. These are release acceptance tasks, not verified results.

The PostgreSQL and UI tests reuse PGlite/JSDOM already installed in the adjacent customer repository. They do not install or change production dependencies. The UI test writes its generated mock bundle under the existing ignored `.local-xp-test` directory.

## Live acceptance checklist

1. Verify sidebar, deep link, back/forward, mobile navigation, table loading/errors, all filters, page sizes and empty states.
2. As a linked editor, create a category and speaker with images; edit and deactivate/reactivate them. Confirm referenced deletion is blocked.
3. Upload a small real MP3, then WAV/M4A/AAC/OGG fixtures within limits. Verify progress, stored URL/key/size, duration extraction and playback/seek/volume. Try mismatched file content and an oversized file; both must fail.
4. Save a draft and query as an anonymous customer: it must not appear. Publish it and refresh the customer page; verify category/speaker filtering and descriptions. Unpublish and soft-delete it; verify it disappears.
5. Replace audio, confirming the old object survives until save and is deleted only after commit. Simulate a database save failure and verify old playback remains intact; retry the draft. Simulate R2 deletion failure and verify warning plus retry cleanup.
6. Verify a customer, unlinked account, inactive admin and linked viewer cannot write. Verify they cannot invoke save RPCs directly, link an administrator UUID, or write/delete the reserved prefix through the generic upload endpoint.
7. In two editor tabs, change the same record; the stale save must be rejected. Double-click save/upload and verify one logical save/lease processing operation.
8. Confirm expired abandoned leases are cleaned, public media cache behavior is acceptable, unrelated admin workflows still work, and both desktop/mobile layouts are usable.
