-- =============================================================================
-- RUN THIS IN: Supabase Dashboard → SQL Editor → New query → Paste → Run
-- Project: yzsfbxvygvxcbyipjzjo.supabase.co
--
-- This is the COMPLETE migration for Pravachanalu Management.
-- It is safe to run multiple times (fully idempotent).
-- Do NOT run the ROLLBACK file alongside this.
-- =============================================================================

BEGIN;

-- ─── Step 1: Link admin_users to auth.users ───────────────────────────────────
-- Adds auth_user_id column so the pravachanalu_admin() RPC can verify identity.
ALTER TABLE public.admin_users
  ADD COLUMN IF NOT EXISTS auth_user_id uuid REFERENCES auth.users(id);

CREATE UNIQUE INDEX IF NOT EXISTS admin_users_auth_user_id_unique
  ON public.admin_users(auth_user_id);

-- ─── Step 2: Guard trigger — prevents self-linking via browser ────────────────
CREATE OR REPLACE FUNCTION public.guard_admin_auth_link()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF current_user NOT IN ('postgres','supabase_admin','service_role') AND
    ((TG_OP='INSERT' AND NEW.auth_user_id IS NOT NULL) OR
     (TG_OP='UPDATE' AND NEW.auth_user_id IS DISTINCT FROM OLD.auth_user_id)) THEN
    RAISE EXCEPTION 'Only a trusted server or database owner may link administrator identities'
      USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;

DO $$ BEGIN
  IF NOT EXISTS(
    SELECT 1 FROM pg_trigger
    WHERE tgname='guard_admin_auth_link'
      AND tgrelid='public.admin_users'::regclass
  ) THEN
    CREATE TRIGGER guard_admin_auth_link
      BEFORE INSERT OR UPDATE ON public.admin_users
      FOR EACH ROW EXECUTE FUNCTION public.guard_admin_auth_link();
  END IF;
END $$;

-- ─── Step 3: Permission RPC ───────────────────────────────────────────────────
-- Called by the edge function to verify the logged-in admin has access.
-- p_write=false → viewer/editor/super_admin can read
-- p_write=true  → editor/super_admin can write
CREATE OR REPLACE FUNCTION public.pravachanalu_admin(p_write boolean DEFAULT false)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT EXISTS(
    SELECT 1 FROM public.admin_users a
    JOIN auth.users u ON u.id = a.auth_user_id
    WHERE a.auth_user_id = auth.uid()
      AND u.email_confirmed_at IS NOT NULL
      AND a.is_active
      AND a.role IN ('viewer','editor','super_admin')
      AND (NOT p_write OR a.role IN ('editor','super_admin'))
  );
$$;
REVOKE ALL ON FUNCTION public.pravachanalu_admin(boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.pravachanalu_admin(boolean) TO authenticated;

-- ─── Step 4: Tables ───────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.pravachana_categories (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  name             text        NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 200),
  slug             text        UNIQUE NOT NULL CHECK(slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  description      text        NOT NULL DEFAULT '',
  thumbnail_url    text,
  thumbnail_storage_key text,
  display_order    integer     NOT NULL DEFAULT 0 CHECK(display_order >= 0),
  is_active        boolean     NOT NULL DEFAULT true,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.pravachana_speakers (
  id                       uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  name                     text        NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 200),
  slug                     text        UNIQUE NOT NULL CHECK(slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  biography                text        NOT NULL DEFAULT '',
  description              text        NOT NULL DEFAULT '',
  profile_image_url        text,
  profile_image_storage_key text,
  primary_language         text        NOT NULL DEFAULT 'Telugu',
  is_active                boolean     NOT NULL DEFAULT true,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.pravachana_languages (
  name text PRIMARY KEY CHECK(length(trim(name)) BETWEEN 1 AND 80)
);

CREATE TABLE IF NOT EXISTS public.pravachanas (
  id                    uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  title                 text        NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 300),
  slug                  text        UNIQUE NOT NULL,
  short_description     text        NOT NULL DEFAULT '' CHECK(length(short_description) <= 1000),
  description           text        NOT NULL DEFAULT '' CHECK(length(description) <= 30000),
  category_id           uuid        NOT NULL REFERENCES public.pravachana_categories(id) ON DELETE RESTRICT,
  speaker_id            uuid        NOT NULL REFERENCES public.pravachana_speakers(id) ON DELETE RESTRICT,
  language              text        NOT NULL REFERENCES public.pravachana_languages(name),
  audio_url             text        NOT NULL CHECK(audio_url LIKE 'https://%'),
  audio_storage_key     text        NOT NULL UNIQUE CHECK(audio_storage_key LIKE 'pravachanalu/%'),
  audio_filename        text        NOT NULL,
  audio_size_bytes      bigint      NOT NULL CHECK(audio_size_bytes > 0),
  thumbnail_url         text        CHECK(thumbnail_url LIKE 'https://%'),
  thumbnail_storage_key text        UNIQUE,
  duration_seconds      integer     NOT NULL DEFAULT 0 CHECK(duration_seconds >= 0),
  episode_number        integer     CHECK(episode_number >= 0),
  tags                  text[]      NOT NULL DEFAULT '{}' CHECK(cardinality(tags) <= 30),
  is_featured           boolean     NOT NULL DEFAULT false,
  display_order         integer     NOT NULL DEFAULT 0 CHECK(display_order >= 0),
  status                text        NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','published')),
  published_at          timestamptz,
  created_by            uuid        REFERENCES auth.users(id),
  updated_by            uuid        REFERENCES auth.users(id),
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  deleted_at            timestamptz,
  CHECK(status <> 'published' OR published_at IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS public.pravachana_uploads (
  id            uuid        PRIMARY KEY,
  owner_id      uuid        NOT NULL REFERENCES auth.users(id),
  kind          text        NOT NULL CHECK(kind IN ('audio','image')),
  staging_key   text        NOT NULL UNIQUE,
  storage_key   text        NOT NULL UNIQUE,
  url           text        NOT NULL,
  filename      text        NOT NULL,
  content_type  text        NOT NULL,
  size_bytes    bigint      NOT NULL CHECK(size_bytes > 0),
  state         text        NOT NULL DEFAULT 'pending'
                            CHECK(state IN ('pending','uploading','ready','attached','cleanup')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL DEFAULT now() + interval '24 hours',
  cleanup_error text
);

-- ─── Step 5: Indexes ──────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS pravachanas_catalog_idx
  ON public.pravachanas(status, created_at DESC, id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS pravachanas_category_idx
  ON public.pravachanas(category_id, status) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS pravachanas_speaker_idx
  ON public.pravachanas(speaker_id, status) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS pravachanas_language_idx
  ON public.pravachanas(language, status) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS pravachana_upload_cleanup_idx
  ON public.pravachana_uploads(state, expires_at);

-- ─── Step 6: updated_at triggers ─────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.pravachana_touch()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN NEW.updated_at = clock_timestamp(); RETURN NEW; END $$;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['pravachanas','pravachana_categories','pravachana_speakers'] LOOP
    IF NOT EXISTS(
      SELECT 1 FROM pg_trigger
      WHERE tgname = t||'_touch' AND tgrelid = ('public.'||t)::regclass
    ) THEN
      EXECUTE format(
        'CREATE TRIGGER %I BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.pravachana_touch()',
        t||'_touch', t
      );
    END IF;
  END LOOP;
END $$;

-- ─── Step 7: RLS ──────────────────────────────────────────────────────────────
DO $$ DECLARE t text; pred text; BEGIN
  FOREACH t IN ARRAY ARRAY['pravachanas','pravachana_categories','pravachana_speakers','pravachana_languages','pravachana_uploads'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
    IF t <> 'pravachana_uploads' THEN
      EXECUTE format('GRANT SELECT ON public.%I TO anon, authenticated', t);
      pred := CASE
        WHEN t = 'pravachanas' THEN
          'status=''published'' AND deleted_at IS NULL AND published_at <= now()
           AND EXISTS(SELECT 1 FROM public.pravachana_categories c WHERE c.id=category_id AND c.is_active)
           AND EXISTS(SELECT 1 FROM public.pravachana_speakers s WHERE s.id=speaker_id AND s.is_active)'
        WHEN t = 'pravachana_languages' THEN 'true'
        ELSE 'is_active'
      END;
      IF NOT EXISTS(
        SELECT 1 FROM pg_policies
        WHERE schemaname='public' AND tablename=t AND policyname='pravachanalu public read'
      ) THEN
        EXECUTE format(
          'CREATE POLICY "pravachanalu public read" ON public.%I FOR SELECT TO anon, authenticated USING (%s)',
          t, pred
        );
      END IF;
      IF NOT EXISTS(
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

-- ─── Step 8: Media cleanup trigger ───────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.pravachana_queue_media()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE keys text[];
BEGIN
  IF TG_TABLE_NAME = 'pravachanas' THEN
    IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN
      keys := ARRAY[OLD.audio_storage_key, OLD.thumbnail_storage_key];
    END IF;
  ELSIF TG_TABLE_NAME = 'pravachana_categories' THEN
    IF TG_OP = 'DELETE' OR OLD.thumbnail_storage_key IS DISTINCT FROM NEW.thumbnail_storage_key THEN
      keys := ARRAY[OLD.thumbnail_storage_key];
    END IF;
  ELSE
    IF TG_OP = 'DELETE' OR OLD.profile_image_storage_key IS DISTINCT FROM NEW.profile_image_storage_key THEN
      keys := ARRAY[OLD.profile_image_storage_key];
    END IF;
  END IF;
  UPDATE public.pravachana_uploads SET state = 'cleanup' WHERE storage_key = ANY(keys);
  RETURN NULL;
END $$;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['pravachanas','pravachana_categories','pravachana_speakers'] LOOP
    IF NOT EXISTS(
      SELECT 1 FROM pg_trigger
      WHERE tgname = t||'_cleanup' AND tgrelid = ('public.'||t)::regclass
    ) THEN
      EXECUTE format(
        'CREATE TRIGGER %I AFTER UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.pravachana_queue_media()',
        t||'_cleanup', t
      );
    END IF;
  END LOOP;
END $$;

-- ─── Step 9: Stats RPC ────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.pravachanalu_stats()
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT jsonb_build_object(
    'total',     count(*),
    'published', count(*) FILTER(WHERE status = 'published'),
    'drafts',    count(*) FILTER(WHERE status = 'draft'),
    'bytes',     coalesce(sum(audio_size_bytes), 0),
    'duration',  coalesce(sum(duration_seconds), 0)
  )
  FROM public.pravachanas WHERE deleted_at IS NULL;
$$;
REVOKE ALL ON FUNCTION public.pravachanalu_stats() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pravachanalu_stats() TO service_role;

-- ─── Step 10: Transactional save RPC for discourses ──────────────────────────
CREATE OR REPLACE FUNCTION public.save_pravachanam(
  p_id       uuid,
  p_actor    uuid,
  p_data     jsonb,
  p_expected timestamptz,
  p_audio    uuid DEFAULT NULL,
  p_image    uuid DEFAULT NULL
)
RETURNS public.pravachanas LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  old    public.pravachanas;
  result public.pravachanas;
  a      public.pravachana_uploads;
  i      public.pravachana_uploads;
BEGIN
  IF NOT EXISTS(
    SELECT 1 FROM public.admin_users
    WHERE auth_user_id = p_actor AND is_active AND role IN ('editor','super_admin')
  ) THEN RAISE EXCEPTION 'Editor required'; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_id::text, 0));
  SELECT * INTO old FROM public.pravachanas WHERE id = p_id FOR UPDATE;

  IF old.id IS NOT NULL AND (old.deleted_at IS NOT NULL OR old.updated_at IS DISTINCT FROM p_expected) THEN
    RAISE EXCEPTION 'Record changed. Reload before saving.';
  END IF;

  IF p_audio IS NOT NULL THEN
    SELECT * INTO a FROM public.pravachana_uploads WHERE id = p_audio FOR UPDATE;
    IF a.id IS NULL OR a.owner_id <> p_actor OR a.kind <> 'audio' OR a.state <> 'ready' OR a.expires_at < now() THEN
      RAISE EXCEPTION 'Audio upload is not ready';
    END IF;
  END IF;

  IF p_image IS NOT NULL THEN
    SELECT * INTO i FROM public.pravachana_uploads WHERE id = p_image FOR UPDATE;
    IF i.id IS NULL OR i.owner_id <> p_actor OR i.kind <> 'image' OR i.state <> 'ready' OR i.expires_at < now() THEN
      RAISE EXCEPTION 'Image upload is not ready';
    END IF;
  END IF;

  IF old.id IS NULL AND a.id IS NULL THEN RAISE EXCEPTION 'Upload audio first'; END IF;

  IF p_data->>'status' = 'published' AND (
    NOT EXISTS(SELECT 1 FROM public.pravachana_categories WHERE id = (p_data->>'category_id')::uuid AND is_active) OR
    NOT EXISTS(SELECT 1 FROM public.pravachana_speakers   WHERE id = (p_data->>'speaker_id')::uuid   AND is_active)
  ) THEN RAISE EXCEPTION 'Publishing requires an active category and speaker'; END IF;

  INSERT INTO public.pravachanas(
    id, title, slug, short_description, description,
    category_id, speaker_id, language,
    audio_url, audio_storage_key, audio_filename, audio_size_bytes,
    thumbnail_url, thumbnail_storage_key,
    duration_seconds, episode_number, tags, is_featured, display_order,
    status, published_at, created_by, updated_by
  ) VALUES (
    p_id,
    p_data->>'title',
    p_id::text,
    p_data->>'short_description',
    p_data->>'description',
    (p_data->>'category_id')::uuid,
    (p_data->>'speaker_id')::uuid,
    p_data->>'language',
    coalesce(a.url,              old.audio_url),
    coalesce(a.storage_key,      old.audio_storage_key),
    coalesce(a.filename,         old.audio_filename),
    coalesce(a.size_bytes,       old.audio_size_bytes),
    coalesce(i.url,              old.thumbnail_url),
    coalesce(i.storage_key,      old.thumbnail_storage_key),
    (p_data->>'duration_seconds')::integer,
    (p_data->>'episode_number')::integer,
    ARRAY(SELECT jsonb_array_elements_text(p_data->'tags')),
    (p_data->>'is_featured')::boolean,
    (p_data->>'display_order')::integer,
    p_data->>'status',
    (p_data->>'published_at')::timestamptz,
    p_actor,
    p_actor
  )
  ON CONFLICT(id) DO UPDATE SET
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
  RETURNING * INTO result;

  UPDATE public.pravachana_uploads SET state = 'attached' WHERE id IN (p_audio, p_image);
  UPDATE public.pravachana_uploads SET state = 'cleanup'
    WHERE storage_key IN (
      CASE WHEN a.id IS NOT NULL THEN old.audio_storage_key END,
      CASE WHEN i.id IS NOT NULL THEN old.thumbnail_storage_key END
    );

  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.save_pravachanam(uuid,uuid,jsonb,timestamptz,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_pravachanam(uuid,uuid,jsonb,timestamptz,uuid,uuid) TO service_role;

-- ─── Step 11: Transactional save RPC for categories / speakers ───────────────
CREATE OR REPLACE FUNCTION public.save_pravachana_catalogue(
  p_entity   text,
  p_id       uuid,
  p_actor    uuid,
  p_data     jsonb,
  p_expected timestamptz,
  p_image    uuid DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  t           text;
  current_row jsonb;
  result      jsonb;
  i           public.pravachana_uploads;
BEGIN
  IF NOT EXISTS(
    SELECT 1 FROM public.admin_users
    WHERE auth_user_id = p_actor AND is_active AND role IN ('editor','super_admin')
  ) THEN RAISE EXCEPTION 'Editor required'; END IF;

  t := CASE p_entity
    WHEN 'categories' THEN 'pravachana_categories'
    WHEN 'speakers'   THEN 'pravachana_speakers'
  END;
  IF t IS NULL THEN RAISE EXCEPTION 'Invalid section'; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_id::text, 0));
  EXECUTE format('SELECT to_jsonb(x) FROM public.%I x WHERE id=$1 FOR UPDATE', t)
    INTO current_row USING p_id;

  IF current_row IS NOT NULL AND
     (current_row->>'updated_at')::timestamptz IS DISTINCT FROM p_expected THEN
    RAISE EXCEPTION 'Record changed. Reload before saving.';
  END IF;

  IF p_image IS NOT NULL THEN
    SELECT * INTO i FROM public.pravachana_uploads WHERE id = p_image FOR UPDATE;
    IF i.id IS NULL OR i.owner_id <> p_actor OR i.kind <> 'image' OR i.state <> 'ready' OR i.expires_at < now() THEN
      RAISE EXCEPTION 'Image upload is not ready';
    END IF;
  END IF;

  IF p_entity = 'categories' THEN
    INSERT INTO public.pravachana_categories(
      id, name, slug, description, display_order, is_active,
      thumbnail_url, thumbnail_storage_key
    ) VALUES (
      p_id,
      p_data->>'name',
      p_data->>'slug',
      p_data->>'description',
      (p_data->>'display_order')::integer,
      (p_data->>'is_active')::boolean,
      coalesce(i.url,          current_row->>'thumbnail_url'),
      coalesce(i.storage_key,  current_row->>'thumbnail_storage_key')
    )
    ON CONFLICT(id) DO UPDATE SET
      name                  = excluded.name,
      slug                  = excluded.slug,
      description           = excluded.description,
      display_order         = excluded.display_order,
      is_active             = excluded.is_active,
      thumbnail_url         = excluded.thumbnail_url,
      thumbnail_storage_key = excluded.thumbnail_storage_key
    RETURNING to_jsonb(pravachana_categories.*) INTO result;
  ELSE
    INSERT INTO public.pravachana_speakers(
      id, name, slug, description, biography, primary_language, is_active,
      profile_image_url, profile_image_storage_key
    ) VALUES (
      p_id,
      p_data->>'name',
      p_data->>'slug',
      p_data->>'description',
      p_data->>'biography',
      p_data->>'primary_language',
      (p_data->>'is_active')::boolean,
      coalesce(i.url,          current_row->>'profile_image_url'),
      coalesce(i.storage_key,  current_row->>'profile_image_storage_key')
    )
    ON CONFLICT(id) DO UPDATE SET
      name                      = excluded.name,
      slug                      = excluded.slug,
      description               = excluded.description,
      biography                 = excluded.biography,
      primary_language          = excluded.primary_language,
      is_active                 = excluded.is_active,
      profile_image_url         = excluded.profile_image_url,
      profile_image_storage_key = excluded.profile_image_storage_key
    RETURNING to_jsonb(pravachana_speakers.*) INTO result;
  END IF;

  UPDATE public.pravachana_uploads SET state = 'attached' WHERE id = p_image;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.save_pravachana_catalogue(text,uuid,uuid,jsonb,timestamptz,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_pravachana_catalogue(text,uuid,uuid,jsonb,timestamptz,uuid) TO service_role;

-- ─── Step 12: Seed data ───────────────────────────────────────────────────────
INSERT INTO public.pravachana_languages(name) VALUES
  ('Telugu'),('Sanskrit'),('Hindi'),('English'),('Kannada'),('Tamil'),('Malayalam')
ON CONFLICT DO NOTHING;

INSERT INTO public.pravachana_categories(name, slug, display_order) VALUES
  ('Bhagavad Gita',          'bhagavad-gita',        0),
  ('Ramayana',               'ramayana',              1),
  ('Mahabharata',            'mahabharata',           2),
  ('Bhagavatam',             'bhagavatam',            3),
  ('Shiva Puranam',          'shiva-puranam',         4),
  ('Devi Bhagavatam',        'devi-bhagavatam',       5),
  ('Dharma & Life Lessons',  'dharma-life-lessons',   6),
  ('Festival Pravachanalu',  'festival-pravachanalu', 7)
ON CONFLICT(slug) DO NOTHING;

INSERT INTO public.pravachana_speakers(name, slug) VALUES
  ('Chaganti Koteswara Rao',    'chaganti-koteswara-rao'),
  ('Garikapati Narasimha Rao',  'garikapati-narasimha-rao')
ON CONFLICT(slug) DO NOTHING;

COMMIT;

-- =============================================================================
-- AFTER RUNNING THE ABOVE — link your admin account (run separately):
-- =============================================================================
--
-- 1. Find your auth.users id:
--    SELECT id, email FROM auth.users WHERE email = 'your-admin@email.com';
--
-- 2. Find your admin_users id:
--    SELECT id, email, role FROM public.admin_users;
--
-- 3. Link them (replace both UUIDs with real values from steps 1 & 2):
--    UPDATE public.admin_users
--    SET auth_user_id = '<auth-users-uuid-from-step-1>'::uuid
--    WHERE id = '<admin-users-uuid-from-step-2>'::uuid
--      AND auth_user_id IS NULL;
--
--    -- Verify exactly 1 row was updated:
--    SELECT id, email, role, auth_user_id FROM public.admin_users;
--
-- =============================================================================
