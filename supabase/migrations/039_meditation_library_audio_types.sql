-- Migration 039: Meditation Library – audio type expansion and thumbnail column
-- Safe for existing production data. All changes are additive.
-- Run the companion diagnostics (039_meditation_library_diagnostics.sql) first.
-- Do not execute this file automatically; review and run manually in Supabase.

BEGIN;
SET LOCAL lock_timeout = '5s';

-- =========================================================
-- 1. EXPAND audio_type CHECK CONSTRAINT
-- The existing constraint in 021 only allows:
--   guided, ambient, background, bell, instruction, other
-- The admin UI and spec require additional types:
--   preview, mantra, pronunciation, breathing_instruction
-- Strategy: drop the old constraint, add the new one.
-- Safe because no existing rows use the new values yet.
-- =========================================================

DO $block$
DECLARE
  constraint_name text;
BEGIN
  -- Find the existing audio_type check constraint by inspecting pg_constraint.
  -- The constraint name may differ between environments; match by expression.
  SELECT conname INTO constraint_name
  FROM pg_constraint
  WHERE conrelid = 'public.meditation_audio_assets'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%audio_type%';

  IF constraint_name IS NOT NULL THEN
    EXECUTE format(
      'ALTER TABLE public.meditation_audio_assets DROP CONSTRAINT %I',
      constraint_name
    );
  END IF;
END;
$block$;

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

COMMENT ON COLUMN public.meditation_audio_assets.audio_type IS
  'Type of audio asset. guided=narration, ambient=background atmosphere, '
  'background=music, bell=start/interval/end bell, instruction=spoken guidance, '
  'preview=short sample, mantra=chanting audio, pronunciation=pronunciation guide, '
  'breathing_instruction=breathing cue audio, other=uncategorized.';


-- =========================================================
-- 2. ADD thumbnail_url COLUMN TO meditation_practices
-- Separate from cover_image_url (full cover) and
-- player_background_url (player backdrop).
-- Nullable; existing rows are unaffected.
-- =========================================================

ALTER TABLE public.meditation_practices
  ADD COLUMN IF NOT EXISTS thumbnail_url TEXT;

COMMENT ON COLUMN public.meditation_practices.thumbnail_url IS
  'Small thumbnail image URL (R2). Distinct from cover_image_url (full cover) '
  'and player_background_url (player backdrop). Used in catalogue list views.';


-- =========================================================
-- 3. ADD chants TABLE IF NOT EXISTS
-- The meditation-admin Edge Function references public.chants,
-- public.chant_translations, and public.chant_media.
-- If these tables already exist in production, this block is a no-op.
-- If they do not exist, this creates minimal stubs so the Edge Function
-- can query them without errors. Populate with real data separately.
-- =========================================================

CREATE TABLE IF NOT EXISTS public.chants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  original_text TEXT,
  transliteration TEXT,
  default_repetition_target INTEGER NOT NULL DEFAULT 108,
  available_targets INTEGER[] NOT NULL DEFAULT ARRAY[27, 54, 108],
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'published', 'inactive', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE public.chants IS
  'Canonical mantra/chant text records. Referenced by meditation_practices.chant_id. '
  'Translations and media are in chant_translations and chant_media respectively.';

CREATE TABLE IF NOT EXISTS public.chant_translations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  chant_id UUID NOT NULL REFERENCES public.chants(id) ON DELETE CASCADE,
  language_code TEXT NOT NULL
    CHECK (language_code IN ('en', 'te', 'hi', 'kn', 'ta', 'ml')),
  meaning TEXT NOT NULL DEFAULT '',
  pronunciation_guide TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'published', 'inactive', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (chant_id, language_code)
);

COMMENT ON TABLE public.chant_translations IS
  'Language-specific meaning and pronunciation guide for each chant.';

CREATE TABLE IF NOT EXISTS public.chant_media (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  chant_id UUID NOT NULL REFERENCES public.chants(id) ON DELETE CASCADE,
  media_type TEXT NOT NULL
    CHECK (media_type IN ('audio', 'pronunciation', 'video', 'image', 'other')),
  title TEXT NOT NULL DEFAULT '',
  storage_key TEXT NOT NULL,
  public_url TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'published', 'inactive', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE public.chant_media IS
  'Audio, pronunciation and other media assets for chants. '
  'Stored in Cloudflare R2; public_url is the verified R2 URL.';


-- =========================================================
-- 4. INDEXES FOR NEW TABLES
-- =========================================================

CREATE INDEX IF NOT EXISTS idx_chant_translations_chant
  ON public.chant_translations(chant_id);

CREATE INDEX IF NOT EXISTS idx_chant_media_chant
  ON public.chant_media(chant_id);

CREATE INDEX IF NOT EXISTS idx_meditation_practices_thumbnail
  ON public.meditation_practices(thumbnail_url)
  WHERE thumbnail_url IS NOT NULL;


-- =========================================================
-- 5. RLS FOR NEW TABLES
-- =========================================================

ALTER TABLE public.chants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chant_translations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chant_media ENABLE ROW LEVEL SECURITY;

-- Public read for published chants (customer app)
DO $block$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'chants'
      AND policyname = 'chants_public_read'
  ) THEN
    CREATE POLICY chants_public_read ON public.chants
      FOR SELECT TO anon, authenticated
      USING (status = 'published');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'chant_translations'
      AND policyname = 'chant_translations_public_read'
  ) THEN
    CREATE POLICY chant_translations_public_read ON public.chant_translations
      FOR SELECT TO anon, authenticated
      USING (
        status = 'published'
        AND EXISTS (
          SELECT 1 FROM public.chants c
          WHERE c.id = chant_id AND c.status = 'published'
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'chant_media'
      AND policyname = 'chant_media_public_read'
  ) THEN
    CREATE POLICY chant_media_public_read ON public.chant_media
      FOR SELECT TO anon, authenticated
      USING (
        status = 'published'
        AND EXISTS (
          SELECT 1 FROM public.chants c
          WHERE c.id = chant_id AND c.status = 'published'
        )
      );
  END IF;
END;
$block$;


-- =========================================================
-- 6. GRANTS FOR NEW TABLES
-- =========================================================

GRANT SELECT ON public.chants, public.chant_translations, public.chant_media
  TO anon, authenticated;

GRANT ALL ON public.chants, public.chant_translations, public.chant_media
  TO service_role;

-- thumbnail_url is on meditation_practices which already has grants from 021.
-- No additional grants needed for the new column.


-- =========================================================
-- 7. ADD thumbnail_url TO meditation-admin FIELD LIST
-- The Edge Function field list in meditationAdminContent.ts
-- must also include thumbnail_url. That is a code change, not SQL.
-- This comment documents the required code update.
-- See: supabase/functions/_shared/meditationAdminContent.ts
--   practices.fields array must include 'thumbnail_url'.
-- =========================================================


-- =========================================================
-- 8. RELOAD POSTGREST SCHEMA CACHE
-- =========================================================

NOTIFY pgrst, 'reload schema';

COMMIT;

-- =========================================================
-- ROLLBACK GUIDANCE (do not run as part of this migration)
-- =========================================================
-- 1. Restore the original audio_type constraint:
--    ALTER TABLE public.meditation_audio_assets
--      DROP CONSTRAINT meditation_audio_assets_audio_type_check;
--    ALTER TABLE public.meditation_audio_assets
--      ADD CONSTRAINT meditation_audio_assets_audio_type_check
--      CHECK (audio_type IN ('guided','ambient','background','bell','instruction','other'));
--    Only safe if no rows use the new audio types.
--
-- 2. Remove thumbnail_url (only if no rows have been populated):
--    ALTER TABLE public.meditation_practices DROP COLUMN IF EXISTS thumbnail_url;
--
-- 3. Drop chant tables only if they were created by this migration
--    and contain no data:
--    DROP TABLE IF EXISTS public.chant_media;
--    DROP TABLE IF EXISTS public.chant_translations;
--    DROP TABLE IF EXISTS public.chants;
--    Never drop if these tables pre-existed or contain production data.
