-- ============================================================
-- 044_meditation_library_verification.sql
-- READ-ONLY. Run in Supabase SQL Editor after 043 completes.
-- Do NOT run as a migration.
-- Every query states its expected result.
-- ============================================================

-- ============================================================
-- CHECK 1: All 15 required tables exist
-- Expected: 15 rows, all with status = EXISTS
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
-- CHECK 2: All 038 columns present on meditation_practices
-- Expected: 10 rows, all EXISTS
-- ============================================================
SELECT
  c.col,
  CASE WHEN i.column_name IS NOT NULL THEN 'EXISTS' ELSE 'MISSING' END AS status
FROM (VALUES
  ('status'),('short_description'),('player_background_url'),
  ('experience_config'),('chant_id'),('start_bell_asset_id'),
  ('interval_bell_asset_id'),('end_bell_asset_id'),
  ('preview_audio_asset_id'),('breathing_audio_asset_id')
) AS c(col)
LEFT JOIN information_schema.columns i
  ON i.table_schema = 'public'
  AND i.table_name  = 'meditation_practices'
  AND i.column_name = c.col
ORDER BY c.col;

-- ============================================================
-- CHECK 3: thumbnail_url present on meditation_practices
-- Expected: 1 row
-- ============================================================
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name   = 'meditation_practices'
  AND column_name  = 'thumbnail_url';

-- ============================================================
-- CHECK 4: 038 columns present on meditation_session_phases
-- Expected: 2 rows, both EXISTS
-- ============================================================
SELECT
  c.col,
  CASE WHEN i.column_name IS NOT NULL THEN 'EXISTS' ELSE 'MISSING' END AS status
FROM (VALUES
  ('ambient_audio_asset_id'),
  ('language_code')
) AS c(col)
LEFT JOIN information_schema.columns i
  ON i.table_schema = 'public'
  AND i.table_name  = 'meditation_session_phases'
  AND i.column_name = c.col
ORDER BY c.col;

-- ============================================================
-- CHECK 5: Audio type constraint covers all 10 types
-- Expected: 1 row; definition must list all 10 values
-- ============================================================
SELECT conname, pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid = 'public.meditation_audio_assets'::regclass
  AND contype  = 'c'
  AND pg_get_constraintdef(oid) LIKE '%audio_type%';

-- ============================================================
-- CHECK 6: Three check constraints on meditation_practices
-- Expected: 3 rows
-- ============================================================
SELECT conname, pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid = 'public.meditation_practices'::regclass
  AND contype  = 'c'
  AND conname IN (
    'meditation_publication_state_check',
    'meditation_experience_object_check'
  )
ORDER BY conname;

-- ============================================================
-- CHECK 7: Phase language constraint
-- Expected: 1 row
-- ============================================================
SELECT conname, pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid = 'public.meditation_session_phases'::regclass
  AND contype  = 'c'
  AND conname  = 'meditation_phase_language_check';

-- ============================================================
-- CHECK 8: Foreign keys on meditation_practices (038 additions)
-- Expected: 6 rows
-- ============================================================
SELECT
  kcu.column_name,
  ccu.table_name AS references_table,
  rc.delete_rule
FROM information_schema.table_constraints tc
JOIN information_schema.key_column_usage kcu
  ON tc.constraint_name = kcu.constraint_name
  AND tc.table_schema   = kcu.table_schema
JOIN information_schema.constraint_column_usage ccu
  ON ccu.constraint_name = tc.constraint_name
  AND ccu.table_schema   = tc.table_schema
JOIN information_schema.referential_constraints rc
  ON rc.constraint_name = tc.constraint_name
WHERE tc.constraint_type = 'FOREIGN KEY'
  AND tc.table_schema    = 'public'
  AND tc.table_name      = 'meditation_practices'
  AND kcu.column_name IN (
    'chant_id','start_bell_asset_id','interval_bell_asset_id',
    'end_bell_asset_id','preview_audio_asset_id','breathing_audio_asset_id'
  )
ORDER BY kcu.column_name;

-- ============================================================
-- CHECK 9: FK on meditation_session_phases.ambient_audio_asset_id
-- Expected: 1 row
-- ============================================================
SELECT
  kcu.column_name,
  ccu.table_name AS references_table,
  rc.delete_rule
FROM information_schema.table_constraints tc
JOIN information_schema.key_column_usage kcu
  ON tc.constraint_name = kcu.constraint_name
  AND tc.table_schema   = kcu.table_schema
JOIN information_schema.constraint_column_usage ccu
  ON ccu.constraint_name = tc.constraint_name
  AND ccu.table_schema   = tc.table_schema
JOIN information_schema.referential_constraints rc
  ON rc.constraint_name = tc.constraint_name
WHERE tc.constraint_type = 'FOREIGN KEY'
  AND tc.table_schema    = 'public'
  AND tc.table_name      = 'meditation_session_phases'
  AND kcu.column_name    = 'ambient_audio_asset_id';

-- ============================================================
-- CHECK 10: Unique constraints / indexes for upsert operations
-- Expected: 6 rows, all EXISTS
-- ============================================================
SELECT
  r.tbl,
  r.cols,
  CASE WHEN EXISTS (
    SELECT 1 FROM pg_index i
    WHERE i.indrelid    = ('public.' || r.tbl)::regclass
      AND i.indisunique = true
      AND i.indisvalid  = true
      AND i.indpred IS NULL
      AND i.indnkeyatts = 2
      AND (
        SELECT array_agg(a.attname ORDER BY a.attname)
        FROM unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord)
        JOIN pg_attribute a
          ON a.attrelid = i.indrelid AND a.attnum = k.attnum
        WHERE k.ord <= i.indnkeyatts
      ) = r.expected_cols
  ) THEN 'EXISTS' ELSE 'MISSING' END AS status
FROM (VALUES
  ('meditation_stages',               'category_id + slug',
   ARRAY['category_id','slug']::text[]),
  ('meditation_stages',               'category_id + stage_number',
   ARRAY['category_id','stage_number']::text[]),
  ('meditation_practice_translations','practice_id + language_code',
   ARRAY['language_code','practice_id']::text[]),
  ('meditation_stage_practices',      'stage_id + practice_id',
   ARRAY['practice_id','stage_id']::text[]),
  ('meditation_stage_practices',      'stage_id + sequence_number',
   ARRAY['sequence_number','stage_id']::text[]),
  ('meditation_daily_recommendations','practice_id + recommendation_date',
   ARRAY['practice_id','recommendation_date']::text[])
) AS r(tbl, cols, expected_cols)
ORDER BY r.tbl;

-- ============================================================
-- CHECK 11: Reorder function exists and is restricted
-- Expected: function present; only service_role has EXECUTE
-- ============================================================
SELECT routine_name, security_type
FROM information_schema.routines
WHERE routine_schema = 'public'
  AND routine_name   = 'meditation_admin_reorder_phases';

SELECT grantee, privilege_type
FROM information_schema.routine_privileges
WHERE routine_schema = 'public'
  AND routine_name   = 'meditation_admin_reorder_phases'
ORDER BY grantee;

-- ============================================================
-- CHECK 12: RLS enabled on all 11 meditation content tables
-- Expected: all rows show rls_enabled = true
-- ============================================================
SELECT
  relname AS table_name,
  relrowsecurity AS rls_enabled
FROM pg_class
WHERE relnamespace = 'public'::regnamespace
  AND relname IN (
    'meditation_categories','meditation_stages','meditation_practices',
    'meditation_practice_translations','meditation_audio_assets',
    'meditation_session_phases','meditation_stage_practices',
    'meditation_daily_recommendations','meditation_phase_translations',
    'user_meditation_preferences','user_meditation_sessions',
    'user_meditation_reflections'
  )
ORDER BY relname;

-- ============================================================
-- CHECK 13: RLS policies on meditation tables
-- Expected: public read policies on content tables;
--           deny-all policies on user private tables
-- ============================================================
SELECT tablename, policyname, cmd, roles
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename LIKE 'meditation%'
ORDER BY tablename, policyname;

SELECT tablename, policyname, cmd, roles
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN (
    'user_meditation_preferences',
    'user_meditation_sessions',
    'user_meditation_reflections'
  )
ORDER BY tablename, policyname;

-- ============================================================
-- CHECK 14: Indexes on meditation tables
-- Expected: all indexes from 021 and 043 present
-- ============================================================
SELECT indexname, tablename
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename LIKE 'meditation%'
ORDER BY tablename, indexname;

-- ============================================================
-- CHECK 15: Updated_at triggers exist
-- Expected: 8 rows (one per table with updated_at)
-- ============================================================
SELECT trigger_name, event_object_table
FROM information_schema.triggers
WHERE trigger_schema     = 'public'
  AND trigger_name LIKE 'trg_%_updated_at'
  AND event_object_table LIKE 'meditation%'
ORDER BY event_object_table;

-- ============================================================
-- CHECK 16: Data integrity — zero orphaned records
-- Expected: all counts = 0
-- ============================================================
SELECT
  'orphaned_audio_assets'    AS check_name,
  COUNT(*) AS count
FROM public.meditation_audio_assets a
LEFT JOIN public.meditation_practices p ON p.id = a.practice_id
WHERE p.id IS NULL

UNION ALL

SELECT 'orphaned_phases', COUNT(*)
FROM public.meditation_session_phases ph
LEFT JOIN public.meditation_practices p ON p.id = ph.practice_id
WHERE p.id IS NULL

UNION ALL

SELECT 'duplicate_practice_slugs', COUNT(*)
FROM (
  SELECT slug FROM public.meditation_practices
  GROUP BY slug HAVING COUNT(*) > 1
) sub

UNION ALL

SELECT 'status_is_active_mismatch', COUNT(*)
FROM public.meditation_practices
WHERE status IS NOT NULL
  AND is_active <> (status = 'published')

UNION ALL

SELECT 'audio_type_violations', COUNT(*)
FROM public.meditation_audio_assets
WHERE audio_type NOT IN (
  'guided','ambient','background','bell','instruction',
  'preview','mantra','pronunciation','breathing_instruction','other'
);

-- ============================================================
-- CHECK 17: Chants tables have production structure (not stubs)
-- Expected: chants has slug, category_id, mantra_type columns
-- ============================================================
SELECT column_name, data_type
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name   = 'chants'
  AND column_name IN ('slug','category_id','mantra_type','status','featured')
ORDER BY column_name;

-- ============================================================
-- CHECK 18: Content counts (informational)
-- ============================================================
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

-- ============================================================
-- CHECK 19: At least one active admin exists
-- Expected: count >= 1
-- ============================================================
SELECT COUNT(*) AS active_admins
FROM public.admin_users
WHERE is_active = true;

-- ============================================================
-- CHECK 20: meditation_phase_translations structure
-- Expected: id, phase_id, language_code, phase_name, instructions
-- ============================================================
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name   = 'meditation_phase_translations'
ORDER BY ordinal_position;
