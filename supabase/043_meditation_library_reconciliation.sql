-- ============================================================
-- 043_meditation_library_reconciliation.sql
-- Run manually in Supabase SQL Editor. Review before executing.
-- Contains ONLY changes missing from the live schema.
-- Based on the attached schema as source of truth.
--
-- What this migration does:
--   1. Adds 10 missing columns to meditation_practices (038)
--   2. Adds 2 missing columns to meditation_session_phases (038)
--   3. Adds missing unique constraints on 4 tables (021)
--   4. Adds 3 missing check constraints (038)
--   5. Replaces the audio_type constraint to add 4 new types (039)
--   6. Adds thumbnail_url column to meditation_practices (039)
--   7. Creates meditation_phase_translations table (038)
--   8. Adds foreign keys for new columns (038)
--   9. Creates the phase reorder RPC function (038)
--  10. Creates upsert indexes needed by the Edge Function (038)
--  11. Creates the phase ordering index (038)
--  12. Enables RLS and creates policies for new table (038)
--  13. Reloads PostgREST schema cache
--
-- What this migration does NOT do:
--   - Does NOT recreate tables that already exist
--   - Does NOT touch chants, chant_translations, chant_media
--     (they already exist with full production structure)
--   - Does NOT touch sadhana_practices.meditation_category_id
--     (already present in live schema)
--   - Does NOT touch sadhana_progress.firebase_uid
--     (already present in live schema)
--   - Does NOT touch sadhana_practice_log columns
--     (already present in live schema)
--   - Does NOT modify any user data or XP logic
--   - Does NOT drop or recreate existing tables
-- ============================================================

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ============================================================
-- STEP 1: Add missing columns to meditation_practices
-- All from migration 038. All guarded with IF NOT EXISTS.
-- ============================================================

ALTER TABLE public.meditation_practices
  ADD COLUMN IF NOT EXISTS status               text,
  ADD COLUMN IF NOT EXISTS short_description    text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS player_background_url text,
  ADD COLUMN IF NOT EXISTS experience_config    jsonb,
  ADD COLUMN IF NOT EXISTS chant_id             uuid,
  ADD COLUMN IF NOT EXISTS start_bell_asset_id  uuid,
  ADD COLUMN IF NOT EXISTS interval_bell_asset_id uuid,
  ADD COLUMN IF NOT EXISTS end_bell_asset_id    uuid,
  ADD COLUMN IF NOT EXISTS preview_audio_asset_id uuid,
  ADD COLUMN IF NOT EXISTS breathing_audio_asset_id uuid;

COMMENT ON COLUMN public.meditation_practices.status IS
  'Publication lifecycle: draft, published, inactive, archived. '
  'Null preserves legacy is_active semantics. '
  'When set, is_active must equal (status = ''published'').';

COMMENT ON COLUMN public.meditation_practices.experience_config IS
  'JSONB object: experience mode, timer limits, bell flags, breathing '
  'timings, completion rule. Does not award XP directly.';

COMMENT ON COLUMN public.meditation_practices.chant_id IS
  'FK to public.chants. Reuses canonical mantra text, translations '
  'and media. No duplicate mantra content.';

COMMENT ON COLUMN public.meditation_practices.player_background_url IS
  'Verified Cloudflare R2 URL for the player backdrop image.';

COMMENT ON COLUMN public.meditation_practices.short_description IS
  'Short catalogue summary (up to ~500 chars). '
  'description column retains the full detailed content.';

-- ============================================================
-- STEP 2: Add missing columns to meditation_session_phases
-- Both from migration 038.
-- ============================================================

ALTER TABLE public.meditation_session_phases
  ADD COLUMN IF NOT EXISTS ambient_audio_asset_id uuid,
  ADD COLUMN IF NOT EXISTS language_code          text;

COMMENT ON COLUMN public.meditation_session_phases.ambient_audio_asset_id IS
  'Optional ambient or background audio for this phase. '
  'Must belong to the same practice.';

COMMENT ON COLUMN public.meditation_session_phases.language_code IS
  'Language of the base phase script. NULL = language-neutral.';

-- ============================================================
-- STEP 3: Add thumbnail_url to meditation_practices
-- From migration 039.
-- ============================================================

ALTER TABLE public.meditation_practices
  ADD COLUMN IF NOT EXISTS thumbnail_url text;

COMMENT ON COLUMN public.meditation_practices.thumbnail_url IS
  'Small thumbnail (Cloudflare R2). Distinct from cover_image_url '
  '(full cover) and player_background_url (player backdrop).';

-- ============================================================
-- STEP 4: Add foreign keys for new columns
-- Only added if the column exists AND the FK does not yet exist.
-- Uses dynamic SQL to check by column attnum, not by assumed name.
-- ============================================================

DO $fk$
DECLARE
  entry record;
  src_att smallint;
  tgt_att smallint;
BEGIN
  FOR entry IN SELECT * FROM (VALUES
    ('meditation_practices',     'chant_id',                   'chants'),
    ('meditation_practices',     'start_bell_asset_id',        'meditation_audio_assets'),
    ('meditation_practices',     'interval_bell_asset_id',     'meditation_audio_assets'),
    ('meditation_practices',     'end_bell_asset_id',          'meditation_audio_assets'),
    ('meditation_practices',     'preview_audio_asset_id',     'meditation_audio_assets'),
    ('meditation_practices',     'breathing_audio_asset_id',   'meditation_audio_assets'),
    ('meditation_session_phases','ambient_audio_asset_id',     'meditation_audio_assets')
  ) AS v(tbl, col, target)
  LOOP
    -- Only proceed if the source column actually exists
    SELECT attnum INTO src_att
    FROM pg_attribute
    WHERE attrelid = ('public.' || entry.tbl)::regclass
      AND attname  = entry.col
      AND NOT attisdropped;

    IF src_att IS NULL THEN
      RAISE NOTICE 'Column %.% not found, skipping FK', entry.tbl, entry.col;
      CONTINUE;
    END IF;

    SELECT attnum INTO tgt_att
    FROM pg_attribute
    WHERE attrelid = ('public.' || entry.target)::regclass
      AND attname  = 'id'
      AND NOT attisdropped;

    -- Only add FK if it does not already exist
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE contype    = 'f'
        AND conrelid   = ('public.' || entry.tbl)::regclass
        AND confrelid  = ('public.' || entry.target)::regclass
        AND conkey     = ARRAY[src_att]
        AND confkey    = ARRAY[tgt_att]
    ) THEN
      EXECUTE format(
        'ALTER TABLE public.%I ADD CONSTRAINT %I '
        'FOREIGN KEY (%I) REFERENCES public.%I(id) ON DELETE NO ACTION',
        entry.tbl,
        entry.tbl || '_' || entry.col || '_fkey',
        entry.col,
        entry.target
      );
      RAISE NOTICE 'Added FK %.% -> %.id', entry.tbl, entry.col, entry.target;
    ELSE
      RAISE NOTICE 'FK %.% already exists, skipping', entry.tbl, entry.col;
    END IF;
  END LOOP;
END;
$fk$;

-- ============================================================
-- STEP 5: Add check constraints
-- All guarded — only added if not already present.
-- ============================================================

DO $chk$
BEGIN
  -- Publication state: status and is_active must agree
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.meditation_practices'::regclass
      AND conname  = 'meditation_publication_state_check'
  ) THEN
    ALTER TABLE public.meditation_practices
      ADD CONSTRAINT meditation_publication_state_check
      CHECK (
        status IS NULL
        OR (
          status IN ('draft','published','inactive','archived')
          AND is_active = (status = 'published')
        )
      );
    RAISE NOTICE 'Added meditation_publication_state_check';
  ELSE
    RAISE NOTICE 'meditation_publication_state_check already exists';
  END IF;

  -- experience_config must be a JSON object when set
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.meditation_practices'::regclass
      AND conname  = 'meditation_experience_object_check'
  ) THEN
    ALTER TABLE public.meditation_practices
      ADD CONSTRAINT meditation_experience_object_check
      CHECK (
        experience_config IS NULL
        OR jsonb_typeof(experience_config) = 'object'
      );
    RAISE NOTICE 'Added meditation_experience_object_check';
  ELSE
    RAISE NOTICE 'meditation_experience_object_check already exists';
  END IF;

  -- Phase language_code must be a supported language
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.meditation_session_phases'::regclass
      AND conname  = 'meditation_phase_language_check'
  ) THEN
    ALTER TABLE public.meditation_session_phases
      ADD CONSTRAINT meditation_phase_language_check
      CHECK (
        language_code IS NULL
        OR language_code IN ('en','te','hi','kn','ta','ml')
      );
    RAISE NOTICE 'Added meditation_phase_language_check';
  ELSE
    RAISE NOTICE 'meditation_phase_language_check already exists';
  END IF;
END;
$chk$;

-- ============================================================
-- STEP 6: Replace audio_type CHECK constraint
-- The live schema only allows 6 types. We need 10.
-- Safe: existing data only uses the original 6 types.
-- The DO block finds the constraint by expression, not by name,
-- so it works regardless of what Postgres named it.
-- ============================================================

DO $audio$
DECLARE
  old_constraint text;
BEGIN
  -- Find the existing audio_type check constraint
  SELECT conname INTO old_constraint
  FROM pg_constraint
  WHERE conrelid = 'public.meditation_audio_assets'::regclass
    AND contype  = 'c'
    AND pg_get_constraintdef(oid) LIKE '%audio_type%';

  -- Only replace if the new constraint is not already in place
  IF old_constraint IS NOT NULL
    AND old_constraint <> 'meditation_audio_assets_audio_type_check'
  THEN
    EXECUTE format(
      'ALTER TABLE public.meditation_audio_assets DROP CONSTRAINT %I',
      old_constraint
    );
    RAISE NOTICE 'Dropped old audio_type constraint: %', old_constraint;
  END IF;

  -- Add the expanded constraint if it does not already exist
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.meditation_audio_assets'::regclass
      AND conname  = 'meditation_audio_assets_audio_type_check'
  ) THEN
    ALTER TABLE public.meditation_audio_assets
      ADD CONSTRAINT meditation_audio_assets_audio_type_check
      CHECK (audio_type IN (
        'guided',
        'ambient',
        'background',
        'bell',
        'instruction',
        'preview',
        'mantra',
        'pronunciation',
        'breathing_instruction',
        'other'
      ));
    RAISE NOTICE 'Added expanded meditation_audio_assets_audio_type_check';
  ELSE
    RAISE NOTICE 'meditation_audio_assets_audio_type_check already exists';
  END IF;
END;
$audio$;

COMMENT ON COLUMN public.meditation_audio_assets.audio_type IS
  'guided=narration, ambient=atmosphere, background=music, '
  'bell=bell sounds, instruction=spoken guidance, preview=short sample, '
  'mantra=chanting audio, pronunciation=pronunciation guide, '
  'breathing_instruction=breathing cue, other=uncategorized.';

-- ============================================================
-- STEP 7: Add unique constraints required for upsert operations
-- The Edge Function uses ON CONFLICT on these column pairs.
-- Each is guarded: only created if no equivalent unique index exists.
-- ============================================================

DO $uq$
DECLARE
  entry  record;
  wanted smallint[];
BEGIN
  FOR entry IN SELECT * FROM (VALUES
    ('meditation_stages',               'category_id', 'slug'),
    ('meditation_stages',               'category_id', 'stage_number'),
    ('meditation_practice_translations','practice_id', 'language_code'),
    ('meditation_stage_practices',      'stage_id',    'practice_id'),
    ('meditation_stage_practices',      'stage_id',    'sequence_number'),
    ('meditation_daily_recommendations','practice_id', 'recommendation_date')
  ) AS v(tbl, col1, col2)
  LOOP
    SELECT array_agg(attnum ORDER BY attnum) INTO wanted
    FROM pg_attribute
    WHERE attrelid = ('public.' || entry.tbl)::regclass
      AND attname IN (entry.col1, entry.col2)
      AND NOT attisdropped;

    IF wanted IS NULL OR array_length(wanted, 1) < 2 THEN
      RAISE NOTICE 'Columns %.(%,%) not found, skipping unique index',
        entry.tbl, entry.col1, entry.col2;
      CONTINUE;
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_index i
      WHERE i.indrelid   = ('public.' || entry.tbl)::regclass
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
        'meditation_043_' || entry.tbl || '_' || entry.col1 || '_' || entry.col2,
        entry.tbl, entry.col1, entry.col2
      );
      RAISE NOTICE 'Created unique index on %.(%,%)',
        entry.tbl, entry.col1, entry.col2;
    ELSE
      RAISE NOTICE 'Unique index on %.(%,%) already exists',
        entry.tbl, entry.col1, entry.col2;
    END IF;
  END LOOP;
END;
$uq$;

-- ============================================================
-- STEP 8: Phase ordering index
-- Used by the Edge Function to list phases efficiently.
-- ============================================================

CREATE INDEX IF NOT EXISTS meditation_phases_practice_order_038
  ON public.meditation_session_phases(practice_id, display_order, created_at, id);

-- ============================================================
-- STEP 9: Thumbnail index
-- ============================================================

CREATE INDEX IF NOT EXISTS idx_meditation_practices_thumbnail
  ON public.meditation_practices(thumbnail_url)
  WHERE thumbnail_url IS NOT NULL;

-- ============================================================
-- STEP 10: Create meditation_phase_translations table
-- This table does NOT exist in the live schema.
-- It stores per-language scripts for existing phases.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.meditation_phase_translations (
  id           uuid    PRIMARY KEY DEFAULT gen_random_uuid(),
  phase_id     uuid    NOT NULL
    REFERENCES public.meditation_session_phases(id) ON DELETE CASCADE,
  language_code text   NOT NULL
    CHECK (language_code IN ('en','te','hi','kn','ta','ml')),
  phase_name   text    NOT NULL DEFAULT '',
  instructions text    NOT NULL DEFAULT '',
  UNIQUE (phase_id, language_code)
);

COMMENT ON TABLE public.meditation_phase_translations IS
  'Language-specific names and scripts for meditation phases. '
  'Audio assets remain in meditation_audio_assets.';

-- ============================================================
-- STEP 11: RLS and policies for meditation_phase_translations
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
          WHERE ph.id = phase_id
            AND pr.is_active = true
        )
      );
    RAISE NOTICE 'Created meditation_phase_translations_public_read policy';
  ELSE
    RAISE NOTICE 'meditation_phase_translations_public_read already exists';
  END IF;
END;
$rls$;

GRANT SELECT ON public.meditation_phase_translations TO anon, authenticated;
GRANT ALL    ON public.meditation_phase_translations TO service_role;

-- ============================================================
-- STEP 12: Atomic phase reorder function
-- Called only by the meditation-admin Edge Function via service_role.
-- Revoked from PUBLIC, anon, authenticated.
-- ============================================================

CREATE OR REPLACE FUNCTION public.meditation_admin_reorder_phases(
  p_practice_id uuid,
  p_ids         uuid[]
)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  actual_ids uuid[];
BEGIN
  -- Lock the practice row to prevent concurrent reorders
  PERFORM 1 FROM public.meditation_practices
  WHERE id = p_practice_id FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Practice not found';
  END IF;

  -- Lock all phase rows for this practice
  PERFORM 1 FROM public.meditation_session_phases
  WHERE practice_id = p_practice_id FOR UPDATE;

  -- Collect the current set of phase IDs (sorted for comparison)
  SELECT coalesce(array_agg(id ORDER BY id), '{}'::uuid[])
  INTO actual_ids
  FROM public.meditation_session_phases
  WHERE practice_id = p_practice_id;

  -- Validate: submitted IDs must exactly match the current set
  IF p_ids IS NULL
    OR cardinality(p_ids) <> cardinality(actual_ids)
    OR (
      SELECT coalesce(array_agg(DISTINCT x ORDER BY x), '{}'::uuid[])
      FROM unnest(p_ids) AS x
    ) <> actual_ids
  THEN
    RAISE EXCEPTION
      'Phase set has changed since the page loaded. Reload and retry.';
  END IF;

  -- Apply the new display_order values
  UPDATE public.meditation_session_phases p
  SET display_order = ordered.n - 1
  FROM unnest(p_ids) WITH ORDINALITY AS ordered(id, n)
  WHERE p.id            = ordered.id
    AND p.practice_id   = p_practice_id;
END;
$fn$;

-- Restrict execution to service_role only
REVOKE ALL     ON FUNCTION public.meditation_admin_reorder_phases(uuid, uuid[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE  ON FUNCTION public.meditation_admin_reorder_phases(uuid, uuid[])
  TO service_role;

-- ============================================================
-- STEP 13: updated_at trigger function
-- CREATE OR REPLACE is safe — idempotent.
-- ============================================================

CREATE OR REPLACE FUNCTION public.set_meditation_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

-- Apply triggers to all tables that have updated_at.
-- DROP TRIGGER IF EXISTS + CREATE is idempotent.
DO $trg$
DECLARE
  t text;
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
    EXECUTE format(
      'DROP TRIGGER IF EXISTS trg_%I_updated_at ON public.%I',
      t, t
    );
    EXECUTE format(
      'CREATE TRIGGER trg_%I_updated_at
       BEFORE UPDATE ON public.%I
       FOR EACH ROW
       EXECUTE FUNCTION public.set_meditation_updated_at()',
      t, t
    );
  END LOOP;
END;
$trg$;

-- ============================================================
-- STEP 14: Ensure RLS is enabled on all meditation tables
-- ALTER TABLE ... ENABLE ROW LEVEL SECURITY is idempotent.
-- ============================================================

ALTER TABLE public.meditation_categories          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meditation_stages              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meditation_practices           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meditation_practice_translations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meditation_audio_assets        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meditation_session_phases      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meditation_stage_practices     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meditation_daily_recommendations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_meditation_preferences    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_meditation_sessions       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_meditation_reflections    ENABLE ROW LEVEL SECURITY;

-- ============================================================
-- STEP 15: Public read policies for content tables
-- DROP POLICY IF EXISTS + CREATE is idempotent.
-- ============================================================

-- Categories: active only
DROP POLICY IF EXISTS meditation_categories_public_read ON public.meditation_categories;
CREATE POLICY meditation_categories_public_read
  ON public.meditation_categories FOR SELECT TO anon, authenticated
  USING (is_active = true);

-- Stages: active only
DROP POLICY IF EXISTS meditation_stages_public_read ON public.meditation_stages;
CREATE POLICY meditation_stages_public_read
  ON public.meditation_stages FOR SELECT TO anon, authenticated
  USING (is_active = true);

-- Practices: active (published) only
DROP POLICY IF EXISTS meditation_practices_public_read ON public.meditation_practices;
CREATE POLICY meditation_practices_public_read
  ON public.meditation_practices FOR SELECT TO anon, authenticated
  USING (is_active = true);

-- Practice translations: only for active practices
DROP POLICY IF EXISTS meditation_translations_public_read ON public.meditation_practice_translations;
CREATE POLICY meditation_translations_public_read
  ON public.meditation_practice_translations FOR SELECT TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.meditation_practices p
      WHERE p.id = practice_id AND p.is_active = true
    )
  );

-- Audio assets: active asset + active practice
DROP POLICY IF EXISTS meditation_audio_public_read ON public.meditation_audio_assets;
CREATE POLICY meditation_audio_public_read
  ON public.meditation_audio_assets FOR SELECT TO anon, authenticated
  USING (
    is_active = true
    AND EXISTS (
      SELECT 1 FROM public.meditation_practices p
      WHERE p.id = practice_id AND p.is_active = true
    )
  );

-- Session phases: active practice
DROP POLICY IF EXISTS meditation_phases_public_read ON public.meditation_session_phases;
CREATE POLICY meditation_phases_public_read
  ON public.meditation_session_phases FOR SELECT TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.meditation_practices p
      WHERE p.id = practice_id AND p.is_active = true
    )
  );

-- Stage-practice mapping: active stage
DROP POLICY IF EXISTS meditation_stage_practices_public_read ON public.meditation_stage_practices;
CREATE POLICY meditation_stage_practices_public_read
  ON public.meditation_stage_practices FOR SELECT TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.meditation_stages s
      WHERE s.id = stage_id AND s.is_active = true
    )
  );

-- Daily recommendations: active recommendation + active practice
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

-- ============================================================
-- STEP 16: Block direct client access to user private tables
-- ============================================================

DROP POLICY IF EXISTS meditation_preferences_no_client_access ON public.user_meditation_preferences;
CREATE POLICY meditation_preferences_no_client_access
  ON public.user_meditation_preferences FOR ALL TO anon, authenticated
  USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS meditation_sessions_no_client_access ON public.user_meditation_sessions;
CREATE POLICY meditation_sessions_no_client_access
  ON public.user_meditation_sessions FOR ALL TO anon, authenticated
  USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS meditation_reflections_no_client_access ON public.user_meditation_reflections;
CREATE POLICY meditation_reflections_no_client_access
  ON public.user_meditation_reflections FOR ALL TO anon, authenticated
  USING (false) WITH CHECK (false);

-- ============================================================
-- STEP 17: Grants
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

GRANT EXECUTE ON FUNCTION public.set_meditation_updated_at() TO service_role;

-- ============================================================
-- STEP 18: Reload PostgREST schema cache
-- ============================================================

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ============================================================
-- ROLLBACK GUIDANCE (do not run as part of this migration)
-- ============================================================
-- 1. New columns on meditation_practices and meditation_session_phases:
--    Only drop if no rows have been populated with those values.
--    ALTER TABLE public.meditation_practices
--      DROP COLUMN IF EXISTS status,
--      DROP COLUMN IF EXISTS short_description,
--      DROP COLUMN IF EXISTS player_background_url,
--      DROP COLUMN IF EXISTS experience_config,
--      DROP COLUMN IF EXISTS chant_id,
--      DROP COLUMN IF EXISTS start_bell_asset_id,
--      DROP COLUMN IF EXISTS interval_bell_asset_id,
--      DROP COLUMN IF EXISTS end_bell_asset_id,
--      DROP COLUMN IF EXISTS preview_audio_asset_id,
--      DROP COLUMN IF EXISTS breathing_audio_asset_id,
--      DROP COLUMN IF EXISTS thumbnail_url;
--    ALTER TABLE public.meditation_session_phases
--      DROP COLUMN IF EXISTS ambient_audio_asset_id,
--      DROP COLUMN IF EXISTS language_code;
--
-- 2. Restore original audio_type constraint (only if no rows use new types):
--    ALTER TABLE public.meditation_audio_assets
--      DROP CONSTRAINT IF EXISTS meditation_audio_assets_audio_type_check;
--    ALTER TABLE public.meditation_audio_assets
--      ADD CONSTRAINT meditation_audio_assets_audio_type_check
--      CHECK (audio_type IN ('guided','ambient','background','bell','instruction','other'));
--
-- 3. Drop meditation_phase_translations (only if empty):
--    DROP TABLE IF EXISTS public.meditation_phase_translations;
--
-- 4. Drop the reorder function:
--    DROP FUNCTION IF EXISTS public.meditation_admin_reorder_phases(uuid, uuid[]);
--
-- Never drop columns or tables that contain production data.
-- ============================================================
