import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { resolveAdmin } from './adminPolicy.ts';
import { defaultSupabaseKey } from './supabaseKeys.ts';

export async function requireAdmin(request: Request, write = false) {
  const authorization = request.headers.get('Authorization') || '';
  const url = Deno.env.get('SUPABASE_URL');
  if (!url) throw new Error('SUPABASE_URL is unavailable.');
  const userClient = createClient(url, defaultSupabaseKey('SUPABASE_PUBLISHABLE_KEYS'), {
    global: { headers: { Authorization: authorization } }, auth: { persistSession: false },
  });
  const db = createClient(url, defaultSupabaseKey('SUPABASE_SECRET_KEYS'), { auth: { persistSession: false } });
  const admin = await resolveAdmin(userClient, db, authorization, write);
  const { data: { user } } = await userClient.auth.getUser();
  return { admin, db, user };
}
