-- Migration 041: Meditation Library – Verification SQL
-- Run in Supabase SQL Editor (read-only). Do not execute as a migration.
-- Purpose: confirm all objects from migrations 021, 038, 039 are present and
-- that the Admin Panel implementation is ready for live use.
-- Next migration after this file should be numbered 042.

-- =========================================================
-- 1. ALL REQUIRED TABLES EXIST
-- Expected: 15 rows
-- =========================================================
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name IN (
    'meditation_categories',
    'meditation_stages',
    'meditation_practices',
    'meditation_practice_translations',
    'meditation_audio_assets',
    'meditation_session_phases',
    'meditation_stage_practices',
    'meditation_daily_recommendations',
    'meditation_phase_translations',
    'chants',
    'chant_translations',
    'chant_media',
    'user_meditation_preferences',
    'user_meditation_sessions',
    'user_meditation_reflections'
  )
ORDER BY table_name;

-- =========================================================
-- 2. ALL REQUIRED COLUMNS ON meditation_practices
-- Expected: all rows present with correct data types
-- =========================================================
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'meditation_practices'
  AND column_name IN (
    'id', 'category_id', 'stage_id', 'name', 'slug', 'subtitle',
    'description', 'instructions', 'meditation_type', 'difficulty',
    'default_duration_seconds', 'available_durations_seconds',
    'requires_audio', 'has_ambient_audio', 'has_bell', 'allow_silent_mode',
    'cover_image_url', 'thumbnail_url', 'benefits', 'tags',
    'is_featured', 'is_active', 'display_order',
    'status', 'short_description', 'player_background_url',
    'experience_config', 'chant_id',
    'start_bell_asset_id', 'interval_bell_asset_id', 'end_bell_asset_id',
    'preview_audio_asset_id', 'breathing_audio_asset_id',
    'created_at', 'updated_at'
  )
ORDER BY column_name;

-- =========================================================
-- 3. ALL REQUIRED COLUMNS ON meditation_session_phases
-- Expected: ambient_audio_asset_id and language_code present
-- =========================================================
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'meditation_session_phases'
ORDER BY ordinal_position;

-- =========================================================
-- 4. AUDIO TYPE CONSTRAINT COVERS ALL REQUIRED TYPES
-- Expected: one row with all 10 types in the definition
-- =========================================================
SELECT conname, pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid = 'public.meditation_audio_assets'::regclass
  AND contype = 'c'
  AND pg_get_constraintdef(oid) LIKE '%audio_type%';

-- =========================================================
-- 5. PUBLICATION STATUS CONSTRAINT EXISTS
-- Expected: one row
-- =========================================================
SELECT conname, pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid = 'public.meditation_practices'::regclass
  AND contype = 'c'
  AND conname = 'meditation_publication_state_check';

-- =========================================================
-- 6. EXPERIENCE CONFIG CONSTRAINT EXISTS
-- Expected: one row
-- =========================================================
SELECT conname, pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid = 'public.meditation_practices'::regclass
  AND contype = 'c'
  AND conname = 'meditation_experience_object_check';

-- =========================================================
-- 7. PHASE LANGUAGE CONSTRAINT EXISTS
-- Expected: one row
-- =========================================================
SELECT conname, pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid = 'public.meditation_session_phases'::regclass
  AND contype = 'c'
  AND conname = 'meditation_phase_language_check';

-- =========================================================
-- 8. REORDER FUNCTION EXISTS AND IS RESTRICTED
-- Expected: function present; PUBLIC/anon/authenticated have no EXECUTE
-- =========================================================
SELECT routine_name, routine_type, security_type
FROM information_schema.routines
WHERE routine_schema = 'public'
  AND routine_name = 'meditation_admin_reorder_phases';

SELECT grantee, privilege_type
FROM information_schema.routine_privileges
WHERE routine_schema = 'public'
  AND routine_name = 'meditation_admin_reorder_phases';

-- =========================================================
-- 9. RLS ENABLED ON ALL MEDITATION TABLES
-- Expected: all 15 tables show rowsecurity = true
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
ORDER BY relname;

-- =========================================================
-- 10. PUBLIC READ POLICIES EXIST
-- Expected: at least one policy per content table
-- =========================================================
SELECT tablename, policyname, cmd, roles
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename LIKE 'meditation%'
ORDER BY tablename, policyname;

-- =========================================================
-- 11. FOREIGN KEYS ON meditation_practices (038 additions)
-- Expected: chant_id, *_bell_asset_id, *_audio_asset_id FKs present
-- =========================================================
SELECT
  kcu.column_name,
  ccu.table_name AS references_table,
  rc.delete_rule
FROM information_schema.table_constraints AS tc
JOIN information_schema.key_column_usage AS kcu
  ON tc.constraint_name = kcu.constraint_name
  AND tc.table_schema = kcu.table_schema
JOIN information_schema.constraint_column_usage AS ccu
  ON ccu.constraint_name = tc.constraint_name
  AND ccu.table_schema = tc.table_schema
JOIN information_schema.referential_constraints AS rc
  ON rc.constraint_name = tc.constraint_name
WHERE tc.constraint_type = 'FOREIGN KEY'
  AND tc.table_schema = 'public'
  AND tc.table_name = 'meditation_practices'
ORDER BY kcu.column_name;

-- =========================================================
-- 12. INDEXES PRESENT
-- Expected: all indexes from 021 and 038 present
-- =========================================================
SELECT indexname, tablename
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename LIKE 'meditation%'
ORDER BY tablename, indexname;

-- =========================================================
-- 13. CONTENT COUNTS (informational)
-- =========================================================
SELECT
  (SELECT COUNT(*) FROM public.meditation_categories)        AS categories,
  (SELECT COUNT(*) FROM public.meditation_stages)            AS stages,
  (SELECT COUNT(*) FROM public.meditation_practices)         AS practices,
  (SELECT COUNT(*) FROM public.meditation_audio_assets)      AS audio_assets,
  (SELECT COUNT(*) FROM public.meditation_session_phases)    AS phases,
  (SELECT COUNT(*) FROM public.meditation_phase_translations) AS phase_translations,
  (SELECT COUNT(*) FROM public.chants)                       AS chants,
  (SELECT COUNT(*) FROM public.chant_translations)           AS chant_translations,
  (SELECT COUNT(*) FROM public.chant_media)                  AS chant_media;

-- =========================================================
-- 14. NO ORPHANED AUDIO ASSETS
-- Expected: zero rows
-- =========================================================
SELECT a.id, a.audio_type, a.title, a.practice_id
FROM public.meditation_audio_assets a
LEFT JOIN public.meditation_practices p ON p.id = a.practice_id
WHERE p.id IS NULL;

-- =========================================================
-- 15. NO ORPHANED PHASES
-- Expected: zero rows
-- =========================================================
SELECT ph.id, ph.phase_name, ph.practice_id
FROM public.meditation_session_phases ph
LEFT JOIN public.meditation_practices p ON p.id = ph.practice_id
WHERE p.id IS NULL;

-- =========================================================
-- 16. NO DUPLICATE SLUGS
-- Expected: zero rows
-- =========================================================
SELECT slug, COUNT(*) AS occurrences
FROM public.meditation_practices
GROUP BY slug
HAVING COUNT(*) > 1;

-- =========================================================
-- 17. NO AUDIO ASSETS WITH UNSUPPORTED TYPES
-- Expected: zero rows
-- =========================================================
SELECT id, audio_type, title
FROM public.meditation_audio_assets
WHERE audio_type NOT IN (
  'guided', 'ambient', 'background', 'bell', 'instruction',
  'preview', 'mantra', 'pronunciation', 'breathing_instruction', 'other'
);

-- =========================================================
-- 18. PUBLICATION STATE CONSISTENCY
-- Expected: zero rows (status/is_active must agree)
-- =========================================================
SELECT id, name, status, is_active
FROM public.meditation_practices
WHERE status IS NOT NULL
  AND is_active <> (status = 'published');

-- =========================================================
-- 19. UPDATED_AT TRIGGERS EXIST
-- Expected: one trigger per table listed
-- =========================================================
SELECT trigger_name, event_object_table
FROM information_schema.triggers
WHERE trigger_schema = 'public'
  AND trigger_name LIKE 'trg_%_updated_at'
  AND event_object_table LIKE 'meditation%'
ORDER BY event_object_table;

-- =========================================================
-- 20. ADMIN USERS TABLE ACCESSIBLE (sanity check)
-- Expected: at least one active admin
-- =========================================================
SELECT COUNT(*) AS active_admins
FROM public.admin_users
WHERE is_active = true;
