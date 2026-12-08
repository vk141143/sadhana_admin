-- ============================================================
-- FINAL_meditation_migration.sql
-- Run this ONCE in Supabase SQL Editor.
-- Safe to run on your live schema — every step is idempotent.
--
-- What this does:
--   • Adds 10 missing columns to meditation_practices
--   • Adds 2 missing columns to meditation_session_phases
--   • Adds thumbnail_url to meditation_practices
--   • Adds foreign keys for all new columns
--   • Adds 3 check constraints (publication state, experience config, phase language)
--   • Expands audio_type from 6 → 10 allowed values
--   • Adds unique indexes required for upsert operations
--   • Creates meditation_phase_translations table
--   • Creates the phase reorder RPC function
--   • Creates updated_at triggers on all meditation tables
--   • Enables RLS + creates read policies on all meditation tables
--   • Grants correct permissions
--   • Reloads PostgREST schema cache
--
-- What this does NOT touch:
--   • chants, chant_translations, chant_media  (already production tables)
--   • sadhana_practices.meditation_category_id (already present)
--   • sadhana_progress.firebase_uid            (already present)
--   • sadhana_practice_log columns             (already present)
--   • Any user data or XP logic
-- ============================================================

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ============================================================
-- 1. Add missing columns to meditation_practices
-- ============================================================

ALTER TABLE public.meditation_practices
  ADD COLUMN IF NOT EXISTS status                    text,
  ADD COLUMN IF NOT EXISTS short_description         text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS player_background_url     text,
  ADD COLUMN IF NOT EXISTS experience_config         jsonb,
  ADD COLUMN IF NOT EXISTS chant_id                  uuid,
  ADD COLUMN IF NOT EXISTS start_bell_asset_id       uuid,
  ADD COLUMN IF NOT EXISTS interval_bell_asset_id    uuid,
  ADD COLUMN IF NOT EXISTS end_bell_asset_id         uuid,
  ADD COLUMN IF NOT EXISTS preview_audio_asset_id    uuid,
  ADD COLUMN IF NOT EXISTS breathing_audio_asset_id  uuid,
  ADD COLUMN IF NOT EXISTS thumbnail_url             text;

-- ============================================================
-- 2. Add missing columns to meditation_session_phases
-- ============================================================

ALTER TABLE public.meditation_session_phases
  ADD COLUMN IF NOT EXISTS ambient_audio_asset_id  uuid,
  ADD COLUMN IF NOT EXISTS language_code           text;

-- ============================================================
-- 3. Add foreign keys for new columns
--
-- Pre-flight checks (all run before any FK is attempted):
--   a) Each referenced table exists.
--   b) Each referenced table has an `id` column.
--   c) The `id` column type is uuid (matching the source columns).
--   d) The `id` column is backed by a PRIMARY KEY or UNIQUE
--      constraint/index (required for FK targets in PostgreSQL).
--   e) Each source column exists after Steps 1–2.
--
-- Any failed check raises a clear exception and aborts the
-- transaction. No FK is silently skipped.
-- ============================================================

DO $fk$
DECLARE
  entry       record;
  tgt_typoid  oid;
  src_att     smallint;
  tgt_att     smallint;
  fk_list     record;
BEGIN
  -- ── Pre-flight A: referenced tables exist ──────────────────
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'chants'
  ) THEN
    RAISE EXCEPTION
      'Step 3 aborted: public.chants does not exist. '
      'Run migration 039 (which creates the chants stub) before this migration.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'meditation_audio_assets'
  ) THEN
    RAISE EXCEPTION
      'Step 3 aborted: public.meditation_audio_assets does not exist. '
      'Run migration 021 before this migration.';
  END IF;

  -- ── Pre-flight B: referenced tables have an `id` column ────
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name   = 'chants'
      AND column_name  = 'id'
  ) THEN
    RAISE EXCEPTION
      'Step 3 aborted: public.chants has no `id` column. '
      'Verify the chants table definition before running this migration.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name   = 'meditation_audio_assets'
      AND column_name  = 'id'
  ) THEN
    RAISE EXCEPTION
      'Step 3 aborted: public.meditation_audio_assets has no `id` column. '
      'Verify the table definition before running this migration.';
  END IF;

  -- ── Pre-flight C: id column type is uuid on both targets ───
  SELECT a.atttypid INTO tgt_typoid
  FROM pg_attribute a
  JOIN pg_class c ON c.oid = a.attrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'chants'
    AND a.attname = 'id' AND NOT a.attisdropped;

  IF tgt_typoid <> 'uuid'::regtype THEN
    RAISE EXCEPTION
      'Step 3 aborted: public.chants.id is not of type uuid (found typoid %). '
      'FK from uuid source columns requires a uuid target.',
      tgt_typoid;
  END IF;

  SELECT a.atttypid INTO tgt_typoid
  FROM pg_attribute a
  JOIN pg_class c ON c.oid = a.attrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'meditation_audio_assets'
    AND a.attname = 'id' AND NOT a.attisdropped;

  IF tgt_typoid <> 'uuid'::regtype THEN
    RAISE EXCEPTION
      'Step 3 aborted: public.meditation_audio_assets.id is not of type uuid (found typoid %). '
      'FK from uuid source columns requires a uuid target.',
      tgt_typoid;
  END IF;

  -- ── Pre-flight D: id column is unique on both targets ──────
  -- PostgreSQL requires the referenced column to be covered by
  -- a PRIMARY KEY or UNIQUE index; otherwise ALTER TABLE … ADD
  -- FOREIGN KEY fails with "there is no unique constraint
  -- matching given keys". Catch it here with a clear message.
  IF NOT EXISTS (
    SELECT 1
    FROM pg_index i
    JOIN pg_class c ON c.oid = i.indrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid
      AND a.attnum = ANY(i.indkey)
      AND NOT a.attisdropped
    WHERE n.nspname = 'public'
      AND c.relname = 'chants'
      AND a.attname = 'id'
      AND i.indisunique = true
      AND i.indisvalid  = true
      AND i.indnkeyatts = 1
  ) THEN
    RAISE EXCEPTION
      'Step 3 aborted: public.chants.id is not backed by a PRIMARY KEY or '
      'UNIQUE constraint. PostgreSQL requires a unique key on the referenced '
      'column before a FOREIGN KEY can be created against it.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_index i
    JOIN pg_class c ON c.oid = i.indrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid
      AND a.attnum = ANY(i.indkey)
      AND NOT a.attisdropped
    WHERE n.nspname = 'public'
      AND c.relname = 'meditation_audio_assets'
      AND a.attname = 'id'
      AND i.indisunique = true
      AND i.indisvalid  = true
      AND i.indnkeyatts = 1
  ) THEN
    RAISE EXCEPTION
      'Step 3 aborted: public.meditation_audio_assets.id is not backed by a '
      'PRIMARY KEY or UNIQUE constraint. PostgreSQL requires a unique key on '
      'the referenced column before a FOREIGN KEY can be created against it.';
  END IF;

  -- ── Pre-flight E: source columns exist (Steps 1–2 must have
  --    succeeded; a missing column here is a hard error) ──────
  FOR fk_list IN SELECT * FROM (VALUES
    ('meditation_practices',      'chant_id'),
    ('meditation_practices',      'start_bell_asset_id'),
    ('meditation_practices',      'interval_bell_asset_id'),
    ('meditation_practices',      'end_bell_asset_id'),
    ('meditation_practices',      'preview_audio_asset_id'),
    ('meditation_practices',      'breathing_audio_asset_id'),
    ('meditation_session_phases', 'ambient_audio_asset_id')
  ) AS v(tbl, col)
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name   = fk_list.tbl
        AND column_name  = fk_list.col
    ) THEN
      RAISE EXCEPTION
        'Step 3 aborted: column %.% does not exist after Steps 1–2. '
        'This is unexpected; check for a prior error in this transaction.',
        fk_list.tbl, fk_list.col;
    END IF;
  END LOOP;

  -- ── Create missing FKs ─────────────────────────────────────
  FOR entry IN SELECT * FROM (VALUES
    ('meditation_practices',      'chant_id',                  'chants'),
    ('meditation_practices',      'start_bell_asset_id',       'meditation_audio_assets'),
    ('meditation_practices',      'interval_bell_asset_id',    'meditation_audio_assets'),
    ('meditation_practices',      'end_bell_asset_id',         'meditation_audio_assets'),
    ('meditation_practices',      'preview_audio_asset_id',    'meditation_audio_assets'),
    ('meditation_practices',      'breathing_audio_asset_id',  'meditation_audio_assets'),
    ('meditation_session_phases', 'ambient_audio_asset_id',    'meditation_audio_assets')
  ) AS v(tbl, col, target)
  LOOP
    SELECT a.attnum INTO src_att
    FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = entry.tbl
      AND a.attname = entry.col AND NOT a.attisdropped;

    SELECT a.attnum INTO tgt_att
    FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = entry.target
      AND a.attname = 'id' AND NOT a.attisdropped;

    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE contype   = 'f'
        AND conrelid  = ('public.' || entry.tbl)::regclass
        AND confrelid = ('public.' || entry.target)::regclass
        AND conkey    = ARRAY[src_att]
        AND confkey   = ARRAY[tgt_att]
    ) THEN
      EXECUTE format(
        'ALTER TABLE public.%I ADD CONSTRAINT %I '
        'FOREIGN KEY (%I) REFERENCES public.%I(id) ON DELETE NO ACTION',
        entry.tbl,
        entry.tbl || '_' || entry.col || '_fkey',
        entry.col,
        entry.target
      );
    END IF;
  END LOOP;
END;
$fk$;

-- ============================================================
-- 4. Add check constraints
-- ============================================================

DO $chk$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.meditation_practices'::regclass
      AND conname  = 'meditation_publication_state_check'
  ) THEN
    ALTER TABLE public.meditation_practices
      ADD CONSTRAINT meditation_publication_state_check
      CHECK (
        status IS NULL OR (
          status IN ('draft','published','inactive','archived')
          AND is_active = (status = 'published')
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.meditation_practices'::regclass
      AND conname  = 'meditation_experience_object_check'
  ) THEN
    ALTER TABLE public.meditation_practices
      ADD CONSTRAINT meditation_experience_object_check
      CHECK (experience_config IS NULL OR jsonb_typeof(experience_config) = 'object');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.meditation_session_phases'::regclass
      AND conname  = 'meditation_phase_language_check'
  ) THEN
    ALTER TABLE public.meditation_session_phases
      ADD CONSTRAINT meditation_phase_language_check
      CHECK (language_code IS NULL OR language_code IN ('en','te','hi','kn','ta','ml'));
  END IF;
END;
$chk$;

-- ============================================================
-- 5. Expand audio_type constraint from 6 → 10 values
--
-- Why LIKE matching was wrong
-- ───────────────────────────
-- The previous version used patterns such as:
--   con.condef LIKE '%instruction%'
-- This matches both 'instruction' and 'breathing_instruction',
-- so a constraint containing only 'breathing_instruction' would
-- pass the 'instruction' check and be incorrectly accepted as
-- complete. Similarly, LIKE '%bell%' would match any future
-- value whose name contains "bell" as a substring.
--
-- Correct approach: exact value extraction
-- ─────────────────────────────────────────
-- pg_get_constraintdef() returns text such as:
--   CHECK ((audio_type = ANY (ARRAY['guided'::text, 'bell'::text, ...])))
-- or the older form:
--   CHECK (audio_type IN ('guided', 'bell', ...))
--
-- regexp_matches() with pattern '''([^'']+)''' extracts every
-- single-quoted string literal from that text. The function
-- returns setof text[] — each row is a one-element array where
-- the column alias names the array, not its first element.
-- Therefore value[1] (subscript into the text[] row) is used
-- to obtain the captured text string. array_agg(value[1] ORDER
-- BY value[1]) produces a sorted text[] for exact comparison.
-- This form is used consistently in both the main loop and the
-- NOT EXISTS re-check below.
--
-- Unrelated-condition guard
-- ─────────────────────────
-- A constraint that mentions audio_type but also constrains
-- other columns (e.g. a compound CHECK) must not be dropped
-- blindly. Before dropping, the definition is checked to
-- confirm it references only the audio_type column. If any
-- other column name appears in the expression the migration
-- aborts with a clear message so the operator can review it.
--
-- Multiple-constraint safety
-- ──────────────────────────
-- The loop processes every audio_type CHECK constraint. A
-- constraint is kept only when its extracted value set equals
-- the required 10-value set exactly. All others are dropped
-- after a data-safety check. The data check runs at most once
-- (before the first drop) and aborts the transaction if any
-- existing row would violate the new constraint.
-- ============================================================

DO $audio$
DECLARE
  con           record;
  extracted     text[];
  required      text[] := ARRAY[
                  'ambient','background','bell','breathing_instruction',
                  'guided','instruction','mantra','other',
                  'preview','pronunciation'
                ];  -- sorted alphabetically for array equality
  bad_count     bigint;
  data_checked  boolean := false;
  already_ok    boolean := false;
  -- Columns of meditation_audio_assets other than audio_type.
  -- If a CHECK constraint that mentions audio_type also mentions
  -- any of these, it is a compound constraint and must not be
  -- dropped by this step.
  other_cols    text[] := ARRAY[
                  'id','practice_id','language_code','title',
                  'storage_provider','storage_key','public_url',
                  'duration_seconds','file_size_bytes','mime_type',
                  'is_default','display_order','is_active',
                  'created_at','updated_at'
                ];
  col           text;
  is_compound   boolean;
BEGIN
  FOR con IN
    SELECT conname, pg_get_constraintdef(oid) AS condef
    FROM pg_constraint
    WHERE conrelid = 'public.meditation_audio_assets'::regclass
      AND contype  = 'c'
      AND pg_get_constraintdef(oid) LIKE '%audio_type%'
    ORDER BY conname
  LOOP
    -- Extract every single-quoted string literal from the
    -- constraint definition. regexp_matches returns setof text[]
    -- so value is text[]; value[1] subscripts into that array
    -- to obtain the captured group as plain text.
    SELECT array_agg(value[1] ORDER BY value[1])
    INTO   extracted
    FROM   regexp_matches(con.condef, '''([^'']+)''', 'g') AS matches(value);

    IF extracted = required THEN
      -- This constraint already allows exactly the ten required
      -- values and nothing else. Keep it; mark done.
      already_ok := true;

    ELSE
      -- Guard: refuse to drop a constraint that also constrains
      -- columns unrelated to audio_type (compound CHECK).
      is_compound := false;
      FOREACH col IN ARRAY other_cols LOOP
        -- Use word-boundary-style check: the column name must
        -- appear as a standalone identifier token, not as a
        -- substring of another word. A simple approach is to
        -- check for the name surrounded by non-alphanumeric /
        -- non-underscore characters or at string boundaries.
        IF con.condef ~ ('(^|[^a-zA-Z0-9_])' || col || '([^a-zA-Z0-9_]|$)') THEN
          is_compound := true;
          EXIT;
        END IF;
      END LOOP;

      IF is_compound THEN
        RAISE EXCEPTION
          'Step 5 aborted: constraint % on public.meditation_audio_assets '
          'mentions audio_type but also references other column(s). '
          'This migration will not drop a compound CHECK constraint. '
          'Review and drop it manually if it is safe to do so, then re-run.',
          con.conname;
      END IF;

      -- Constraint is an audio_type-only constraint with the
      -- wrong value set. Before the first drop, verify that
      -- existing data is clean against the new 10-value set.
      IF NOT data_checked THEN
        SELECT count(*) INTO bad_count
        FROM public.meditation_audio_assets
        WHERE audio_type NOT IN (
          'guided','ambient','background','bell','instruction',
          'preview','mantra','pronunciation','breathing_instruction','other'
        );
        IF bad_count > 0 THEN
          RAISE EXCEPTION
            'Step 5 aborted: % row(s) in meditation_audio_assets have '
            'audio_type values outside the new 10-value set. '
            'Correct those rows before running this migration.',
            bad_count;
        END IF;
        data_checked := true;
      END IF;

      EXECUTE format(
        'ALTER TABLE public.meditation_audio_assets DROP CONSTRAINT %I',
        con.conname
      );
    END IF;
  END LOOP;

  -- Add the correct constraint if none of the existing ones
  -- was already fully correct.
  IF NOT already_ok THEN
    -- Re-check: confirm no correct constraint exists (guards
    -- against re-running after a partial failure in the same
    -- transaction savepoint).
    IF NOT EXISTS (
      SELECT 1
      FROM pg_constraint c
      WHERE c.conrelid = 'public.meditation_audio_assets'::regclass
        AND c.contype  = 'c'
        AND (
          SELECT array_agg(value[1] ORDER BY value[1])
          FROM regexp_matches(
            pg_get_constraintdef(c.oid), '''([^'']+)''', 'g'
          ) AS matches(value)
        ) = required
    ) THEN
      ALTER TABLE public.meditation_audio_assets
        ADD CONSTRAINT meditation_audio_assets_audio_type_check
        CHECK (audio_type IN (
          'guided','ambient','background','bell','instruction','preview',
          'mantra','pronunciation','breathing_instruction','other'
        ));
    END IF;
  END IF;
END;
$audio$;

-- ============================================================
-- 6. Unique indexes required for upsert operations
-- ============================================================

DO $uq$
DECLARE
  entry  record;
  wanted smallint[];
BEGIN
  FOR entry IN SELECT * FROM (VALUES
    ('meditation_stages',                'category_id', 'slug'),
    ('meditation_stages',                'category_id', 'stage_number'),
    ('meditation_practice_translations', 'practice_id', 'language_code'),
    ('meditation_stage_practices',       'stage_id',    'practice_id'),
    ('meditation_stage_practices',       'stage_id',    'sequence_number'),
    ('meditation_daily_recommendations', 'practice_id', 'recommendation_date')
  ) AS v(tbl, col1, col2)
  LOOP
    SELECT array_agg(attnum ORDER BY attnum) INTO wanted
    FROM pg_attribute
    WHERE attrelid = ('public.' || entry.tbl)::regclass
      AND attname IN (entry.col1, entry.col2)
      AND NOT attisdropped;

    IF wanted IS NULL OR array_length(wanted, 1) < 2 THEN CONTINUE; END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_index i
      WHERE i.indrelid    = ('public.' || entry.tbl)::regclass
        AND i.indisunique = true
        AND i.indisvalid  = true
        AND i.indpred IS NULL
        AND i.indexprs IS NULL
        AND i.indnkeyatts = 2
        AND (
          SELECT array_agg(k ORDER BY k)
          FROM unnest(i.indkey::smallint[]) WITH ORDINALITY AS x(k,n)
          WHERE n <= i.indnkeyatts
        ) = wanted
    ) THEN
      EXECUTE format(
        'CREATE UNIQUE INDEX %I ON public.%I (%I, %I)',
        'meditation_final_' || entry.tbl || '_' || entry.col1 || '_' || entry.col2,
        entry.tbl, entry.col1, entry.col2
      );
    END IF;
  END LOOP;
END;
$uq$;

-- ============================================================
-- 7. Performance indexes
-- ============================================================

CREATE INDEX IF NOT EXISTS meditation_phases_practice_order_idx
  ON public.meditation_session_phases(practice_id, display_order, created_at, id);

CREATE INDEX IF NOT EXISTS idx_meditation_practices_thumbnail
  ON public.meditation_practices(thumbnail_url)
  WHERE thumbnail_url IS NOT NULL;

-- ============================================================
-- 8. Create meditation_phase_translations table
-- ============================================================

CREATE TABLE IF NOT EXISTS public.meditation_phase_translations (
  id            uuid  PRIMARY KEY DEFAULT gen_random_uuid(),
  phase_id      uuid  NOT NULL
    REFERENCES public.meditation_session_phases(id) ON DELETE CASCADE,
  language_code text  NOT NULL
    CHECK (language_code IN ('en','te','hi','kn','ta','ml')),
  phase_name    text  NOT NULL DEFAULT '',
  instructions  text  NOT NULL DEFAULT '',
  UNIQUE (phase_id, language_code)
);

-- ============================================================
-- 9. RLS on meditation_phase_translations
-- ============================================================

ALTER TABLE public.meditation_phase_translations ENABLE ROW LEVEL SECURITY;

DO $rls$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename  = 'meditation_phase_translations'
      AND policyname = 'meditation_phase_translations_public_read'
  ) THEN
    CREATE POLICY meditation_phase_translations_public_read
      ON public.meditation_phase_translations
      FOR SELECT TO anon, authenticated
      USING (
        EXISTS (
          SELECT 1
          FROM public.meditation_session_phases ph
          JOIN public.meditation_practices pr ON pr.id = ph.practice_id
          WHERE ph.id = phase_id AND pr.is_active = true
        )
      );
  END IF;
END;
$rls$;

-- ============================================================
-- 10. Phase reorder RPC (service_role only)
-- ============================================================

CREATE OR REPLACE FUNCTION public.meditation_admin_reorder_phases(
  p_practice_id uuid,
  p_ids         uuid[]
)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE actual_ids uuid[];
BEGIN
  PERFORM 1 FROM public.meditation_practices WHERE id = p_practice_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Practice not found'; END IF;

  PERFORM 1 FROM public.meditation_session_phases WHERE practice_id = p_practice_id FOR UPDATE;

  SELECT coalesce(array_agg(id ORDER BY id), '{}'::uuid[])
  INTO actual_ids
  FROM public.meditation_session_phases WHERE practice_id = p_practice_id;

  IF p_ids IS NULL
    OR cardinality(p_ids) <> cardinality(actual_ids)
    OR (SELECT coalesce(array_agg(DISTINCT x ORDER BY x), '{}'::uuid[]) FROM unnest(p_ids) AS x)
       <> actual_ids
  THEN
    RAISE EXCEPTION 'Phase set has changed since the page loaded. Reload and retry.';
  END IF;

  UPDATE public.meditation_session_phases p
  SET display_order = ordered.n - 1
  FROM unnest(p_ids) WITH ORDINALITY AS ordered(id, n)
  WHERE p.id = ordered.id AND p.practice_id = p_practice_id;
END;
$$;

REVOKE ALL     ON FUNCTION public.meditation_admin_reorder_phases(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE  ON FUNCTION public.meditation_admin_reorder_phases(uuid, uuid[]) TO service_role;

-- ============================================================
-- 11. updated_at triggers on all meditation tables
--
-- Why information_schema.triggers was insufficient
-- ─────────────────────────────────────────────────
-- information_schema.triggers does not expose:
--   • tgenabled — whether the trigger is enabled or disabled.
--     A disabled trigger passes all text checks but never fires.
--   • The actual function OID — action_statement is a text
--     rendering that varies by PostgreSQL version and is parsed
--     with ILIKE, which is fragile.
--
-- This version uses pg_trigger joined to pg_proc to read the
-- exact function name and the tgenabled flag directly from the
-- system catalog. tgenabled values:
--   'O' = enabled (fires in origin and local mode) — correct
--   'D' = disabled
--   'R' = fires in replica mode only
--   'A' = fires always (including replica)
-- Only 'O' and 'A' are accepted as "trigger will fire on a
-- normal UPDATE from the application".
--
-- Trigger function ownership
-- ──────────────────────────
-- This migration creates public.meditation_final_set_updated_at
-- as its own trigger function. The shared function
-- public.set_meditation_updated_at (from migrations 021/038)
-- is never modified. Existing triggers that already call the
-- shared function are accepted as correct and left untouched.
--
-- Function schema verification
-- ────────────────────────────
-- pg_proc.proname is name-only; two functions in different
-- schemas can share the same proname. The check therefore
-- verifies BOTH proname AND pronamespace = 'public'::regnamespace
-- to reject any same-named function living in another schema.
-- Only these two fully-qualified functions are accepted:
--   public.set_meditation_updated_at
--   public.meditation_final_set_updated_at
--
-- Acceptance criteria per table (all must be true to skip):
--   1. updated_at column exists on the table.
--   2. Trigger named trg_<table>_updated_at exists.
--   3. tgenabled IN ('O', 'A')  — trigger is enabled.
--   4. Timing = BEFORE  (tgtype bit 1 set).
--   5. Event  = UPDATE  (tgtype bit 4 set).
--   6. Row-level        (tgtype bit 0 set).
--   7. Function is public.set_meditation_updated_at OR
--      public.meditation_final_set_updated_at.
--
-- If the trigger exists but fails any criterion, the migration
-- aborts with a message listing every failing property so the
-- operator can decide whether to drop the trigger manually.
-- ============================================================

CREATE OR REPLACE FUNCTION public.meditation_final_set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

REVOKE ALL    ON FUNCTION public.meditation_final_set_updated_at() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.meditation_final_set_updated_at() TO service_role;

DO $trg$
DECLARE
  t              text;
  v_has_col      boolean;
  -- pg_trigger columns
  v_tgoid        oid;
  v_tgenabled    text;
  v_tgtype       int2;
  v_tgfuncoid    oid;
  -- derived checks
  v_funcname     text;
  v_funcschema   oid;
  v_is_before    boolean;
  v_is_update    boolean;
  v_is_row       boolean;
  v_func_ok      boolean;
  v_enabled_ok   boolean;
  v_failures     text[];
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'meditation_categories',
    'meditation_stages',
    'meditation_practices',
    'meditation_practice_translations',
    'meditation_audio_assets',
    'user_meditation_preferences',
    'user_meditation_sessions',
    'user_meditation_reflections'
  ]
  LOOP
    -- ── Guard 1: updated_at column must exist ─────────────────
    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name   = t
        AND column_name  = 'updated_at'
    ) INTO v_has_col;

    IF NOT v_has_col THEN
      RAISE NOTICE
        'Step 11: skipping % — no updated_at column', t;
      CONTINUE;
    END IF;

    -- ── Guard 2: look up the named trigger in pg_trigger ──────
    -- pg_trigger.tgtype is a bitmask:
    --   bit 0 (1)  = row-level (vs statement-level)
    --   bit 1 (2)  = BEFORE (vs AFTER)
    --   bit 2 (4)  = INSERT event
    --   bit 3 (8)  = DELETE event
    --   bit 4 (16) = UPDATE event
    --   bit 5 (32) = TRUNCATE event
    SELECT
      tg.oid,
      tg.tgenabled::text,
      tg.tgtype::int2,
      tg.tgfoid
    INTO
      v_tgoid,
      v_tgenabled,
      v_tgtype,
      v_tgfuncoid
    FROM pg_trigger tg
    JOIN pg_class   cl ON cl.oid = tg.tgrelid
    JOIN pg_namespace n ON n.oid = cl.relnamespace
    WHERE n.nspname  = 'public'
      AND cl.relname = t
      AND tg.tgname  = 'trg_' || t || '_updated_at'
      AND NOT tg.tgisinternal;   -- exclude constraint triggers

    IF v_tgoid IS NULL THEN
      -- Trigger does not exist — create it.
      EXECUTE format(
        'CREATE TRIGGER %I '
        'BEFORE UPDATE ON public.%I '
        'FOR EACH ROW EXECUTE FUNCTION public.meditation_final_set_updated_at()',
        'trg_' || t || '_updated_at', t
      );
      CONTINUE;
    END IF;

    -- ── Guard 3: verify all required properties ───────────────
    -- Resolve function name AND schema from pg_proc.
    -- pronamespace must equal 'public'::regnamespace so that a
    -- same-named function in another schema is rejected.
    SELECT p.proname, p.pronamespace
    INTO   v_funcname, v_funcschema
    FROM   pg_proc p
    WHERE  p.oid = v_tgfuncoid;

    v_is_before  := (v_tgtype & 2)  = 2;   -- bit 1
    v_is_update  := (v_tgtype & 16) = 16;  -- bit 4
    v_is_row     := (v_tgtype & 1)  = 1;   -- bit 0
    v_enabled_ok := v_tgenabled IN ('O', 'A');
    v_func_ok    := v_funcschema = 'public'::regnamespace
                    AND v_funcname IN (
                          'set_meditation_updated_at',
                          'meditation_final_set_updated_at'
                        );

    IF v_is_before AND v_is_update AND v_is_row AND v_enabled_ok AND v_func_ok THEN
      -- All criteria satisfied — leave the trigger untouched.
      NULL;
    ELSE
      -- Build a list of every failing property for the error message.
      v_failures := '{}';
      IF NOT v_is_before  THEN v_failures := v_failures || 'timing is not BEFORE'; END IF;
      IF NOT v_is_update  THEN v_failures := v_failures || 'event does not include UPDATE'; END IF;
      IF NOT v_is_row     THEN v_failures := v_failures || 'not row-level (FOR EACH ROW)'; END IF;
      IF NOT v_enabled_ok THEN v_failures := v_failures || ('tgenabled=' || v_tgenabled || ' (not O or A)'); END IF;
      IF NOT v_func_ok    THEN
        v_failures := v_failures || (
          'function is ' ||
          coalesce(
            (SELECT nspname FROM pg_namespace WHERE oid = v_funcschema) || '.' || v_funcname,
            '<unknown>'
          ) ||
          ' (expected public.set_meditation_updated_at or public.meditation_final_set_updated_at)'
        );
      END IF;

      RAISE EXCEPTION
        'Step 11 aborted: trigger trg_%_updated_at on public.% exists but '
        'fails the following checks: %. '
        'Inspect Section 8 of the diagnostic for the full trigger definition. '
        'Drop the trigger manually then re-run the migration.',
        t, t, array_to_string(v_failures, '; ');
    END IF;
  END LOOP;
END;
$trg$;

-- ============================================================
-- 12. Enable RLS on all meditation tables
-- ============================================================

ALTER TABLE public.meditation_categories            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meditation_stages                ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meditation_practices             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meditation_practice_translations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meditation_audio_assets          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meditation_session_phases        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meditation_stage_practices       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meditation_daily_recommendations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_meditation_preferences      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_meditation_sessions         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_meditation_reflections      ENABLE ROW LEVEL SECURITY;

-- ============================================================
-- 13. Public read policies (idempotent: drop + recreate)
-- ============================================================

DROP POLICY IF EXISTS meditation_categories_public_read   ON public.meditation_categories;
CREATE POLICY meditation_categories_public_read
  ON public.meditation_categories FOR SELECT TO anon, authenticated
  USING (is_active = true);

DROP POLICY IF EXISTS meditation_stages_public_read       ON public.meditation_stages;
CREATE POLICY meditation_stages_public_read
  ON public.meditation_stages FOR SELECT TO anon, authenticated
  USING (is_active = true);

DROP POLICY IF EXISTS meditation_practices_public_read    ON public.meditation_practices;
CREATE POLICY meditation_practices_public_read
  ON public.meditation_practices FOR SELECT TO anon, authenticated
  USING (is_active = true);

DROP POLICY IF EXISTS meditation_translations_public_read ON public.meditation_practice_translations;
CREATE POLICY meditation_translations_public_read
  ON public.meditation_practice_translations FOR SELECT TO anon, authenticated
  USING (EXISTS (
    SELECT 1 FROM public.meditation_practices p
    WHERE p.id = practice_id AND p.is_active = true
  ));

DROP POLICY IF EXISTS meditation_audio_public_read        ON public.meditation_audio_assets;
CREATE POLICY meditation_audio_public_read
  ON public.meditation_audio_assets FOR SELECT TO anon, authenticated
  USING (
    is_active = true
    AND EXISTS (
      SELECT 1 FROM public.meditation_practices p
      WHERE p.id = practice_id AND p.is_active = true
    )
  );

DROP POLICY IF EXISTS meditation_phases_public_read       ON public.meditation_session_phases;
CREATE POLICY meditation_phases_public_read
  ON public.meditation_session_phases FOR SELECT TO anon, authenticated
  USING (EXISTS (
    SELECT 1 FROM public.meditation_practices p
    WHERE p.id = practice_id AND p.is_active = true
  ));

DROP POLICY IF EXISTS meditation_stage_practices_public_read ON public.meditation_stage_practices;
CREATE POLICY meditation_stage_practices_public_read
  ON public.meditation_stage_practices FOR SELECT TO anon, authenticated
  USING (EXISTS (
    SELECT 1 FROM public.meditation_stages s
    WHERE s.id = stage_id AND s.is_active = true
  ));

DROP POLICY IF EXISTS meditation_recommendations_public_read ON public.meditation_daily_recommendations;
CREATE POLICY meditation_recommendations_public_read
  ON public.meditation_daily_recommendations FOR SELECT TO anon, authenticated
  USING (
    is_active = true
    AND EXISTS (
      SELECT 1 FROM public.meditation_practices p
      WHERE p.id = practice_id AND p.is_active = true
    )
  );

-- Block direct client writes to user private tables.
-- These three policies are owned by this migration and are
-- idempotent (DROP IF EXISTS + CREATE). No other RLS policies
-- on these tables are touched.
DROP POLICY IF EXISTS meditation_preferences_no_client_access ON public.user_meditation_preferences;
CREATE POLICY meditation_preferences_no_client_access
  ON public.user_meditation_preferences FOR ALL TO anon, authenticated
  USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS meditation_sessions_no_client_access    ON public.user_meditation_sessions;
CREATE POLICY meditation_sessions_no_client_access
  ON public.user_meditation_sessions FOR ALL TO anon, authenticated
  USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS meditation_reflections_no_client_access ON public.user_meditation_reflections;
CREATE POLICY meditation_reflections_no_client_access
  ON public.user_meditation_reflections FOR ALL TO anon, authenticated
  USING (false) WITH CHECK (false);

-- ============================================================
-- 14. Grants
-- ============================================================

GRANT SELECT ON
  public.meditation_categories,
  public.meditation_stages,
  public.meditation_practices,
  public.meditation_practice_translations,
  public.meditation_audio_assets,
  public.meditation_session_phases,
  public.meditation_stage_practices,
  public.meditation_daily_recommendations,
  public.meditation_phase_translations
TO anon, authenticated;

GRANT ALL ON
  public.meditation_categories,
  public.meditation_stages,
  public.meditation_practices,
  public.meditation_practice_translations,
  public.meditation_audio_assets,
  public.meditation_session_phases,
  public.meditation_stage_practices,
  public.meditation_daily_recommendations,
  public.meditation_phase_translations,
  public.user_meditation_preferences,
  public.user_meditation_sessions,
  public.user_meditation_reflections
TO service_role;

-- Grant only the migration-owned function.
-- public.set_meditation_updated_at() from 021/038 retains its
-- own grant from those migrations; this migration does not
-- touch it.
GRANT EXECUTE ON FUNCTION public.meditation_final_set_updated_at() TO service_role;

-- ============================================================
-- 15. Reload PostgREST schema cache
-- ============================================================

NOTIFY pgrst, 'reload schema';

COMMIT;
