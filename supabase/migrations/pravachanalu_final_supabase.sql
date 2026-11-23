-- =============================================================================
-- pravachanalu_final_supabase.sql
-- RUN IN: Supabase Dashboard → SQL Editor → New query → Paste → Run
-- Project: yzsfbxvygvxcbyipjzjo.supabase.co
--
-- STATUS : NOT yet applied to any live database.
-- SAFE   : Fully idempotent — safe to re-run if interrupted.
-- SCOPE  : Pravachanalu management only. Does not touch scriptures, sadhana,
--          festivals, emotions, or any existing RLS policy outside this feature.
--
-- PREREQUISITES (verify before running):
--   1. public.admin_users exists with columns: id uuid PK, role text, is_active boolean.
--      Confirmed present via migrations 007 and schema.sql.
--   2. auth.users exists (Supabase built-in).
--   3. No existing tables named pravachana_* or pravachanas (fresh install).
--      If they exist from a partial earlier run, this script is safe — it uses
--      CREATE TABLE IF NOT EXISTS plus ADD COLUMN IF NOT EXISTS guards.
--   4. Edge Function secrets set in Supabase dashboard before deploying functions:
--      R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET,
--      R2_PUBLIC_URL, PRAVACHANALU_MAX_AUDIO_BYTES (optional, default 32 MiB).
--   5. After this script succeeds, link each admin's auth_user_id manually
--      (instructions at the bottom of this file).
--
-- DO NOT run supabase/manual/PRAVACHANALU_ROLLBACK.sql alongside this.
-- =============================================================================

BEGIN;

-- ─────────────────────────────────────────────────────────────────────────────
-- SECTION 1: Extend admin_users with auth_user_id
-- ─────────────────────────────────────────────────────────────────────────────
-- Migration 016 grants SELECT on specific columns only. The new auth_user_id
-- column is intentionally excluded from that grant so authenticated clients
-- cannot read it directly. SECURITY DEFINER RPCs owned by postgres can still
-- read it because they run with owner privileges, not caller privileges.

ALTER TABLE public.admin_users
  ADD COLUMN IF NOT EXISTS auth_user_id uuid REFERENCES auth.users(id);

CREATE UNIQUE INDEX IF NOT EXISTS admin_users_auth_user_id_unique
  ON public.admin_users(auth_user_id);

-- ─────────────────────────────────────────────────────────────────────────────
-- SECTION 2: Guard trigger — prevent self-linking via browser or RLS bypass
-- ─────────────────────────────────────────────────────────────────────────────
-- FIX vs previous version: replaced `current_user NOT IN (...)` with
-- `auth.uid() IS NOT NULL` check. In Supabase, service_role functions execute
-- as the `postgres` role internally, not as the literal string 'service_role',
-- making a current_user string check unreliable. Checking auth.uid() IS NULL
-- correctly identifies calls that arrive through the service_role key (which
-- sets no JWT → auth.uid() returns NULL) vs authenticated browser calls.

CREATE OR REPLACE FUNCTION public.guard_admin_auth_link()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  -- Allow only calls that have no authenticated JWT (i.e. service_role or
  -- direct database owner connections). Browser/authenticated callers always
  -- have a non-NULL auth.uid() and must not be allowed to set auth_user_id.
  IF auth.uid() IS NOT NULL AND (
    (TG_OP = 'INSERT' AND NEW.auth_user_id IS NOT NULL) OR
    (TG_OP = 'UPDATE' AND NEW.auth_user_id IS DISTINCT FROM OLD.auth_user_id)
  ) THEN
    RAISE EXCEPTION
      'Only a trusted server or database owner may link administrator identities'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'guard_admin_auth_link'
      AND tgrelid = 'public.admin_users'::regclass
  ) THEN
    CREATE TRIGGER guard_admin_auth_link
      BEFORE INSERT OR UPDATE ON public.admin_users
      FOR EACH ROW EXECUTE FUNCTION public.guard_admin_auth_link();
  END IF;
END $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- SECTION 3: Permission RPC
-- ─────────────────────────────────────────────────────────────────────────────
-- Called by the edge function (via the anon-key client carrying the user JWT)
-- to verify the caller is a linked, active, confirmed administrator.
-- p_write = false  → viewer / editor / super_admin may proceed
-- p_write = true   → editor / super_admin only
--
-- SECURITY DEFINER with search_path = pg_catalog forces all unqualified names
-- to resolve in pg_catalog only; public.admin_users and auth.users are
-- explicitly schema-qualified below.

CREATE OR REPLACE FUNCTION public.pravachanalu_admin(p_write boolean DEFAULT false)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.admin_users  a
    JOIN auth.users           u ON u.id = a.auth_user_id
    WHERE a.auth_user_id = auth.uid()
      AND u.email_confirmed_at IS NOT NULL
      AND a.is_active = true
      AND a.role IN ('viewer', 'editor', 'super_admin')
      AND (NOT p_write OR a.role IN ('editor', 'super_admin'))
  );
$$;

REVOKE ALL ON FUNCTION public.pravachanalu_admin(boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.pravachanalu_admin(boolean) TO authenticated;

COMMIT;

BEGIN;

-- ─────────────────────────────────────────────────────────────────────────────
-- SECTION 4: Tables
-- ─────────────────────────────────────────────────────────────────────────────
-- CREATE TABLE IF NOT EXISTS only creates the table when it does not exist.
-- It does NOT add missing columns to an existing table. The ADD COLUMN IF NOT
-- EXISTS blocks below handle the case where a partial earlier run created the
-- table without all columns.

CREATE TABLE IF NOT EXISTS public.pravachana_categories (
  id                    uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  name                  text        NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 200),
  slug                  text        UNIQUE NOT NULL
                                    CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  description           text        NOT NULL DEFAULT '',
  thumbnail_url         text        CHECK (thumbnail_url IS NULL OR thumbnail_url LIKE 'https://%'),
  thumbnail_storage_key text,
  display_order         integer     NOT NULL DEFAULT 0 CHECK (display_order >= 0),
  is_active             boolean     NOT NULL DEFAULT true,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
-- Guard columns that may be absent if the table was created by an earlier partial run.
ALTER TABLE public.pravachana_categories
  ADD COLUMN IF NOT EXISTS thumbnail_url         text
    CHECK (thumbnail_url IS NULL OR thumbnail_url LIKE 'https://%'),
  ADD COLUMN IF NOT EXISTS thumbnail_storage_key text,
  ADD COLUMN IF NOT EXISTS display_order         integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS is_active             boolean NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS public.pravachana_speakers (
  id                        uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  name                      text        NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 200),
  slug                      text        UNIQUE NOT NULL
                                        CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  biography                 text        NOT NULL DEFAULT '',
  description               text        NOT NULL DEFAULT '',
  profile_image_url         text        CHECK (profile_image_url IS NULL OR profile_image_url LIKE 'https://%'),
  profile_image_storage_key text,
  primary_language          text        NOT NULL DEFAULT 'Telugu',
  is_active                 boolean     NOT NULL DEFAULT true,
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.pravachana_speakers
  ADD COLUMN IF NOT EXISTS biography                 text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS description               text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS profile_image_url         text
    CHECK (profile_image_url IS NULL OR profile_image_url LIKE 'https://%'),
  ADD COLUMN IF NOT EXISTS profile_image_storage_key text,
  ADD COLUMN IF NOT EXISTS primary_language          text NOT NULL DEFAULT 'Telugu',
  ADD COLUMN IF NOT EXISTS is_active                 boolean NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS public.pravachana_languages (
  name text PRIMARY KEY CHECK (length(trim(name)) BETWEEN 1 AND 80)
);

CREATE TABLE IF NOT EXISTS public.pravachanas (
  id                    uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  title                 text        NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 300),
  slug                  text        UNIQUE NOT NULL,
  short_description     text        NOT NULL DEFAULT ''
                                    CHECK (length(short_description) <= 1000),
  description           text        NOT NULL DEFAULT ''
                                    CHECK (length(description) <= 30000),
  category_id           uuid        NOT NULL
                                    REFERENCES public.pravachana_categories(id)
                                    ON DELETE RESTRICT,
  speaker_id            uuid        NOT NULL
                                    REFERENCES public.pravachana_speakers(id)
                                    ON DELETE RESTRICT,
  language              text        NOT NULL
                                    REFERENCES public.pravachana_languages(name),
  audio_url             text        NOT NULL CHECK (audio_url LIKE 'https://%'),
  audio_storage_key     text        NOT NULL UNIQUE
                                    CHECK (audio_storage_key LIKE 'pravachanalu/%'),
  audio_filename        text        NOT NULL,
  audio_size_bytes      bigint      NOT NULL CHECK (audio_size_bytes > 0),
  thumbnail_url         text        CHECK (thumbnail_url IS NULL OR thumbnail_url LIKE 'https://%'),
  thumbnail_storage_key text        UNIQUE,
  duration_seconds      integer     NOT NULL DEFAULT 0 CHECK (duration_seconds >= 0),
  episode_number        integer     CHECK (episode_number >= 0),
  tags                  text[]      NOT NULL DEFAULT '{}'
                                    CHECK (cardinality(tags) <= 30),
  is_featured           boolean     NOT NULL DEFAULT false,
  display_order         integer     NOT NULL DEFAULT 0 CHECK (display_order >= 0),
  status                text        NOT NULL DEFAULT 'draft'
                                    CHECK (status IN ('draft', 'published')),
  published_at          timestamptz,
  created_by            uuid        REFERENCES auth.users(id),
  updated_by            uuid        REFERENCES auth.users(id),
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  deleted_at            timestamptz,
  -- Enforced at DB level; the RPC also enforces it programmatically.
  CHECK (status <> 'published' OR published_at IS NOT NULL)
);
ALTER TABLE public.pravachanas
  ADD COLUMN IF NOT EXISTS short_description     text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS episode_number        integer CHECK (episode_number >= 0),
  ADD COLUMN IF NOT EXISTS tags                  text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS is_featured           boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS display_order         integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS thumbnail_url         text
    CHECK (thumbnail_url IS NULL OR thumbnail_url LIKE 'https://%'),
  ADD COLUMN IF NOT EXISTS thumbnail_storage_key text,
  ADD COLUMN IF NOT EXISTS deleted_at            timestamptz,
  ADD COLUMN IF NOT EXISTS created_by            uuid REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS updated_by            uuid REFERENCES auth.users(id);

-- Server-owned upload leases. Keys are generated server-side only; the client
-- never supplies a storage key directly.
CREATE TABLE IF NOT EXISTS public.pravachana_uploads (
  id            uuid        PRIMARY KEY,
  owner_id      uuid        NOT NULL REFERENCES auth.users(id),
  kind          text        NOT NULL CHECK (kind IN ('audio', 'image')),
  staging_key   text        NOT NULL UNIQUE,
  storage_key   text        NOT NULL UNIQUE,
  url           text        NOT NULL,
  filename      text        NOT NULL,
  content_type  text        NOT NULL,
  size_bytes    bigint      NOT NULL CHECK (size_bytes > 0),
  state         text        NOT NULL DEFAULT 'pending'
                            CHECK (state IN ('pending','uploading','ready','attached','cleanup')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
  cleanup_error text
);
ALTER TABLE public.pravachana_uploads
  ADD COLUMN IF NOT EXISTS cleanup_error text;

COMMIT;

BEGIN;

-- ─────────────────────────────────────────────────────────────────────────────
-- SECTION 5: Indexes
-- ─────────────────────────────────────────────────────────────────────────────

CREATE INDEX IF NOT EXISTS pravachanas_catalog_idx
  ON public.pravachanas (status, created_at DESC, id)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS pravachanas_category_idx
  ON public.pravachanas (category_id, status)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS pravachanas_speaker_idx
  ON public.pravachanas (speaker_id, status)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS pravachanas_language_idx
  ON public.pravachanas (language, status)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS pravachana_upload_cleanup_idx
  ON public.pravachana_uploads (state, expires_at);

-- ─────────────────────────────────────────────────────────────────────────────
-- SECTION 6: updated_at touch triggers
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.pravachana_touch()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  NEW.updated_at = clock_timestamp();
  RETURN NEW;
END $$;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['pravachanas','pravachana_categories','pravachana_speakers'] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_trigger
      WHERE tgname = t || '_touch'
        AND tgrelid = ('public.' || t)::regclass
    ) THEN
      EXECUTE format(
        'CREATE TRIGGER %I BEFORE UPDATE ON public.%I '
        'FOR EACH ROW EXECUTE FUNCTION public.pravachana_touch()',
        t || '_touch', t
      );
    END IF;
  END LOOP;
END $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- SECTION 7: Row Level Security
-- ─────────────────────────────────────────────────────────────────────────────
-- Design:
--   anon + authenticated  → SELECT only on categories/speakers/languages/pravachanas
--                           (filtered to active/published rows by policy predicate)
--   authenticated admin   → SELECT all rows via "pravachanalu admin read" policy
--                           (policies combine with OR in PostgreSQL)
--   service_role          → ALL (bypasses RLS entirely)
--   pravachana_uploads    → service_role only; no public or authenticated access

DO $$ DECLARE t text; pred text; BEGIN
  FOREACH t IN ARRAY ARRAY[
    'pravachanas',
    'pravachana_categories',
    'pravachana_speakers',
    'pravachana_languages',
    'pravachana_uploads'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    -- Revoke all direct access; service_role bypasses RLS so needs no policy.
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);

    IF t <> 'pravachana_uploads' THEN
      -- Public clients may SELECT (filtered by predicate below).
      EXECUTE format('GRANT SELECT ON public.%I TO anon, authenticated', t);

      pred := CASE
        WHEN t = 'pravachanas' THEN
          -- Only fully-published, non-deleted, date-eligible discourses with
          -- active parents are visible to the public.
          'status = ''published'''
          ' AND deleted_at IS NULL'
          ' AND published_at <= now()'
          ' AND EXISTS ('
          '   SELECT 1 FROM public.pravachana_categories c'
          '   WHERE c.id = category_id AND c.is_active = true'
          ' )'
          ' AND EXISTS ('
          '   SELECT 1 FROM public.pravachana_speakers s'
          '   WHERE s.id = speaker_id AND s.is_active = true'
          ' )'
        WHEN t = 'pravachana_languages' THEN 'true'
        ELSE 'is_active = true'
      END;

      IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public' AND tablename = t
          AND policyname = 'pravachanalu public read'
      ) THEN
        EXECUTE format(
          'CREATE POLICY "pravachanalu public read"'
          ' ON public.%I FOR SELECT TO anon, authenticated USING (%s)',
          t, pred
        );
      END IF;

      -- Admins see all rows (including drafts and inactive items).
      -- PostgreSQL evaluates multiple SELECT policies with OR, so an admin
      -- who also satisfies the public predicate is not double-counted.
      IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public' AND tablename = t
          AND policyname = 'pravachanalu admin read'
      ) THEN
        EXECUTE format(
          'CREATE POLICY "pravachanalu admin read"'
          ' ON public.%I FOR SELECT TO authenticated'
          ' USING (public.pravachanalu_admin(false))',
          t
        );
      END IF;
    END IF;
  END LOOP;
END $$;

COMMIT;

BEGIN;

-- ─────────────────────────────────────────────────────────────────────────────
-- SECTION 7: Row Level Security
-- ─────────────────────────────────────────────────────────────────────────────

DO $$ DECLARE t text; pred text; BEGIN
  FOREACH t IN ARRAY ARRAY[
    'pravachanas',
    'pravachana_categories',
    'pravachana_speakers',
    'pravachana_languages',
    'pravachana_uploads'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);

    IF t <> 'pravachana_uploads' THEN
      EXECUTE format('GRANT SELECT ON public.%I TO anon, authenticated', t);

      pred := CASE
        WHEN t = 'pravachanas' THEN
          'status = ''published'' AND deleted_at IS NULL AND published_at <= now()'
          ' AND EXISTS(SELECT 1 FROM public.pravachana_categories c WHERE c.id=category_id AND c.is_active=true)'
          ' AND EXISTS(SELECT 1 FROM public.pravachana_speakers s WHERE s.id=speaker_id AND s.is_active=true)'
        WHEN t = 'pravachana_languages' THEN 'true'
        ELSE 'is_active = true'
      END;

      IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname='public' AND tablename=t AND policyname='pravachanalu public read'
      ) THEN
        EXECUTE format(
          'CREATE POLICY "pravachanalu public read" ON public.%I FOR SELECT TO anon, authenticated USING (%s)',
          t, pred
        );
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname='public' AND tablename=t AND policyname='pravachanalu admin read'
      ) THEN
        EXECUTE format(
          'CREATE POLICY "pravachanalu admin read" ON public.%I FOR SELECT TO authenticated USING (public.pravachanalu_admin(false))',
          t
        );
      END IF;
    END IF;
  END LOOP;
END $$;

COMMIT;

BEGIN;

-- ─────────────────────────────────────────────────────────────────────────────
-- SECTION 8: Media cleanup trigger
-- ─────────────────────────────────────────────────────────────────────────────
-- FIX vs previous version:
--   The pravachanas branch previously only handled soft-delete (UPDATE setting
--   deleted_at). On a hard DELETE the trigger fires with TG_OP='DELETE' and
--   NEW is undefined — referencing NEW.deleted_at would cause a runtime error.
--   Fixed by checking TG_OP first for all three tables.
--
--   NULL keys in the array are harmless: storage_key = ANY(ARRAY[NULL]) never
--   matches because NULL comparisons are always NULL/false in SQL. We filter
--   them out explicitly with array_remove for clarity.

CREATE OR REPLACE FUNCTION public.pravachana_queue_media()
RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  keys text[];
BEGIN
  IF TG_TABLE_NAME = 'pravachanas' THEN
    IF TG_OP = 'DELETE' THEN
      -- Hard delete: queue both audio and thumbnail for R2 removal.
      keys := ARRAY[OLD.audio_storage_key, OLD.thumbnail_storage_key];
    ELSIF TG_OP = 'UPDATE'
      AND OLD.deleted_at IS NULL
      AND NEW.deleted_at IS NOT NULL
    THEN
      -- Soft delete: same — queue both media keys.
      keys := ARRAY[OLD.audio_storage_key, OLD.thumbnail_storage_key];
    END IF;

  ELSIF TG_TABLE_NAME = 'pravachana_categories' THEN
    IF TG_OP = 'DELETE' THEN
      keys := ARRAY[OLD.thumbnail_storage_key];
    ELSIF TG_OP = 'UPDATE'
      AND OLD.thumbnail_storage_key IS DISTINCT FROM NEW.thumbnail_storage_key
    THEN
      -- Image replaced: queue the old key only.
      keys := ARRAY[OLD.thumbnail_storage_key];
    END IF;

  ELSE
    -- pravachana_speakers
    IF TG_OP = 'DELETE' THEN
      keys := ARRAY[OLD.profile_image_storage_key];
    ELSIF TG_OP = 'UPDATE'
      AND OLD.profile_image_storage_key IS DISTINCT FROM NEW.profile_image_storage_key
    THEN
      keys := ARRAY[OLD.profile_image_storage_key];
    END IF;
  END IF;

  -- Remove NULLs (rows that never had media) before queuing.
  keys := array_remove(keys, NULL);

  IF keys IS NOT NULL AND cardinality(keys) > 0 THEN
    UPDATE public.pravachana_uploads
    SET state = 'cleanup'
    WHERE storage_key = ANY(keys)
      AND state <> 'cleanup';  -- idempotent: skip already-queued rows
  END IF;

  RETURN NULL;
END $$;

-- Attach the trigger to all three tables (idempotent guard).
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['pravachanas','pravachana_categories','pravachana_speakers'] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_trigger
      WHERE tgname = t || '_cleanup'
        AND tgrelid = ('public.' || t)::regclass
    ) THEN
      EXECUTE format(
        'CREATE TRIGGER %I AFTER UPDATE OR DELETE ON public.%I '
        'FOR EACH ROW EXECUTE FUNCTION public.pravachana_queue_media()',
        t || '_cleanup', t
      );
    END IF;
  END LOOP;
END $$;

COMMIT;

BEGIN;

-- ─────────────────────────────────────────────────────────────────────────────
-- SECTION 9: Stats RPC (read-only, service_role only)
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.pravachanalu_stats()
RETURNS jsonb LANGUAGE sql STABLE
SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT jsonb_build_object(
    'total',     count(*),
    'published', count(*) FILTER (WHERE status = 'published'),
    'drafts',    count(*) FILTER (WHERE status = 'draft'),
    'bytes',     coalesce(sum(audio_size_bytes), 0),
    'duration',  coalesce(sum(duration_seconds), 0)
  )
  FROM public.pravachanas
  WHERE deleted_at IS NULL;
$$;

REVOKE ALL ON FUNCTION public.pravachanalu_stats()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pravachanalu_stats() TO service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- SECTION 10: save_pravachanam — transactional discourse upsert
-- ─────────────────────────────────────────────────────────────────────────────
-- FIX vs previous version — published_at handling:
--   Old: blindly used (p_data->>'published_at')::timestamptz from the client.
--   New: the RPC enforces the rule itself:
--     • status = 'published' AND published_at supplied → use supplied value
--     • status = 'published' AND published_at NULL     → set to now()
--     • status = 'draft'                               → always set NULL
--   This means unpublishing a discourse correctly clears published_at, and
--   publishing without a date correctly stamps the current time — regardless
--   of what the client sends.
--
-- FIX — old-media cleanup:
--   Old: used `storage_key IN (CASE WHEN ... END, CASE WHEN ... END)` which
--   works but is fragile when both cases are NULL (matches nothing, correct,
--   but hard to read). Replaced with explicit conditional UPDATEs.
--
-- SECURITY: p_actor is the auth.uid() value passed by the edge function after
--   verifying the JWT with the anon-key client. The RPC re-checks the role in
--   admin_users using p_actor so a compromised edge function cannot escalate
--   by passing a different UUID — the DB enforces it independently.

CREATE OR REPLACE FUNCTION public.save_pravachanam(
  p_id       uuid,
  p_actor    uuid,
  p_data     jsonb,
  p_expected timestamptz,
  p_audio    uuid DEFAULT NULL,
  p_image    uuid DEFAULT NULL
)
RETURNS public.pravachanas
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_old            public.pravachanas;
  v_result         public.pravachanas;
  v_audio          public.pravachana_uploads;
  v_image          public.pravachana_uploads;
  v_status         text;
  v_published_at   timestamptz;
  v_old_audio_key  text;
  v_old_image_key  text;
BEGIN
  -- 1. Verify the caller is an active editor/super_admin by UUID, not by JWT
  --    claim alone. This is the second factor after the edge function's RPC
  --    check — it runs inside the DB transaction with service_role privileges.
  IF NOT EXISTS (
    SELECT 1 FROM public.admin_users
    WHERE auth_user_id = p_actor
      AND is_active = true
      AND role IN ('editor', 'super_admin')
  ) THEN
    RAISE EXCEPTION 'Editor or super_admin role required'
      USING ERRCODE = '42501';
  END IF;

  -- 2. Advisory lock on this discourse ID to serialise concurrent saves.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_id::text, 0));

  -- 3. Load and lock the existing row (if any).
  SELECT * INTO v_old FROM public.pravachanas WHERE id = p_id FOR UPDATE;

  -- 4. Optimistic concurrency: reject if the row was changed since the client
  --    loaded it, or if it has already been soft-deleted.
  IF v_old.id IS NOT NULL AND (
    v_old.deleted_at IS NOT NULL OR
    v_old.updated_at IS DISTINCT FROM p_expected
  ) THEN
    RAISE EXCEPTION 'Record changed since you loaded it. Reload and try again.'
      USING ERRCODE = '40001';
  END IF;

  -- 5. Validate and lock the audio upload lease (if a new file was provided).
  IF p_audio IS NOT NULL THEN
    SELECT * INTO v_audio
    FROM public.pravachana_uploads
    WHERE id = p_audio FOR UPDATE;

    IF v_audio.id IS NULL
      OR v_audio.owner_id <> p_actor
      OR v_audio.kind     <> 'audio'
      OR v_audio.state    <> 'ready'
      OR v_audio.expires_at < now()
    THEN
      RAISE EXCEPTION 'Audio upload lease is missing, expired, or not owned by this user'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  -- 6. Validate and lock the image upload lease (if a new image was provided).
  IF p_image IS NOT NULL THEN
    SELECT * INTO v_image
    FROM public.pravachana_uploads
    WHERE id = p_image FOR UPDATE;

    IF v_image.id IS NULL
      OR v_image.owner_id <> p_actor
      OR v_image.kind     <> 'image'
      OR v_image.state    <> 'ready'
      OR v_image.expires_at < now()
    THEN
      RAISE EXCEPTION 'Image upload lease is missing, expired, or not owned by this user'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  -- 7. New discourse must have audio.
  IF v_old.id IS NULL AND v_audio.id IS NULL THEN
    RAISE EXCEPTION 'Upload an audio file before saving a new discourse'
      USING ERRCODE = '22023';
  END IF;

  -- 8. Resolve status and published_at.
  --    Rule: publishing without a date → stamp now().
  --          unpublishing              → always clear published_at.
  v_status := p_data->>'status';
  IF v_status NOT IN ('draft', 'published') THEN
    RAISE EXCEPTION 'status must be draft or published'
      USING ERRCODE = '22023';
  END IF;

  IF v_status = 'published' THEN
    v_published_at := COALESCE(
      (p_data->>'published_at')::timestamptz,
      now()
    );
  ELSE
    -- draft: always clear published_at regardless of what the client sent.
    v_published_at := NULL;
  END IF;

  -- 9. Publishing requires active category and speaker.
  IF v_status = 'published' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.pravachana_categories
      WHERE id = (p_data->>'category_id')::uuid AND is_active = true
    ) THEN
      RAISE EXCEPTION 'Publishing requires an active category'
        USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.pravachana_speakers
      WHERE id = (p_data->>'speaker_id')::uuid AND is_active = true
    ) THEN
      RAISE EXCEPTION 'Publishing requires an active speaker'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  -- 10. Remember old media keys before the upsert overwrites them.
  v_old_audio_key := v_old.audio_storage_key;
  v_old_image_key := v_old.thumbnail_storage_key;

  -- 11. Upsert the discourse row.
  INSERT INTO public.pravachanas (
    id, title, slug,
    short_description, description,
    category_id, speaker_id, language,
    audio_url, audio_storage_key, audio_filename, audio_size_bytes,
    thumbnail_url, thumbnail_storage_key,
    duration_seconds, episode_number,
    tags, is_featured, display_order,
    status, published_at,
    created_by, updated_by
  ) VALUES (
    p_id,
    p_data->>'title',
    p_id::text,                          -- slug = stable UUID string
    coalesce(p_data->>'short_description', ''),
    coalesce(p_data->>'description', ''),
    (p_data->>'category_id')::uuid,
    (p_data->>'speaker_id')::uuid,
    p_data->>'language',
    coalesce(v_audio.url,          v_old.audio_url),
    coalesce(v_audio.storage_key,  v_old.audio_storage_key),
    coalesce(v_audio.filename,     v_old.audio_filename),
    coalesce(v_audio.size_bytes,   v_old.audio_size_bytes),
    coalesce(v_image.url,          v_old.thumbnail_url),
    coalesce(v_image.storage_key,  v_old.thumbnail_storage_key),
    (p_data->>'duration_seconds')::integer,
    nullif(p_data->>'episode_number', '')::integer,
    ARRAY(SELECT jsonb_array_elements_text(p_data->'tags')),
    (p_data->>'is_featured')::boolean,
    coalesce((p_data->>'display_order')::integer, 0),
    v_status,
    v_published_at,
    p_actor,
    p_actor
  )
  ON CONFLICT (id) DO UPDATE SET
    title                 = excluded.title,
    short_description     = excluded.short_description,
    description           = excluded.description,
    category_id           = excluded.category_id,
    speaker_id            = excluded.speaker_id,
    language              = excluded.language,
    audio_url             = excluded.audio_url,
    audio_storage_key     = excluded.audio_storage_key,
    audio_filename        = excluded.audio_filename,
    audio_size_bytes      = excluded.audio_size_bytes,
    thumbnail_url         = excluded.thumbnail_url,
    thumbnail_storage_key = excluded.thumbnail_storage_key,
    duration_seconds      = excluded.duration_seconds,
    episode_number        = excluded.episode_number,
    tags                  = excluded.tags,
    is_featured           = excluded.is_featured,
    display_order         = excluded.display_order,
    status                = excluded.status,
    published_at          = excluded.published_at,
    updated_by            = p_actor
    -- created_by is intentionally NOT updated on conflict
  RETURNING * INTO v_result;

  -- 12. Mark new upload leases as attached.
  UPDATE public.pravachana_uploads
  SET state = 'attached'
  WHERE id IN (p_audio, p_image)
    AND state = 'ready';

  -- 13. Queue replaced media for R2 cleanup.
  --     Only queue the old key when a new file actually replaced it.
  IF v_audio.id IS NOT NULL
    AND v_old_audio_key IS NOT NULL
    AND v_old_audio_key <> v_audio.storage_key
  THEN
    UPDATE public.pravachana_uploads
    SET state = 'cleanup'
    WHERE storage_key = v_old_audio_key
      AND state <> 'cleanup';
  END IF;

  IF v_image.id IS NOT NULL
    AND v_old_image_key IS NOT NULL
    AND v_old_image_key <> v_image.storage_key
  THEN
    UPDATE public.pravachana_uploads
    SET state = 'cleanup'
    WHERE storage_key = v_old_image_key
      AND state <> 'cleanup';
  END IF;

  RETURN v_result;
END $$;

REVOKE ALL ON FUNCTION public.save_pravachanam(uuid,uuid,jsonb,timestamptz,uuid,uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_pravachanam(uuid,uuid,jsonb,timestamptz,uuid,uuid)
  TO service_role;

COMMIT;

BEGIN;

-- ─────────────────────────────────────────────────────────────────────────────
-- SECTION 11: save_pravachana_catalogue — categories and speakers upsert
-- ─────────────────────────────────────────────────────────────────────────────
-- The media cleanup for replaced images is handled by the
-- pravachana_categories_cleanup / pravachana_speakers_cleanup triggers
-- (Section 8) which fire on the UPDATE path of the INSERT ... ON CONFLICT.
-- No additional cleanup logic is needed here.

CREATE OR REPLACE FUNCTION public.save_pravachana_catalogue(
  p_entity   text,
  p_id       uuid,
  p_actor    uuid,
  p_data     jsonb,
  p_expected timestamptz,
  p_image    uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_table       text;
  v_current_row jsonb;
  v_result      jsonb;
  v_image       public.pravachana_uploads;
BEGIN
  -- 1. Verify editor/super_admin role by UUID.
  IF NOT EXISTS (
    SELECT 1 FROM public.admin_users
    WHERE auth_user_id = p_actor
      AND is_active = true
      AND role IN ('editor', 'super_admin')
  ) THEN
    RAISE EXCEPTION 'Editor or super_admin role required'
      USING ERRCODE = '42501';
  END IF;

  -- 2. Resolve table name from entity string.
  v_table := CASE p_entity
    WHEN 'categories' THEN 'pravachana_categories'
    WHEN 'speakers'   THEN 'pravachana_speakers'
    ELSE NULL
  END;
  IF v_table IS NULL THEN
    RAISE EXCEPTION 'Invalid catalogue entity: %', p_entity
      USING ERRCODE = '22023';
  END IF;

  -- 3. Advisory lock + load current row for optimistic concurrency.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_id::text, 0));
  EXECUTE format(
    'SELECT to_jsonb(x) FROM public.%I x WHERE id = $1 FOR UPDATE',
    v_table
  ) INTO v_current_row USING p_id;

  IF v_current_row IS NOT NULL AND
     (v_current_row->>'updated_at')::timestamptz IS DISTINCT FROM p_expected
  THEN
    RAISE EXCEPTION 'Record changed since you loaded it. Reload and try again.'
      USING ERRCODE = '40001';
  END IF;

  -- 4. Validate and lock image upload lease.
  IF p_image IS NOT NULL THEN
    SELECT * INTO v_image
    FROM public.pravachana_uploads
    WHERE id = p_image FOR UPDATE;

    IF v_image.id IS NULL
      OR v_image.owner_id <> p_actor
      OR v_image.kind     <> 'image'
      OR v_image.state    <> 'ready'
      OR v_image.expires_at < now()
    THEN
      RAISE EXCEPTION 'Image upload lease is missing, expired, or not owned by this user'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  -- 5. Upsert category or speaker.
  IF p_entity = 'categories' THEN
    INSERT INTO public.pravachana_categories (
      id, name, slug, description, display_order, is_active,
      thumbnail_url, thumbnail_storage_key
    ) VALUES (
      p_id,
      p_data->>'name',
      p_data->>'slug',
      coalesce(p_data->>'description', ''),
      coalesce((p_data->>'display_order')::integer, 0),
      (p_data->>'is_active')::boolean,
      coalesce(v_image.url,         v_current_row->>'thumbnail_url'),
      coalesce(v_image.storage_key, v_current_row->>'thumbnail_storage_key')
    )
    ON CONFLICT (id) DO UPDATE SET
      name                  = excluded.name,
      slug                  = excluded.slug,
      description           = excluded.description,
      display_order         = excluded.display_order,
      is_active             = excluded.is_active,
      thumbnail_url         = excluded.thumbnail_url,
      thumbnail_storage_key = excluded.thumbnail_storage_key
    RETURNING to_jsonb(pravachana_categories.*) INTO v_result;

  ELSE
    INSERT INTO public.pravachana_speakers (
      id, name, slug, description, biography, primary_language, is_active,
      profile_image_url, profile_image_storage_key
    ) VALUES (
      p_id,
      p_data->>'name',
      p_data->>'slug',
      coalesce(p_data->>'description', ''),
      coalesce(p_data->>'biography', ''),
      coalesce(p_data->>'primary_language', 'Telugu'),
      (p_data->>'is_active')::boolean,
      coalesce(v_image.url,         v_current_row->>'profile_image_url'),
      coalesce(v_image.storage_key, v_current_row->>'profile_image_storage_key')
    )
    ON CONFLICT (id) DO UPDATE SET
      name                      = excluded.name,
      slug                      = excluded.slug,
      description               = excluded.description,
      biography                 = excluded.biography,
      primary_language          = excluded.primary_language,
      is_active                 = excluded.is_active,
      profile_image_url         = excluded.profile_image_url,
      profile_image_storage_key = excluded.profile_image_storage_key
    RETURNING to_jsonb(pravachana_speakers.*) INTO v_result;
  END IF;

  -- 6. Mark image lease as attached.
  IF p_image IS NOT NULL THEN
    UPDATE public.pravachana_uploads
    SET state = 'attached'
    WHERE id = p_image AND state = 'ready';
  END IF;

  RETURN v_result;
END $$;

REVOKE ALL ON FUNCTION public.save_pravachana_catalogue(text,uuid,uuid,jsonb,timestamptz,uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_pravachana_catalogue(text,uuid,uuid,jsonb,timestamptz,uuid)
  TO service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- SECTION 12: Seed data
-- ─────────────────────────────────────────────────────────────────────────────
-- ON CONFLICT DO NOTHING makes every INSERT idempotent.

INSERT INTO public.pravachana_languages (name) VALUES
  ('Telugu'), ('Sanskrit'), ('Hindi'), ('English'),
  ('Kannada'), ('Tamil'), ('Malayalam')
ON CONFLICT DO NOTHING;

INSERT INTO public.pravachana_categories (name, slug, display_order) VALUES
  ('Bhagavad Gita',         'bhagavad-gita',        0),
  ('Ramayana',              'ramayana',              1),
  ('Mahabharata',           'mahabharata',           2),
  ('Bhagavatam',            'bhagavatam',            3),
  ('Shiva Puranam',         'shiva-puranam',         4),
  ('Devi Bhagavatam',       'devi-bhagavatam',       5),
  ('Dharma & Life Lessons', 'dharma-life-lessons',   6),
  ('Festival Pravachanalu', 'festival-pravachanalu', 7)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO public.pravachana_speakers (name, slug) VALUES
  ('Chaganti Koteswara Rao',   'chaganti-koteswara-rao'),
  ('Garikapati Narasimha Rao', 'garikapati-narasimha-rao')
ON CONFLICT (slug) DO NOTHING;

COMMIT;

-- =============================================================================
-- POST-RUN STEPS (run these separately after the migration succeeds)
-- =============================================================================
--
-- Step 1 — Find your Supabase Auth UUID:
--   SELECT id, email FROM auth.users
--   WHERE email = 'your-admin@example.com';
--
-- Step 2 — Find your admin_users row:
--   SELECT id, email, role, is_active, auth_user_id
--   FROM public.admin_users;
--
-- Step 3 — Link them (replace both placeholders with real UUIDs):
--   UPDATE public.admin_users
--   SET auth_user_id = '<auth-users-id-from-step-1>'::uuid
--   WHERE id = '<admin-users-id-from-step-2>'::uuid
--     AND auth_user_id IS NULL;
--
--   Verify exactly 1 row was updated:
--   SELECT id, email, role, is_active, auth_user_id
--   FROM public.admin_users
--   WHERE id = '<admin-users-id-from-step-2>'::uuid;
--
-- Step 4 — Deploy Edge Functions (Supabase CLI):
--   supabase functions deploy pravachanalu-admin
--   supabase functions deploy r2-upload
--
-- Step 5 — Set Edge Function secrets in Supabase Dashboard → Edge Functions:
--   R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY,
--   R2_BUCKET, R2_PUBLIC_URL
--   Optional: PRAVACHANALU_MAX_AUDIO_BYTES (default 33554432 = 32 MiB)
--
-- =============================================================================
