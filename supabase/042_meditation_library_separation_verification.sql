-- ============================================================
-- 042_meditation_library_separation_verification.sql
-- READ-ONLY — safe to run at any time after migration 042.
-- Does not read or modify public.albums, public.audio_tracks,
-- or any existing meditation practice / session table.
-- ============================================================

-- ── 1. All three dedicated tables exist ──────────────────────────────────────
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name IN (
    'meditation_albums',
    'meditation_tracks',
    'meditation_bell_sounds'
  )
ORDER BY table_name;
-- Expected: 3 rows.

-- ── 2. Column inventory and nullability ──────────────────────────────────────
SELECT table_name, column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN (
    'meditation_albums',
    'meditation_tracks',
    'meditation_bell_sounds'
  )
ORDER BY table_name, ordinal_position;
-- Expected for meditation_albums (12 cols):
--   id, title, slug, description, category, cover_image_url,
--   cover_image_key, display_order, is_featured, status,
--   created_at, updated_at
-- Expected for meditation_tracks (15 cols):
--   id, album_id, title, description, track_type, language,
--   audio_url, audio_file_key, thumbnail_url, thumbnail_key,
--   duration_seconds, display_order, status, created_at, updated_at
-- Expected for meditation_bell_sounds (12 cols):
--   id, name, description, audio_file_key, audio_url,
--   duration_seconds, file_size_bytes, display_order, is_default,
--   status, created_at, updated_at

-- ── 3. meditation_bell_sounds has file_size_bytes (bigint) ───────────────────
SELECT column_name, data_type
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name   = 'meditation_bell_sounds'
  AND column_name  = 'file_size_bytes';
-- Expected: 1 row, data_type = 'bigint'.

-- ── 4. NOT NULL enforcement on required columns ──────────────────────────────
SELECT table_name, column_name, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND (
    (table_name = 'meditation_albums'
      AND column_name IN ('title','slug','category','status'))
    OR
    (table_name = 'meditation_tracks'
      AND column_name IN ('album_id','title','track_type','language','status'))
  )
ORDER BY table_name, column_name;
-- Expected: all rows have is_nullable = 'NO'.

-- ── 5. FK from meditation_tracks to meditation_albums ────────────────────────
SELECT
  c.conname                          AS constraint_name,
  pg_get_constraintdef(c.oid)        AS definition,
  CASE c.confdeltype
    WHEN 'r' THEN 'RESTRICT'
    WHEN 'a' THEN 'SET NULL'
    WHEN 'c' THEN 'CASCADE'
    WHEN 'n' THEN 'SET DEFAULT'
    WHEN 'd' THEN 'NO ACTION'
    ELSE c.confdeltype::text
  END                                AS on_delete_action,
  c.convalidated                     AS is_validated
FROM pg_constraint c
WHERE c.conrelid  = 'public.meditation_tracks'::regclass
  AND c.confrelid = 'public.meditation_albums'::regclass
  AND c.contype   = 'f';
-- Expected: exactly 1 row, on_delete_action = 'RESTRICT', is_validated = true.

-- ── 6. No FK from meditation_tracks to public.albums ────────────────────────
SELECT c.conname
FROM pg_constraint c
WHERE c.conrelid  = 'public.meditation_tracks'::regclass
  AND c.confrelid = 'public.albums'::regclass
  AND c.contype   = 'f';
-- Expected: 0 rows. Any row here is a critical error.

-- ── 7. Check constraints — all three tables ──────────────────────────────────
SELECT
  c.conrelid::regclass AS table_name,
  c.conname,
  pg_get_constraintdef(c.oid) AS definition,
  c.convalidated AS is_validated
FROM pg_constraint c
WHERE c.conrelid IN (
  'public.meditation_albums'::regclass,
  'public.meditation_tracks'::regclass,
  'public.meditation_bell_sounds'::regclass
)
  AND c.contype = 'c'
ORDER BY c.conrelid::regclass::text, c.conname;
-- Expected constraints:
--   meditation_albums:
--     meditation_albums_category_check   validated
--     meditation_albums_slug_check       validated
--     meditation_albums_status_check     validated
--     meditation_albums_title_check      validated
--   meditation_tracks:
--     meditation_tracks_duration_seconds_check  validated
--     meditation_tracks_language_check          validated
--     meditation_tracks_status_check            validated
--     meditation_tracks_title_check             validated
--     meditation_tracks_track_type_check        validated
--   meditation_bell_sounds:
--     meditation_bell_default_must_be_published  validated
--     meditation_bell_sounds_duration_seconds_check  validated
--     meditation_bell_sounds_file_size_bytes_check   validated
--     meditation_bell_sounds_name_check              validated
--     meditation_bell_sounds_status_check            validated

-- ── 8. No FOR ALL restrictive policies on any of the three tables ────────────
SELECT tablename, policyname, cmd
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename  IN ('meditation_albums','meditation_tracks','meditation_bell_sounds')
  AND permissive = 'RESTRICTIVE'
  AND cmd        = 'ALL';
-- Expected: 0 rows. Any row here means a FOR ALL restrictive policy exists
-- which would accidentally block SELECT for the affected role.

-- ── 9. Full policy inventory ─────────────────────────────────────────────────
SELECT
  tablename,
  policyname,
  permissive,
  cmd,
  roles,
  qual        AS using_expression,
  with_check  AS with_check_expression
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename  IN ('meditation_albums','meditation_tracks','meditation_bell_sounds')
ORDER BY tablename, permissive DESC, cmd, policyname;
-- Expected per table: 3 permissive (public_read, admin_read, admin_write)
--   + 2 restrictive SELECT (anon, auth)
--   + 6 restrictive write (anon INSERT/UPDATE/DELETE, auth INSERT/UPDATE/DELETE)
-- = 11 policies per table, 33 total.

-- ── 10. Anon SELECT policies use status = 'published' ────────────────────────
SELECT tablename, policyname, qual AS using_expression
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename  IN ('meditation_albums','meditation_tracks','meditation_bell_sounds')
  AND permissive = 'RESTRICTIVE'
  AND cmd        = 'SELECT'
  AND 'anon'     = ANY(roles)
ORDER BY tablename;
-- Expected: 3 rows, each USING expression references status = 'published'.

-- ── 11. Authenticated SELECT policies allow published OR admin ────────────────
SELECT tablename, policyname, qual AS using_expression
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename  IN ('meditation_albums','meditation_tracks','meditation_bell_sounds')
  AND permissive = 'RESTRICTIVE'
  AND cmd        = 'SELECT'
  AND 'authenticated' = ANY(roles)
ORDER BY tablename;
-- Expected: 3 rows, each USING expression references both status = 'published'
-- and is_content_admin() joined by OR.

-- ── 12. Anon write policies deny all operations ──────────────────────────────
SELECT tablename, policyname, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename  IN ('meditation_albums','meditation_tracks','meditation_bell_sounds')
  AND permissive = 'RESTRICTIVE'
  AND cmd        IN ('INSERT','UPDATE','DELETE')
  AND 'anon'     = ANY(roles)
ORDER BY tablename, cmd;
-- Expected: 9 rows (3 tables × 3 operations).
-- INSERT  → with_check = false
-- UPDATE  → using = false, with_check = false
-- DELETE  → using = false

-- ── 13. Authenticated write policies require is_content_admin() ──────────────
SELECT tablename, policyname, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename  IN ('meditation_albums','meditation_tracks','meditation_bell_sounds')
  AND permissive = 'RESTRICTIVE'
  AND cmd        IN ('INSERT','UPDATE','DELETE')
  AND 'authenticated' = ANY(roles)
ORDER BY tablename, cmd;
-- Expected: 9 rows. Each must reference is_content_admin().

-- ── 14. RLS enabled on all three tables ──────────────────────────────────────
SELECT tablename, rowsecurity
FROM pg_tables
WHERE schemaname = 'public'
  AND tablename  IN ('meditation_albums','meditation_tracks','meditation_bell_sounds')
ORDER BY tablename;
-- Expected: all 3 rows have rowsecurity = true.

-- ── 15. Indexes ───────────────────────────────────────────────────────────────
SELECT tablename, indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename  IN ('meditation_albums','meditation_tracks','meditation_bell_sounds')
ORDER BY tablename, indexname;
-- Expected indexes:
--   meditation_albums:
--     meditation_albums_pkey (PK)
--     uq_meditation_albums_slug (UNIQUE, all rows)
--     idx_meditation_albums_status
--     idx_meditation_albums_display_order
--   meditation_tracks:
--     meditation_tracks_pkey (PK)
--     idx_meditation_tracks_album_id
--     idx_meditation_tracks_display_order
--     idx_meditation_tracks_language
--     idx_meditation_tracks_status
--     idx_meditation_tracks_track_type
--   meditation_bell_sounds:
--     meditation_bell_sounds_pkey (PK)
--     uq_bell_sounds_default_published (UNIQUE partial)
--     idx_bell_sounds_display_order
--     idx_bell_sounds_status

-- ── 16. Triggers ──────────────────────────────────────────────────────────────
SELECT event_object_table, trigger_name, action_timing, event_manipulation
FROM information_schema.triggers
WHERE trigger_schema = 'public'
  AND event_object_table IN (
    'meditation_albums','meditation_tracks','meditation_bell_sounds'
  )
ORDER BY event_object_table, trigger_name, event_manipulation;
-- Expected:
--   meditation_albums:
--     trg_meditation_albums_updated_at  BEFORE UPDATE
--     trg_prevent_meditation_album_delete_with_tracks  BEFORE DELETE
--   meditation_tracks:
--     trg_meditation_tracks_updated_at  BEFORE UPDATE
--   meditation_bell_sounds:
--     trg_bell_sounds_updated_at  BEFORE UPDATE

-- ── 17. Album-delete guard trigger function exists ────────────────────────────
SELECT routine_name, security_type
FROM information_schema.routines
WHERE routine_schema = 'public'
  AND routine_name   = 'prevent_meditation_album_delete_with_tracks';
-- Expected: 1 row, security_type = 'INVOKER'.

-- ── 18. set_default_meditation_bell_sound function exists ─────────────────────
SELECT routine_name, security_type
FROM information_schema.routines
WHERE routine_schema = 'public'
  AND routine_name   = 'set_default_meditation_bell_sound';
-- Expected: 1 row, security_type = 'DEFINER'.

-- ── 19. At most one published default bell sound ──────────────────────────────
SELECT
  count(*) FILTER (WHERE is_default = true AND status = 'published')
    AS published_default_count,
  count(*) FILTER (WHERE is_default = true AND status <> 'published')
    AS invalid_default_count
FROM public.meditation_bell_sounds;
-- Expected: published_default_count IN (0, 1), invalid_default_count = 0.

-- ── 20. Grants on all three tables ───────────────────────────────────────────
SELECT table_name, grantee, privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND table_name   IN (
    'meditation_albums','meditation_tracks','meditation_bell_sounds'
  )
ORDER BY table_name, grantee, privilege_type;
-- Expected per table:
--   anon:          SELECT
--   authenticated: DELETE, INSERT, SELECT, UPDATE
--   service_role:  DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE

-- ── 21. Music-library tables are untouched ────────────────────────────────────
-- Confirm public.albums and public.audio_tracks have no new columns
-- added by migrations 041 or 042.
SELECT column_name
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name   = 'albums'
  AND column_name  IN (
    'slug','category','cover_image_key','display_order','is_featured'
  );
-- Expected: 0 rows. Any row means migration 041 (old draft) altered albums.

SELECT column_name
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name   = 'audio_tracks'
  AND column_name  IN (
    'track_type','audio_file_key','thumbnail_url','thumbnail_key',
    'duration_seconds','short_description'
  );
-- Expected: 0 rows. Any row means migration 041 (old draft) altered audio_tracks.

-- ── 22. Existing meditation practice / session data is intact ─────────────────
SELECT
  'meditation_practices'    AS table_name, count(*) AS row_count
FROM public.meditation_practices
UNION ALL
SELECT 'meditation_audio_assets',   count(*) FROM public.meditation_audio_assets
UNION ALL
SELECT 'meditation_session_phases', count(*) FROM public.meditation_session_phases
UNION ALL
SELECT 'user_meditation_sessions',  count(*) FROM public.user_meditation_sessions
ORDER BY table_name;
-- Compare with pre-migration snapshot. Row counts must not have changed.

-- ── 23. No FOR ALL restrictive policies on music-library tables ───────────────
SELECT tablename, policyname, permissive, cmd
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename  IN ('albums','audio_tracks')
  AND permissive = 'RESTRICTIVE'
ORDER BY tablename, policyname;
-- This query is informational. Any RESTRICTIVE policies here were added by
-- the old draft of migration 041 and should be reviewed separately.
-- Migration 042 does not add or remove policies on these tables.
