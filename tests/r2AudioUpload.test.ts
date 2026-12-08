import test from 'node:test';
import assert from 'node:assert/strict';
import { supabase } from '../src/services/supabaseClient';
import { uploadAudioReplacementToR2, uploadChantMediaToR2 } from '../src/services/r2Client';

class MockXhr {
  upload: { onprogress?: (event: { lengthComputable: boolean; loaded: number; total: number }) => void } = {};
  status = 200;
  responseText = '';
  timeout = 0;
  sentBody: unknown;
  onload?: () => void;
  onerror?: () => void;
  ontimeout?: () => void;
  onabort?: () => void;
  headers = new Map<string, string>();

  open() {}
  setRequestHeader(name: string, value: string) { this.headers.set(name, value); }
  send(body: unknown) {
    this.sentBody = body;
    this.upload.onprogress?.({ lengthComputable: true, loaded: 50, total: 100 });
    this.upload.onprogress?.({ lengthComputable: true, loaded: 100, total: 100 });
    this.onload?.();
  }
}

test('replacement uploads report real progress and have no artificial timeout', async () => {
  const originalAuth = Object.getOwnPropertyDescriptor(supabase, 'auth');
  const originalXhr = Object.getOwnPropertyDescriptor(globalThis, 'XMLHttpRequest');
  const progress: number[] = [];
  const request: { current: MockXhr | null } = { current: null };
  Object.defineProperty(supabase, 'auth', {
    configurable: true,
    value: { getSession: async () => ({ data: { session: { access_token: 'test-session' } }, error: null }) },
  });
  Object.defineProperty(globalThis, 'XMLHttpRequest', {
    configurable: true,
    value: class extends MockXhr {
      constructor() {
        super();
        request.current = this;
        this.responseText = JSON.stringify({ url: 'https://r2.example/audio/new.mp3' });
      }
    },
  });
  try {
    const result = await uploadAudioReplacementToR2(new File(['audio'], 'new.mp3', { type: 'audio/mpeg' }), percent => progress.push(percent));
    assert.match(result.key, /^audio\/.+\.mp3$/);
    assert.equal(result.url, 'https://r2.example/audio/new.mp3');
    assert.deepEqual(progress, [0, 50, 100, 100]);
    assert.equal(request.current?.timeout, 0);
    assert.equal(request.current?.headers.get('x-r2-key'), result.key);
  } finally {
    if (originalAuth) Object.defineProperty(supabase, 'auth', originalAuth);
    else delete (supabase as { auth?: unknown }).auth;
    if (originalXhr) Object.defineProperty(globalThis, 'XMLHttpRequest', originalXhr);
    else delete (globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest;
  }
});

test('replacement upload errors do not return a URL', async () => {
  const originalAuth = Object.getOwnPropertyDescriptor(supabase, 'auth');
  const originalXhr = Object.getOwnPropertyDescriptor(globalThis, 'XMLHttpRequest');
  Object.defineProperty(supabase, 'auth', {
    configurable: true,
    value: { getSession: async () => ({ data: { session: { access_token: 'test-session' } }, error: null }) },
  });
  Object.defineProperty(globalThis, 'XMLHttpRequest', {
    configurable: true,
    value: class extends MockXhr {
      constructor() {
        super();
        this.status = 500;
        this.responseText = JSON.stringify({ error: 'R2 unavailable' });
      }
    },
  });
  try {
    await assert.rejects(
      uploadAudioReplacementToR2(new File(['audio'], 'new.mp3', { type: 'audio/mpeg' }), () => {}),
      /R2 unavailable/,
    );
  } finally {
    if (originalAuth) Object.defineProperty(supabase, 'auth', originalAuth);
    else delete (supabase as { auth?: unknown }).auth;
    if (originalXhr) Object.defineProperty(globalThis, 'XMLHttpRequest', originalXhr);
    else delete (globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest;
  }
});

test('Chant media uploads use the authenticated R2 endpoint and expose byte progress', async () => {
  const originalAuth = Object.getOwnPropertyDescriptor(supabase, 'auth');
  const originalXhr = Object.getOwnPropertyDescriptor(globalThis, 'XMLHttpRequest');
  const progress: number[] = [];
  const request: { current: MockXhr | null } = { current: null };
  Object.defineProperty(supabase, 'auth', {
    configurable: true,
    value: { getSession: async () => ({ data: { session: { access_token: 'test-session' } }, error: null }) },
  });
  Object.defineProperty(globalThis, 'XMLHttpRequest', {
    configurable: true,
    value: class extends MockXhr {
      constructor() {
        super();
        request.current = this;
        this.responseText = JSON.stringify({ url: 'https://r2.example/chants/test/audio/new.mp3' });
      }
    },
  });
  try {
    const result = await uploadChantMediaToR2(
      new File(['chant audio'], 'chant.mp3', { type: 'audio/mpeg' }),
      '20d8d71b-0b41-4f5c-b04d-7061a68b7b91',
      'audio',
      percent => progress.push(percent),
    );
    assert.match(result.key, /^chants\/20d8d71b-0b41-4f5c-b04d-7061a68b7b91\/audio\/[0-9a-f-]+\.mp3$/);
    assert.equal(result.mimeType, 'audio/mpeg');
    assert.equal(request.current?.headers.get('Authorization'), 'Bearer test-session');
    assert.equal(request.current?.headers.get('x-r2-key'), result.key);
    assert.deepEqual(progress, [0, 50, 100, 100]);
  } finally {
    if (originalAuth) Object.defineProperty(supabase, 'auth', originalAuth);
    else delete (supabase as { auth?: unknown }).auth;
    if (originalXhr) Object.defineProperty(globalThis, 'XMLHttpRequest', originalXhr);
    else delete (globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest;
  }
});

test('Chant artwork uploads use the authenticated artwork key and image MIME type', async () => {
  const originalAuth = Object.getOwnPropertyDescriptor(supabase, 'auth');
  const originalXhr = Object.getOwnPropertyDescriptor(globalThis, 'XMLHttpRequest');
  const request: { current: MockXhr | null } = { current: null };
  Object.defineProperty(supabase, 'auth', {
    configurable: true,
    value: { getSession: async () => ({ data: { session: { access_token: 'test-session' } }, error: null }) },
  });
  Object.defineProperty(globalThis, 'XMLHttpRequest', {
    configurable: true,
    value: class extends MockXhr {
      constructor() {
        super();
        request.current = this;
        this.responseText = JSON.stringify({ url: 'https://r2.example/chants/test/artwork/new.png' });
      }
    },
  });
  try {
    const result = await uploadChantMediaToR2(
      new File(['image'], 'cover.png', { type: 'image/png' }),
      '20d8d71b-0b41-4f5c-b04d-7061a68b7b91',
      'artwork',
      () => {},
    );
    assert.match(result.key, /^chants\/20d8d71b-0b41-4f5c-b04d-7061a68b7b91\/artwork\/[0-9a-f-]+\.png$/);
    assert.equal(result.mimeType, 'image/png');
    assert.equal(request.current?.headers.get('Authorization'), 'Bearer test-session');
    assert.equal(request.current?.headers.get('x-r2-key'), result.key);
  } finally {
    if (originalAuth) Object.defineProperty(supabase, 'auth', originalAuth);
    else delete (supabase as { auth?: unknown }).auth;
    if (originalXhr) Object.defineProperty(globalThis, 'XMLHttpRequest', originalXhr);
    else delete (globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest;
  }
});
