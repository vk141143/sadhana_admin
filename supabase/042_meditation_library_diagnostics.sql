-- ============================================================
-- 042_meditation_library_diagnostics.sql
-- READ-ONLY. Run in Supabase SQL Editor. Do NOT run as a migration.
-- Purpose: audit the live database against every requirement of
--          the Meditation Library Admin Panel.
-- Based on the actual attached schema as source of truth.
-- ============================================================

-- ============================================================
-- SECTION 1: TABLE EXISTENCE
-- Expected: all 15 rows present.
-- Missing rows = tables that must be created.
-- ============================================================
SELECT
  t.required_table,
  CASE WHEN i.table_name IS NOT NULL THEN 'EXISTS' ELSE 'MISSING' END AS status
FROM (VALUES
  ('meditation_categories'),
  ('meditation_stages'),
  ('meditation_practices'),
  ('meditation_practice_translations'),
  ('meditation_audio_assets'),
  ('meditation_session_phases'),
  ('meditation_stage_practices'),
  ('meditation_daily_recommendations'),
  ('meditation_phase_translations'),
  ('chants'),
  ('chant_translations'),
  ('chant_media'),
  ('user_meditation_preferences'),
  ('user_meditation_sessions'),
  ('user_meditation_reflections')
) AS t(required_table)
LEFT JOIN information_schema.tables i
  ON i.table_schema = 'public' AND i.table_name = t.required_table
ORDER BY t.required_table;

-- ============================================================
-- SECTION 2: COLUMNS REQUIRED BY MIGRATION 038
-- These are the columns added to existing tables by 038.
-- Any row with status = MISSING must be added.
-- ============================================================
SELECT
  c.tbl,
  c.col,
  CASE WHEN i.column_name IS NOT NULL THEN 'EXISTS' ELSE 'MISSING' END AS status
FROM (VALUES
  ('meditation_practices',     'status'),
  ('meditation_practices',     'short_description'),
  ('meditation_practices',     'player_background_url'),
  ('meditation_practices',     'experience_config'),
  ('meditation_practices',     'chant_id'),
  ('meditation_practices',     'start_bell_asset_id'),
  ('meditation_practices',     'interval_bell_asset_id'),
  ('meditation_practices',     'end_bell_asset_id'),
  ('meditation_practices',     'preview_audio_asset_id'),
  ('meditation_practices',     'breathing_audio_asset_id'),
  ('meditation_session_phases','ambient_audio_asset_id'),
  ('meditation_session_phases','language_code')
) AS c(tbl, col)
LEFT JOIN information_schema.columns i
  ON i.table_schema = 'public'
  AND i.table_name  = c.tbl
  AND i.column_name = c.col
ORDER BY c.tbl, c.col;

-- ============================================================
-- SECTION 3: COLUMN REQUIRED BY MIGRATION 039
-- thumbnail_url on meditation_practices.
-- ============================================================
SELECT
  column_name,
  data_type,
  is_nullable,
  CASE WHEN column_name IS NOT NULL THEN 'EXISTS' ELSE 'MISSING' END AS status
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name   = 'meditation_practices'
  AND column_name  = 'thumbnail_url';

-- ============================================================
-- SECTION 4: FULL COLUMN LIST ON meditation_practices
-- Informational — shows exactly what is present.
-- ============================================================
SELECT column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name   = 'meditation_practices'
ORDER BY ordinal_position;

-- ============================================================
-- SECTION 5: FULL COLUMN LIST ON meditation_session_phases
-- Informational — checks for ambient_audio_asset_id, language_code.
-- ============================================================
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name   = 'meditation_session_phases'
ORDER BY ordinal_position;

-- ============================================================
-- SECTION 6: UNIQUE CONSTRAINTS REQUIRED BY MIGRATION 021
-- These are needed for upsert operations in the Edge Function.
-- ============================================================
SELECT
  r.tbl,
  r.cols,
  CASE WHEN EXISTS (
    SELECT 1 FROM pg_index i
    JOIN pg_class c ON c.oid = i.indrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = r.tbl
      AND i.indisunique = true
      AND i.indisvalid  = true
      AND i.indpred IS NULL
      AND (
        SELECT array_agg(a.attname ORDER BY a.attname)
        FROM unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord)
        JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
        WHERE k.ord <= i.indnkeyatts
      ) = r.expected_cols
  ) THEN 'EXISTS' ELSE 'MISSING' END AS status
FROM (VALUES
  ('meditation_stages',              'category_id + slug',              ARRAY['category_id','slug']::text[]),
  ('meditation_stages',              'category_id + stage_number',      ARRAY['category_id','stage_number']::text[]),
  ('meditation_practice_translations','practice_id + language_code',    ARRAY['language_code','practice_id']::text[]),
  ('meditation_stage_practices',     'stage_id + practice_id',          ARRAY['practice_id','stage_id']::text[]),
  ('meditation_stage_practices',     'stage_id + sequence_number',      ARRAY['sequence_number','stage_id']::text[]),
  ('meditation_daily_recommendations','practice_id + recommendation_date', ARRAY['practice_id','recommendation_date']::text[])
) AS r(tbl, cols, expected_cols)
ORDER BY r.tbl;

-- ============================================================
-- SECTION 7: CHECK CONSTRAINTS
-- ============================================================
SELECT
  r.constraint_name,
  r.table_name,
  CASE WHEN EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = ('public.' || r.table_name)::regclass
      AND conname   = r.constraint_name
      AND contype   = 'c'
  ) THEN 'EXISTS' ELSE 'MISSING' END AS status
FROM (VALUES
  ('meditation_publication_state_check', 'meditation_practices'),
  ('meditation_experience_object_check', 'meditation_practices'),
  ('meditation_phase_language_check',    'meditation_session_phases')
) AS r(constraint_name, table_name)
ORDER BY r.table_name;

-- ============================================================
-- SECTION 8: AUDIO TYPE CONSTRAINT — CURRENT DEFINITION
-- Shows what types are currently allowed.
-- After 039 it must include all 10 types.
-- ============================================================
SELECT conname, pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid = 'public.meditation_audio_assets'::regclass
  AND contype  = 'c'
  AND pg_get_constraintdef(oid) LIKE '%audio_type%';

-- ============================================================
-- SECTION 9: EXISTING DATA — AUDIO TYPES IN USE
-- Run BEFORE replacing the constraint.
-- Any type listed here must be preserved in the new constraint.
-- ============================================================
SELECT audio_type, COUNT(*) AS row_count
FROM public.meditation_audio_assets
GROUP BY audio_type
ORDER BY audio_type;

-- ============================================================
-- SECTION 10: FOREIGN KEYS ON meditation_practices
-- Shows which FKs from 038 are present vs missing.
-- ============================================================
SELECT
  r.col,
  r.target_table,
  CASE WHEN EXISTS (
    SELECT 1 FROM pg_constraint con
    JOIN pg_attribute src ON src.attrelid = con.conrelid
      AND src.attnum = ANY(con.conkey) AND NOT src.attisdropped
    JOIN pg_attribute tgt ON tgt.attrelid = con.confrelid
      AND tgt.attnum = ANY(con.confkey) AND NOT tgt.attisdropped
    WHERE con.contype = 'f'
      AND con.conrelid  = 'public.meditation_practices'::regclass
      AND con.confrelid = ('public.' || r.target_table)::regclass
      AND src.attname   = r.col
      AND tgt.attname   = 'id'
  ) THEN 'EXISTS' ELSE 'MISSING (or column absent)' END AS status
FROM (VALUES
  ('chant_id',                  'chants'),
  ('start_bell_asset_id',       'meditation_audio_assets'),
  ('interval_bell_asset_id',    'meditation_audio_assets'),
  ('end_bell_asset_id',         'meditation_audio_assets'),
  ('preview_audio_asset_id',    'meditation_audio_assets'),
  ('breathing_audio_asset_id',  'meditation_audio_assets')
) AS r(col, target_table)
ORDER BY r.col;

-- ============================================================
-- SECTION 11: FOREIGN KEY ON meditation_session_phases
-- ambient_audio_asset_id → meditation_audio_assets(id)
-- ============================================================
SELECT
  CASE WHEN EXISTS (
    SELECT 1 FROM pg_constraint con
    JOIN pg_attribute src ON src.attrelid = con.conrelid
      AND src.attnum = ANY(con.conkey) AND NOT src.attisdropped
    WHERE con.contype = 'f'
      AND con.conrelid  = 'public.meditation_session_phases'::regclass
      AND con.confrelid = 'public.meditation_audio_assets'::regclass
      AND src.attname   = 'ambient_audio_asset_id'
  ) THEN 'EXISTS' ELSE 'MISSING (or column absent)' END AS ambient_audio_fk_status;

-- ============================================================
-- SECTION 12: meditation_phase_translations TABLE
-- This table is created by 038 and is NOT in the live schema.
-- ============================================================
SELECT
  CASE WHEN EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name   = 'meditation_phase_translations'
  ) THEN 'EXISTS' ELSE 'MISSING — must be created by 043' END
  AS meditation_phase_translations_status;

-- ============================================================
-- SECTION 13: REORDER FUNCTION
-- Created by 038. Check if it exists.
-- ============================================================
SELECT
  CASE WHEN EXISTS (
    SELECT 1 FROM information_schema.routines
    WHERE routine_schema = 'public'
      AND routine_name   = 'meditation_admin_reorder_phases'
  ) THEN 'EXISTS' ELSE 'MISSING — must be created by 043' END
  AS reorder_function_status;

-- ============================================================
-- SECTION 14: RLS STATUS ON ALL MEDITATION TABLES
-- ============================================================
SELECT
  relname AS table_name,
  CASE WHEN relrowsecurity THEN 'RLS ON' ELSE 'RLS OFF — needs enabling' END AS rls_status
FROM pg_class
WHERE relnamespace = 'public'::regnamespace
  AND relname IN (
    'meditation_categories', 'meditation_stages', 'meditation_practices',
    'meditation_practice_translations', 'meditation_audio_assets',
    'meditation_session_phases', 'meditation_stage_practices',
    'meditation_daily_recommendations',
    'user_meditation_preferences', 'user_meditation_sessions',
    'user_meditation_reflections'
  )
ORDER BY relname;

-- ============================================================
-- SECTION 15: RLS POLICIES ON MEDITATION TABLES
-- ============================================================
SELECT tablename, policyname, cmd, roles
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename LIKE 'meditation%'
ORDER BY tablename, policyname;

-- ============================================================
-- SECTION 16: INDEXES ON MEDITATION TABLES
-- ============================================================
SELECT indexname, tablename, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename LIKE 'meditation%'
ORDER BY tablename, indexname;

-- ============================================================
-- SECTION 17: CHANTS TABLE — CONFIRM PRODUCTION STRUCTURE
-- The live schema has a full production chants table.
-- Migration 039 stub must NOT overwrite it.
-- This confirms the real table is present and has the right columns.
-- ============================================================
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name   = 'chants'
ORDER BY ordinal_position;

-- ============================================================
-- SECTION 18: CHANT_TRANSLATIONS — CONFIRM PRODUCTION STRUCTURE
-- ============================================================
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name   = 'chant_translations'
ORDER BY ordinal_position;

-- ============================================================
-- SECTION 19: CHANT_MEDIA — CONFIRM PRODUCTION STRUCTURE
-- ============================================================
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name   = 'chant_media'
ORDER BY ordinal_position;

-- ============================================================
-- SECTION 20: SADHANA TABLES — CONFIRM 021 COLUMNS ALREADY PRESENT
-- These were added by 021 but are already in the live schema.
-- ============================================================
SELECT
  r.tbl, r.col,
  CASE WHEN i.column_name IS NOT NULL THEN 'ALREADY EXISTS — skip' ELSE 'MISSING' END AS status
FROM (VALUES
  ('sadhana_practices',    'meditation_category_id'),
  ('sadhana_progress',     'firebase_uid'),
  ('sadhana_practice_log', 'firebase_uid'),
  ('sadhana_practice_log', 'meditation_session_id')
) AS r(tbl, col)
LEFT JOIN information_schema.columns i
  ON i.table_schema = 'public'
  AND i.table_name  = r.tbl
  AND i.column_name = r.col
ORDER BY r.tbl, r.col;

-- ============================================================
-- SECTION 21: DATA INTEGRITY — ORPHANED RECORDS
-- Expected: zero rows in each query.
-- ============================================================

-- Orphaned audio assets
SELECT 'orphaned_audio_assets' AS check_name, COUNT(*) AS count
FROM public.meditation_audio_assets a
LEFT JOIN public.meditation_practices p ON p.id = a.practice_id
WHERE p.id IS NULL

UNION ALL

-- Orphaned phases
SELECT 'orphaned_phases', COUNT(*)
FROM public.meditation_session_phases ph
LEFT JOIN public.meditation_practices p ON p.id = ph.practice_id
WHERE p.id IS NULL

UNION ALL

-- Duplicate practice slugs
SELECT 'duplicate_practice_slugs', COUNT(*)
FROM (
  SELECT slug FROM public.meditation_practices
  GROUP BY slug HAVING COUNT(*) > 1
) sub

UNION ALL

-- Practices with status/is_active mismatch (would violate 038 constraint)
SELECT 'status_is_active_mismatch', COUNT(*)
FROM public.meditation_practices
WHERE status IS NOT NULL
  AND is_active <> (status = 'published')

UNION ALL

-- Audio assets using types not in the expanded 039 list
SELECT 'audio_type_violations', COUNT(*)
FROM public.meditation_audio_assets
WHERE audio_type NOT IN (
  'guided','ambient','background','bell','instruction',
  'preview','mantra','pronunciation','breathing_instruction','other'
);

-- ============================================================
-- SECTION 22: CONTENT COUNTS (informational)
-- ============================================================
SELECT
  (SELECT COUNT(*) FROM public.meditation_categories)     AS categories,
  (SELECT COUNT(*) FROM public.meditation_stages)         AS stages,
  (SELECT COUNT(*) FROM public.meditation_practices)      AS practices,
  (SELECT COUNT(*) FROM public.meditation_audio_assets)   AS audio_assets,
  (SELECT COUNT(*) FROM public.meditation_session_phases) AS phases,
  (SELECT COUNT(*) FROM public.chants)                    AS chants,
  (SELECT COUNT(*) FROM public.chant_translations)        AS chant_translations,
  (SELECT COUNT(*) FROM public.chant_media)               AS chant_media,
  (SELECT COUNT(*) FROM public.admin_users WHERE is_active) AS active_admins;
