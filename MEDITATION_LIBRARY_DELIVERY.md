# Meditation Library separation update

The admin Meditation Library uses dedicated Supabase tables:

- `public.meditation_albums`
- `public.meditation_tracks`
- `public.meditation_bell_sounds`

Devotional music remains on its existing tables and pages. The meditation admin
service and pages do not read or write the music-library tables. Existing
meditation practices, audio assets, phases, and user sessions are not migrated,
deleted, or modified by this change.

## Database files

- `supabase/migrations/041_meditation_simple_library.sql` defines the initial
  dedicated library schema; it does not alter music tables.
- `supabase/migrations/042_meditation_library_separation.sql` hardens the
  dedicated schema, track relationship, constraints, delete guard, RLS, and
  default-bell behavior. Existing rows are preserved; the migration stops for
  manual review if existing album slugs or track assignments are invalid.
- `supabase/042_meditation_library_separation_verification.sql` contains
  read-only schema, RLS, bell-default, and existing meditation-data checks.
- `supabase/041_meditation_simple_library_verification.sql` is retired and
  intentionally contains no table queries.

## R2 media

The existing authorized `sadhana-media` Edge Function signs uploads. Meditation
objects use stable keys:

- `meditation/albums/{id}/cover.{ext}`
- `meditation/tracks/{id}/audio.{ext}`
- `meditation/tracks/{id}/thumbnail.{ext}`
- `meditation/bells/{id}/audio.{ext}`

Only authenticated administrators can request signed uploads. Meditation
objects may be replaced at their stable key; other Sadhana uploads retain the
existing no-overwrite behavior. Deleting a database row does not delete its R2
object, avoiding accidental removal of shared or still-referenced media.

## Review and manual deployment steps

1. Review the migration files and confirm the production migration history
   before applying them. Migration 041's production execution status has not
   been checked here.
2. Apply pending migrations sequentially in the intended Supabase environment.
   Do not run the verification script as a migration.
3. Run the read-only verification script and review RLS policies and row counts.
4. Deploy the updated `sadhana-media` Edge Function through the normal release
   process, with existing R2 secrets configured server-side.
5. Test album, track, and bell CRUD and replacement uploads with an authorized
   admin account.

No SQL was executed, no production data was changed, and no function was
deployed as part of this update.
