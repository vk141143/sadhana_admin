-- MANUAL, NON-DESTRUCTIVE FEATURE DISABLE. Back up first and unpublish frontend changes.
-- Keep every table, record, identity link and R2 object for recovery.
BEGIN;
REVOKE ALL ON public.pravachanas, public.pravachana_categories,
 public.pravachana_speakers, public.pravachana_languages, public.pravachana_uploads
 FROM anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.save_pravachanam(uuid,uuid,jsonb,timestamptz,uuid,uuid) FROM service_role;
REVOKE EXECUTE ON FUNCTION public.save_pravachana_catalogue(text,uuid,uuid,jsonb,timestamptz,uuid) FROM service_role;
REVOKE EXECUTE ON FUNCTION public.pravachanalu_stats() FROM service_role;
COMMIT;
-- Also disable/delete the pravachanalu-admin Edge Function through the dashboard.
-- Retain the r2-upload prefix guard so the generic endpoint cannot delete these files.
-- To restore, review and rerun 035_pravachanalu_management.sql and redeploy the function.
