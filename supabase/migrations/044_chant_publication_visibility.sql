-- Public visibility follows the parent hierarchy:
-- category -> Chant -> translation/media. Parent policies never query children,
-- so these predicates form an acyclic RLS dependency graph.
ALTER TABLE public.chant_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chant_translations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chant_media ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS published_categories ON public.chant_categories;
CREATE POLICY published_categories
  ON public.chant_categories
  FOR SELECT
  TO anon, authenticated
  USING (status = 'published');

DROP POLICY IF EXISTS published_chants ON public.chants;
CREATE POLICY published_chants
  ON public.chants
  FOR SELECT
  TO anon, authenticated
  USING (
    status = 'published'
    AND EXISTS (
      SELECT 1
      FROM public.chant_categories AS category
      WHERE category.id = chants.category_id
        AND category.status = 'published'
    )
  );

DROP POLICY IF EXISTS published_translations ON public.chant_translations;
CREATE POLICY published_translations
  ON public.chant_translations
  FOR SELECT
  TO anon, authenticated
  USING (
    status = 'published'
    AND EXISTS (
      SELECT 1
      FROM public.chants AS chant
      JOIN public.chant_categories AS category
        ON category.id = chant.category_id
      WHERE chant.id = chant_translations.chant_id
        AND chant.status = 'published'
        AND category.status = 'published'
    )
  );

DROP POLICY IF EXISTS published_media ON public.chant_media;
CREATE POLICY published_media
  ON public.chant_media
  FOR SELECT
  TO anon, authenticated
  USING (
    status = 'published'
    AND EXISTS (
      SELECT 1
      FROM public.chants AS chant
      JOIN public.chant_categories AS category
        ON category.id = chant.category_id
      WHERE chant.id = chant_media.chant_id
        AND chant.status = 'published'
        AND category.status = 'published'
    )
  );
