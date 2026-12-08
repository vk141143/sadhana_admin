-- ============================================================
-- Migration 041: Dedicated Meditation Library Tables
--
-- REPLACES the previous draft of 041 which incorrectly altered
-- public.albums and public.audio_tracks (the music library tables).
--
-- This migration creates three dedicated tables that are
-- completely separate from the music library:
--
--   public.meditation_albums       — meditation album catalogue
--   public.meditation_tracks       — meditation audio tracks
--   public.meditation_bell_sounds  — shared bell sounds for the player
--
-- What this does NOT do:
--   • Touch public.albums or public.audio_tracks in any way
--   • Drop, rename, truncate or alter any existing table
--   • Affect meditation_practices, meditation_audio_assets,
--     meditation_session_phases, user_meditation_sessions, or
--     any other existing meditation table
--   • Add columns, constraints or triggers to music-library tables
--
-- Safe to run once on production.
-- Idempotent: every DDL statement uses IF NOT EXISTS / OR REPLACE.
-- ============================================================

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ============================================================
-- 1. public.meditation_albums
-- ============================================================

CREATE TABLE IF NOT EXISTS public.meditation_albums (
  id               uuid        NOT NULL DEFAULT gen_random_uuid(),
  title            text        NOT NULL
                               CHECK (char_length(trim(title)) >= 1
                                  AND char_length(trim(title)) <= 300),
  slug             text        NOT NULL DEFAULT '',
  description      text        NOT NULL DEFAULT '',
  category         text        NOT NULL DEFAULT '',
  cover_image_url  text,
  cover_image_key  text        NOT NULL DEFAULT '',
  display_order    integer     NOT NULL DEFAULT 0,
  is_featured      boolean     NOT NULL DEFAULT false,
  status           text        NOT NULL DEFAULT 'draft'
                               CHECK (status IN ('draft', 'published')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT meditation_albums_pkey PRIMARY KEY (id)
);

-- Unique slug index — idempotent.
CREATE UNIQUE INDEX IF NOT EXISTS uq_meditation_albums_slug
  ON public.meditation_albums (slug)
  WHERE slug <> '';

CREATE INDEX IF NOT EXISTS idx_meditation_albums_status
  ON public.meditation_albums (status);
CREATE INDEX IF NOT EXISTS idx_meditation_albums_display_order
  ON public.meditation_albums (display_order);

-- updated_at trigger.
CREATE OR REPLACE FUNCTION public.set_meditation_albums_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql
SET search_path = pg_catalog, public AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_meditation_albums_updated_at ON public.meditation_albums;
CREATE TRIGGER trg_meditation_albums_updated_at
  BEFORE UPDATE ON public.meditation_albums
  FOR EACH ROW EXECUTE FUNCTION public.set_meditation_albums_updated_at();

-- ============================================================
-- 2. public.meditation_tracks
-- ============================================================

CREATE TABLE IF NOT EXISTS public.meditation_tracks (
  id               uuid        NOT NULL DEFAULT gen_random_uuid(),
  album_id         uuid        REFERENCES public.meditation_albums(id) ON DELETE SET NULL,
  title            text        NOT NULL
                               CHECK (char_length(trim(title)) >= 1
                                  AND char_length(trim(title)) <= 300),
  description      text        NOT NULL DEFAULT '',
  track_type       text        NOT NULL DEFAULT 'other'
                               CHECK (track_type IN (
                                 'guided_meditation',
                                 'breathing',
                                 'instrumental_ambient',
                                 'mantra_meditation',
                                 'sleep_relaxation',
                                 'other'
                               )),
  language         text,
  audio_url        text,
  audio_file_key   text        NOT NULL DEFAULT '',
  thumbnail_url    text,
  thumbnail_key    text,
  duration_seconds integer     CHECK (duration_seconds IS NULL OR duration_seconds >= 0),
  display_order    integer     NOT NULL DEFAULT 0,
  status           text        NOT NULL DEFAULT 'draft'
                               CHECK (status IN ('draft', 'published')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT meditation_tracks_pkey PRIMARY KEY (id)
);

CREATE INDEX IF NOT EXISTS idx_meditation_tracks_album_id
  ON public.meditation_tracks (album_id);
CREATE INDEX IF NOT EXISTS idx_meditation_tracks_status
  ON public.meditation_tracks (status);
CREATE INDEX IF NOT EXISTS idx_meditation_tracks_track_type
  ON public.meditation_tracks (track_type);
CREATE INDEX IF NOT EXISTS idx_meditation_tracks_display_order
  ON public.meditation_tracks (display_order);

-- updated_at trigger.
CREATE OR REPLACE FUNCTION public.set_meditation_tracks_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql
SET search_path = pg_catalog, public AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_meditation_tracks_updated_at ON public.meditation_tracks;
CREATE TRIGGER trg_meditation_tracks_updated_at
  BEFORE UPDATE ON public.meditation_tracks
  FOR EACH ROW EXECUTE FUNCTION public.set_meditation_tracks_updated_at();

-- ============================================================
-- 3. public.meditation_bell_sounds
--    Reuse if already present; CREATE TABLE IF NOT EXISTS is a no-op
--    when the table exists and preserves all existing rows.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.meditation_bell_sounds (
  id               uuid        NOT NULL DEFAULT gen_random_uuid(),
  name             text        NOT NULL
                               CHECK (char_length(trim(name)) >= 1
                                  AND char_length(trim(name)) <= 200),
  description      text        NOT NULL DEFAULT '',
  audio_file_key   text        NOT NULL DEFAULT '',
  audio_url        text,
  duration_seconds integer     CHECK (duration_seconds IS NULL OR duration_seconds >= 0),
  file_size_bytes  bigint      CHECK (file_size_bytes  IS NULL OR file_size_bytes  >= 0),
  display_order    integer     NOT NULL DEFAULT 0,
  is_default       boolean     NOT NULL DEFAULT false,
  status           text        NOT NULL DEFAULT 'draft'
                               CHECK (status IN ('draft', 'published', 'archived')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT meditation_bell_sounds_pkey PRIMARY KEY (id),
  CONSTRAINT meditation_bell_default_must_be_published
    CHECK (NOT is_default OR status = 'published')
);

-- At most one published bell may be the default at any time.
CREATE UNIQUE INDEX IF NOT EXISTS uq_bell_sounds_default_published
  ON public.meditation_bell_sounds (is_default)
  WHERE is_default = true AND status = 'published';

CREATE INDEX IF NOT EXISTS idx_bell_sounds_status
  ON public.meditation_bell_sounds (status);
CREATE INDEX IF NOT EXISTS idx_bell_sounds_display_order
  ON public.meditation_bell_sounds (display_order);

-- updated_at trigger.
CREATE OR REPLACE FUNCTION public.set_bell_sounds_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql
SET search_path = pg_catalog, public AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_bell_sounds_updated_at ON public.meditation_bell_sounds;
CREATE TRIGGER trg_bell_sounds_updated_at
  BEFORE UPDATE ON public.meditation_bell_sounds
  FOR EACH ROW EXECUTE FUNCTION public.set_bell_sounds_updated_at();

-- ============================================================
-- 4. RLS — meditation_albums
--
-- Per-operation restrictive policies so SELECT is never blocked
-- by a write-only condition (see RLS design note in migration 041
-- verification SQL for the full explanation).
--
-- Public users: read published albums only; no writes.
-- Authenticated admins: read all; full write access.
-- ============================================================

ALTER TABLE public.meditation_albums ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  -- Anon + authenticated: read published albums.
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'meditation_albums'
      AND policyname = 'meditation_albums_public_read'
  ) THEN
    CREATE POLICY meditation_albums_public_read
      ON public.meditation_albums FOR SELECT TO anon, authenticated
      USING (status = 'published');
  END IF;

  -- Admins: read all (including draft).
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'meditation_albums'
      AND policyname = 'meditation_albums_admin_read'
  ) THEN
    CREATE POLICY meditation_albums_admin_read
      ON public.meditation_albums FOR SELECT TO authenticated
      USING (public.is_content_admin());
  END IF;

  -- Admins: full write.
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'meditation_albums'
      AND policyname = 'meditation_albums_admin_write'
  ) THEN
    CREATE POLICY meditation_albums_admin_write
      ON public.meditation_albums FOR ALL TO authenticated
      USING    (public.is_content_admin())
      WITH CHECK (public.is_content_admin());
  END IF;

  -- Anon INSERT: denied.
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'meditation_albums'
      AND policyname = 'meditation_albums_anon_insert_restrict'
  ) THEN
    CREATE POLICY meditation_albums_anon_insert_restrict
      ON public.meditation_albums AS RESTRICTIVE
      FOR INSERT TO anon
      WITH CHECK (false);
  END IF;

  -- Anon UPDATE: denied.
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'meditation_albums'
      AND policyname = 'meditation_albums_anon_update_restrict'
  ) THEN
    CREATE POLICY meditation_albums_anon_update_restrict
      ON public.meditation_albums AS RESTRICTIVE
      FOR UPDATE TO anon
      USING (false) WITH CHECK (false);
  END IF;

  -- Anon DELETE: denied.
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'meditation_albums'
      AND policyname = 'meditation_albums_anon_delete_restrict'
  ) THEN
    CREATE POLICY meditation_albums_anon_delete_restrict
      ON public.meditation_albums AS RESTRICTIVE
      FOR DELETE TO anon
      USING (false);
  END IF;

  -- Authenticated INSERT: admin only.
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'meditation_albums'
      AND policyname = 'meditation_albums_auth_insert_restrict'
  ) THEN
    CREATE POLICY meditation_albums_auth_insert_restrict
      ON public.meditation_albums AS RESTRICTIVE
      FOR INSERT TO authenticated
      WITH CHECK (public.is_content_admin());
  END IF;

  -- Authenticated UPDATE: admin only.
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'meditation_albums'
      AND policyname = 'meditation_albums_auth_update_restrict'
  ) THEN
    CREATE POLICY meditation_albums_auth_update_restrict
      ON public.meditation_albums AS RESTRICTIVE
      FOR UPDATE TO authenticated
      USING    (public.is_content_admin())
      WITH CHECK (public.is_content_admin());
  END IF;

  -- Authenticated DELETE: admin only.
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'meditation_albums'
      AND policyname = 'meditation_albums_auth_delete_restrict'
  ) THEN
    CREATE POLICY meditation_albums_auth_delete_restrict
      ON public.meditation_albums AS RESTRICTIVE
      FOR DELETE TO authenticated
      USING (public.is_content_admin());
  END IF;
END $$;

-- ============================================================
-- 5. RLS — meditation_tracks
--    Same per-operation pattern as meditation_albums.
-- ============================================================

ALTER TABLE public.meditation_tracks ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  -- Anon + authenticated: read published tracks.
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'meditation_tracks'
      AND policyname = 'meditation_tracks_public_read'
  ) THEN
    CREATE POLICY meditation_tracks_public_read
      ON public.meditation_tracks FOR SELECT TO anon, authenticated
      USING (status = 'published');
  END IF;

  -- Admins: read all.
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'meditation_tracks'
      AND policyname = 'meditation_tracks_admin_read'
  ) THEN
    CREATE POLICY meditation_tracks_admin_read
      ON public.meditation_tracks FOR SELECT TO authenticated
      USING (public.is_content_admin());
  END IF;

  -- Admins: full write.
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'meditation_tracks'
      AND policyname = 'meditation_tracks_admin_write'
  ) THEN
    CREATE POLICY meditation_tracks_admin_write
      ON public.meditation_tracks FOR ALL TO authenticated
      USING    (public.is_content_admin())
      WITH CHECK (public.is_content_admin());
  END IF;

  -- Anon INSERT: denied.
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'meditation_tracks'
      AND policyname = 'meditation_tracks_anon_insert_restrict'
  ) THEN
    CREATE POLICY meditation_tracks_anon_insert_restrict
      ON public.meditation_tracks AS RESTRICTIVE
      FOR INSERT TO anon
      WITH CHECK (false);
  END IF;

  -- Anon UPDATE: denied.
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'meditation_tracks'
      AND policyname = 'meditation_tracks_anon_update_restrict'
  ) THEN
    CREATE POLICY meditation_tracks_anon_update_restrict
      ON public.meditation_tracks AS RESTRICTIVE
      FOR UPDATE TO anon
      USING (false) WITH CHECK (false);
  END IF;

  -- Anon DELETE: denied.
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'meditation_tracks'
      AND policyname = 'meditation_tracks_anon_delete_restrict'
  ) THEN
    CREATE POLICY meditation_tracks_anon_delete_restrict
      ON public.meditation_tracks AS RESTRICTIVE
      FOR DELETE TO anon
      USING (false);
  END IF;

  -- Authenticated INSERT: admin only.
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'meditation_tracks'
      AND policyname = 'meditation_tracks_auth_insert_restrict'
  ) THEN
    CREATE POLICY meditation_tracks_auth_insert_restrict
      ON public.meditation_tracks AS RESTRICTIVE
      FOR INSERT TO authenticated
      WITH CHECK (public.is_content_admin());
  END IF;

  -- Authenticated UPDATE: admin only.
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'meditation_tracks'
      AND policyname = 'meditation_tracks_auth_update_restrict'
  ) THEN
    CREATE POLICY meditation_tracks_auth_update_restrict
      ON public.meditation_tracks AS RESTRICTIVE
      FOR UPDATE TO authenticated
      USING    (public.is_content_admin())
      WITH CHECK (public.is_content_admin());
  END IF;

  -- Authenticated DELETE: admin only.
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'meditation_tracks'
      AND policyname = 'meditation_tracks_auth_delete_restrict'
  ) THEN
    CREATE POLICY meditation_tracks_auth_delete_restrict
      ON public.meditation_tracks AS RESTRICTIVE
      FOR DELETE TO authenticated
      USING (public.is_content_admin());
  END IF;
END $$;

-- ============================================================
-- 6. RLS — meditation_bell_sounds
--    Permissive policies only (no legacy "anon full access"
--    policy exists on this table, so no restrictive layer needed).
-- ============================================================

ALTER TABLE public.meditation_bell_sounds ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  -- Anon + authenticated: read published bells.
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'meditation_bell_sounds'
      AND policyname = 'bell_sounds_public_read'
  ) THEN
    CREATE POLICY bell_sounds_public_read
      ON public.meditation_bell_sounds FOR SELECT TO anon, authenticated
      USING (status = 'published');
  END IF;

  -- Admins: read all (including draft/archived).
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'meditation_bell_sounds'
      AND policyname = 'bell_sounds_admin_read'
  ) THEN
    CREATE POLICY bell_sounds_admin_read
      ON public.meditation_bell_sounds FOR SELECT TO authenticated
      USING (public.is_content_admin());
  END IF;

  -- Admins: full write.
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'meditation_bell_sounds'
      AND policyname = 'bell_sounds_admin_write'
  ) THEN
    CREATE POLICY bell_sounds_admin_write
      ON public.meditation_bell_sounds FOR ALL TO authenticated
      USING    (public.is_content_admin())
      WITH CHECK (public.is_content_admin());
  END IF;
END $$;

-- ============================================================
-- 7. Atomic default-bell RPC
--    Uses an advisory lock so concurrent calls cannot both set
--    is_default = true. Requires is_content_admin().
-- ============================================================

CREATE OR REPLACE FUNCTION public.set_default_meditation_bell_sound(p_bell_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT public.is_content_admin() THEN
    RAISE EXCEPTION 'Editor access is required to set the default bell sound.'
      USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('set_default_meditation_bell_sound'));

  UPDATE public.meditation_bell_sounds
    SET is_default = false
    WHERE is_default = true;

  UPDATE public.meditation_bell_sounds
    SET is_default = true,
        status     = 'published'
    WHERE id = p_bell_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Bell sound % not found.', p_bell_id
      USING ERRCODE = 'P0002';
  END IF;
END;
$$;

REVOKE ALL  ON FUNCTION public.set_default_meditation_bell_sound(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_default_meditation_bell_sound(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_default_meditation_bell_sound(uuid) TO service_role;

-- ============================================================
-- 8. Table-level grants
-- ============================================================

GRANT SELECT                     ON public.meditation_albums TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE     ON public.meditation_albums TO authenticated;
GRANT ALL                        ON public.meditation_albums TO service_role;

GRANT SELECT                     ON public.meditation_tracks TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE     ON public.meditation_tracks TO authenticated;
GRANT ALL                        ON public.meditation_tracks TO service_role;

GRANT SELECT                     ON public.meditation_bell_sounds TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE     ON public.meditation_bell_sounds TO authenticated;
GRANT ALL                        ON public.meditation_bell_sounds TO service_role;

-- ============================================================
-- 9. Reload PostgREST schema cache
-- ============================================================

NOTIFY pgrst, 'reload schema';

COMMIT;
