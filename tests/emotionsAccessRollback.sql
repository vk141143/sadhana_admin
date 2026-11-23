-- Required by live audit: these four policies currently allow public writes and hidden reads.
BEGIN;
ALTER TABLE public.emotions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS emotions_anon_select ON public.emotions;
DROP POLICY IF EXISTS emotions_anon_insert ON public.emotions;
DROP POLICY IF EXISTS emotions_anon_update ON public.emotions;
DROP POLICY IF EXISTS emotions_anon_delete ON public.emotions;
DROP POLICY IF EXISTS emotions_active_read ON public.emotions;
CREATE POLICY emotions_active_read ON public.emotions FOR SELECT TO anon, authenticated USING (is_active = true);
-- All administration uses emotions-admin and requireAdmin; service role stays server-side.
ROLLBACK;
