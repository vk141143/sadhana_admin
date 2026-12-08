import test from 'node:test';
import assert from 'node:assert/strict';
import { AccessError } from '../supabase/functions/_shared/adminPolicy.ts';
import {
  createSadhanaMediaHandler,
  type PracticeMediaObject,
} from '../supabase/functions/_shared/sadhanaMedia.ts';

const generatedId = '54dc88a1-41f7-4f25-b5d9-0bfdbca0a201';

function body(response: Response): Promise<Record<string, unknown>> {
  return response.json() as Promise<Record<string, unknown>>;
}

function makeHarness(options: {
  authorized?: boolean;
  signerFailure?: boolean;
  storedObject?: PracticeMediaObject | null;
  inspectFailure?: boolean;
} = {}) {
  const signed: Array<{ objectKey: string; contentType: string; contentLength: number; allowReplace: boolean }> = [];
  const handler = createSadhanaMediaHandler({
    async authorize(request) {
      if (!request.headers.get('Authorization')) throw new AccessError(401, 'Authentication required.');
      if (options.authorized === false) throw new AccessError(403, 'Editor access is required.');
    },
    async createSignedUpload(input) {
      if (options.signerFailure) throw new Error('R2 credentials are unavailable.');
      signed.push(input);
      return 'https://account.r2.cloudflarestorage.com/bucket/signed';
    },
    async inspectObject() {
      if (options.inspectFailure) throw new Error('R2 request failed.');
      return options.storedObject ?? {
        contentType: 'audio/mpeg',
        contentLength: 2048,
        signature: new Uint8Array([0x49, 0x44, 0x33]),
      };
    },
    publicUrl: key => `https://media.example.test/${key}`,
    createObjectId: () => generatedId,
  });
  return { handler, signed };
}

const signRequest = (payload: Record<string, unknown>) => new Request('https://example.test/sadhana-media', {
  method: 'POST',
  headers: { Authorization: 'Bearer verified-admin', 'Content-Type': 'application/json' },
  body: JSON.stringify(payload),
});

test('authorizes editor and issues a unique no-overwrite R2 upload URL', async () => {
  const { handler, signed } = makeHarness();
  const response = await handler(signRequest({
    action: 'sign',
    media_type: 'audio',
    content_type: 'audio/mpeg',
    size: 2048,
  }));
  const result = await body(response);
  assert.equal(response.status, 200);
  assert.equal(signed.length, 1);
  assert.deepEqual(signed[0], {
    objectKey: `sadhana-practices/${generatedId}.mp3`,
    contentType: 'audio/mpeg',
    contentLength: 2048,
    allowReplace: false,
  });
  assert.equal(result.allow_replace, false);
  assert.equal(result.object_key, `sadhana-practices/${generatedId}.mp3`);
  assert.equal(result.media_url, `https://media.example.test/sadhana-practices/${generatedId}.mp3`);
});

test('signs meditation assets only under server-controlled record paths', async () => {
  const { handler, signed } = makeHarness();
  const response = await handler(signRequest({
    action: 'sign',
    media_type: 'audio',
    content_type: 'audio/mpeg',
    size: 2048,
    library: 'tracks',
    record_id: generatedId,
    asset: 'audio',
  }));
  const key = `meditation/tracks/${generatedId}/audio.mp3`;
  assert.equal(response.status, 200);
  assert.equal(signed[0].objectKey, key);
  assert.equal(signed[0].allowReplace, true);
  const result = await body(response);
  assert.equal(result.allow_replace, true);
  assert.equal(result.object_key, key);

  const invalid = await handler(signRequest({
    action: 'sign',
    media_type: 'image',
    content_type: 'image/png',
    size: 200,
    library: 'tracks',
    record_id: generatedId,
    asset: 'audio',
  }));
  assert.equal(invalid.status, 400);
  assert.equal(signed.length, 1);
});

test('uses stable object keys for each meditation media destination', async () => {
  const cases = [
    { library: 'albums', asset: 'cover', media_type: 'image', content_type: 'image/webp', suffix: 'cover.webp' },
    { library: 'tracks', asset: 'thumbnail', media_type: 'image', content_type: 'image/png', suffix: 'thumbnail.png' },
    { library: 'bells', asset: 'audio', media_type: 'audio', content_type: 'audio/ogg', suffix: 'audio.ogg' },
  ] as const;
  for (const asset of cases) {
    const { handler, signed } = makeHarness();
    const response = await handler(signRequest({
      action: 'sign',
      media_type: asset.media_type,
      content_type: asset.content_type,
      size: 2048,
      library: asset.library,
      record_id: generatedId,
      asset: asset.asset,
    }));
    assert.equal(response.status, 200);
    assert.equal(signed[0].objectKey, `meditation/${asset.library}/${generatedId}/${asset.suffix}`);
    assert.equal(signed[0].allowReplace, true);
  }
});

test('rejects unauthenticated and non-editor uploads before signing', async () => {
  const missingAuth = makeHarness();
  const response = await missingAuth.handler(new Request('https://example.test/sadhana-media', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'sign', media_type: 'image', content_type: 'image/png', size: 200 }),
  }));
  assert.equal(response.status, 401);
  assert.equal(missingAuth.signed.length, 0);

  const viewer = makeHarness({ authorized: false });
  const denied = await viewer.handler(signRequest({
    action: 'sign',
    media_type: 'image',
    content_type: 'image/png',
    size: 200,
  }));
  assert.equal(denied.status, 403);
  assert.equal(viewer.signed.length, 0);
});

test('rejects unsupported MIME types and oversized files server-side', async () => {
  const { handler, signed } = makeHarness();
  for (const payload of [
    { action: 'sign', media_type: 'image', content_type: 'image/svg+xml', size: 100 },
    { action: 'sign', media_type: 'audio', content_type: 'audio/mpeg', size: 25 * 1024 * 1024 + 1 },
    { action: 'sign', media_type: 'audio', content_type: 'image/png', size: 100 },
    { action: 'sign', media_type: 'image', content_type: 'image/png', size: 0 },
    { action: 'sign', media_type: 'image', content_type: 'image/png', size: 100, object_key: '../../overwrite' },
  ]) {
    const response = await handler(signRequest(payload));
    assert.ok(response.status === 400 || response.status === 413 || response.status === 415);
  }
  assert.equal(signed.length, 0);
});

test('reports R2 signing errors without exposing credentials', async () => {
  const { handler } = makeHarness({ signerFailure: true });
  const response = await handler(signRequest({
    action: 'sign',
    media_type: 'image',
    content_type: 'image/webp',
    size: 200,
  }));
  assert.equal(response.status, 503);
  assert.equal((await body(response)).error, 'Secure media upload could not be prepared.');
});

test('verifies completed object MIME and actual size before returning a media URL', async () => {
  const { handler } = makeHarness({
    storedObject: {
      contentType: 'audio/mpeg',
      contentLength: 2048,
      signature: new Uint8Array([0x49, 0x44, 0x33]),
    },
  });
  const response = await handler(signRequest({
    action: 'complete',
    object_key: `sadhana-practices/${generatedId}.mp3`,
  }));
  const result = await body(response);
  assert.equal(response.status, 200);
  assert.equal(result.media_type, 'audio');
  assert.equal(result.media_url, `https://media.example.test/sadhana-practices/${generatedId}.mp3`);
});

test('verifies uploaded meditation object keys with the same strict file checks', async () => {
  const { handler } = makeHarness();
  const response = await handler(signRequest({
    action: 'complete',
    object_key: `meditation/bells/${generatedId}/audio.mp3`,
  }));
  assert.equal(response.status, 200);
  assert.equal((await body(response)).media_type, 'audio');
});

test('signs and verifies a WebP album cover through the full meditation media path', async () => {
  // Sign
  const { handler, signed } = makeHarness({
    storedObject: {
      contentType: 'image/webp',
      contentLength: 4096,
      // RIFF....WEBP magic bytes
      signature: new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]),
    },
  });
  const signResponse = await handler(signRequest({
    action: 'sign',
    media_type: 'image',
    content_type: 'image/webp',
    size: 4096,
    library: 'albums',
    record_id: generatedId,
    asset: 'cover',
  }));
  assert.equal(signResponse.status, 200);
  const signResult = await body(signResponse);
  const expectedKey = `meditation/albums/${generatedId}/cover.webp`;
  assert.equal(signResult.object_key, expectedKey);
  assert.equal(signResult.content_type, 'image/webp');
  assert.equal(signResult.allow_replace, true);
  assert.equal(signed[0].contentType, 'image/webp');

  // Complete
  const completeResponse = await handler(signRequest({
    action: 'complete',
    object_key: expectedKey,
  }));
  assert.equal(completeResponse.status, 200);
  const completeResult = await body(completeResponse);
  assert.equal(completeResult.media_type, 'image');
  assert.equal(completeResult.object_key, expectedKey);
  assert.equal(completeResult.media_url, `https://media.example.test/${expectedKey}`);
});

test('rejects a WebP object key whose stored Content-Type was misreported as JPEG', async () => {
  const { handler } = makeHarness({
    storedObject: {
      contentType: 'image/jpeg',   // R2 stored wrong type
      contentLength: 4096,
      signature: new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]),
    },
  });
  const response = await handler(signRequest({
    action: 'complete',
    object_key: `meditation/albums/${generatedId}/cover.webp`,
  }));
  assert.equal(response.status, 422);
});

test('rejects absent, mistyped, and oversized uploaded objects', async () => {
  const key = `sadhana-practices/${generatedId}.png`;
  for (const storedObject of [
    null,
    { contentType: 'image/jpeg', contentLength: 200, signature: new Uint8Array([0xff, 0xd8, 0xff]) },
    {
      contentType: 'image/png',
      contentLength: 10 * 1024 * 1024 + 1,
      signature: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    },
    {
      contentType: 'image/png',
      contentLength: 200,
      signature: new Uint8Array([0xff, 0xd8, 0xff]),
    },
  ]) {
    const { handler } = makeHarness({ storedObject });
    const response = await handler(signRequest({ action: 'complete', object_key: key }));
    assert.ok(response.status === 404 || response.status === 422);
  }
});

test('reports R2 completion lookup failures safely', async () => {
  const { handler } = makeHarness({ inspectFailure: true });
  const response = await handler(signRequest({
    action: 'complete',
    object_key: `sadhana-practices/${generatedId}.mp3`,
  }));
  assert.equal(response.status, 503);
  assert.equal((await body(response)).error, 'Uploaded media could not be verified in storage.');
});
