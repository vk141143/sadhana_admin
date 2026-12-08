-- READ ONLY. Run after manually applying migration 037.
-- Expect at least one row, with convalidated = true.
SELECT c.conname, c.convalidated, pg_get_constraintdef(c.oid) AS definition
FROM pg_constraint c
JOIN pg_attribute s ON s.attrelid = c.conrelid
  AND s.attname = 'meditation_category_id' AND NOT s.attisdropped
JOIN pg_attribute t ON t.attrelid = c.confrelid
  AND t.attname = 'id' AND NOT t.attisdropped
WHERE c.contype = 'f'
  AND c.conrelid = 'public.sadhana_practices'::regclass
  AND c.confrelid = 'public.meditation_categories'::regclass
  AND c.conkey = ARRAY[s.attnum]::smallint[]
  AND c.confkey = ARRAY[t.attnum]::smallint[];

-- Expect zero.
SELECT count(*) AS orphaned_category_references
FROM public.sadhana_practices p
WHERE p.meditation_category_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM public.meditation_categories c
    WHERE c.id = p.meditation_category_id
  );
