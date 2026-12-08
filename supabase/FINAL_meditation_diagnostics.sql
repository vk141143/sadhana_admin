-- ============================================================
-- FINAL_meditation_diagnostics.sql
-- READ-ONLY. Run this BEFORE FINAL_meditation_migration.sql.
-- No DDL, DML, or policy changes are executed.
-- Every section is independent — one missing column or table
-- does not prevent other sections from running.
-- Review every result set before proceeding with the migration.
--
-- Sections 5, 13, 14, 15 use DO blocks with EXECUTE (dynamic
-- SQL) so that column references are only resolved at runtime,
-- after confirming the column exists in information_schema.
-- Static SQL cannot safely reference columns that may be absent
-- because PostgreSQL resolves all column names at parse time,
-- before any CASE or WHERE guard is evaluated.
-- ============================================================


-- ============================================================
-- SECTION 1: Table existence
--
-- MUST EXIST  — prerequisite tables created by migration 021.
--               MISSING here means the migration will fail.
-- WILL BE CREATED — meditation_phase_translations is created
--               by FINAL_meditation_migration.sql itself.
--               MISSING is expected and safe.
-- ============================================================

SELECT
  t                AS table_name,
  expected_state,
  CASE
    WHEN EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = t
    ) THEN 'EXISTS'
    WHEN expected_state = 'MUST EXIST'
      THEN 'MISSING — migration will fail'
    WHEN expected_state = 'WILL BE CREATED'
      THEN 'MISSING — will be created by migration (expected)'
  END              AS status
FROM (VALUES
  ('meditation_categories',            'MUST EXIST'),
  ('meditation_stages',                'MUST EXIST'),
  ('meditation_practices',             'MUST EXIST'),
  ('meditation_practice_translations', 'MUST EXIST'),
  ('meditation_audio_assets',          'MUST EXIST'),
  ('meditation_session_phases',        'MUST EXIST'),
  ('meditation_stage_practices',       'MUST EXIST'),
  ('meditation_daily_recommendations', 'MUST EXIST'),
  ('user_meditation_preferences',      'MUST EXIST'),
  ('user_meditation_sessions',         'MUST EXIST'),
  ('user_meditation_reflections',      'MUST EXIST'),
  ('meditation_phase_translations',    'WILL BE CREATED')
) AS v(t, expected_state)
ORDER BY expected_state DESC, t;


-- ============================================================
-- SECTION 2: Column status on meditation_practices
-- ============================================================

SELECT
  col         AS column_name,
  CASE WHEN EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name   = 'meditation_practices'
      AND column_name  = col
  ) THEN 'already present'
  ELSE 'will be added by migration'
  END         AS status
FROM unnest(ARRAY[
  'status',
  'short_description',
  'player_background_url',
  'experience_config',
  'chant_id',
  'start_bell_asset_id',
  'interval_bell_asset_id',
  'end_bell_asset_id',
  'preview_audio_asset_id',
  'breathing_audio_asset_id',
  'thumbnail_url'
]) AS col
ORDER BY col;


-- ============================================================
-- SECTION 3: Column status on meditation_session_phases
-- ============================================================

SELECT
  col         AS column_name,
  CASE WHEN EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name   = 'meditation_session_phases'
      AND column_name  = col
  ) THEN 'already present'
  ELSE 'will be added by migration'
  END         AS status
FROM unnest(ARRAY[
  'ambient_audio_asset_id',
  'language_code'
]) AS col;


-- ============================================================
-- SECTION 4: FK prerequisite — referenced tables exist
--
-- Both chants and meditation_audio_assets must exist.
-- The migration FK step raises an exception (not a silent
-- skip) when a referenced table is missing, so MISSING here
-- means the migration will stop with a clear error.
-- ============================================================

SELECT
  t             AS referenced_table,
  CASE WHEN EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = t
  ) THEN 'EXISTS — FK safe'
  ELSE 'MISSING — migration will STOP with an error at Step 3'
  END           AS status
FROM unnest(ARRAY[
  'chants',
  'meditation_audio_assets'
]) AS t;


-- ============================================================
-- SECTION 5: Orphan check — FK safety
--
-- Uses DO blocks with EXECUTE (dynamic SQL) so that column
-- names are only resolved after confirming they exist.
-- Static SQL resolves column references at parse time; a CASE
-- guard cannot prevent a parse-time "column does not exist"
-- error.
--
-- 5b also guards against meditation_audio_assets being absent
-- before executing the orphan query — the table-existence
-- check is inside the per-column loop so every column is
-- reported individually.
--
-- Results appear in the Messages / Notices panel.
-- Expected: SAFE or NOT CHECKED for every line.
-- ============================================================

-- 5a. meditation_practices.chant_id
DO $$
DECLARE
  v_col_exists  boolean;
  v_tbl_exists  boolean;
  v_count       bigint;
  v_status      text;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name   = 'meditation_practices'
      AND column_name  = 'chant_id'
  ) INTO v_col_exists;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'chants'
  ) INTO v_tbl_exists;

  IF NOT v_col_exists THEN
    v_status := 'NOT CHECKED — column will be added by migration';
  ELSIF NOT v_tbl_exists THEN
    v_status := 'NOT CHECKED — chants table missing (see Section 4)';
  ELSE
    EXECUTE '
      SELECT count(*)
      FROM public.meditation_practices mp
      WHERE mp.chant_id IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM public.chants c WHERE c.id = mp.chant_id
        )'
    INTO v_count;
    v_status := CASE WHEN v_count = 0
      THEN 'SAFE'
      ELSE 'ORPHANS EXIST (' || v_count || ') — resolve before migration'
    END;
  END IF;

  RAISE NOTICE 'Section 5a  meditation_practices.chant_id: %', v_status;
END;
$$;

-- 5b. meditation_practices — five bell/audio FK columns
-- Each column is checked independently. The meditation_audio_assets
-- table-existence guard is evaluated per-column so every result
-- is reported even when the table is absent.
DO $$
DECLARE
  v_col         text;
  v_col_exists  boolean;
  v_tbl_exists  boolean;
  v_count       bigint;
  v_status      text;
  v_cols        text[] := ARRAY[
    'start_bell_asset_id',
    'interval_bell_asset_id',
    'end_bell_asset_id',
    'preview_audio_asset_id',
    'breathing_audio_asset_id'
  ];
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'meditation_audio_assets'
  ) INTO v_tbl_exists;

  FOREACH v_col IN ARRAY v_cols LOOP
    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name   = 'meditation_practices'
        AND column_name  = v_col
    ) INTO v_col_exists;

    IF NOT v_col_exists THEN
      v_status := 'NOT CHECKED — column will be added by migration';
    ELSIF NOT v_tbl_exists THEN
      v_status := 'NOT CHECKED — meditation_audio_assets table missing (see Section 4)';
    ELSE
      EXECUTE format('
        SELECT count(*)
        FROM public.meditation_practices mp
        WHERE mp.%I IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM public.meditation_audio_assets a
            WHERE a.id = mp.%I
          )', v_col, v_col)
      INTO v_count;
      v_status := CASE WHEN v_count = 0
        THEN 'SAFE'
        ELSE 'ORPHANS EXIST (' || v_count || ') — resolve before migration'
      END;
    END IF;

    RAISE NOTICE 'Section 5b  meditation_practices.%: %', v_col, v_status;
  END LOOP;
END;
$$;

-- 5c. meditation_session_phases.ambient_audio_asset_id
DO $$
DECLARE
  v_col_exists  boolean;
  v_tbl_exists  boolean;
  v_count       bigint;
  v_status      text;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name   = 'meditation_session_phases'
      AND column_name  = 'ambient_audio_asset_id'
  ) INTO v_col_exists;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'meditation_audio_assets'
  ) INTO v_tbl_exists;

  IF NOT v_col_exists THEN
    v_status := 'NOT CHECKED — column will be added by migration';
  ELSIF NOT v_tbl_exists THEN
    v_status := 'NOT CHECKED — meditation_audio_assets table missing (see Section 4)';
  ELSE
    EXECUTE '
      SELECT count(*)
      FROM public.meditation_session_phases ph
      WHERE ph.ambient_audio_asset_id IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM public.meditation_audio_assets a
          WHERE a.id = ph.ambient_audio_asset_id
        )'
    INTO v_count;
    v_status := CASE WHEN v_count = 0
      THEN 'SAFE'
      ELSE 'ORPHANS EXIST (' || v_count || ') — resolve before migration'
    END;
  END IF;

  RAISE NOTICE 'Section 5c  meditation_session_phases.ambient_audio_asset_id: %', v_status;
END;
$$;

-- Results from sections 5a–5c appear in the Messages / Notices
-- panel of the Supabase SQL Editor (not as a result set).
-- This is intentional: it is the only way to safely report
-- results from dynamic SQL without creating temporary tables.


-- ============================================================
-- SECTION 6: Duplicate check for unique indexes
--
-- Any duplicate rows listed mean the unique index for that
-- combination cannot be created. The migration raises an
-- exception and stops for that index only.
-- Resolve duplicates manually before running the migration.
-- Expected: only "— OK" sentinel rows (no duplicates).
-- ============================================================

-- 6a. meditation_stages(category_id, slug)
SELECT
  'meditation_stages(category_id, slug)' AS check_target,
  category_id::text                      AS col1_value,
  slug                                   AS col2_value,
  count(*)                               AS duplicate_count,
  'DUPLICATE — resolve before migration' AS action_required
FROM public.meditation_stages
GROUP BY category_id, slug
HAVING count(*) > 1
UNION ALL
SELECT 'meditation_stages(category_id, slug) — OK',
  NULL, NULL, 0, 'no duplicates'
WHERE NOT EXISTS (
  SELECT 1 FROM public.meditation_stages
  GROUP BY category_id, slug HAVING count(*) > 1
);

-- 6b. meditation_stages(category_id, stage_number)
SELECT
  'meditation_stages(category_id, stage_number)' AS check_target,
  category_id::text                              AS col1_value,
  stage_number::text                             AS col2_value,
  count(*)                                       AS duplicate_count,
  'DUPLICATE — resolve before migration'         AS action_required
FROM public.meditation_stages
GROUP BY category_id, stage_number
HAVING count(*) > 1
UNION ALL
SELECT 'meditation_stages(category_id, stage_number) — OK',
  NULL, NULL, 0, 'no duplicates'
WHERE NOT EXISTS (
  SELECT 1 FROM public.meditation_stages
  GROUP BY category_id, stage_number HAVING count(*) > 1
);

-- 6c. meditation_practice_translations(practice_id, language_code)
SELECT
  'meditation_practice_translations(practice_id, language_code)' AS check_target,
  practice_id::text                                              AS col1_value,
  language_code                                                  AS col2_value,
  count(*)                                                       AS duplicate_count,
  'DUPLICATE — resolve before migration'                         AS action_required
FROM public.meditation_practice_translations
GROUP BY practice_id, language_code
HAVING count(*) > 1
UNION ALL
SELECT 'meditation_practice_translations(practice_id, language_code) — OK',
  NULL, NULL, 0, 'no duplicates'
WHERE NOT EXISTS (
  SELECT 1 FROM public.meditation_practice_translations
  GROUP BY practice_id, language_code HAVING count(*) > 1
);

-- 6d. meditation_stage_practices(stage_id, practice_id)
SELECT
  'meditation_stage_practices(stage_id, practice_id)' AS check_target,
  stage_id::text                                      AS col1_value,
  practice_id::text                                   AS col2_value,
  count(*)                                            AS duplicate_count,
  'DUPLICATE — resolve before migration'              AS action_required
FROM public.meditation_stage_practices
GROUP BY stage_id, practice_id
HAVING count(*) > 1
UNION ALL
SELECT 'meditation_stage_practices(stage_id, practice_id) — OK',
  NULL, NULL, 0, 'no duplicates'
WHERE NOT EXISTS (
  SELECT 1 FROM public.meditation_stage_practices
  GROUP BY stage_id, practice_id HAVING count(*) > 1
);

-- 6e. meditation_stage_practices(stage_id, sequence_number)
SELECT
  'meditation_stage_practices(stage_id, sequence_number)' AS check_target,
  stage_id::text                                          AS col1_value,
  sequence_number::text                                   AS col2_value,
  count(*)                                                AS duplicate_count,
  'DUPLICATE — resolve before migration'                  AS action_required
FROM public.meditation_stage_practices
GROUP BY stage_id, sequence_number
HAVING count(*) > 1
UNION ALL
SELECT 'meditation_stage_practices(stage_id, sequence_number) — OK',
  NULL, NULL, 0, 'no duplicates'
WHERE NOT EXISTS (
  SELECT 1 FROM public.meditation_stage_practices
  GROUP BY stage_id, sequence_number HAVING count(*) > 1
);

-- 6f. meditation_daily_recommendations(practice_id, recommendation_date)
SELECT
  'meditation_daily_recommendations(practice_id, recommendation_date)' AS check_target,
  practice_id::text                                                     AS col1_value,
  recommendation_date::text                                             AS col2_value,
  count(*)                                                              AS duplicate_count,
  'DUPLICATE — resolve before migration'                                AS action_required
FROM public.meditation_daily_recommendations
GROUP BY practice_id, recommendation_date
HAVING count(*) > 1
UNION ALL
SELECT 'meditation_daily_recommendations(practice_id, recommendation_date) — OK',
  NULL, NULL, 0, 'no duplicates'
WHERE NOT EXISTS (
  SELECT 1 FROM public.meditation_daily_recommendations
  GROUP BY practice_id, recommendation_date HAVING count(*) > 1
);


-- ============================================================
-- SECTION 7: Current audio_type constraint
--
-- 7a shows the constraint definition and whether the migration
-- will replace it. The migration checks constraint content
-- (presence of 'breathing_instruction'), not constraint name,
-- so a correctly-named but under-expanded constraint is caught.
-- 7b shows all distinct values currently stored.
-- ============================================================

-- 7a. Constraint definition
SELECT
  conname                   AS constraint_name,
  pg_get_constraintdef(oid) AS constraint_definition,
  CASE
    WHEN pg_get_constraintdef(oid) LIKE '%breathing_instruction%'
    THEN 'already expanded to 10 types — migration will skip replacement'
    ELSE 'needs expansion — migration will drop and replace this constraint'
  END                       AS migration_action
FROM pg_constraint
WHERE conrelid = 'public.meditation_audio_assets'::regclass
  AND contype  = 'c'
  AND pg_get_constraintdef(oid) LIKE '%audio_type%';

-- 7b. All distinct audio_type values currently stored
SELECT
  audio_type,
  count(*)  AS row_count,
  CASE
    WHEN audio_type IN (
      'guided','ambient','background','bell','instruction',
      'preview','mantra','pronunciation','breathing_instruction','other'
    ) THEN 'valid in new constraint'
    ELSE 'WARNING — not in new constraint list; constraint replacement will fail'
  END       AS validity
FROM public.meditation_audio_assets
GROUP BY audio_type
ORDER BY audio_type;


-- ============================================================
-- SECTION 8: Existing triggers on meditation tables
--
-- The migration only drops and recreates a trigger when it
-- does NOT already call set_meditation_updated_at(). Triggers
-- that already call the correct function are left untouched.
--
-- The JOIN omits event_manipulation so that triggers defined
-- for INSERT OR UPDATE (which appear as separate rows in
-- information_schema.triggers) are not falsely reported as
-- MISSING. We aggregate all event rows for the named trigger
-- and inspect the action_statement from any one of them.
--
-- migration_action values:
--   'already correct — migration will skip'
--     Trigger exists and calls set_meditation_updated_at.
--   'MISSING — migration will create'
--     No trg_<table>_updated_at trigger exists yet.
--   'EXISTS with different function — migration will replace'
--     Trigger exists but calls a different function.
--     Review the definition in the second query below before
--     running the migration; custom logic will be overwritten.
-- ============================================================

SELECT
  t.tbl                                                       AS table_name,
  COALESCE(tr.trigger_name, 'trg_' || t.tbl || '_updated_at') AS trigger_name,
  tr.action_statement,
  CASE
    WHEN tr.trigger_name IS NULL
      THEN 'MISSING — migration will create'
    WHEN tr.action_statement ILIKE '%set_meditation_updated_at%'
      THEN 'already correct — migration will skip'
    ELSE
      'EXISTS with different function — migration will replace (review below)'
  END                                                         AS migration_action
FROM (VALUES
  ('meditation_categories'),
  ('meditation_stages'),
  ('meditation_practices'),
  ('meditation_practice_translations'),
  ('meditation_audio_assets'),
  ('user_meditation_preferences'),
  ('user_meditation_sessions'),
  ('user_meditation_reflections')
) AS t(tbl)
LEFT JOIN (
  -- Collapse multi-event trigger rows into one row per trigger name
  SELECT DISTINCT ON (event_object_table, trigger_name)
    trigger_schema,
    event_object_table,
    trigger_name,
    action_statement
  FROM information_schema.triggers
  WHERE trigger_schema = 'public'
  ORDER BY event_object_table, trigger_name, event_manipulation
) tr
  ON  tr.trigger_schema     = 'public'
  AND tr.event_object_table = t.tbl
  AND tr.trigger_name       = 'trg_' || t.tbl || '_updated_at'
ORDER BY t.tbl;

-- Full definitions of ALL triggers on these tables (unrelated triggers
-- included). Review any trigger marked 'EXISTS with different function'
-- above before running the migration — its logic will be overwritten.
SELECT
  event_object_table  AS table_name,
  trigger_name,
  action_timing,
  string_agg(event_manipulation, ', ' ORDER BY event_manipulation) AS events,
  action_statement,
  CASE
    WHEN trigger_name = 'trg_' || event_object_table || '_updated_at'
      THEN 'named trigger — see migration_action above'
    ELSE 'UNRELATED TRIGGER — migration will not touch this'
  END                 AS note
FROM information_schema.triggers
WHERE trigger_schema     = 'public'
  AND event_object_table IN (
    'meditation_categories', 'meditation_stages', 'meditation_practices',
    'meditation_practice_translations', 'meditation_audio_assets',
    'user_meditation_preferences', 'user_meditation_sessions',
    'user_meditation_reflections'
  )
GROUP BY event_object_table, trigger_name, action_timing, action_statement
ORDER BY event_object_table, trigger_name;


-- ============================================================
-- SECTION 9: All existing RLS policies on the 12 tables
-- Raw dump for full visibility. Use Section 10 for the
-- targeted security conflict analysis.
-- ============================================================

SELECT
  tablename,
  policyname,
  permissive,
  roles,
  cmd,
  qual        AS using_expression,
  with_check  AS with_check_expression
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN (
    'meditation_categories',
    'meditation_stages',
    'meditation_practices',
    'meditation_practice_translations',
    'meditation_audio_assets',
    'meditation_session_phases',
    'meditation_stage_practices',
    'meditation_daily_recommendations',
    'meditation_phase_translations',
    'user_meditation_preferences',
    'user_meditation_sessions',
    'user_meditation_reflections'
  )
ORDER BY tablename, policyname;


-- ============================================================
-- SECTION 10: RLS conflict analysis — user private tables
--
-- The migration adds PERMISSIVE FOR ALL USING (false) policies
-- on the three user tables to block direct client access.
-- In Postgres, permissive policies are OR-combined. A single
-- USING (false) permissive policy does NOT block access if any
-- other permissive policy on the same table grants it.
--
-- Expected: 0 rows. Any row is a real security conflict.
-- ============================================================

SELECT
  p.tablename,
  p.policyname,
  p.permissive,
  p.roles,
  p.cmd,
  p.qual                                              AS using_expression,
  'SECURITY CONFLICT: permissive '
    || p.cmd
    || ' policy for '
    || array_to_string(p.roles, ', ')
    || ' will override the USING(false) block'        AS risk
FROM pg_policies p
WHERE p.schemaname = 'public'
  AND p.tablename IN (
    'user_meditation_preferences',
    'user_meditation_sessions',
    'user_meditation_reflections'
  )
  AND p.permissive = 'PERMISSIVE'
  AND p.cmd IN ('SELECT', 'ALL')
  AND (
    p.roles @> ARRAY['anon']::name[]
    OR p.roles @> ARRAY['authenticated']::name[]
    OR p.roles = ARRAY['public']::name[]
  )
  AND (p.qual IS NULL OR p.qual <> 'false')
ORDER BY p.tablename, p.policyname;


-- ============================================================
-- SECTION 11: Existing unique indexes on upsert target tables
-- Indexes already present will be skipped by the migration.
-- attnum > 0 excludes expression-index zero entries.
-- ============================================================

SELECT
  t.relname                              AS table_name,
  i.relname                              AS index_name,
  array_to_string(
    array_agg(a.attname ORDER BY x.n), ', '
  )                                      AS indexed_columns,
  'already exists — migration will skip' AS migration_action
FROM pg_index ix
JOIN pg_class     t ON t.oid = ix.indrelid
JOIN pg_class     i ON i.oid = ix.indexrelid
JOIN pg_namespace n ON n.oid = t.relnamespace
JOIN unnest(ix.indkey::smallint[]) WITH ORDINALITY AS x(attnum, n) ON true
JOIN pg_attribute a
  ON  a.attrelid = t.oid
  AND a.attnum   = x.attnum
  AND x.attnum   > 0
WHERE n.nspname      = 'public'
  AND t.relname IN (
    'meditation_stages',
    'meditation_practice_translations',
    'meditation_stage_practices',
    'meditation_daily_recommendations'
  )
  AND ix.indisunique = true
  AND ix.indisvalid  = true
GROUP BY t.relname, i.relname
ORDER BY t.relname, i.relname;


-- ============================================================
-- SECTION 12: Check constraints already present
--
-- Uses pg_class lookup (not ::regclass cast) so a missing
-- prerequisite table does not abort this section.
--
-- 12b reports 'PREREQUISITE TABLE MISSING' when the target
-- table itself is absent, so the user sees a clear message
-- instead of a confusing empty result.
-- ============================================================

-- 12a. Constraints that already exist (migration will skip):
SELECT
  c.conrelid::regclass                   AS table_name,
  c.conname                              AS constraint_name,
  pg_get_constraintdef(c.oid)            AS definition,
  'already exists — migration will skip' AS migration_action
FROM pg_constraint c
JOIN pg_class cl ON cl.oid = c.conrelid
JOIN pg_namespace n ON n.oid = cl.relnamespace
WHERE n.nspname  = 'public'
  AND cl.relname IN ('meditation_practices', 'meditation_session_phases')
  AND c.contype  = 'c'
  AND c.conname IN (
    'meditation_publication_state_check',
    'meditation_experience_object_check',
    'meditation_phase_language_check'
  )
ORDER BY cl.relname, c.conname;

-- 12b. Constraints still missing (migration will add):
SELECT
  v.con_name                             AS constraint_name,
  v.tbl                                  AS table_name,
  CASE
    WHEN NOT EXISTS (
      SELECT 1 FROM information_schema.tables ist
      WHERE ist.table_schema = 'public' AND ist.table_name = v.tbl
    ) THEN 'PREREQUISITE TABLE MISSING — migration will fail'
    ELSE 'MISSING — will be added by migration'
  END                                    AS migration_action
FROM (VALUES
  ('meditation_publication_state_check', 'meditation_practices'),
  ('meditation_experience_object_check', 'meditation_practices'),
  ('meditation_phase_language_check',    'meditation_session_phases')
) AS v(con_name, tbl)
WHERE NOT EXISTS (
  SELECT 1
  FROM pg_constraint c
  JOIN pg_class cl ON cl.oid = c.conrelid
  JOIN pg_namespace n ON n.oid = cl.relnamespace
  WHERE n.nspname  = 'public'
    AND cl.relname = v.tbl
    AND c.contype  = 'c'
    AND c.conname  = v.con_name
);


-- ============================================================
-- SECTION 13: Constraint-violation check — publication_state
--
-- Uses a DO block with EXECUTE (dynamic SQL) so that column
-- references are only resolved at runtime, after confirming
-- every required column exists.
--
-- Required columns checked before any query runs:
--   id, name, status, is_active
-- If any are absent, a NOT CHECKED notice lists them.
--
-- Both dynamic queries use dollar-quoting ($q$ ... $q$) to
-- avoid nested single-quote escaping entirely — the root cause
-- of the previous unterminated-string error.
--
-- Results appear in the Messages / Notices panel.
-- ============================================================

DO $$
DECLARE
  v_tbl_exists  boolean;
  v_missing     text[]  := '{}';
  v_col         text;
  v_count       bigint;
  v_detail      text;
BEGIN
  -- 1. Table guard
  SELECT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'meditation_practices'
  ) INTO v_tbl_exists;

  IF NOT v_tbl_exists THEN
    RAISE NOTICE
      'Section 13  publication_state_check: NOT CHECKED — meditation_practices table missing (see Section 1)';
    RETURN;
  END IF;

  -- 2. Column guard — verify id, name, status, is_active all exist
  FOREACH v_col IN ARRAY ARRAY['id','name','status','is_active'] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name   = 'meditation_practices'
        AND column_name  = v_col
    ) THEN
      v_missing := v_missing || v_col;
    END IF;
  END LOOP;

  IF array_length(v_missing, 1) > 0 THEN
    RAISE NOTICE
      'Section 13  publication_state_check: NOT CHECKED — missing column(s): % (will be added by migration, no existing data to violate)',
      array_to_string(v_missing, ', ');
    RETURN;
  END IF;

  -- 3. Count violations (dollar-quoted to avoid nested escaping)
  EXECUTE $q$
    SELECT count(*)
    FROM public.meditation_practices
    WHERE status IS NOT NULL
      AND (
        status NOT IN ('draft','published','inactive','archived')
        OR is_active <> (status = 'published')
      )
  $q$ INTO v_count;

  IF v_count = 0 THEN
    RAISE NOTICE 'Section 13  publication_state_check: SAFE — no violations';
  ELSE
    RAISE NOTICE
      'Section 13  publication_state_check: % row(s) violate the constraint — investigate before migration',
      v_count;

    -- 4. Emit one NOTICE per violating row (dollar-quoted)
    FOR v_detail IN EXECUTE $q$
      SELECT
        id::text
        || '  name='      || name
        || '  status='    || COALESCE(status, 'NULL')
        || '  is_active=' || is_active::text
        || '  reason='    ||
        CASE
          WHEN status NOT IN ('draft','published','inactive','archived')
            THEN 'status value not in allowed set'
          ELSE 'is_active does not match (status = ''published'')'
        END
      FROM public.meditation_practices
      WHERE status IS NOT NULL
        AND (
          status NOT IN ('draft','published','inactive','archived')
          OR is_active <> (status = 'published')
        )
    $q$
    LOOP
      RAISE NOTICE 'Section 13  violation: %', v_detail;
    END LOOP;
  END IF;
END;
$$;


-- ============================================================
-- SECTION 14: Constraint-violation check — experience_config
--
-- Uses a DO block with EXECUTE for the same reason as
-- Section 13. Results appear in the Messages / Notices panel.
-- ============================================================

DO $$
DECLARE
  v_tbl_exists boolean;
  v_col_exists boolean;
  v_count      bigint;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'meditation_practices'
  ) INTO v_tbl_exists;

  IF NOT v_tbl_exists THEN
    RAISE NOTICE
      'Section 14  experience_object_check: NOT CHECKED — meditation_practices table missing (see Section 1)';
    RETURN;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name   = 'meditation_practices'
      AND column_name  = 'experience_config'
  ) INTO v_col_exists;

  IF NOT v_col_exists THEN
    RAISE NOTICE
      'Section 14  experience_object_check: NOT CHECKED — experience_config column will be added (no existing data to violate)';
    RETURN;
  END IF;

  EXECUTE '
    SELECT count(*)
    FROM public.meditation_practices
    WHERE experience_config IS NOT NULL
      AND jsonb_typeof(experience_config) <> ''object'''
  INTO v_count;

  IF v_count = 0 THEN
    RAISE NOTICE 'Section 14  experience_object_check: SAFE — no violations';
  ELSE
    RAISE NOTICE
      'Section 14  experience_object_check: % row(s) have non-object experience_config — investigate before migration',
      v_count;
  END IF;
END;
$$;


-- ============================================================
-- SECTION 15: Constraint-violation check — phase language_code
--
-- Checks language_code on meditation_session_phases (the new
-- column added by the migration). Uses a DO block with EXECUTE.
-- Results appear in the Messages / Notices panel.
-- ============================================================

DO $$
DECLARE
  v_tbl_exists boolean;
  v_col_exists boolean;
  v_count      bigint;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'meditation_session_phases'
  ) INTO v_tbl_exists;

  IF NOT v_tbl_exists THEN
    RAISE NOTICE
      'Section 15  phase_language_check: NOT CHECKED — meditation_session_phases table missing (see Section 1)';
    RETURN;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name   = 'meditation_session_phases'
      AND column_name  = 'language_code'
  ) INTO v_col_exists;

  IF NOT v_col_exists THEN
    RAISE NOTICE
      'Section 15  phase_language_check: NOT CHECKED — language_code column will be added to meditation_session_phases (no existing data to violate)';
    RETURN;
  END IF;

  EXECUTE '
    SELECT count(*)
    FROM public.meditation_session_phases
    WHERE language_code IS NOT NULL
      AND language_code NOT IN (''en'',''te'',''hi'',''kn'',''ta'',''ml'')'
  INTO v_count;

  IF v_count = 0 THEN
    RAISE NOTICE 'Section 15  phase_language_check: SAFE — no violations';
  ELSE
    RAISE NOTICE
      'Section 15  phase_language_check: % row(s) have invalid language_code — investigate before migration',
      v_count;
  END IF;
END;
$$;


-- ============================================================
-- SECTION 16: Row counts
--
-- Guards each table with an EXISTS check so a missing
-- prerequisite table reports a clear message instead of
-- aborting the entire query.
-- ============================================================

SELECT
  tbl          AS table_name,
  NULL::bigint AS row_count,
  'PREREQUISITE TABLE MISSING — see Section 1' AS note
FROM unnest(ARRAY[
  'meditation_categories',
  'meditation_stages',
  'meditation_practices',
  'meditation_practice_translations',
  'meditation_audio_assets',
  'meditation_session_phases',
  'meditation_stage_practices',
  'meditation_daily_recommendations',
  'user_meditation_preferences',
  'user_meditation_sessions',
  'user_meditation_reflections'
]) AS tbl
WHERE NOT EXISTS (
  SELECT 1 FROM information_schema.tables
  WHERE table_schema = 'public' AND table_name = tbl
)

UNION ALL

SELECT table_name, row_count,
  CASE WHEN row_count = 0
    THEN 'empty — all structural changes safe'
    ELSE 'has data — verify no violations in sections 6, 13–15'
  END AS note
FROM (
  SELECT 'meditation_categories' AS table_name,
    (SELECT count(*) FROM public.meditation_categories) AS row_count
  WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='meditation_categories')
  UNION ALL
  SELECT 'meditation_stages',
    (SELECT count(*) FROM public.meditation_stages)
  WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='meditation_stages')
  UNION ALL
  SELECT 'meditation_practices',
    (SELECT count(*) FROM public.meditation_practices)
  WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='meditation_practices')
  UNION ALL
  SELECT 'meditation_practice_translations',
    (SELECT count(*) FROM public.meditation_practice_translations)
  WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='meditation_practice_translations')
  UNION ALL
  SELECT 'meditation_audio_assets',
    (SELECT count(*) FROM public.meditation_audio_assets)
  WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='meditation_audio_assets')
  UNION ALL
  SELECT 'meditation_session_phases',
    (SELECT count(*) FROM public.meditation_session_phases)
  WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='meditation_session_phases')
  UNION ALL
  SELECT 'meditation_stage_practices',
    (SELECT count(*) FROM public.meditation_stage_practices)
  WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='meditation_stage_practices')
  UNION ALL
  SELECT 'meditation_daily_recommendations',
    (SELECT count(*) FROM public.meditation_daily_recommendations)
  WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='meditation_daily_recommendations')
  UNION ALL
  SELECT 'user_meditation_preferences',
    (SELECT count(*) FROM public.user_meditation_preferences)
  WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='user_meditation_preferences')
  UNION ALL
  SELECT 'user_meditation_sessions',
    (SELECT count(*) FROM public.user_meditation_sessions)
  WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='user_meditation_sessions')
  UNION ALL
  SELECT 'user_meditation_reflections',
    (SELECT count(*) FROM public.user_meditation_reflections)
  WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='user_meditation_reflections')
) counts

ORDER BY table_name;
