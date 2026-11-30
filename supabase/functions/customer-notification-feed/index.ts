import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { createRemoteJWKSet, jwtVerify } from 'npm:jose@6';
import {
  createCustomerNotificationFeedHandler,
  identifyCustomerToken,
  resolveCustomerProfileId,
  type CustomerIdentity,
} from '../_shared/customerNotificationFeed.ts';
import { AccessError } from '../_shared/adminPolicy.ts';
import { defaultSupabaseKey } from '../_shared/supabaseKeys.ts';

const supabaseUrl = Deno.env.get('SUPABASE_URL');
const firebaseProjectId = Deno.env.get('FIREBASE_PROJECT_ID');
const expectedFirebaseProjectId = 'sanathana-bc31c';
const firebaseKeys = createRemoteJWKSet(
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

const handler = createCustomerNotificationFeedHandler({
  allowedOrigins,
  async identify(request): Promise<CustomerIdentity | null> {
    if (!supabaseUrl) return null;
    const publishableKey = defaultSupabaseKey('SUPABASE_PUBLISHABLE_KEYS');
    return identifyCustomerToken(
      request,
      async token => {
        const client = createClient(supabaseUrl, publishableKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        });
        const { data: { user }, error } = await client.auth.getUser(token);
        return error || !user ? null : user.id;
      },
      async token => {
        if (firebaseProjectId !== expectedFirebaseProjectId) return null;
        const { payload } = await jwtVerify(token, firebaseKeys, {
          issuer: `https://securetoken.google.com/${firebaseProjectId}`,
          audience: firebaseProjectId,
          algorithms: ['RS256'],
        });
        return typeof payload.sub === 'string' && payload.sub.length <= 128 &&
          typeof payload.exp === 'number' && payload.exp > Date.now() / 1000
          ? payload.sub
          : null;
      },
    );
  },
  async resolveProfile(identity) {
    if (!supabaseUrl) throw new Error('SUPABASE_URL is unavailable.');
    const db = createClient(supabaseUrl, defaultSupabaseKey('SUPABASE_SECRET_KEYS'), {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const lookup = identity.provider === 'supabase'
      ? db.from('users').select('id').eq('id', identity.userId)
      : db.from('users').select('id').eq('firebase_uid', identity.firebaseUid);
    const { data, error } = await lookup.maybeSingle();
    if (error?.code === 'PGRST116') {
      throw new AccessError(403, 'A customer profile could not be resolved.');
    }
    if (error) throw new Error('Customer profile lookup failed.');
    return resolveCustomerProfileId(identity, {
      bySupabaseUserId: async () => identity.provider === 'supabase' && data
        ? { id: String(data.id) }
        : null,
      byFirebaseUid: async () => identity.provider === 'firebase' && data
        ? { id: String(data.id) }
        : null,
    });
  },
  async listNotifications(userId, offset, limit) {
    if (!supabaseUrl) throw new Error('SUPABASE_URL is unavailable.');
    const db = createClient(supabaseUrl, defaultSupabaseKey('SUPABASE_SECRET_KEYS'), {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    return await db.from('notifications')
      .select('id,title,body,target_type,target_user_ids,sent_at,created_at', { count: 'exact' })
      .or(`target_type.eq.all,target_user_ids.cs.{"${userId}"}`)
      .order('sent_at', { ascending: false })
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(offset, offset + limit - 1) as {
        data: Array<{
          id: string;
          title: string;
          body: string;
          target_type: 'all' | 'individual';
          target_user_ids: string[] | null;
          sent_at: string | null;
          created_at: string;
        }> | null;
        count: number | null;
        error: { code?: string } | null;
      };
  },
  async countUnread(userId, seenIds) {
    if (!supabaseUrl) throw new Error('SUPABASE_URL is unavailable.');
    const db = createClient(supabaseUrl, defaultSupabaseKey('SUPABASE_SECRET_KEYS'), {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const seen = new Set(seenIds);
    const pageSize = 1000;
    const maxRows = 100_000;
    let offset = 0;
    let unreadCount = 0;
    while (true) {
      const { data, error } = await db.from('notifications')
        .select('id')
        .or(`target_type.eq.all,target_user_ids.cs.{"${userId}"}`)
        .order('id', { ascending: true })
        .range(offset, offset + pageSize - 1);
      if (error || !data) return { count: null, error };
      for (const notification of data) {
        if (!seen.has(notification.id)) unreadCount += 1;
      }
      if (data.length < pageSize) return { count: unreadCount, error: null };
      offset += data.length;
      if (offset >= maxRows) return { count: null, error: { code: 'RESULT_LIMIT' } };
    }
  },
});

Deno.serve(handler);
