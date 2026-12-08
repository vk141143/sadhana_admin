-- Review and execute manually only after running
-- supabase/037_sadhana_meditation_diagnostics.sql.
-- All required columns already exist in the supplied schema.
-- This migration adds only the missing category relationship.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Prevent concurrent category deletion or practice writes during the check.
-- A busy database fails with a lock timeout; retry during a quiet period.
LOCK TABLE public.meditation_categories, public.sadhana_practices
  IN SHARE ROW EXCLUSIVE MODE;

DO $migration$
DECLARE
  source_column smallint;
  target_column smallint;
  existing_fk record;
  relationship_exists boolean := false;
BEGIN
  SELECT attnum INTO source_column
  FROM pg_attribute
  WHERE attrelid = 'public.sadhana_practices'::regclass
    AND attname = 'meditation_category_id' AND NOT attisdropped;

  SELECT attnum INTO target_column
  FROM pg_attribute
  WHERE attrelid = 'public.meditation_categories'::regclass
    AND attname = 'id' AND NOT attisdropped;

  IF source_column IS NULL OR target_column IS NULL THEN
    RAISE EXCEPTION 'Required existing columns are missing; compare the deployed schema before proceeding.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.sadhana_practices p
    WHERE p.meditation_category_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.meditation_categories c
        WHERE c.id = p.meditation_category_id
      )
  ) THEN
    RAISE EXCEPTION 'Orphaned meditation category IDs exist. Run the diagnostic query and resolve them explicitly before retrying. No records were changed.';
  END IF;

  -- Match the actual tables and column arrays, not the constraint name.
  -- Preserve any existing FK actions/deferrability rather than replacing it.
  FOR existing_fk IN
    SELECT conname, convalidated
    FROM pg_constraint
    WHERE contype = 'f'
      AND conrelid = 'public.sadhana_practices'::regclass
      AND confrelid = 'public.meditation_categories'::regclass
      AND conkey = ARRAY[source_column]::smallint[]
      AND confkey = ARRAY[target_column]::smallint[]
  LOOP
    relationship_exists := true;
    IF NOT existing_fk.convalidated THEN
      EXECUTE format('ALTER TABLE public.sadhana_practices VALIDATE CONSTRAINT %I', existing_fk.conname);
    END IF;
  END LOOP;

  IF NOT relationship_exists THEN
    ALTER TABLE public.sadhana_practices
      ADD CONSTRAINT sadhana_practices_meditation_category_id_fkey
      FOREIGN KEY (meditation_category_id)
      REFERENCES public.meditation_categories(id)
      ON UPDATE NO ACTION ON DELETE NO ACTION;
  END IF;
END;
$migration$;

COMMIT;

-- Rollback guidance (do not run as part of this migration):
-- Only if the preflight proved no equivalent FK existed AND this migration
-- created the named constraint, remove ONLY that constraint manually:
-- ALTER TABLE public.sadhana_practices
--   DROP CONSTRAINT sadhana_practices_meditation_category_id_fkey;
-- This retains every row but removes referential protection. Do not drop a
-- pre-existing constraint. Validation of an existing FK is not undone here.
