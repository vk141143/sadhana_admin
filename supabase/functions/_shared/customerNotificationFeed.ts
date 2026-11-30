import { AccessError } from './adminPolicy.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_LIMIT = 100;
const MAX_OFFSET = 100_000;
const MAX_SEEN_IDS = 20_000;

export type CustomerIdentity =
  | { provider: 'supabase'; userId: string }
  | { provider: 'firebase'; firebaseUid: string };

export type CustomerNotification = {
  id: string;
  title: string;
  body: string;
  target_type: 'all' | 'individual';
  sent_at: string;
  created_at: string;
};

type FeedRow = Omit<CustomerNotification, 'sent_at'> & {
  target_user_ids: string[] | null;
  sent_at: string | null;
};

type Dependencies = {
  allowedOrigins: readonly string[];
  identify(request: Request): Promise<CustomerIdentity | null>;
  resolveProfile(identity: CustomerIdentity): Promise<string | null>;
  listNotifications(userId: string, offset: number, limit: number): Promise<{
    data: FeedRow[] | null;
    count: number | null;
    error: { code?: string } | null;
  }>;
  countUnread(userId: string, seenIds: string[]): Promise<{
    count: number | null;
    error: { code?: string } | null;
  }>;
};

function headers(request: Request, allowedOrigins: readonly string[]): Headers {
  const result = new Headers({
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    Vary: 'Origin',
    'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type, x-supabase-api-version',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  });
  const origin = request.headers.get('Origin');
  if (origin && allowedOrigins.includes(origin)) result.set('Access-Control-Allow-Origin', origin);
  return result;
}

function reply(request: Request, allowedOrigins: readonly string[], body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: headers(request, allowedOrigins) });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parsePage(value: Record<string, unknown>) {
  const limit = value.limit === undefined ? 50 : value.limit;
  const offset = value.offset === undefined ? 0 : value.offset;
  if (!Number.isInteger(limit) || (limit as number) < 1 || (limit as number) > MAX_LIMIT ||
      !Number.isInteger(offset) || (offset as number) < 0 || (offset as number) > MAX_OFFSET) return null;
  return { limit: limit as number, offset: offset as number };
}

function parseSeenIds(value: unknown): string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_SEEN_IDS ||
      value.some(id => typeof id !== 'string' || !UUID.test(id))) return null;
  return [...new Set(value as string[])];
}

function publicNotification(row: FeedRow): CustomerNotification {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    target_type: row.target_type,
    sent_at: row.sent_at ?? row.created_at,
    created_at: row.created_at,
  };
}

export function createCustomerNotificationFeedHandler(dependencies: Dependencies) {
  return async (request: Request): Promise<Response> => {
    if (request.method === 'OPTIONS') {
      const origin = request.headers.get('Origin');
      if (origin && !dependencies.allowedOrigins.includes(origin)) {
        return reply(request, dependencies.allowedOrigins, { error: 'Origin not allowed.' }, 403);
      }
      return new Response(null, { status: 204, headers: headers(request, dependencies.allowedOrigins) });
    }
    if (request.method !== 'POST') {
      return reply(request, dependencies.allowedOrigins, { error: 'Method not allowed.' }, 405);
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return reply(request, dependencies.allowedOrigins, { error: 'A valid JSON request body is required.' }, 400);
    }
    if (!isRecord(body) || !['list', 'unread_count'].includes(String(body.action))) {
      return reply(request, dependencies.allowedOrigins, { error: 'Choose a supported notification operation.' }, 400);
    }

    const page = body.action === 'list' ? parsePage(body) : null;
    const seenIds = body.action === 'unread_count' ? parseSeenIds(body.seenIds) : [];
    if ((body.action === 'list' && !page) || (body.action === 'unread_count' && !seenIds)) {
      return reply(request, dependencies.allowedOrigins, { error: 'The notification request is invalid.' }, 400);
    }

    try {
      const identity = await dependencies.identify(request);
      if (!identity) throw new AccessError(401, 'A valid customer session is required.');
      const userId = await dependencies.resolveProfile(identity);
      if (!userId || !UUID.test(userId)) {
        throw new AccessError(403, 'A customer profile could not be resolved.');
      }

      if (body.action === 'unread_count') {
        const result = await dependencies.countUnread(userId, seenIds!);
        if (result.error || result.count === null) {
          return reply(request, dependencies.allowedOrigins, { error: 'Unread notifications are temporarily unavailable.' }, 503);
        }
        return reply(request, dependencies.allowedOrigins, { unreadCount: result.count });
      }

      const result = await dependencies.listNotifications(userId, page!.offset, page!.limit);
      if (result.error || !result.data || result.count === null) {
        return reply(request, dependencies.allowedOrigins, { error: 'Notifications are temporarily unavailable.' }, 503);
      }
      const notifications = result.data.map(publicNotification);
      return reply(request, dependencies.allowedOrigins, {
        notifications,
        offset: page!.offset,
        limit: page!.limit,
        total: result.count,
        hasMore: page!.offset + notifications.length < result.count,
      });
    } catch (error) {
      if (error instanceof AccessError) {
        return reply(request, dependencies.allowedOrigins, { error: error.message }, error.status);
      }
      return reply(request, dependencies.allowedOrigins, { error: 'Notifications are temporarily unavailable.' }, 503);
    }
  };
}

export function resolveCustomerProfileId(
  identity: CustomerIdentity,
  lookup: {
    bySupabaseUserId(userId: string): Promise<{ id: string } | null>;
    byFirebaseUid(firebaseUid: string): Promise<{ id: string } | null>;
  },
): Promise<string | null> {
  if (identity.provider === 'supabase') {
    if (!UUID.test(identity.userId)) throw new AccessError(401, 'A valid customer session is required.');
    return lookup.bySupabaseUserId(identity.userId).then(profile => profile?.id ?? null);
  }
  if (!identity.firebaseUid || identity.firebaseUid.length > 128) {
    throw new AccessError(401, 'A valid customer session is required.');
  }
  return lookup.byFirebaseUid(identity.firebaseUid).then(profile => profile?.id ?? null);
}

export async function identifyCustomerToken(
  request: Request,
  verifySupabaseToken: (token: string) => Promise<string | null>,
  verifyFirebaseToken: (token: string) => Promise<string | null>,
): Promise<CustomerIdentity | null> {
  const match = /^Bearer\s+(\S+)$/i.exec(request.headers.get('Authorization') ?? '');
  if (!match) return null;
  const token = match[1];
  const supabaseUserId = await verifySupabaseToken(token).catch(() => null);
  if (supabaseUserId && UUID.test(supabaseUserId)) {
    return { provider: 'supabase', userId: supabaseUserId };
  }
  const firebaseUid = await verifyFirebaseToken(token).catch(() => null);
  if (!firebaseUid || firebaseUid.length > 128) return null;
  return { provider: 'firebase', firebaseUid };
}
