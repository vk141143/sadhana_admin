-- MANUAL REVIEW / EXECUTION ONLY. Run the companion diagnostics first.
-- Extends existing content tables; never alters XP or customer session tables.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.meditation_practices
  ADD COLUMN IF NOT EXISTS status text,
  ADD COLUMN IF NOT EXISTS short_description text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS player_background_url text,
  ADD COLUMN IF NOT EXISTS experience_config jsonb,
  ADD COLUMN IF NOT EXISTS chant_id uuid,
  ADD COLUMN IF NOT EXISTS start_bell_asset_id uuid,
  ADD COLUMN IF NOT EXISTS interval_bell_asset_id uuid,
  ADD COLUMN IF NOT EXISTS end_bell_asset_id uuid,
  ADD COLUMN IF NOT EXISTS preview_audio_asset_id uuid,
  ADD COLUMN IF NOT EXISTS breathing_audio_asset_id uuid;

COMMENT ON COLUMN public.meditation_practices.status IS
  'Null preserves legacy is_active semantics; new admin records are draft. Published iff is_active=true for explicit statuses.';
COMMENT ON COLUMN public.meditation_practices.experience_config IS
  'Version 1 experience flags, timer limits, breathing timings, bell enable flags and completion intent. Does not award XP; customer backend must explicitly support these settings.';
COMMENT ON COLUMN public.meditation_practices.chant_id IS
  'References canonical chant text, translations, repetition targets and chant_media; no duplicate mantra content.';
COMMENT ON COLUMN public.meditation_practices.player_background_url IS 'Verified R2 player artwork; cover_image_url also serves as thumbnail.';
COMMENT ON COLUMN public.meditation_practices.short_description IS 'Short catalogue summary; description retains detailed content.';

ALTER TABLE public.meditation_session_phases
  ADD COLUMN IF NOT EXISTS ambient_audio_asset_id uuid,
  ADD COLUMN IF NOT EXISTS language_code text;
COMMENT ON COLUMN public.meditation_session_phases.ambient_audio_asset_id IS 'Optional ambient/background audio belonging to the same practice.';
COMMENT ON COLUMN public.meditation_session_phases.language_code IS 'Language of the base phase script; null for language-neutral content.';

-- Add relationships by column identity, not by assumed existing names.
DO $block$
DECLARE entry record; source_att smallint; target_att smallint;
BEGIN
  FOR entry IN SELECT * FROM (VALUES
    ('meditation_practices','chant_id','chants'),
    ('meditation_practices','start_bell_asset_id','meditation_audio_assets'),
    ('meditation_practices','interval_bell_asset_id','meditation_audio_assets'),
    ('meditation_practices','end_bell_asset_id','meditation_audio_assets'),
    ('meditation_practices','preview_audio_asset_id','meditation_audio_assets'),
    ('meditation_practices','breathing_audio_asset_id','meditation_audio_assets'),
    ('meditation_session_phases','ambient_audio_asset_id','meditation_audio_assets')
  ) AS v(tbl,col,target)
  LOOP
    SELECT attnum INTO source_att FROM pg_attribute WHERE attrelid = ('public.'||entry.tbl)::regclass AND attname = entry.col AND NOT attisdropped;
    SELECT attnum INTO target_att FROM pg_attribute WHERE attrelid = ('public.'||entry.target)::regclass AND attname = 'id' AND NOT attisdropped;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE contype='f'
      AND conrelid=('public.'||entry.tbl)::regclass AND confrelid=('public.'||entry.target)::regclass
      AND conkey=ARRAY[source_att] AND confkey=ARRAY[target_att]) THEN
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES public.%I(id) ON DELETE NO ACTION',
        entry.tbl, entry.tbl||'_'||entry.col||'_fkey',entry.col,entry.target);
    END IF;
  END LOOP;
END;
$block$;

DO $block$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.meditation_practices'::regclass AND conname='meditation_publication_state_check') THEN
    ALTER TABLE public.meditation_practices ADD CONSTRAINT meditation_publication_state_check CHECK (
      status IS NULL OR (status IN ('draft','published','inactive','archived') AND is_active=(status='published'))
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.meditation_practices'::regclass AND conname='meditation_experience_object_check') THEN
    ALTER TABLE public.meditation_practices ADD CONSTRAINT meditation_experience_object_check
      CHECK (experience_config IS NULL OR jsonb_typeof(experience_config)='object');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.meditation_session_phases'::regclass AND conname='meditation_phase_language_check') THEN
    ALTER TABLE public.meditation_session_phases ADD CONSTRAINT meditation_phase_language_check
      CHECK (language_code IS NULL OR language_code IN ('en','te','hi','kn','ta','ml'));
  END IF;
END;
$block$;

-- Only new table: localized scripts for existing relational phases.
CREATE TABLE IF NOT EXISTS public.meditation_phase_translations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phase_id uuid NOT NULL REFERENCES public.meditation_session_phases(id) ON DELETE CASCADE,
  language_code text NOT NULL CHECK (language_code IN ('en','te','hi','kn','ta','ml')),
  phase_name text NOT NULL DEFAULT '',
  instructions text NOT NULL DEFAULT '',
  UNIQUE (phase_id, language_code)
);
COMMENT ON TABLE public.meditation_phase_translations IS 'Language-specific names/scripts for existing meditation phases. Audio remains in meditation_audio_assets.';
ALTER TABLE public.meditation_phase_translations ENABLE ROW LEVEL SECURITY;
DO $block$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='meditation_phase_translations' AND policyname='meditation_phase_translations_public_read') THEN
    CREATE POLICY meditation_phase_translations_public_read ON public.meditation_phase_translations
      FOR SELECT TO anon, authenticated USING (EXISTS (
        SELECT 1 FROM public.meditation_session_phases phase
        JOIN public.meditation_practices practice ON practice.id=phase.practice_id
        WHERE phase.id=phase_id AND practice.is_active
      ));
  END IF;
END;
$block$;
GRANT SELECT ON public.meditation_phase_translations TO anon, authenticated;
GRANT ALL ON public.meditation_phase_translations TO service_role;

-- Existing upserts need these keys. Skip equivalent valid unique indexes.
-- Any duplicates abort this transaction; no automatic cleanup.
DO $block$
DECLARE entry record; wanted smallint[];
BEGIN
  FOR entry IN SELECT * FROM (VALUES
    ('meditation_practice_translations','practice_id','language_code'),
    ('meditation_stage_practices','stage_id','practice_id'),
    ('meditation_daily_recommendations','practice_id','recommendation_date')
  ) AS v(tbl,first_col,second_col)
  LOOP
    SELECT array_agg(attnum ORDER BY attnum) INTO wanted FROM pg_attribute
      WHERE attrelid=('public.'||entry.tbl)::regclass AND attname IN(entry.first_col,entry.second_col) AND NOT attisdropped;
    IF NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid=('public.'||entry.tbl)::regclass
      AND i.indisunique AND i.indisvalid AND i.indimmediate AND i.indpred IS NULL AND i.indexprs IS NULL
      AND i.indnkeyatts=2 AND (SELECT array_agg(k ORDER BY k) FROM unnest(i.indkey::smallint[]) WITH ORDINALITY AS x(k,n) WHERE n<=i.indnkeyatts)=wanted) THEN
      EXECUTE format('CREATE UNIQUE INDEX %I ON public.%I (%I,%I)', 'meditation_038_'||entry.tbl||'_upsert',entry.tbl,entry.first_col,entry.second_col);
    END IF;
  END LOOP;
END;
$block$;

-- Phase lists filter by practice and order by these fields.
CREATE INDEX IF NOT EXISTS meditation_phases_practice_order_038
  ON public.meditation_session_phases(practice_id,display_order,created_at,id);

-- Atomic reordering; only the existing authorized Edge Function may call it.
CREATE OR REPLACE FUNCTION public.meditation_admin_reorder_phases(p_practice_id uuid, p_ids uuid[])
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $function$
DECLARE actual_ids uuid[];
BEGIN
  PERFORM 1 FROM public.meditation_practices WHERE id=p_practice_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Practice not found'; END IF;
  PERFORM 1 FROM public.meditation_session_phases WHERE practice_id=p_practice_id FOR UPDATE;
  SELECT coalesce(array_agg(id ORDER BY id),'{}'::uuid[]) INTO actual_ids
    FROM public.meditation_session_phases WHERE practice_id=p_practice_id;
  IF p_ids IS NULL OR cardinality(p_ids)<>cardinality(actual_ids)
    OR (SELECT coalesce(array_agg(DISTINCT x ORDER BY x),'{}'::uuid[]) FROM unnest(p_ids) AS x)<>actual_ids THEN
    RAISE EXCEPTION 'Phase set changed; reload before reordering';
  END IF;
  UPDATE public.meditation_session_phases p SET display_order=ordered.n-1
    FROM unnest(p_ids) WITH ORDINALITY AS ordered(id,n)
    WHERE p.id=ordered.id AND p.practice_id=p_practice_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.meditation_admin_reorder_phases(uuid,uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.meditation_admin_reorder_phases(uuid,uuid[]) TO service_role;

COMMIT;
-- Rollback: roll back application deployment first. Prefer retaining nullable
-- additions and saved content. Do not drop columns/table after authors use them.
-- If unused, individually remove only objects proven created by this migration
-- after backing up definitions/data. Never remove pre-existing unique indexes.
-- No automatic destructive rollback is included.
