-- READ ONLY. Run before migration 037; retain results for rollback review.
-- 1. Must return zero rows. No automatic cleanup is provided.
SELECT p.id, p.name, p.category, p.meditation_category_id
FROM public.sadhana_practices p
LEFT JOIN public.meditation_categories c ON c.id = p.meditation_category_id
WHERE p.meditation_category_id IS NOT NULL AND c.id IS NULL;

-- 2. Existing relationships, uniqueness, checks and validation state.
SELECT conrelid::regclass AS table_name, conname, contype, convalidated,
       pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid IN (
  'public.sadhana_practices'::regclass,
  'public.meditation_categories'::regclass,
  'public.meditation_stages'::regclass,
  'public.meditation_practices'::regclass,
  'public.meditation_practice_translations'::regclass,
  'public.meditation_audio_assets'::regclass,
  'public.meditation_session_phases'::regclass,
  'public.meditation_stage_practices'::regclass
)
ORDER BY table_name, conname;

-- 3. Full column inventory for the eight tables (including defaults/types).
SELECT table_name, column_name, data_type, udt_name, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name IN (
  'sadhana_practices', 'meditation_categories', 'meditation_stages',
  'meditation_practices', 'meditation_practice_translations',
  'meditation_audio_assets', 'meditation_session_phases', 'meditation_stage_practices'
)
ORDER BY table_name, ordinal_position;

-- 4. Index inventory, including standalone unique indexes omitted by some
-- schema exports. Existing upserts require non-partial, valid, immediate
-- unique indexes on translations(practice_id, language_code) and
-- stage_practices(stage_id, practice_id). Migration 021 declares both.
SELECT i.indrelid::regclass AS table_name, i.indexrelid::regclass AS index_name,
       i.indisunique, i.indisvalid, i.indimmediate,
       pg_get_indexdef(i.indexrelid) AS definition
FROM pg_index i
WHERE i.indrelid IN (
  'public.sadhana_practices'::regclass,
  'public.meditation_categories'::regclass,
  'public.meditation_stages'::regclass,
  'public.meditation_practices'::regclass,
  'public.meditation_practice_translations'::regclass,
  'public.meditation_audio_assets'::regclass,
  'public.meditation_session_phases'::regclass,
  'public.meditation_stage_practices'::regclass
)
ORDER BY table_name, index_name;

-- 5. Existing data incompatible with the API's same-practice audio check.
-- Informational: migration 037 does not alter or constrain these records.
SELECT p.id AS phase_id, p.practice_id AS phase_practice_id,
       p.audio_asset_id, a.practice_id AS audio_practice_id
FROM public.meditation_session_phases p
LEFT JOIN public.meditation_audio_assets a ON a.id = p.audio_asset_id
WHERE p.audio_asset_id IS NOT NULL
  AND a.practice_id IS DISTINCT FROM p.practice_id;

-- 6. Duplicates to review if either existing upsert index is missing.
SELECT practice_id, language_code, count(*) AS row_count
FROM public.meditation_practice_translations
GROUP BY practice_id, language_code HAVING count(*) > 1;

SELECT stage_id, practice_id, count(*) AS row_count
FROM public.meditation_stage_practices
GROUP BY stage_id, practice_id HAVING count(*) > 1;
