import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { createRemoteJWKSet, jwtVerify } from 'npm:jose@6';
import { createRegisterDeviceTokenHandler, type CustomerIdentity } from '../_shared/registerDeviceToken.ts';
import { defaultSupabaseKey } from '../_shared/supabaseKeys.ts';

const supabaseUrl = Deno.env.get('SUPABASE_URL');
const projectId = Deno.env.get('FIREBASE_PROJECT_ID');
const googleKeys = createRemoteJWKSet(
  new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'),
);
const configuredOrigins = Deno.env.get('CUSTOMER_MOBILE_ALLOWED_ORIGINS') ?? '';
const allowedOrigins = [
  'capacitor://localhost',
  'http://localhost',
  'https://localhost',
  'http://localhost:3000',
  ...configuredOrigins.split(',').map(origin => origin.trim()).filter(Boolean),
];

async function identify(request: Request): Promise<CustomerIdentity | null> {
  const authorization = request.headers.get('Authorization') ?? '';
  const match = /^Bearer\s+(\S+)$/i.exec(authorization);
  if (!match || !supabaseUrl) return null;
  const token = match[1];
  const userClient = createClient(supabaseUrl, defaultSupabaseKey('SUPABASE_PUBLISHABLE_KEYS'), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: { user } } = await userClient.auth.getUser(token);
  if (user) return { userId: user.id, firebaseUid: null };
  if (!projectId) return null;

  try {
    const { payload } = await jwtVerify(token, googleKeys, {
      issuer: `https://securetoken.google.com/${projectId}`,
      audience: projectId,
    });
    if (typeof payload.sub !== 'string' || payload.sub.length < 1 || payload.sub.length > 128) return null;
    return { userId: '', firebaseUid: payload.sub };
  } catch {
    return null;
  }
}

const handler = createRegisterDeviceTokenHandler({
  allowedOrigins,
  identify: async request => {
    const identity = await identify(request);
    if (!identity) return null;
    const url = supabaseUrl;
    if (!url) return null;
    const db = createClient(url, defaultSupabaseKey('SUPABASE_SECRET_KEYS'), {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const profileQuery = identity.firebaseUid
      ? db.from('users').select('id').eq('firebase_uid', identity.firebaseUid)
      : db.from('users').select('id').eq('id', identity.userId);
    const { data, error } = await profileQuery.maybeSingle();
    if (error) throw new Error('Customer profile lookup failed.');
    if (!data) return null;
    return { ...identity, userId: String(data.id) };
  },
  async save(identity, token) {
    const url = supabaseUrl;
    if (!url) throw new Error('SUPABASE_URL is unavailable.');
    const db = createClient(url, defaultSupabaseKey('SUPABASE_SECRET_KEYS'), {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    return await db.from('user_device_tokens').upsert({
      user_id: identity.userId,
      token,
      platform: 'android',
      is_active: true,
      last_seen_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }, { onConflict: 'token' }) as { error: { code?: string } | null };
  },
});

Deno.serve(handler);
