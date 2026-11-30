import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { AccessError } from '../supabase/functions/_shared/adminPolicy.ts';
import { createFcmSender, readFirebaseCredentials, type FcmSendResult } from '../supabase/functions/_shared/fcm.ts';
import {
  createMobileNotificationsHandler,
  type Device,
  type HistoryInsert,
  type HistoryUpdate,
  type MobileNotificationsRepository,
  type NotificationHistory,
} from '../supabase/functions/_shared/mobileNotifications.ts';
import { createRegisterDeviceTokenHandler } from '../supabase/functions/_shared/registerDeviceToken.ts';

const userOne = 'a7d5fb90-1134-4a6b-aefe-4d93fa381e12';
const userTwo = 'b7d5fb90-1134-4a6b-aefe-4d93fa381e13';
const requestId = 'c7d5fb90-1134-4a6b-aefe-4d93fa381e14';

function makeHarness(options: {
  denied?: boolean;
  devices?: Device[];
  sender?: (token: string) => Promise<FcmSendResult>;
  prepareError?: boolean;
  history?: NotificationHistory[];
} = {}) {
  const devices = options.devices ?? [
    { token: `fcm-token-${'a'.repeat(60)}`, user_id: userOne },
    { token: `fcm-token-${'b'.repeat(60)}`, user_id: userOne },
    { token: `fcm-token-${'c'.repeat(60)}`, user_id: userTwo },
  ];
  const records = new Map<string, NotificationHistory>();
  const calls = {
    authorized: [] as boolean[],
    listedUsers: [] as (string[] | null)[],
    sentTokens: [] as string[],
    deactivated: [] as string[],
    updates: [] as HistoryUpdate[],
    historyReads: 0,
  };
  for (const row of options.history ?? []) records.set(row.id, row);
  const repository: MobileNotificationsRepository = {
    listDevices: async userIds => {
      calls.listedUsers.push(userIds);
      return { data: devices.filter(device => !userIds || userIds.includes(device.user_id)), error: null };
    },
    deactivateTokens: async tokens => { calls.deactivated.push(...tokens); return { error: null }; },
    createHistory: async (value: HistoryInsert) => {
      if ([...records.values()].some(record => (record as NotificationHistory & { idempotency_key?: string }).idempotency_key === value.idempotency_key)) {
        return { data: null, error: { code: '23505' } };
      }
      const row = {
        ...value,
        id: `notification-${records.size + 1}`,
        created_at: '2026-04-28T00:00:00Z',
        sent_at: null,
      } as NotificationHistory;
      (row as NotificationHistory & { idempotency_key?: string }).idempotency_key = value.idempotency_key;
      records.set(row.id, row);
      return { data: row, error: null };
    },
    findHistoryByIdempotencyKey: async key => ({
      data: [...records.values()].find(record =>
        (record as NotificationHistory & { idempotency_key?: string }).idempotency_key === key,
      ) ?? null,
      error: null,
    }),
    updateHistory: async (id, value) => {
      calls.updates.push(value);
      const row = records.get(id);
      if (row) records.set(id, { ...row, ...value });
      return { error: null };
    },
    listHistory: async limit => {
      calls.historyReads += 1;
      return { data: [...records.values()].slice(0, limit), error: null };
    },
  };
  const handler = createMobileNotificationsHandler({
    allowedOrigins: ['http://localhost:3000'],
    authorize: async (_request, write) => {
      calls.authorized.push(write);
      if (options.denied) throw new AccessError(403, 'Administrator access has not been approved.');
      return repository;
    },
    prepare: () => { if (options.prepareError) throw new Error('Invalid credentials.'); },
    send: async token => {
      calls.sentTokens.push(token);
      return options.sender
        ? options.sender(token)
        : { accepted: true, messageName: `projects/test/messages/${calls.sentTokens.length}` };
    },
    now: () => '2026-04-28T12:00:00Z',
  });

  return { handler, calls, records };
}

function post(body: unknown) {
  return new Request('https://example.test/admin-mobile-notifications', {
    method: 'POST',
    headers: { Origin: 'http://localhost:3000', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function sendBody(overrides: Record<string, unknown> = {}) {
  return {
    action: 'send',
    title: 'Test title',
    body: 'Test message',
    audience: 'selected',
    userIds: [userOne],
    idempotencyKey: requestId,
    ...overrides,
  };
}

test('rejects invalid Firebase credentials before resolving audience devices', async () => {
  const { handler, calls } = makeHarness({ prepareError: true });
  const response = await handler(post(sendBody({ audience: 'all', userIds: [] })));
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    error: 'Firebase service-account credentials are invalid or unavailable.',
  });
  assert.deepEqual(calls.listedUsers, []);
  assert.deepEqual(calls.sentTokens, []);
});

test('preflight returns success with CORS headers without authorizing', async () => {
  const { handler, calls } = makeHarness();
  const response = await handler(new Request('https://example.test/admin-mobile-notifications', {
    method: 'OPTIONS',
    headers: { Origin: 'http://localhost:3000', 'Access-Control-Request-Headers': 'authorization, apikey, content-type' },
  }));
  assert.equal(response.status, 204);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), 'http://localhost:3000');
  assert.match(response.headers.get('Access-Control-Allow-Headers') ?? '', /authorization/i);
  assert.deepEqual(calls.authorized, []);
});

test('rejects unauthorized sends before reading devices or contacting FCM', async () => {
  const { handler, calls } = makeHarness({ denied: true });
  const response = await handler(post(sendBody()));
  assert.equal(response.status, 403);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), 'http://localhost:3000');
  assert.deepEqual(calls.sentTokens, []);
  assert.deepEqual(calls.listedUsers, []);
});

test('all-users audience resolves every active registered device', async () => {
  const { handler, calls } = makeHarness();
  const response = await handler(post(sendBody({ audience: 'all', userIds: [] })));
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.acceptedCount, 3);
  assert.equal(result.failureCount, 0);
  assert.equal(result.deliveryConfirmed, false);
  assert.deepEqual(calls.listedUsers, [null]);
  assert.equal(calls.sentTokens.length, 3);
});

test('individual notifications fail closed without logout-aware device ownership', async () => {
  const { handler, calls, records } = makeHarness();
  const response = await handler(post(sendBody()));
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), {
    error: 'Individual notifications are disabled until device ownership can be verified after sign-out.',
  });
  assert.deepEqual(calls.listedUsers, []);
  assert.deepEqual(calls.sentTokens, []);
  assert.equal(records.size, 0);
});

test('permanently invalid registration tokens are deactivated', async () => {
  const { handler, calls } = makeHarness({
    sender: async token => token.endsWith('a'.repeat(60))
      ? { accepted: false, permanentlyInvalid: true, error: 'FCM registration token is no longer registered.' }
      : { accepted: true, messageName: 'projects/test/messages/2' },
  });
  await handler(post(sendBody({ audience: 'all', userIds: [] })));
  assert.deepEqual(calls.deactivated, [`fcm-token-${'a'.repeat(60)}`]);
});

test('partial FCM failures report accepted and failed counts distinctly', async () => {
  const { handler } = makeHarness({
    sender: async token => token.endsWith('a'.repeat(60))
      ? { accepted: true, messageName: 'projects/test/messages/1' }
      : { accepted: false, permanentlyInvalid: false, error: 'Temporary FCM service error.' },
  });
  const response = await handler(post(sendBody({ audience: 'all', userIds: [] })));
  const result = await response.json();
  assert.equal(result.status, 'partial');
  assert.equal(result.acceptedCount, 1);
  assert.equal(result.failureCount, 2);
  assert.equal(result.deliveryConfirmed, false);
});

test('idempotency key prevents duplicate sends', async () => {
  const { handler, calls } = makeHarness();
  const body = sendBody({ audience: 'all', userIds: [] });
  await handler(post(body));
  const replay = await handler(post(body));
  assert.equal(replay.status, 200);
  assert.equal((await replay.json()).duplicate, true);
  assert.equal(calls.sentTokens.length, 3);
});

test('test notification also fails closed for selected users', async () => {
  const { handler, calls, records } = makeHarness();
  const response = await handler(post({
    action: 'test',
    title: 'Test title',
    body: 'Test message',
    audience: 'selected',
    userIds: [userOne],
  }));
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), {
    error: 'Individual notifications are disabled until device ownership can be verified after sign-out.',
  });
  assert.deepEqual(calls.listedUsers, []);
  assert.deepEqual(calls.sentTokens, []);
  assert.equal(records.size, 0);
  assert.deepEqual(calls.authorized, [true]);
});

test('history operation returns notification rows with read-only authorization', async () => {
  const item: NotificationHistory = {
    id: 'existing',
    title: 'Earlier',
    body: 'A prior push',
    target_type: 'all',
    target_user_ids: [],
    image_url: null,
    destination: null,
    status: 'accepted',
    accepted_count: 7,
    failure_count: 0,
    sent_at: '2026-04-27T00:00:00Z',
    created_at: '2026-04-27T00:00:00Z',
  };
  const { handler, calls } = makeHarness({ history: [item] });
  const response = await handler(post({ action: 'history' }));
  assert.deepEqual((await response.json()).notifications, [item]);
  assert.deepEqual(calls.authorized, [false]);
  assert.equal(calls.historyReads, 1);
});

test('validates Firebase service-account project and key fields without exposing them', () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const values: Record<string, string> = {
    FIREBASE_PROJECT_ID: 'sanathana-bc31c',
    FIREBASE_CLIENT_EMAIL: 'firebase-adminsdk@example.iam.gserviceaccount.com',
    FIREBASE_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };
  const credentials = readFirebaseCredentials(name => values[name]);
  assert.equal(credentials.projectId, 'sanathana-bc31c');
  assert.throws(() => readFirebaseCredentials(name => name === 'FIREBASE_PROJECT_ID' ? 'wrong-project' : values[name]), /project ID/);
  assert.throws(() => readFirebaseCredentials(name => name === 'FIREBASE_PRIVATE_KEY' ? undefined : values[name]), /not fully configured/);
  assert.throws(() => readFirebaseCredentials(name => name === 'FIREBASE_PRIVATE_KEY' ? '-----BEGIN PRIVATE KEY-----\nAQID\n-----END PRIVATE KEY-----' : values[name]), /PKCS#8/);
});

test('constructs the OAuth and FCM HTTP v1 requests with the required scope and destination', async () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const requests: Array<{ url: string; init?: RequestInit }> = [];
  const sender = createFcmSender({
    projectId: 'sanathana-bc31c',
    clientEmail: 'firebase-adminsdk@example.iam.gserviceaccount.com',
    privateKey: pem,
  }, async (input, init) => {
    const url = String(input);
    requests.push({ url, init });
    if (url === 'https://oauth2.googleapis.com/token') {
      return new Response(JSON.stringify({ access_token: 'test-access-token', expires_in: 3600 }), { status: 200 });
    }
    return new Response(JSON.stringify({ name: 'projects/sanathana-bc31c/messages/accepted-id' }), { status: 200 });
  }, () => Date.UTC(2026, 3, 28));

  const result = await sender(`registration-${'a'.repeat(60)}`, {
    title: 'Title',
    body: 'Message',
    imageUrl: 'https://cdn.example.org/image.jpg',
    destination: 'festivals',
  });
  assert.deepEqual(result, { accepted: true, messageName: 'projects/sanathana-bc31c/messages/accepted-id' });
  assert.equal(requests[0].url, 'https://oauth2.googleapis.com/token');
  assert.equal(requests[0].init?.method, 'POST');
  const oauthBody = new URLSearchParams(String(requests[0].init?.body));
  const assertion = oauthBody.get('assertion');
  assert.ok(assertion);
  const claims = JSON.parse(Buffer.from(assertion!.split('.')[1], 'base64url').toString('utf8'));
  assert.equal(claims.scope, 'https://www.googleapis.com/auth/firebase.messaging');
  assert.equal(requests[1].url, 'https://fcm.googleapis.com/v1/projects/sanathana-bc31c/messages:send');
  const message = JSON.parse(String(requests[1].init?.body)).message;
  assert.deepEqual(message.notification, {
    title: 'Title',
    body: 'Message',
    image: 'https://cdn.example.org/image.jpg',
  });
  assert.equal(message.android.notification.channel_id, 'harived_temple_bell_v1');
  assert.equal('sound' in message.android.notification, false);
  assert.deepEqual(message.data, { destination: 'festivals' });
});

test('refreshes an expired OAuth token once before retrying an FCM send', async () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const authorizationHeaders: string[] = [];
  let oauthRequests = 0;
  const sender = createFcmSender({
    projectId: 'sanathana-bc31c',
    clientEmail: 'firebase-adminsdk@example.iam.gserviceaccount.com',
    privateKey: pem,
  }, async (input, init) => {
    if (String(input) === 'https://oauth2.googleapis.com/token') {
      oauthRequests += 1;
      return new Response(JSON.stringify({ access_token: `access-${oauthRequests}`, expires_in: 3600 }), { status: 200 });
    }
    authorizationHeaders.push(new Headers(init?.headers).get('Authorization') ?? '');
    if (authorizationHeaders.length === 1) return new Response('', { status: 401 });
    return new Response(JSON.stringify({ name: 'projects/sanathana-bc31c/messages/retried' }), { status: 200 });
  }, () => Date.UTC(2026, 3, 28));

  const result = await sender(`registration-${'a'.repeat(60)}`, { title: 'Title', body: 'Message' });
  assert.deepEqual(result, { accepted: true, messageName: 'projects/sanathana-bc31c/messages/retried' });
  assert.equal(oauthRequests, 2);
  assert.deepEqual(authorizationHeaders, ['Bearer access-1', 'Bearer access-2']);
});

test('classifies unregistered tokens and Firebase permission errors', async () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const createSender = (status: number, body: unknown) => createFcmSender({
    projectId: 'sanathana-bc31c',
    clientEmail: 'firebase-adminsdk@example.iam.gserviceaccount.com',
    privateKey: pem,
  }, async input => String(input) === 'https://oauth2.googleapis.com/token'
    ? new Response(JSON.stringify({ access_token: 'access', expires_in: 3600 }), { status: 200 })
    : new Response(JSON.stringify(body), { status }));

  const invalid = await createSender(404, { error: { status: 'UNREGISTERED' } })(
    `registration-${'x'.repeat(60)}`, { title: 'Title', body: 'Message' },
  );
  assert.deepEqual(invalid, {
    accepted: false,
    permanentlyInvalid: true,
    error: 'FCM registration token is no longer registered.',
  });
  const permission = await createSender(403, { error: { status: 'PERMISSION_DENIED' } })(
    `registration-${'y'.repeat(60)}`, { title: 'Title', body: 'Message' },
  );
  assert.deepEqual(permission, {
    accepted: false,
    permanentlyInvalid: false,
    error: 'Firebase service account lacks FCM permission.',
  });
});

test('device registration requires an authenticated customer and never returns its token', async () => {
  const saved: Array<{ userId: string; token: string }> = [];
  const handler = createRegisterDeviceTokenHandler({
    allowedOrigins: ['capacitor://localhost'],
    identify: async request => request.headers.get('Authorization') === 'Bearer customer-token'
      ? { userId: userOne, firebaseUid: null }
      : null,
    save: async (identity, token) => {
      saved.push({ userId: identity.userId, token });
      return { error: null };
    },
  });
  const token = `device-token-${'z'.repeat(60)}`;
  const response = await handler(new Request('https://example.test/register-device-token', {
    method: 'POST',
    headers: { Origin: 'capacitor://localhost', Authorization: 'Bearer customer-token', 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { registered: true });
  assert.deepEqual(saved, [{ userId: userOne, token }]);

  const denied = await handler(new Request('https://example.test/register-device-token', {
    method: 'POST',
    headers: { Origin: 'capacitor://localhost', 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  }));
  assert.equal(denied.status, 401);
  assert.deepEqual(await denied.json(), { error: 'A valid customer session is required.' });
});
