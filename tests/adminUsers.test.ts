import test from 'node:test';
import assert from 'node:assert/strict';
import { AccessError } from '../supabase/functions/_shared/adminPolicy.ts';
import {
  createAdminUsersHandler,
  type AdminUsersRepository,
} from '../supabase/functions/_shared/adminUsers.ts';

const user = {
  id: 'a7d5fb90-1134-4a6b-aefe-4d93fa381e12',
  firebase_uid: 'legacy-firebase-uid',
  full_name: 'Customer',
  email: 'customer@example.org',
  mobile: '',
  avatar_url: '',
  day_streak: 0,
  books_read: 0,
  events_count: 0,
  chant_count: 108,
  bookmarks: [],
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

function makeHandler({ denied = false } = {}) {
  const calls: Array<{ method: string; values?: unknown; write?: boolean }> = [];
  const repository: AdminUsersRepository = {
    list: async () => { calls.push({ method: 'list' }); return { data: [user], error: null }; },
    listRecipients: async () => {
      calls.push({ method: 'listRecipients' });
      return { data: [{ id: user.id, full_name: user.full_name, email: user.email, avatar_url: user.avatar_url, mobile: user.mobile }], error: null };
    },
    update: async (id, values) => {
      calls.push({ method: 'update', values: { id, ...values } });
      return { data: { ...user, ...values }, error: null };
    },
    delete: async ids => {
      calls.push({ method: 'delete', values: ids });
      return { data: ids.map(id => ({ id })), error: null };
    },
  };
  const handler = createAdminUsersHandler({
    allowedOrigins: ['http://localhost:3000', 'https://admin.example.org'],
    authorize: async (_request, write) => {
      calls.push({ method: 'authorize', write });
      if (denied) throw new AccessError(403, 'Administrator access has not been approved.');
      return repository;
    },
  });
  return { handler, calls };
}

const request = (body: unknown, origin = 'http://localhost:3000') => new Request('https://example.test/admin-users', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Origin: origin },
  body: JSON.stringify(body),
});

test('answers allowed CORS preflight without running admin authorization', async () => {
  const { handler, calls } = makeHandler();
  const preflight = new Request('https://example.test/admin-users', {
    method: 'OPTIONS',
    headers: {
      Origin: 'http://localhost:3000',
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'authorization, apikey, content-type, x-client-info',
    },
  });
  const response = await handler(preflight);
  assert.equal(response.status, 204);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), 'http://localhost:3000');
  assert.match(response.headers.get('Access-Control-Allow-Headers') ?? '', /authorization/i);
  assert.match(response.headers.get('Access-Control-Allow-Headers') ?? '', /apikey/i);
  assert.match(response.headers.get('Access-Control-Allow-Headers') ?? '', /content-type/i);
  assert.match(response.headers.get('Access-Control-Allow-Headers') ?? '', /x-client-info/i);
  assert.equal(response.headers.get('Access-Control-Allow-Methods'), 'POST, OPTIONS');
  assert.deepEqual(calls, []);
});

test('allows an explicitly configured production origin', async () => {
  const { handler } = makeHandler();
  const preflight = new Request('https://example.test/admin-users', {
    method: 'OPTIONS',
    headers: { Origin: 'https://admin.example.org' },
  });
  const response = await handler(preflight);
  assert.equal(response.status, 204);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), 'https://admin.example.org');
});

test('rejects preflight from origins outside the allowlist', async () => {
  const { handler, calls } = makeHandler();
  const preflight = new Request('https://example.test/admin-users', {
    method: 'OPTIONS',
    headers: { Origin: 'https://untrusted.example.org' },
  });
  const response = await handler(preflight);
  assert.equal(response.status, 403);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), null);
  assert.deepEqual(await response.json(), { error: 'Origin not allowed.' });
  assert.deepEqual(calls, []);
});

test('lists existing Firebase-linked profile records through read authorization', async () => {
  const { handler, calls } = makeHandler();
  const response = await handler(request({ action: 'list' }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { users: [user] });
  assert.deepEqual(calls, [{ method: 'authorize', write: false }, { method: 'list' }]);
});

test('lists notification recipients through read authorization', async () => {
  const { handler, calls } = makeHandler();
  const response = await handler(request({ action: 'recipients' }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    users: [{ id: user.id, full_name: user.full_name, email: user.email, avatar_url: user.avatar_url, mobile: user.mobile }],
  });
  assert.deepEqual(calls, [{ method: 'authorize', write: false }, { method: 'listRecipients' }]);
});

test('authorizes profile edits as writes and preserves the existing Firebase UID', async () => {
  const { handler, calls } = makeHandler();
  const response = await handler(request({
    action: 'update',
    id: user.id,
    values: { full_name: 'Updated name' },
  }));
  assert.equal(response.status, 200);
  assert.equal(calls[0].write, true);
  assert.deepEqual(calls[1].values, { id: user.id, full_name: 'Updated name' });
});

test('rejects attempts to edit identity mappings or unrecognized columns', async () => {
  const { handler, calls } = makeHandler();
  const response = await handler(request({
    action: 'update',
    id: user.id,
    values: { firebase_uid: 'replacement-uid' },
  }));
  assert.equal(response.status, 400);
  assert.deepEqual(calls, []);
});

test('requires write authorization to delete profiles', async () => {
  const { handler, calls } = makeHandler({ denied: true });
  const response = await handler(request({ action: 'delete', ids: [user.id] }));
  assert.equal(response.status, 403);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), 'http://localhost:3000');
  assert.deepEqual(await response.json(), { error: 'Administrator access has not been approved.' });
  assert.deepEqual(calls, [{ method: 'authorize', write: true }]);
});
