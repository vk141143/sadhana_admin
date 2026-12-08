-- Meditation Library Diagnostics
-- Run in Supabase SQL Editor (read-only). Do not execute as a migration.
-- Purpose: verify that all objects from migrations 021, 038, 039 are present
-- and that no unexpected duplicates or orphaned references exist.

-- =========================================================
-- 1. TABLE EXISTENCE
-- =========================================================
SELECT table_name, table_type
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
-- 2. COLUMN EXISTENCE ON meditation_practices
-- =========================================================
SELECT column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'meditation_practices'
ORDER BY ordinal_position;

-- =========================================================
-- 3. COLUMN EXISTENCE ON meditation_session_phases
-- =========================================================
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'meditation_session_phases'
ORDER BY ordinal_position;

-- =========================================================
-- 4. AUDIO TYPE CONSTRAINT
-- =========================================================
SELECT conname, pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid = 'public.meditation_audio_assets'::regclass
  AND contype = 'c'
  AND pg_get_constraintdef(oid) LIKE '%audio_type%';

-- =========================================================
-- 5. PUBLICATION STATUS CONSTRAINT
-- =========================================================
SELECT conname, pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid = 'public.meditation_practices'::regclass
  AND contype = 'c'
  AND conname = 'meditation_publication_state_check';

-- =========================================================
-- 6. FOREIGN KEYS ON meditation_practices
-- =========================================================
SELECT
  kcu.column_name,
  ccu.table_name AS references_table,
  ccu.column_name AS references_column,
  rc.delete_rule
FROM information_schema.table_constraints AS tc
JOIN information_schema.key_column_usage AS kcu
  ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
JOIN information_schema.constraint_column_usage AS ccu
  ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
JOIN information_schema.referential_constraints AS rc
  ON rc.constraint_name = tc.constraint_name
WHERE tc.constraint_type = 'FOREIGN KEY'
  AND tc.table_schema = 'public'
  AND tc.table_name = 'meditation_practices'
ORDER BY kcu.column_name;

-- =========================================================
-- 7. RLS POLICIES
-- =========================================================
SELECT tablename, policyname, cmd, roles
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename LIKE 'meditation%'
ORDER BY tablename, policyname;

-- =========================================================
-- 8. INDEXES
-- =========================================================
SELECT indexname, tablename, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename LIKE 'meditation%'
ORDER BY tablename, indexname;

-- =========================================================
-- 9. CONTENT COUNTS
-- =========================================================
SELECT
  (SELECT COUNT(*) FROM public.meditation_categories)  AS categories,
  (SELECT COUNT(*) FROM public.meditation_stages)       AS stages,
  (SELECT COUNT(*) FROM public.meditation_practices)    AS practices,
  (SELECT COUNT(*) FROM public.meditation_audio_assets) AS audio_assets,
  (SELECT COUNT(*) FROM public.meditation_session_phases) AS phases,
  (SELECT COUNT(*) FROM public.meditation_phase_translations) AS phase_translations,
  (SELECT COUNT(*) FROM public.chants)                  AS chants,
  (SELECT COUNT(*) FROM public.chant_translations)      AS chant_translations,
  (SELECT COUNT(*) FROM public.chant_media)             AS chant_media;

-- =========================================================
-- 10. ORPHANED AUDIO ASSETS (practice deleted but audio remains)
-- =========================================================
SELECT a.id, a.audio_type, a.title, a.practice_id
FROM public.meditation_audio_assets a
LEFT JOIN public.meditation_practices p ON p.id = a.practice_id
WHERE p.id IS NULL;

-- =========================================================
-- 11. ORPHANED PHASES
-- =========================================================
SELECT ph.id, ph.phase_name, ph.practice_id
FROM public.meditation_session_phases ph
LEFT JOIN public.meditation_practices p ON p.id = ph.practice_id
WHERE p.id IS NULL;

-- =========================================================
-- 12. PRACTICES WITH INVALID STATUS / is_active MISMATCH
-- =========================================================
SELECT id, name, status, is_active
FROM public.meditation_practices
WHERE status IS NOT NULL
  AND is_active <> (status = 'published');

-- =========================================================
-- 13. DUPLICATE SLUGS (should be zero)
-- =========================================================
SELECT slug, COUNT(*) AS occurrences
FROM public.meditation_practices
GROUP BY slug
HAVING COUNT(*) > 1;

-- =========================================================
-- 14. AUDIO ASSETS WITH UNSUPPORTED TYPES
-- (should be zero after migration 039)
-- =========================================================
SELECT id, audio_type, title
FROM public.meditation_audio_assets
WHERE audio_type NOT IN (
  'guided', 'ambient', 'background', 'bell', 'instruction',
  'preview', 'mantra', 'pronunciation', 'breathing_instruction', 'other'
);

-- =========================================================
-- 15. PRACTICES MISSING thumbnail_url (informational)
-- =========================================================
SELECT COUNT(*) AS practices_without_thumbnail
FROM public.meditation_practices
WHERE thumbnail_url IS NULL;
