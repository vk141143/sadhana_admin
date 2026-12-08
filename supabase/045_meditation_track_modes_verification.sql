-- Read-only verification. Run after migration 043.
-- 1. Meditation track columns
SELECT column_name, data_type, udt_name, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema='public' AND table_name='meditation_tracks'
  AND column_name IN (
    'meditation_mode','guidance_title','guidance_script',
    'suggested_duration_minutes','timer_enabled','timer_options_minutes',
    'default_timer_minutes','completion_bell_enabled','completion_bell_id','audio_url'
  )
ORDER BY ordinal_position;

-- 2. Constraints
SELECT conname, convalidated, pg_get_constraintdef(oid)
FROM pg_constraint
WHERE conrelid='public.meditation_tracks'::regclass
  AND conname LIKE 'meditation_tracks_%'
ORDER BY conname;

-- 2b. Required foreign-key behavior
SELECT conname, convalidated, pg_get_constraintdef(oid)
FROM pg_constraint
WHERE conrelid='public.meditation_tracks'::regclass
  AND conname='meditation_tracks_completion_bell_id_fkey';

-- 3. Trigger definitions
SELECT tgname, pg_get_triggerdef(oid)
FROM pg_trigger
WHERE tgrelid IN (
  'public.meditation_tracks'::regclass,
  'public.meditation_bell_sounds'::regclass
) AND NOT tgisinternal
ORDER BY tgname;

-- 4. Existing RLS and policies
SELECT relname, relrowsecurity
FROM pg_class
WHERE oid IN (
  'public.meditation_tracks'::regclass,
  'public.meditation_albums'::regclass,
  'public.meditation_bell_sounds'::regclass
)
ORDER BY relname;

SELECT schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
FROM pg_policies
WHERE schemaname='public'
  AND tablename IN ('meditation_tracks','meditation_albums','meditation_bell_sounds')
ORDER BY tablename, policyname;

-- 5. Published Audio-Based tracks missing audio
SELECT id, title
FROM public.meditation_tracks
WHERE status='published'
  AND meditation_mode='audio_based'
  AND nullif(btrim(audio_url), '') IS NULL;

-- 6. Published Audio-Less tracks missing meaningful guidance
SELECT id, title
FROM public.meditation_tracks
WHERE status='published'
  AND meditation_mode='audio_less'
  AND (
    btrim(guidance_title)=''
    OR regexp_replace(guidance_script, '[#*_[:space:]>-]', '', 'g')=''
  );

-- 7. Invalid timer options or default duration
SELECT id, title, timer_options_minutes, default_timer_minutes
FROM public.meditation_tracks
WHERE
  cardinality(timer_options_minutes)=0
  OR array_position(timer_options_minutes, NULL) IS NOT NULL
  OR EXISTS (
    SELECT 1
    FROM unnest(timer_options_minutes) AS option_minutes
    WHERE option_minutes IS NULL
       OR NOT (option_minutes = ANY (ARRAY[5,10,15,20,30]))
  )
  OR cardinality(timer_options_minutes)
     <> (SELECT count(DISTINCT option_minutes)
         FROM unnest(timer_options_minutes) AS option_minutes)
  OR NOT (default_timer_minutes = ANY(timer_options_minutes));

-- 8. Duplicate timer option values
SELECT id, title, timer_options_minutes
FROM public.meditation_tracks
WHERE cardinality(timer_options_minutes)
      <> (SELECT count(DISTINCT option_minutes)
          FROM unnest(timer_options_minutes) AS option_minutes);

-- 9. Enabled bells that are missing, unpublished, or have no audio
SELECT track.id, track.title
FROM public.meditation_tracks AS track
LEFT JOIN public.meditation_bell_sounds AS bell
  ON bell.id=track.completion_bell_id
WHERE track.completion_bell_enabled
  AND (
    track.completion_bell_id IS NULL
    OR bell.id IS NULL
    OR bell.status <> 'published'
    OR nullif(btrim(bell.audio_url), '') IS NULL
  );

-- 9b. Orphan completion bell references
SELECT track.id, track.title, track.completion_bell_id
FROM public.meditation_tracks AS track
LEFT JOIN public.meditation_bell_sounds AS bell
  ON bell.id=track.completion_bell_id
WHERE track.completion_bell_id IS NOT NULL
  AND bell.id IS NULL;

-- 10. Historical Audio-Based preservation
SELECT count(*) AS published_audio_based_tracks,
       count(*) FILTER (
         WHERE nullif(btrim(audio_url), '') IS NOT NULL
       ) AS with_audio_url
FROM public.meditation_tracks
WHERE status='published' AND meditation_mode='audio_based';

-- 10b. Audio-Less tracks do not require duration or audio
SELECT id, title, audio_url, duration_seconds
FROM public.meditation_tracks
WHERE status='published'
  AND meditation_mode='audio_less'
  AND btrim(guidance_title)<>''
  AND regexp_replace(guidance_script, '[#*_[:space:]>-]', '', 'g')<>'';

-- 10c. Required newly-created columns and types
SELECT column_name, data_type, udt_name, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema='public'
  AND table_name='meditation_tracks'
  AND column_name IN (
    'meditation_mode','guidance_title','guidance_script',
    'suggested_duration_minutes','timer_enabled','timer_options_minutes',
    'default_timer_minutes','completion_bell_enabled','completion_bell_id'
  )
ORDER BY ordinal_position;

-- 11. Optional validation after invalid-row queries above are empty
-- ALTER TABLE public.meditation_tracks
--   VALIDATE CONSTRAINT meditation_tracks_timer_check;
-- ALTER TABLE public.meditation_tracks
--   VALIDATE CONSTRAINT meditation_tracks_completion_bell_check;
-- ALTER TABLE public.meditation_tracks
--   VALIDATE CONSTRAINT meditation_tracks_publication_check;
