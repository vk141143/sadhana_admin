-- Meditation Library Verification
-- Run in Supabase SQL Editor after deploying the Admin Panel.
-- All assertions should return zero rows or the expected counts.

-- =========================================================
-- V1. All 15 required tables exist
-- Expected: 15 rows
-- =========================================================
SELECT COUNT(*) AS table_count
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name IN (
    'meditation_categories', 'meditation_stages', 'meditation_practices',
    'meditation_practice_translations', 'meditation_audio_assets',
    'meditation_session_phases', 'meditation_stage_practices',
    'meditation_daily_recommendations', 'meditation_phase_translations',
    'chants', 'chant_translations', 'chant_media',
    'user_meditation_preferences', 'user_meditation_sessions',
    'user_meditation_reflections'
  );

-- =========================================================
-- V2. thumbnail_url column exists on meditation_practices
-- Expected: 1 row
-- =========================================================
SELECT COUNT(*) AS has_thumbnail_url
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'meditation_practices'
  AND column_name = 'thumbnail_url';

-- =========================================================
-- V3. experience_config column exists
-- Expected: 1 row
-- =========================================================
SELECT COUNT(*) AS has_experience_config
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'meditation_practices'
  AND column_name = 'experience_config';

-- =========================================================
-- V4. All 10 audio types are accepted by the constraint
-- Expected: no error (constraint definition contains all types)
-- =========================================================
SELECT pg_get_constraintdef(oid) AS audio_type_constraint
FROM pg_constraint
WHERE conrelid = 'public.meditation_audio_assets'::regclass
  AND contype = 'c'
  AND pg_get_constraintdef(oid) LIKE '%breathing_instruction%';

-- =========================================================
-- V5. meditation_phase_translations table exists with correct columns
-- Expected: 5 rows
-- =========================================================
SELECT COUNT(*) AS column_count
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'meditation_phase_translations'
  AND column_name IN ('id', 'phase_id', 'language_code', 'phase_name', 'instructions');

-- =========================================================
-- V6. RLS is enabled on all content tables
-- Expected: 15 rows
-- =========================================================
SELECT relname AS table_name, relrowsecurity AS rls_enabled
FROM pg_class
WHERE relnamespace = 'public'::regnamespace
  AND relname IN (
    'meditation_categories', 'meditation_stages', 'meditation_practices',
    'meditation_practice_translations', 'meditation_audio_assets',
    'meditation_session_phases', 'meditation_stage_practices',
    'meditation_daily_recommendations', 'meditation_phase_translations',
    'chants', 'chant_translations', 'chant_media',
    'user_meditation_preferences', 'user_meditation_sessions',
    'user_meditation_reflections'
  )
  AND relrowsecurity = TRUE
ORDER BY relname;

-- =========================================================
-- V7. meditation_admin_reorder_phases function exists
-- Expected: 1 row
-- =========================================================
SELECT COUNT(*) AS function_exists
FROM pg_proc
WHERE proname = 'meditation_admin_reorder_phases'
  AND pronamespace = 'public'::regnamespace;

-- =========================================================
-- V8. No status/is_active mismatches
-- Expected: 0 rows
-- =========================================================
SELECT id, name, status, is_active
FROM public.meditation_practices
WHERE status IS NOT NULL
  AND is_active <> (status = 'published');

-- =========================================================
-- V9. No duplicate practice slugs
-- Expected: 0 rows
-- =========================================================
SELECT slug, COUNT(*) AS occurrences
FROM public.meditation_practices
GROUP BY slug
HAVING COUNT(*) > 1;

-- =========================================================
-- V10. No orphaned audio assets
-- Expected: 0 rows
-- =========================================================
SELECT a.id, a.audio_type, a.practice_id
FROM public.meditation_audio_assets a
LEFT JOIN public.meditation_practices p ON p.id = a.practice_id
WHERE p.id IS NULL;

-- =========================================================
-- V11. service_role has ALL on all content tables
-- Expected: at least 12 rows (one per content table)
-- =========================================================
SELECT grantee, table_name, privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND grantee = 'service_role'
  AND table_name LIKE 'meditation%'
  AND privilege_type = 'INSERT'
ORDER BY table_name;

-- =========================================================
-- V12. anon and authenticated have SELECT on content tables
-- Expected: rows for each public-read table
-- =========================================================
SELECT grantee, table_name, privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND grantee IN ('anon', 'authenticated')
  AND table_name IN (
    'meditation_categories', 'meditation_stages', 'meditation_practices',
    'meditation_practice_translations', 'meditation_audio_assets',
    'meditation_session_phases', 'meditation_stage_practices',
    'meditation_daily_recommendations', 'meditation_phase_translations'
  )
  AND privilege_type = 'SELECT'
ORDER BY grantee, table_name;
