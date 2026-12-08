-- ============================================================
-- Migration 042: Meditation Library Schema Hardening
--
-- Corrects and hardens the schema produced by migration 041.
-- Safe to run whether 041 has or has not been applied first.
-- Every DDL block is idempotent.
--
-- What this migration does:
--   1. Creates meditation_albums / meditation_tracks if absent.
--   2. Adds any columns missing from a pre-existing bell table.
--   3. Enforces NOT NULL on required columns after a preflight check.
--   4. Normalises the meditation_tracks → meditation_albums FK to
--      ON DELETE RESTRICT, discovering the actual constraint name
--      rather than assuming it.
--   5. Adds all named check constraints idempotently.
--   6. Validates every constraint against existing rows.
--   7. Creates all indexes idempotently.
--   8. Creates / replaces updated_at triggers.
--   9. Installs a BEFORE DELETE trigger on meditation_albums that
--      blocks deletion while tracks still reference the album.
--  10. Enables RLS and installs per-operation policies on all three
--      tables (permissive read + restrictive write).
--  11. Replaces set_default_meditation_bell_sound() with a version
--      that validates the target ID before clearing the old default.
--  12. Grants table-level privileges.
--  13. Reloads the PostgREST schema cache.
--
-- What this migration does NOT do:
--   • Modify public.albums, public.audio_tracks, or any music-library
--     table, trigger, policy, or index.
--   • Modify meditation_practices, meditation_audio_assets,
--     meditation_session_phases, user_meditation_sessions, or any
--     other existing meditation/practice/session table.
--   • Drop, truncate, or rename any existing table.
--   • Delete or alter any existing row.
-- ============================================================

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ============================================================
-- 1. Create meditation_albums if it does not already exist.
--    Inline constraints are only applied on first creation.
--    Pre-existing tables are hardened in later steps.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.meditation_albums (
  id              uuid        NOT NULL DEFAULT gen_random_uuid(),
  title           text        NOT NULL,
  slug            text        NOT NULL DEFAULT '',
  description     text        NOT NULL DEFAULT '',
  category        text        NOT NULL DEFAULT '',
  cover_image_url text,
  cover_image_key text        NOT NULL DEFAULT '',
  display_order   integer     NOT NULL DEFAULT 0,
  is_featured     boolean     NOT NULL DEFAULT false,
  status          text        NOT NULL DEFAULT 'draft',
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT meditation_albums_pkey PRIMARY KEY (id)
);

-- ============================================================
-- 2. Create meditation_tracks if it does not already exist.
--    album_id is nullable here; NOT NULL is enforced after the
--    preflight check in step 5 confirms no orphaned rows exist.
--    language is nullable here for the same reason.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.meditation_tracks (
  id               uuid        NOT NULL DEFAULT gen_random_uuid(),
  album_id         uuid,
  title            text        NOT NULL,
  description      text        NOT NULL DEFAULT '',
  track_type       text        NOT NULL DEFAULT 'other',
  language         text,
  audio_url        text,
  audio_file_key   text        NOT NULL DEFAULT '',
  thumbnail_url    text,
  thumbnail_key    text,
  duration_seconds integer,
  display_order    integer     NOT NULL DEFAULT 0,
  status           text        NOT NULL DEFAULT 'draft',
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT meditation_tracks_pkey PRIMARY KEY (id)
);

-- ============================================================
-- 3. Create meditation_bell_sounds if it does not already exist.
--    If the table already exists (from migration 041 or earlier),
--    this is a no-op and existing rows are preserved.
--    Missing columns are added in step 4.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.meditation_bell_sounds (
  id               uuid        NOT NULL DEFAULT gen_random_uuid(),
  name             text        NOT NULL,
  description      text        NOT NULL DEFAULT '',
  audio_file_key   text        NOT NULL DEFAULT '',
  audio_url        text,
  duration_seconds integer,
  file_size_bytes  bigint,
  display_order    integer     NOT NULL DEFAULT 0,
  is_default       boolean     NOT NULL DEFAULT false,
  status           text        NOT NULL DEFAULT 'draft',
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT meditation_bell_sounds_pkey PRIMARY KEY (id)
);

-- ============================================================
-- 4. Backfill any columns that may be absent on a pre-existing
--    meditation_bell_sounds table (e.g. created before 041).
--    ADD COLUMN IF NOT EXISTS is a no-op when the column exists.
-- ============================================================

ALTER TABLE public.meditation_bell_sounds
  ADD COLUMN IF NOT EXISTS description      text        NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS audio_file_key   text        NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS audio_url        text,
  ADD COLUMN IF NOT EXISTS duration_seconds integer,
  ADD COLUMN IF NOT EXISTS file_size_bytes  bigint,
  ADD COLUMN IF NOT EXISTS display_order    integer     NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS is_default       boolean     NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS status           text        NOT NULL DEFAULT 'draft',
  ADD COLUMN IF NOT EXISTS created_at       timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at       timestamptz NOT NULL DEFAULT now();

COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ============================================================
-- 5. Preflight data checks.
--    These raise an exception (rolling back the transaction) if
--    existing rows would violate constraints we are about to add.
--    Fix the data first, then re-run the migration.
-- ============================================================

DO $$
BEGIN
  -- Albums: every slug must be non-empty and unique.
  IF EXISTS (
    SELECT 1 FROM public.meditation_albums
    WHERE slug IS NULL OR char_length(trim(slug)) = 0
  ) THEN
    RAISE EXCEPTION
      'Migration 042 preflight failed: one or more meditation_albums rows '
      'have a NULL or empty slug. Populate slugs before applying this migration.';
  END IF;

  IF EXISTS (
    SELECT slug FROM public.meditation_albums
    GROUP BY slug HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION
      'Migration 042 preflight failed: duplicate slugs exist in meditation_albums. '
      'Make every slug unique before applying this migration.';
  END IF;

  -- Albums: category must be non-empty.
  IF EXISTS (
    SELECT 1 FROM public.meditation_albums
    WHERE category IS NULL OR char_length(trim(category)) = 0
  ) THEN
    RAISE EXCEPTION
      'Migration 042 preflight failed: one or more meditation_albums rows '
      'have a NULL or empty category. Populate categories before applying this migration.';
  END IF;

  -- Tracks: album_id must be set and must reference an existing album.
  IF EXISTS (
    SELECT 1 FROM public.meditation_tracks WHERE album_id IS NULL
  ) THEN
    RAISE EXCEPTION
      'Migration 042 preflight failed: one or more meditation_tracks rows '
      'have a NULL album_id. Assign every track to an album before applying this migration.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.meditation_tracks t
    WHERE NOT EXISTS (
      SELECT 1 FROM public.meditation_albums a WHERE a.id = t.album_id
    )
  ) THEN
    RAISE EXCEPTION
      'Migration 042 preflight failed: one or more meditation_tracks rows '
      'reference a non-existent album. Fix orphaned tracks before applying this migration.';
  END IF;

  -- Tracks: language must be set and must be a supported value.
  IF EXISTS (
    SELECT 1 FROM public.meditation_tracks
    WHERE language IS NULL
       OR language NOT IN (
         'English','Telugu','Hindi','Kannada','Tamil','Malayalam','Sanskrit'
       )
  ) THEN
    RAISE EXCEPTION
      'Migration 042 preflight failed: one or more meditation_tracks rows '
      'have a NULL or unsupported language value. '
      'Supported values: English, Telugu, Hindi, Kannada, Tamil, Malayalam, Sanskrit.';
  END IF;

  -- Bell sounds: at most one published bell may be the default.
  IF (
    SELECT count(*) FROM public.meditation_bell_sounds
    WHERE is_default = true AND status = 'published'
  ) > 1 THEN
    RAISE EXCEPTION
      'Migration 042 preflight failed: more than one published bell sound '
      'has is_default = true. Resolve this before applying this migration.';
  END IF;

  -- Bell sounds: no non-published bell may be the default.
  IF EXISTS (
    SELECT 1 FROM public.meditation_bell_sounds
    WHERE is_default = true AND status <> 'published'
  ) THEN
    RAISE EXCEPTION
      'Migration 042 preflight failed: a bell sound has is_default = true '
      'but status <> ''published''. Fix this before applying this migration.';
  END IF;
END;
$$;

-- ============================================================
-- 6. Enforce NOT NULL on columns that must never be null.
--    These are safe after the preflight confirms no violations.
-- ============================================================

ALTER TABLE public.meditation_albums
  ALTER COLUMN title       SET NOT NULL,
  ALTER COLUMN slug        SET NOT NULL,
  ALTER COLUMN category    SET NOT NULL,
  ALTER COLUMN status      SET NOT NULL;

ALTER TABLE public.meditation_tracks
  ALTER COLUMN album_id    SET NOT NULL,
  ALTER COLUMN title       SET NOT NULL,
  ALTER COLUMN track_type  SET NOT NULL,
  ALTER COLUMN language    SET NOT NULL,
  ALTER COLUMN status      SET NOT NULL;

-- ============================================================
-- 7. Normalise the meditation_tracks → meditation_albums FK.
--
--    We must not assume the constraint name. Instead we:
--      a) Find every FK from meditation_tracks to meditation_albums.
--      b) Drop any FK that is not already correct
--         (correct target table AND ON DELETE RESTRICT).
--      c) Add the canonical FK if it is still missing.
--
--    ON DELETE RESTRICT is chosen over CASCADE because deleting an
--    album that still has tracks is a data-integrity error that
--    should be surfaced explicitly, not silently cascade.
--    The application-level guard trigger (step 11) provides a
--    friendlier error message before the FK constraint fires.
-- ============================================================

DO $$
DECLARE
  fk_rec           RECORD;
  src_col_name     text;
  ref_col_name     text;
  correct_fk_exists boolean := false;
BEGIN
  -- Inspect every FK on meditation_tracks that points to meditation_albums.
  -- Restrict to single-column FKs only (cardinality = 1) so that any
  -- composite FK between these tables is never touched.
  -- Verify source column (album_id), referenced column (id), and delete
  -- action using pg_constraint, conkey, confkey, and pg_attribute.
  FOR fk_rec IN
    SELECT c.conname,
           c.confdeltype,
           c.conkey[1]  AS src_attnum,
           c.confkey[1] AS ref_attnum
    FROM   pg_constraint c
    WHERE  c.conrelid          = 'public.meditation_tracks'::regclass
      AND  c.confrelid         = 'public.meditation_albums'::regclass
      AND  c.contype           = 'f'
      AND  cardinality(c.conkey)  = 1   -- single-column FK only
      AND  cardinality(c.confkey) = 1   -- single-column FK only
  LOOP
    -- Resolve column names from attribute numbers.
    SELECT a.attname INTO src_col_name
    FROM   pg_attribute a
    WHERE  a.attrelid = 'public.meditation_tracks'::regclass
      AND  a.attnum   = fk_rec.src_attnum;

    SELECT a.attname INTO ref_col_name
    FROM   pg_attribute a
    WHERE  a.attrelid = 'public.meditation_albums'::regclass
      AND  a.attnum   = fk_rec.ref_attnum;

    IF  fk_rec.confdeltype = 'r'          -- ON DELETE RESTRICT
    AND src_col_name       = 'album_id'   -- correct source column
    AND ref_col_name       = 'id'         -- correct referenced column
    THEN
      correct_fk_exists := true;          -- fully correct FK — keep it
    ELSE
      -- Wrong column, wrong delete action, or unexpected arity — drop.
      EXECUTE format(
        'ALTER TABLE public.meditation_tracks DROP CONSTRAINT %I',
        fk_rec.conname
      );
    END IF;
  END LOOP;

  -- Add the canonical FK only if no fully correct one survived above.
  IF NOT correct_fk_exists THEN
    ALTER TABLE public.meditation_tracks
      ADD CONSTRAINT meditation_tracks_album_id_fkey
      FOREIGN KEY (album_id)
      REFERENCES public.meditation_albums(id)
      ON DELETE RESTRICT
      NOT VALID;
  END IF;
END;
$$;

-- Validate the FK against all existing rows (safe; no rows are changed).
-- Discovers the actual constraint name dynamically and raises an exception
-- if zero OR multiple correct FKs remain (exactly one is required).
DO $$
DECLARE
  fk_name  text;
  fk_count integer;
BEGIN
  SELECT count(*), min(c.conname)
    INTO fk_count, fk_name
  FROM   pg_constraint c
  JOIN   pg_attribute  sa ON sa.attrelid = c.conrelid
                         AND sa.attnum   = c.conkey[1]
  JOIN   pg_attribute  ra ON ra.attrelid = c.confrelid
                         AND ra.attnum   = c.confkey[1]
  WHERE  c.conrelid          = 'public.meditation_tracks'::regclass
    AND  c.confrelid         = 'public.meditation_albums'::regclass
    AND  c.contype           = 'f'
    AND  c.confdeltype       = 'r'
    AND  cardinality(c.conkey)  = 1   -- single-column FK only
    AND  cardinality(c.confkey) = 1   -- single-column FK only
    AND  sa.attname          = 'album_id'
    AND  ra.attname          = 'id';

  IF fk_count = 0 THEN
    RAISE EXCEPTION
      'Migration 042: expected exactly one ON DELETE RESTRICT FK from '
      'meditation_tracks(album_id) to meditation_albums(id) but found none.';
  END IF;

  IF fk_count > 1 THEN
    RAISE EXCEPTION
      'Migration 042: expected exactly one ON DELETE RESTRICT FK from '
      'meditation_tracks(album_id) to meditation_albums(id) but found %.',
      fk_count;
  END IF;

  -- fk_count = 1: validate the discovered constraint by its actual name.
  EXECUTE format(
    'ALTER TABLE public.meditation_tracks VALIDATE CONSTRAINT %I',
    fk_name
  );
END;
$$;

COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ============================================================
-- 8. Add named check constraints idempotently.
--
--    Every constraint is added NOT VALID first (no table scan),
--    then validated in a separate step (shared lock, not exclusive).
--    Constraints that already exist are skipped.
--
--    Constraints covered:
--      meditation_albums:
--        title length (1–300)
--        slug non-empty
--        category non-empty
--        status enum
--      meditation_tracks:
--        title length (1–300)
--        track_type enum
--        language enum
--        duration_seconds >= 0
--        status enum
--      meditation_bell_sounds:
--        name length (1–200)
--        duration_seconds >= 0
--        file_size_bytes >= 0
--        status enum
--        default-must-be-published
-- ============================================================

DO $$
BEGIN

  -- ── meditation_albums ──────────────────────────────────────

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.meditation_albums'::regclass
      AND conname  = 'meditation_albums_title_check'
  ) THEN
    ALTER TABLE public.meditation_albums
      ADD CONSTRAINT meditation_albums_title_check
      CHECK (char_length(trim(title)) BETWEEN 1 AND 300)
      NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.meditation_albums'::regclass
      AND conname  = 'meditation_albums_slug_check'
  ) THEN
    ALTER TABLE public.meditation_albums
      ADD CONSTRAINT meditation_albums_slug_check
      CHECK (char_length(trim(slug)) > 0)
      NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.meditation_albums'::regclass
      AND conname  = 'meditation_albums_category_check'
  ) THEN
    ALTER TABLE public.meditation_albums
      ADD CONSTRAINT meditation_albums_category_check
      CHECK (char_length(trim(category)) > 0)
      NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.meditation_albums'::regclass
      AND conname  = 'meditation_albums_status_check'
  ) THEN
    ALTER TABLE public.meditation_albums
      ADD CONSTRAINT meditation_albums_status_check
      CHECK (status IN ('draft', 'published'))
      NOT VALID;
  END IF;

  -- ── meditation_tracks ──────────────────────────────────────

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.meditation_tracks'::regclass
      AND conname  = 'meditation_tracks_title_check'
  ) THEN
    ALTER TABLE public.meditation_tracks
      ADD CONSTRAINT meditation_tracks_title_check
      CHECK (char_length(trim(title)) BETWEEN 1 AND 300)
      NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.meditation_tracks'::regclass
      AND conname  = 'meditation_tracks_track_type_check'
  ) THEN
    ALTER TABLE public.meditation_tracks
      ADD CONSTRAINT meditation_tracks_track_type_check
      CHECK (track_type IN (
        'guided_meditation','breathing','instrumental_ambient',
        'mantra_meditation','sleep_relaxation','other'
      ))
      NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.meditation_tracks'::regclass
      AND conname  = 'meditation_tracks_language_check'
  ) THEN
    ALTER TABLE public.meditation_tracks
      ADD CONSTRAINT meditation_tracks_language_check
      CHECK (language IN (
        'English','Telugu','Hindi','Kannada','Tamil','Malayalam','Sanskrit'
      ))
      NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.meditation_tracks'::regclass
      AND conname  = 'meditation_tracks_duration_seconds_check'
  ) THEN
    ALTER TABLE public.meditation_tracks
      ADD CONSTRAINT meditation_tracks_duration_seconds_check
      CHECK (duration_seconds IS NULL OR duration_seconds >= 0)
      NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.meditation_tracks'::regclass
      AND conname  = 'meditation_tracks_status_check'
  ) THEN
    ALTER TABLE public.meditation_tracks
      ADD CONSTRAINT meditation_tracks_status_check
      CHECK (status IN ('draft', 'published'))
      NOT VALID;
  END IF;

  -- ── meditation_bell_sounds ─────────────────────────────────

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.meditation_bell_sounds'::regclass
      AND conname  = 'meditation_bell_sounds_name_check'
  ) THEN
    ALTER TABLE public.meditation_bell_sounds
      ADD CONSTRAINT meditation_bell_sounds_name_check
      CHECK (char_length(trim(name)) BETWEEN 1 AND 200)
      NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.meditation_bell_sounds'::regclass
      AND conname  = 'meditation_bell_sounds_duration_seconds_check'
  ) THEN
    ALTER TABLE public.meditation_bell_sounds
      ADD CONSTRAINT meditation_bell_sounds_duration_seconds_check
      CHECK (duration_seconds IS NULL OR duration_seconds >= 0)
      NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.meditation_bell_sounds'::regclass
      AND conname  = 'meditation_bell_sounds_file_size_bytes_check'
  ) THEN
    ALTER TABLE public.meditation_bell_sounds
      ADD CONSTRAINT meditation_bell_sounds_file_size_bytes_check
      CHECK (file_size_bytes IS NULL OR file_size_bytes >= 0)
      NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.meditation_bell_sounds'::regclass
      AND conname  = 'meditation_bell_sounds_status_check'
  ) THEN
    ALTER TABLE public.meditation_bell_sounds
      ADD CONSTRAINT meditation_bell_sounds_status_check
      CHECK (status IN ('draft', 'published', 'archived'))
      NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.meditation_bell_sounds'::regclass
      AND conname  = 'meditation_bell_default_must_be_published'
  ) THEN
    ALTER TABLE public.meditation_bell_sounds
      ADD CONSTRAINT meditation_bell_default_must_be_published
      CHECK (NOT is_default OR status = 'published')
      NOT VALID;
  END IF;

END;
$$;

-- Validate all constraints against existing rows.
ALTER TABLE public.meditation_albums
  VALIDATE CONSTRAINT meditation_albums_title_check,
  VALIDATE CONSTRAINT meditation_albums_slug_check,
  VALIDATE CONSTRAINT meditation_albums_category_check,
  VALIDATE CONSTRAINT meditation_albums_status_check;

ALTER TABLE public.meditation_tracks
  VALIDATE CONSTRAINT meditation_tracks_title_check,
  VALIDATE CONSTRAINT meditation_tracks_track_type_check,
  VALIDATE CONSTRAINT meditation_tracks_language_check,
  VALIDATE CONSTRAINT meditation_tracks_duration_seconds_check,
  VALIDATE CONSTRAINT meditation_tracks_status_check;

ALTER TABLE public.meditation_bell_sounds
  VALIDATE CONSTRAINT meditation_bell_sounds_name_check,
  VALIDATE CONSTRAINT meditation_bell_sounds_duration_seconds_check,
  VALIDATE CONSTRAINT meditation_bell_sounds_file_size_bytes_check,
  VALIDATE CONSTRAINT meditation_bell_sounds_status_check,
  VALIDATE CONSTRAINT meditation_bell_default_must_be_published;

COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ============================================================
-- 9. Indexes — all idempotent via IF NOT EXISTS.
--
--    The slug unique index covers all rows (not a partial index)
--    because the preflight guarantees no empty slugs exist.
--    The partial index from migration 041 (WHERE slug <> '') is
--    superseded by this full unique index; both can coexist safely.
-- ============================================================

CREATE UNIQUE INDEX IF NOT EXISTS uq_meditation_albums_slug
  ON public.meditation_albums (slug);

CREATE INDEX IF NOT EXISTS idx_meditation_albums_status
  ON public.meditation_albums (status);

CREATE INDEX IF NOT EXISTS idx_meditation_albums_display_order
  ON public.meditation_albums (display_order);

CREATE INDEX IF NOT EXISTS idx_meditation_tracks_album_id
  ON public.meditation_tracks (album_id);

CREATE INDEX IF NOT EXISTS idx_meditation_tracks_status
  ON public.meditation_tracks (status);

CREATE INDEX IF NOT EXISTS idx_meditation_tracks_track_type
  ON public.meditation_tracks (track_type);

CREATE INDEX IF NOT EXISTS idx_meditation_tracks_language
  ON public.meditation_tracks (language);

CREATE INDEX IF NOT EXISTS idx_meditation_tracks_display_order
  ON public.meditation_tracks (display_order);

-- Partial unique index: at most one row may have is_default=true
-- AND status='published' at the same time.
CREATE UNIQUE INDEX IF NOT EXISTS uq_bell_sounds_default_published
  ON public.meditation_bell_sounds (is_default)
  WHERE is_default = true AND status = 'published';

CREATE INDEX IF NOT EXISTS idx_bell_sounds_status
  ON public.meditation_bell_sounds (status);

CREATE INDEX IF NOT EXISTS idx_bell_sounds_display_order
  ON public.meditation_bell_sounds (display_order);

-- ============================================================
-- 10. updated_at trigger functions and triggers.
--     Functions use CREATE OR REPLACE (always safe).
--     Triggers are created only if absent (idempotent).
-- ============================================================

CREATE OR REPLACE FUNCTION public.set_meditation_albums_updated_at()
RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_meditation_tracks_updated_at()
RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_bell_sounds_updated_at()
RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.meditation_albums'::regclass
      AND tgname  = 'trg_meditation_albums_updated_at'
      AND NOT tgisinternal
  ) THEN
    CREATE TRIGGER trg_meditation_albums_updated_at
      BEFORE UPDATE ON public.meditation_albums
      FOR EACH ROW EXECUTE FUNCTION public.set_meditation_albums_updated_at();
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.meditation_tracks'::regclass
      AND tgname  = 'trg_meditation_tracks_updated_at'
      AND NOT tgisinternal
  ) THEN
    CREATE TRIGGER trg_meditation_tracks_updated_at
      BEFORE UPDATE ON public.meditation_tracks
      FOR EACH ROW EXECUTE FUNCTION public.set_meditation_tracks_updated_at();
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.meditation_bell_sounds'::regclass
      AND tgname  = 'trg_bell_sounds_updated_at'
      AND NOT tgisinternal
  ) THEN
    CREATE TRIGGER trg_bell_sounds_updated_at
      BEFORE UPDATE ON public.meditation_bell_sounds
      FOR EACH ROW EXECUTE FUNCTION public.set_bell_sounds_updated_at();
  END IF;
END;
$$;

-- ============================================================
-- 11. Album-delete guard trigger.
--
--     Fires BEFORE DELETE on meditation_albums only.
--     Raises a clear error if any meditation_tracks row still
--     references the album being deleted.
--
--     This is separate from the FK constraint (ON DELETE RESTRICT)
--     and fires first, providing a friendlier error message.
--     It does NOT touch public.albums or public.audio_tracks.
-- ============================================================

CREATE OR REPLACE FUNCTION public.prevent_meditation_album_delete_with_tracks()
RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.meditation_tracks WHERE album_id = OLD.id LIMIT 1
  ) THEN
    RAISE EXCEPTION
      'Remove all meditation tracks from this album before deleting it.'
      USING ERRCODE = '23503';
  END IF;
  RETURN OLD;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.meditation_albums'::regclass
      AND tgname  = 'trg_prevent_meditation_album_delete_with_tracks'
      AND NOT tgisinternal
  ) THEN
    CREATE TRIGGER trg_prevent_meditation_album_delete_with_tracks
      BEFORE DELETE ON public.meditation_albums
      FOR EACH ROW EXECUTE FUNCTION
        public.prevent_meditation_album_delete_with_tracks();
  END IF;
END;
$$;

COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ============================================================
-- 12. Row Level Security
--
--     Design principles:
--       • No "anon full access" legacy policy exists on these new
--         tables, so no restrictive layer is needed to override one.
--       • Permissive policies grant access; restrictive policies cap it.
--       • SELECT policies are always separate from write policies so
--         a write-only condition (USING false) never blocks reads.
--       • Every write operation (INSERT / UPDATE / DELETE) has its own
--         dedicated restrictive policy.
--       • Admins (is_content_admin()) can read all rows including drafts.
--       • Public users (anon + non-admin authenticated) can only read
--         published rows.
--       • Only admins can write.
-- ============================================================

ALTER TABLE public.meditation_albums       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meditation_tracks       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meditation_bell_sounds  ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN

  -- ── meditation_albums: permissive read policies ────────────

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='meditation_albums' AND policyname='meditation_albums_public_read') THEN
    CREATE POLICY meditation_albums_public_read
      ON public.meditation_albums FOR SELECT TO anon, authenticated
      USING (status = 'published');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='meditation_albums' AND policyname='meditation_albums_admin_read') THEN
    CREATE POLICY meditation_albums_admin_read
      ON public.meditation_albums FOR SELECT TO authenticated
      USING (public.is_content_admin());
  END IF;

  -- ── meditation_albums: permissive admin write ──────────────

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='meditation_albums' AND policyname='meditation_albums_admin_write') THEN
    CREATE POLICY meditation_albums_admin_write
      ON public.meditation_albums FOR ALL TO authenticated
      USING (public.is_content_admin())
      WITH CHECK (public.is_content_admin());
  END IF;

  -- ── meditation_albums: restrictive SELECT ──────────────────

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='meditation_albums' AND policyname='meditation_albums_anon_select_restrict') THEN
    CREATE POLICY meditation_albums_anon_select_restrict
      ON public.meditation_albums AS RESTRICTIVE FOR SELECT TO anon
      USING (status = 'published');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='meditation_albums' AND policyname='meditation_albums_auth_select_restrict') THEN
    CREATE POLICY meditation_albums_auth_select_restrict
      ON public.meditation_albums AS RESTRICTIVE FOR SELECT TO authenticated
      USING (status = 'published' OR public.is_content_admin());
  END IF;

  -- ── meditation_albums: restrictive write (anon) ────────────

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='meditation_albums' AND policyname='meditation_albums_anon_insert_restrict') THEN
    CREATE POLICY meditation_albums_anon_insert_restrict
      ON public.meditation_albums AS RESTRICTIVE FOR INSERT TO anon
      WITH CHECK (false);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='meditation_albums' AND policyname='meditation_albums_anon_update_restrict') THEN
    CREATE POLICY meditation_albums_anon_update_restrict
      ON public.meditation_albums AS RESTRICTIVE FOR UPDATE TO anon
      USING (false) WITH CHECK (false);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='meditation_albums' AND policyname='meditation_albums_anon_delete_restrict') THEN
    CREATE POLICY meditation_albums_anon_delete_restrict
      ON public.meditation_albums AS RESTRICTIVE FOR DELETE TO anon
      USING (false);
  END IF;

  -- ── meditation_albums: restrictive write (authenticated) ───

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='meditation_albums' AND policyname='meditation_albums_auth_insert_restrict') THEN
    CREATE POLICY meditation_albums_auth_insert_restrict
      ON public.meditation_albums AS RESTRICTIVE FOR INSERT TO authenticated
      WITH CHECK (public.is_content_admin());
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='meditation_albums' AND policyname='meditation_albums_auth_update_restrict') THEN
    CREATE POLICY meditation_albums_auth_update_restrict
      ON public.meditation_albums AS RESTRICTIVE FOR UPDATE TO authenticated
      USING (public.is_content_admin()) WITH CHECK (public.is_content_admin());
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='meditation_albums' AND policyname='meditation_albums_auth_delete_restrict') THEN
    CREATE POLICY meditation_albums_auth_delete_restrict
      ON public.meditation_albums AS RESTRICTIVE FOR DELETE TO authenticated
      USING (public.is_content_admin());
  END IF;

  -- ── meditation_tracks: permissive read ────────────────────

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='meditation_tracks' AND policyname='meditation_tracks_public_read') THEN
    CREATE POLICY meditation_tracks_public_read
      ON public.meditation_tracks FOR SELECT TO anon, authenticated
      USING (status = 'published');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='meditation_tracks' AND policyname='meditation_tracks_admin_read') THEN
    CREATE POLICY meditation_tracks_admin_read
      ON public.meditation_tracks FOR SELECT TO authenticated
      USING (public.is_content_admin());
  END IF;

  -- ── meditation_tracks: permissive admin write ─────────────

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='meditation_tracks' AND policyname='meditation_tracks_admin_write') THEN
    CREATE POLICY meditation_tracks_admin_write
      ON public.meditation_tracks FOR ALL TO authenticated
      USING (public.is_content_admin())
      WITH CHECK (public.is_content_admin());
  END IF;

  -- ── meditation_tracks: restrictive SELECT ─────────────────

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='meditation_tracks' AND policyname='meditation_tracks_anon_select_restrict') THEN
    CREATE POLICY meditation_tracks_anon_select_restrict
      ON public.meditation_tracks AS RESTRICTIVE FOR SELECT TO anon
      USING (status = 'published');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='meditation_tracks' AND policyname='meditation_tracks_auth_select_restrict') THEN
    CREATE POLICY meditation_tracks_auth_select_restrict
      ON public.meditation_tracks AS RESTRICTIVE FOR SELECT TO authenticated
      USING (status = 'published' OR public.is_content_admin());
  END IF;

  -- ── meditation_tracks: restrictive write (anon) ───────────

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='meditation_tracks' AND policyname='meditation_tracks_anon_insert_restrict') THEN
    CREATE POLICY meditation_tracks_anon_insert_restrict
      ON public.meditation_tracks AS RESTRICTIVE FOR INSERT TO anon
      WITH CHECK (false);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='meditation_tracks' AND policyname='meditation_tracks_anon_update_restrict') THEN
    CREATE POLICY meditation_tracks_anon_update_restrict
      ON public.meditation_tracks AS RESTRICTIVE FOR UPDATE TO anon
      USING (false) WITH CHECK (false);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='meditation_tracks' AND policyname='meditation_tracks_anon_delete_restrict') THEN
    CREATE POLICY meditation_tracks_anon_delete_restrict
      ON public.meditation_tracks AS RESTRICTIVE FOR DELETE TO anon
      USING (false);
  END IF;

  -- ── meditation_tracks: restrictive write (authenticated) ──

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='meditation_tracks' AND policyname='meditation_tracks_auth_insert_restrict') THEN
    CREATE POLICY meditation_tracks_auth_insert_restrict
      ON public.meditation_tracks AS RESTRICTIVE FOR INSERT TO authenticated
      WITH CHECK (public.is_content_admin());
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='meditation_tracks' AND policyname='meditation_tracks_auth_update_restrict') THEN
    CREATE POLICY meditation_tracks_auth_update_restrict
      ON public.meditation_tracks AS RESTRICTIVE FOR UPDATE TO authenticated
      USING (public.is_content_admin()) WITH CHECK (public.is_content_admin());
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='meditation_tracks' AND policyname='meditation_tracks_auth_delete_restrict') THEN
    CREATE POLICY meditation_tracks_auth_delete_restrict
      ON public.meditation_tracks AS RESTRICTIVE FOR DELETE TO authenticated
      USING (public.is_content_admin());
  END IF;

  -- ── meditation_bell_sounds: permissive read ───────────────

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='meditation_bell_sounds' AND policyname='bell_sounds_public_read') THEN
    CREATE POLICY bell_sounds_public_read
      ON public.meditation_bell_sounds FOR SELECT TO anon, authenticated
      USING (status = 'published');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='meditation_bell_sounds' AND policyname='bell_sounds_admin_read') THEN
    CREATE POLICY bell_sounds_admin_read
      ON public.meditation_bell_sounds FOR SELECT TO authenticated
      USING (public.is_content_admin());
  END IF;

  -- ── meditation_bell_sounds: permissive admin write ────────

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='meditation_bell_sounds' AND policyname='bell_sounds_admin_write') THEN
    CREATE POLICY bell_sounds_admin_write
      ON public.meditation_bell_sounds FOR ALL TO authenticated
      USING (public.is_content_admin())
      WITH CHECK (public.is_content_admin());
  END IF;

  -- ── meditation_bell_sounds: restrictive SELECT ────────────

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='meditation_bell_sounds' AND policyname='bell_sounds_anon_select_restrict') THEN
    CREATE POLICY bell_sounds_anon_select_restrict
      ON public.meditation_bell_sounds AS RESTRICTIVE FOR SELECT TO anon
      USING (status = 'published');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='meditation_bell_sounds' AND policyname='bell_sounds_auth_select_restrict') THEN
    CREATE POLICY bell_sounds_auth_select_restrict
      ON public.meditation_bell_sounds AS RESTRICTIVE FOR SELECT TO authenticated
      USING (status = 'published' OR public.is_content_admin());
  END IF;

  -- ── meditation_bell_sounds: restrictive write (anon) ─────

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='meditation_bell_sounds' AND policyname='bell_sounds_anon_insert_restrict') THEN
    CREATE POLICY bell_sounds_anon_insert_restrict
      ON public.meditation_bell_sounds AS RESTRICTIVE FOR INSERT TO anon
      WITH CHECK (false);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='meditation_bell_sounds' AND policyname='bell_sounds_anon_update_restrict') THEN
    CREATE POLICY bell_sounds_anon_update_restrict
      ON public.meditation_bell_sounds AS RESTRICTIVE FOR UPDATE TO anon
      USING (false) WITH CHECK (false);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='meditation_bell_sounds' AND policyname='bell_sounds_anon_delete_restrict') THEN
    CREATE POLICY bell_sounds_anon_delete_restrict
      ON public.meditation_bell_sounds AS RESTRICTIVE FOR DELETE TO anon
      USING (false);
  END IF;

  -- ── meditation_bell_sounds: restrictive write (authenticated)

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='meditation_bell_sounds' AND policyname='bell_sounds_auth_insert_restrict') THEN
    CREATE POLICY bell_sounds_auth_insert_restrict
      ON public.meditation_bell_sounds AS RESTRICTIVE FOR INSERT TO authenticated
      WITH CHECK (public.is_content_admin());
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='meditation_bell_sounds' AND policyname='bell_sounds_auth_update_restrict') THEN
    CREATE POLICY bell_sounds_auth_update_restrict
      ON public.meditation_bell_sounds AS RESTRICTIVE FOR UPDATE TO authenticated
      USING (public.is_content_admin()) WITH CHECK (public.is_content_admin());
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='meditation_bell_sounds' AND policyname='bell_sounds_auth_delete_restrict') THEN
    CREATE POLICY bell_sounds_auth_delete_restrict
      ON public.meditation_bell_sounds AS RESTRICTIVE FOR DELETE TO authenticated
      USING (public.is_content_admin());
  END IF;

END;
$$;

COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ============================================================
-- 13. Atomic default-bell RPC — corrected version.
--
--     Key corrections vs the previous draft:
--       a) The target bell ID is validated BEFORE the advisory lock
--          is acquired and BEFORE the existing default is cleared.
--          This prevents a race where the old default is cleared but
--          the new ID turns out not to exist.
--       b) The advisory lock is still held for the full duration of
--          the clear + set operation to prevent two concurrent calls
--          from both setting is_default = true.
--       c) The function raises ERRCODE 'P0002' (no_data_found) when
--          the supplied ID does not exist, and '42501' (insufficient
--          privilege) when the caller is not an admin.
-- ============================================================

CREATE OR REPLACE FUNCTION public.set_default_meditation_bell_sound(p_bell_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
BEGIN
  -- 1. Authorisation check — fail fast before touching any data.
  IF NOT public.is_content_admin() THEN
    RAISE EXCEPTION 'Editor access is required to set the default bell sound.'
      USING ERRCODE = '42501';
  END IF;

  -- 2. Validate the target ID exists and is published.
  --    Do this BEFORE acquiring the lock and BEFORE clearing the old default.
  IF NOT EXISTS (
    SELECT 1 FROM public.meditation_bell_sounds
    WHERE id = p_bell_id AND status = 'published'
  ) THEN
    RAISE EXCEPTION
      'Bell sound % does not exist or is not published. '
      'Publish the bell sound before setting it as the default.', p_bell_id
      USING ERRCODE = 'P0002';
  END IF;

  -- 3. Serialise concurrent calls with an advisory transaction lock.
  --    Any concurrent call will block here until this transaction commits.
  PERFORM pg_advisory_xact_lock(hashtext('set_default_meditation_bell_sound'));

  -- 4. Clear the existing default (may affect 0 or 1 rows).
  UPDATE public.meditation_bell_sounds
    SET is_default = false
    WHERE is_default = true AND id <> p_bell_id;

  -- 5. Set the new default.
  UPDATE public.meditation_bell_sounds
    SET is_default = true
    WHERE id = p_bell_id;

  -- 6. Sanity check — the partial unique index enforces this at the DB
  --    level, but an explicit check here gives a clearer error message.
  IF (
    SELECT count(*) FROM public.meditation_bell_sounds
    WHERE is_default = true AND status = 'published'
  ) <> 1 THEN
    RAISE EXCEPTION
      'Unexpected state: expected exactly one published default bell sound after update.'
      USING ERRCODE = '23505';
  END IF;
END;
$$;

REVOKE ALL   ON FUNCTION public.set_default_meditation_bell_sound(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_default_meditation_bell_sound(uuid)
  TO authenticated, service_role;

-- ============================================================
-- 14. Table-level grants
-- ============================================================

GRANT SELECT
  ON public.meditation_albums, public.meditation_tracks, public.meditation_bell_sounds
  TO anon, authenticated;

GRANT INSERT, UPDATE, DELETE
  ON public.meditation_albums, public.meditation_tracks, public.meditation_bell_sounds
  TO authenticated;

GRANT ALL
  ON public.meditation_albums, public.meditation_tracks, public.meditation_bell_sounds
  TO service_role;

-- ============================================================
-- 15. Reload PostgREST schema cache
-- ============================================================

NOTIFY pgrst, 'reload schema';

COMMIT;
