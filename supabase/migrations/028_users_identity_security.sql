-- REVIEW ONLY. Promoted deployment candidate; NOT authorized for production.
-- Do not apply until a Firebase-verified profile backend replaces browser
-- access to public.users and the remaining browser consumers are migrated.
-- Execute only after reviewing the live catalog again; no production changes
-- have been made by preparing this proposal.

begin;

drop policy if exists "Anon can insert users" on public.users;
drop policy if exists "Anon can read users" on public.users;
drop policy if exists "Anon can update users" on public.users;

do $$
begin
  if exists (
    select 1
    from pg_catalog.pg_policies
    where schemaname = 'public'
      and tablename = 'users'
  ) then
    raise exception 'Unexpected public.users policy remains; review it before proceeding';
  end if;
end
$$;

revoke all on table public.users from public, anon, authenticated;
do $$ declare c text; begin
  for c in select attname from pg_attribute where attrelid='public.users'::regclass and attnum>0 and not attisdropped loop
    execute format('revoke all (%I) on public.users from public,anon,authenticated',c);
  end loop;
end $$;
alter table public.users enable row level security;
alter table public.users force row level security;

create function public.read_verified_customer_profile(p_firebase_uid text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $function$
begin
  if p_firebase_uid is null or pg_catalog.btrim(p_firebase_uid) = '' then
    raise exception 'Verified Firebase UID is required' using errcode = '22023';
  end if;

  return (
    select pg_catalog.jsonb_build_object(
      'id', u.id,
      'full_name', u.full_name,
      'email', u.email,
      'mobile', u.mobile,
      'avatar_url', u.avatar_url,
      'day_streak', u.day_streak,
      'books_read', u.books_read,
      'events_count', u.events_count,
      'chant_count', u.chant_count
    )
    from public.users as u
    where u.firebase_uid = p_firebase_uid
  );
end
$function$;

create function public.upsert_verified_customer_profile(
  p_firebase_uid text,
  p_verified_email text,
  p_full_name text,
  p_mobile text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  result jsonb;
begin
  if p_firebase_uid is null or pg_catalog.btrim(p_firebase_uid) = '' then
    raise exception 'Verified Firebase UID is required' using errcode = '22023';
  end if;

  insert into public.users (firebase_uid, email, full_name, mobile)
  values (
    p_firebase_uid,
    nullif(pg_catalog.btrim(p_verified_email), ''),
    pg_catalog.btrim(coalesce(p_full_name, '')),
    pg_catalog.btrim(coalesce(p_mobile, ''))
  )
  on conflict (firebase_uid) do update
  set email = excluded.email,
      full_name = excluded.full_name,
      mobile = excluded.mobile
  returning pg_catalog.jsonb_build_object(
    'id', id,
    'full_name', full_name,
    'email', email,
    'mobile', mobile,
    'avatar_url', avatar_url,
    'day_streak', day_streak,
    'books_read', books_read,
    'events_count', events_count,
    'chant_count', chant_count
  )
  into result;

  return result;
end
$function$;

revoke all on function public.read_verified_customer_profile(text)
  from public, anon, authenticated;
revoke all on function public.upsert_verified_customer_profile(text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.read_verified_customer_profile(text) to service_role;
grant execute on function public.upsert_verified_customer_profile(text, text, text, text) to service_role;

commit;
