-- Export meditation_tracks before rollback. Refuse to discard authored settings.
BEGIN;
DO $$ BEGIN
 IF EXISTS (
   SELECT 1
   FROM information_schema.columns
   WHERE table_schema = 'public'
     AND table_name = 'meditation_tracks'
     AND column_name = 'meditation_mode'
 ) THEN
   IF EXISTS (SELECT 1 FROM public.meditation_tracks WHERE meditation_mode <> 'audio_based'
     OR guidance_title <> '' OR guidance_script <> '' OR timer_enabled OR completion_bell_enabled
     OR completion_bell_id IS NOT NULL OR suggested_duration_minutes <> 10
     OR timer_options_minutes <> ARRAY[5,10,15,20,30] OR default_timer_minutes <> 10) THEN
     RAISE EXCEPTION 'Rollback refused: export and preserve authored meditation settings first.';
   END IF;
 END IF;
END $$;
DROP TRIGGER IF EXISTS meditation_tracks_validate_completion_bell ON public.meditation_tracks;
DROP FUNCTION IF EXISTS public.validate_meditation_completion_bell();
DROP TRIGGER IF EXISTS meditation_tracks_validate_settings ON public.meditation_tracks;
DROP FUNCTION IF EXISTS public.validate_meditation_track_settings();
DROP TRIGGER IF EXISTS meditation_bells_clear_track_references_on_status ON public.meditation_bell_sounds;
DROP TRIGGER IF EXISTS meditation_bells_clear_track_references_on_delete ON public.meditation_bell_sounds;
DROP TRIGGER IF EXISTS meditation_bells_clear_track_references ON public.meditation_bell_sounds;
DROP FUNCTION IF EXISTS public.clear_meditation_track_completion_bells();
ALTER TABLE public.meditation_tracks
 DROP COLUMN IF EXISTS meditation_mode, DROP COLUMN IF EXISTS guidance_title, DROP COLUMN IF EXISTS guidance_script,
 DROP COLUMN IF EXISTS suggested_duration_minutes, DROP COLUMN IF EXISTS timer_enabled, DROP COLUMN IF EXISTS timer_options_minutes,
 DROP COLUMN IF EXISTS default_timer_minutes, DROP COLUMN IF EXISTS completion_bell_enabled, DROP COLUMN IF EXISTS completion_bell_id;
-- audio_url was already nullable in the supplied schema.
NOTIFY pgrst, 'reload schema';
COMMIT;
