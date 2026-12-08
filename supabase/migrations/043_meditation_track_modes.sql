-- Dedicated Meditation Library: Audio-Based and Audio-Less track modes.
-- Run only after migration 042. This migration preserves existing records and RLS policies.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- 1. Add every new column before any of the columns are referenced below.
ALTER TABLE public.meditation_tracks
  ADD COLUMN IF NOT EXISTS meditation_mode text,
  ADD COLUMN IF NOT EXISTS guidance_title text,
  ADD COLUMN IF NOT EXISTS guidance_script text,
  ADD COLUMN IF NOT EXISTS suggested_duration_minutes integer,
  ADD COLUMN IF NOT EXISTS timer_enabled boolean,
  ADD COLUMN IF NOT EXISTS timer_options_minutes integer[],
  ADD COLUMN IF NOT EXISTS default_timer_minutes integer,
  ADD COLUMN IF NOT EXISTS completion_bell_enabled boolean,
  ADD COLUMN IF NOT EXISTS completion_bell_id uuid;

-- 2. Fail safely if a column exists with an incompatible type.
DO $$
DECLARE
  incompatible text;
BEGIN
  SELECT column_name INTO incompatible
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'meditation_tracks'
    AND (
      (column_name IN ('meditation_mode','guidance_title','guidance_script') AND data_type <> 'text')
      OR (column_name IN ('suggested_duration_minutes','default_timer_minutes') AND data_type <> 'integer')
      OR (column_name IN ('timer_enabled','completion_bell_enabled') AND data_type <> 'boolean')
      OR (column_name = 'timer_options_minutes' AND udt_name <> '_int4')
      OR (column_name = 'completion_bell_id' AND data_type <> 'uuid')
    )
  LIMIT 1;

  IF incompatible IS NOT NULL THEN
    RAISE EXCEPTION 'Unexpected data type for public.meditation_tracks.%', incompatible;
  END IF;
END $$;

-- 3. Normalize existing/partial rows while preserving existing audio URLs.
UPDATE public.meditation_tracks
SET meditation_mode = 'audio_based'
WHERE meditation_mode IS NULL;

UPDATE public.meditation_tracks
SET guidance_title = ''
WHERE guidance_title IS NULL;

UPDATE public.meditation_tracks
SET guidance_script = ''
WHERE guidance_script IS NULL;

UPDATE public.meditation_tracks
SET suggested_duration_minutes = 10
WHERE suggested_duration_minutes IS NULL;

UPDATE public.meditation_tracks
SET timer_enabled = false
WHERE timer_enabled IS NULL;

UPDATE public.meditation_tracks
SET timer_options_minutes = ARRAY[5,10,15,20,30]
WHERE timer_options_minutes IS NULL;

UPDATE public.meditation_tracks
SET default_timer_minutes = 10
WHERE default_timer_minutes IS NULL;

UPDATE public.meditation_tracks
SET completion_bell_enabled = false
WHERE completion_bell_enabled IS NULL;

-- Normalize partial/previous timer settings before constraints are recreated.
-- Invalid or duplicate arrays are reset to the canonical enabled set.
-- Existing valid arrays and defaults are left unchanged.
UPDATE public.meditation_tracks
SET timer_options_minutes = ARRAY[5,10,15,20,30]
WHERE timer_options_minutes IS NULL
   OR cardinality(timer_options_minutes) = 0
   OR array_position(timer_options_minutes, NULL) IS NOT NULL
   OR NOT (timer_options_minutes <@ ARRAY[5,10,15,20,30])
   OR cardinality(timer_options_minutes) <>
      (
        SELECT count(DISTINCT option_value)
        FROM unnest(timer_options_minutes) AS option_value
      );

UPDATE public.meditation_tracks
SET default_timer_minutes = 10
WHERE NOT (default_timer_minutes = ANY (timer_options_minutes));

-- Clear references to deleted, draft, archived, or audio-less bells before
-- recreating the foreign key. This makes reruns and partial states safe.
UPDATE public.meditation_tracks AS track
SET completion_bell_id = NULL,
    completion_bell_enabled = false
WHERE track.completion_bell_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM public.meditation_bell_sounds AS bell
    WHERE bell.id = track.completion_bell_id
      AND bell.status = 'published'
      AND nullif(btrim(bell.audio_url), '') IS NOT NULL
  );

-- 4. Audio URLs and duration remain nullable. Existing audio-based URLs are not changed.
ALTER TABLE public.meditation_tracks
  ALTER COLUMN meditation_mode SET DEFAULT 'audio_based',
  ALTER COLUMN meditation_mode SET NOT NULL,
  ALTER COLUMN guidance_title SET DEFAULT '',
  ALTER COLUMN guidance_title SET NOT NULL,
  ALTER COLUMN guidance_script SET DEFAULT '',
  ALTER COLUMN guidance_script SET NOT NULL,
  ALTER COLUMN suggested_duration_minutes SET DEFAULT 10,
  ALTER COLUMN suggested_duration_minutes SET NOT NULL,
  ALTER COLUMN timer_enabled SET DEFAULT false,
  ALTER COLUMN timer_enabled SET NOT NULL,
  ALTER COLUMN timer_options_minutes SET DEFAULT ARRAY[5,10,15,20,30],
  ALTER COLUMN timer_options_minutes SET NOT NULL,
  ALTER COLUMN default_timer_minutes SET DEFAULT 10,
  ALTER COLUMN default_timer_minutes SET NOT NULL,
  ALTER COLUMN completion_bell_enabled SET DEFAULT false,
  ALTER COLUMN completion_bell_enabled SET NOT NULL,
  ALTER COLUMN audio_url DROP NOT NULL;

-- 5. Constraints.
ALTER TABLE public.meditation_tracks
  DROP CONSTRAINT IF EXISTS meditation_tracks_completion_bell_id_fkey;
ALTER TABLE public.meditation_tracks
  ADD CONSTRAINT meditation_tracks_completion_bell_id_fkey
  FOREIGN KEY (completion_bell_id)
  REFERENCES public.meditation_bell_sounds(id)
  ON DELETE SET NULL;

ALTER TABLE public.meditation_tracks
  DROP CONSTRAINT IF EXISTS meditation_tracks_mode_check;
ALTER TABLE public.meditation_tracks
  ADD CONSTRAINT meditation_tracks_mode_check
  CHECK (meditation_mode IN ('audio_based','audio_less'));

ALTER TABLE public.meditation_tracks
  DROP CONSTRAINT IF EXISTS meditation_tracks_suggested_duration_check;
ALTER TABLE public.meditation_tracks
  ADD CONSTRAINT meditation_tracks_suggested_duration_check
  CHECK (suggested_duration_minutes > 0);

ALTER TABLE public.meditation_tracks
  DROP CONSTRAINT IF EXISTS meditation_tracks_timer_check;
ALTER TABLE public.meditation_tracks
  ADD CONSTRAINT meditation_tracks_timer_check CHECK (
    cardinality(timer_options_minutes) > 0
    AND array_position(timer_options_minutes, NULL) IS NULL
    AND timer_options_minutes <@ ARRAY[5,10,15,20,30]
    AND default_timer_minutes = ANY (timer_options_minutes)
  ) NOT VALID;

ALTER TABLE public.meditation_tracks
  DROP CONSTRAINT IF EXISTS meditation_tracks_completion_bell_check;
ALTER TABLE public.meditation_tracks
  ADD CONSTRAINT meditation_tracks_completion_bell_check
  CHECK (NOT completion_bell_enabled OR completion_bell_id IS NOT NULL)
  NOT VALID;

ALTER TABLE public.meditation_tracks
  DROP CONSTRAINT IF EXISTS meditation_tracks_publication_check;
ALTER TABLE public.meditation_tracks
  ADD CONSTRAINT meditation_tracks_publication_check CHECK (
    status <> 'published'
    OR (
      meditation_mode = 'audio_based'
      AND nullif(btrim(audio_url), '') IS NOT NULL
    )
    OR (
      meditation_mode = 'audio_less'
      AND btrim(guidance_title) <> ''
      AND regexp_replace(guidance_script, '[#*_[:space:]>-]', '', 'g') <> ''
    )
  ) NOT VALID;

CREATE INDEX IF NOT EXISTS meditation_tracks_completion_bell_idx
  ON public.meditation_tracks(completion_bell_id)
  WHERE completion_bell_id IS NOT NULL;

-- 6. Trigger validation for duplicate timer options and enabled bell references.
CREATE OR REPLACE FUNCTION public.validate_meditation_track_settings()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  option_value integer;
  seen integer[];
BEGIN
  IF NEW.timer_options_minutes IS NULL
     OR cardinality(NEW.timer_options_minutes) = 0 THEN
    RAISE EXCEPTION 'At least one timer duration is required.'
      USING ERRCODE = '23514';
  END IF;

  seen := ARRAY[]::integer[];
  FOREACH option_value IN ARRAY NEW.timer_options_minutes
  LOOP
    IF option_value IS NULL
       OR NOT (option_value = ANY (ARRAY[5,10,15,20,30])) THEN
      RAISE EXCEPTION 'Timer durations must be selected from 5, 10, 15, 20, or 30 minutes.'
        USING ERRCODE = '23514';
    END IF;

    IF option_value = ANY (seen) THEN
      RAISE EXCEPTION 'Timer durations cannot contain duplicates.'
        USING ERRCODE = '23514';
    END IF;
    seen := array_append(seen, option_value);
  END LOOP;

  IF NOT (NEW.default_timer_minutes = ANY (NEW.timer_options_minutes)) THEN
    RAISE EXCEPTION 'The default timer duration must be one of the enabled durations.'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.completion_bell_enabled THEN
    IF NEW.completion_bell_id IS NULL THEN
      RAISE EXCEPTION 'Enable a completion bell only with a selected bell.'
        USING ERRCODE = '23514';
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM public.meditation_bell_sounds AS bell
      WHERE bell.id = NEW.completion_bell_id
        AND bell.status = 'published'
        AND nullif(btrim(bell.audio_url), '') IS NOT NULL
    ) THEN
      RAISE EXCEPTION 'Select an available published completion bell.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS meditation_tracks_validate_settings
  ON public.meditation_tracks;
CREATE TRIGGER meditation_tracks_validate_settings
  BEFORE INSERT OR UPDATE ON public.meditation_tracks
  FOR EACH ROW
  EXECUTE FUNCTION public.validate_meditation_track_settings();

-- 7. When a bell is deleted or becomes unavailable, clear and disable track references.
CREATE OR REPLACE FUNCTION public.clear_meditation_track_completion_bells()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'DELETE'
     OR (
       TG_OP = 'UPDATE'
       AND (
         NEW.status IS DISTINCT FROM 'published'
         OR nullif(btrim(NEW.audio_url), '') IS NULL
       )
     ) THEN
    UPDATE public.meditation_tracks
    SET completion_bell_id = NULL,
        completion_bell_enabled = false
    WHERE completion_bell_id = OLD.id;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.clear_meditation_track_completion_bells() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.clear_meditation_track_completion_bells()
  TO authenticated, service_role;

DROP TRIGGER IF EXISTS meditation_bells_clear_track_references_on_status
  ON public.meditation_bell_sounds;
CREATE TRIGGER meditation_bells_clear_track_references_on_status
  AFTER UPDATE OF status, audio_url ON public.meditation_bell_sounds
  FOR EACH ROW
  EXECUTE FUNCTION public.clear_meditation_track_completion_bells();

DROP TRIGGER IF EXISTS meditation_bells_clear_track_references_on_delete
  ON public.meditation_bell_sounds;
CREATE TRIGGER meditation_bells_clear_track_references_on_delete
  BEFORE DELETE ON public.meditation_bell_sounds
  FOR EACH ROW
  EXECUTE FUNCTION public.clear_meditation_track_completion_bells();

NOTIFY pgrst, 'reload schema';
COMMIT;
