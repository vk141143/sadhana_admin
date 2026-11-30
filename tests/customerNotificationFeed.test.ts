import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createCustomerNotificationFeedHandler,
  identifyCustomerToken,
  resolveCustomerProfileId,
  type CustomerIdentity,
} from '../supabase/functions/_shared/customerNotificationFeed.ts';

const supabaseUserId = 'a7d5fb90-1134-4a6b-aefe-4d93fa381e12';
const firebaseProfileId = 'b7d5fb90-1134-4a6b-aefe-4d93fa381e13';
const notifications = [
  {
    id: '00000000-0000-4000-8000-000000000001',
    title: 'Global',
    body: 'For everyone',
    target_type: 'all' as const,
    target_user_ids: [],
    sent_at: '2026-11-28T10:00:00Z',
    created_at: '2026-11-28T09:00:00Z',
  },
  {
    id: '00000000-0000-4000-8000-000000000002',
    title: 'Personal',
    body: 'For this customer',
    target_type: 'individual' as const,
    target_user_ids: [firebaseProfileId],
    sent_at: '2026-11-28T11:00:00Z',
    created_at: '2026-11-28T10:00:00Z',
  },
  {
    id: '00000000-0000-4000-8000-000000000003',
    title: 'Other customer',
    body: 'Not for this customer',
    target_type: 'individual' as const,
    target_user_ids: [supabaseUserId],
    sent_at: '2026-11-28T12:00:00Z',
    created_at: '2026-11-28T11:00:00Z',
  },
];

function makeHandler(options: {
  identity?: CustomerIdentity | null;
  userId?: string | null;
} = {}) {
  const calls = {
    listedFor: [] as string[],
    countSeen: [] as string[][],
  };
  const handler = createCustomerNotificationFeedHandler({
    allowedOrigins: ['capacitor://localhost'],
    identify: async () => options.identity ?? null,
    resolveProfile: async () => 'userId' in options ? options.userId ?? null : firebaseProfileId,
    listNotifications: async (userId, offset, limit) => {
      calls.listedFor.push(userId);
      const rows = notifications.filter(row =>
        row.target_type === 'all' || row.target_user_ids.includes(userId),
      );
      return {
        data: rows.slice(offset, offset + limit),
        count: rows.length,
        error: null,
      };
    },
    countUnread: async (_userId, seenIds) => {
      calls.countSeen.push(seenIds);
      const unread = notifications.filter(row =>
        (row.target_type === 'all' || row.target_user_ids.includes(firebaseProfileId)) &&
        !seenIds.includes(row.id),
      );
      return { count: unread.length, error: null };
    },
  });
  return { handler, calls };
}

function post(body: unknown, authorization = 'Bearer valid-token') {
  return new Request('https://example.test/customer-notification-feed', {
    method: 'POST',
    headers: {
      Origin: 'capacitor://localhost',
      Authorization: authorization,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
}

test('identifies a Supabase Auth customer from a valid bearer token', async () => {
  const identity = await identifyCustomerToken(
    new Request('https://example.test', { headers: { Authorization: 'Bearer supabase-token' } }),
    async token => token === 'supabase-token' ? supabaseUserId : null,
    async () => null,
  );
  assert.deepEqual(identity, { provider: 'supabase', userId: supabaseUserId });
});

test('falls back to a verified Firebase identity when Supabase Auth rejects the token', async () => {
  const identity = await identifyCustomerToken(
    new Request('https://example.test', { headers: { Authorization: 'Bearer firebase-token' } }),
    async () => null,
    async token => token === 'firebase-token' ? 'legacy-firebase-uid' : null,
  );
  assert.deepEqual(identity, { provider: 'firebase', firebaseUid: 'legacy-firebase-uid' });
});

test('rejects invalid tokens and malformed authorization headers', async () => {
  const request = new Request('https://example.test', {
    headers: { Authorization: 'Bearer invalid-token' },
  });
  assert.equal(await identifyCustomerToken(request, async () => null, async () => null), null);
  assert.equal(await identifyCustomerToken(
    new Request('https://example.test', { headers: { Authorization: 'invalid' } }),
    async () => supabaseUserId,
    async () => 'firebase-uid',
  ), null);
});

test('resolves Supabase profiles by public.users.id and Firebase profiles by exact firebase_uid', async () => {
  const calls: string[] = [];
  assert.equal(await resolveCustomerProfileId(
    { provider: 'supabase', userId: supabaseUserId },
    {
      bySupabaseUserId: async id => { calls.push(`id:${id}`); return { id }; },
      byFirebaseUid: async uid => { calls.push(`firebase_uid:${uid}`); return null; },
    },
  ), supabaseUserId);
  assert.equal(await resolveCustomerProfileId(
    { provider: 'firebase', firebaseUid: 'legacy-firebase-uid' },
    {
      bySupabaseUserId: async id => { calls.push(`id:${id}`); return null; },
      byFirebaseUid: async uid => { calls.push(`firebase_uid:${uid}`); return { id: firebaseProfileId }; },
    },
  ), firebaseProfileId);
  assert.deepEqual(calls, [`id:${supabaseUserId}`, 'firebase_uid:legacy-firebase-uid']);
});

test('missing and ambiguous Firebase profile mappings are rejected', async () => {
  const identity = { provider: 'firebase', firebaseUid: 'legacy-firebase-uid' } as const;
  assert.equal(await resolveCustomerProfileId(identity, {
    bySupabaseUserId: async () => null,
    byFirebaseUid: async () => null,
  }), null);
  await assert.rejects(resolveCustomerProfileId(identity, {
    bySupabaseUserId: async () => null,
    byFirebaseUid: async () => { throw new Error('multiple profile rows'); },
  }), /multiple profile rows/);
});

test('returns global and matching targeted notifications without recipient or delivery metadata', async () => {
  const { handler, calls } = makeHandler({ identity: { provider: 'firebase', firebaseUid: 'legacy-firebase-uid' } });
  const response = await handler(post({ action: 'list', limit: 1, offset: 0 }));
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.total, 2);
  assert.equal(result.hasMore, true);
  assert.equal(result.notifications.length, 1);
  assert.equal('target_user_ids' in result.notifications[0], false);
  assert.equal('status' in result.notifications[0], false);
  assert.deepEqual(calls.listedFor, [firebaseProfileId]);

  const next = await handler(post({ action: 'list', limit: 1, offset: 1 }));
  assert.equal((await next.json()).notifications[0].title, 'Personal');
});

test('rejects missing profiles before querying notification rows', async () => {
  const { handler, calls } = makeHandler({
    identity: { provider: 'supabase', userId: supabaseUserId },
    userId: null,
  });
  const response = await handler(post({ action: 'list' }));
  assert.equal(response.status, 403);
  assert.deepEqual(calls.listedFor, []);
});

test('counts unread global and targeted notifications excluding seen IDs', async () => {
  const { handler, calls } = makeHandler({ identity: { provider: 'firebase', firebaseUid: 'legacy-firebase-uid' } });
  const response = await handler(post({
    action: 'unread_count',
    seenIds: [notifications[0].id],
  }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { unreadCount: 1 });
  assert.deepEqual(calls.countSeen, [[notifications[0].id]]);
});

test('preflight succeeds without authenticating and enforces the origin allowlist', async () => {
  const { handler } = makeHandler();
  const response = await handler(new Request('https://example.test', {
    method: 'OPTIONS',
    headers: {
      Origin: 'capacitor://localhost',
      'Access-Control-Request-Headers': 'authorization, apikey, content-type',
    },
  }));
  assert.equal(response.status, 204);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), 'capacitor://localhost');
  assert.match(response.headers.get('Access-Control-Allow-Headers') ?? '', /authorization/i);
});
