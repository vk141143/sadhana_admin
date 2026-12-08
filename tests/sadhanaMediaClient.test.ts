import test from 'node:test';
import assert from 'node:assert/strict';
import { supabase } from '../src/services/supabaseClient';
import { sadhanaMediaService } from '../src/services/sadhanaMediaService';

test('failed completion retries verification without uploading again; concurrent submissions share upload', async () => {
  const original = Object.getOwnPropertyDescriptor(supabase, 'functions');
  const previousXHR = globalThis.XMLHttpRequest;
  let puts = 0, signs = 0, completes = 0;
  let failComplete = true;
  class XHR {
    upload = {};
    status = 200;
    onload?: () => void;
    open() {}
    setRequestHeader() {}
    send(file: File) { assert.ok(file.size > 0); puts++; queueMicrotask(() => this.onload?.()); }
  }
  globalThis.XMLHttpRequest = XHR as any;
  Object.defineProperty(supabase, 'functions', { configurable: true, value: { invoke: async (_: string, { body }: any) => {
    if (body.action === 'sign') { signs++; return { error: null, data: { upload_url: 'https://r2.example/signed', object_key: 'sadhana-practices/test.png', allow_replace: false, media_type: 'image', content_type: 'image/png' } }; }
    completes++;
    return failComplete ? { error: new Error('offline'), data: null }
      : { error: null, data: { object_key: 'sadhana-practices/test.png', media_url: 'https://r2.example/test.png', media_type: 'image' } };
  } } });
  const file = () => new File(['unique media retry fixture'], 'cover.png', { type: 'image/png' });
  try {
    await assert.rejects(sadhanaMediaService.upload(file(), 'image', () => {}), /could not be reached/);
    assert.equal(puts, 1);
    failComplete = false;
    const [a, b] = await Promise.all([sadhanaMediaService.upload(file(), 'image', () => {}), sadhanaMediaService.upload(file(), 'image', () => {})]);
    assert.equal(a.media_url, b.media_url);
    assert.equal(signs, 1); assert.equal(puts, 1); assert.ok(completes >= 2);
    const before = signs;
    await assert.rejects(sadhanaMediaService.upload(new File(['bad'], 'bad.svg', { type: 'image/svg+xml' }), 'image', () => {}));
    assert.equal(signs, before);
  } finally {
    globalThis.XMLHttpRequest = previousXHR;
    if (original) Object.defineProperty(supabase, 'functions', original); else delete (supabase as any).functions;
  }
});

test('meditation asset replacement uses its stable R2 key without a no-overwrite header', async () => {
  const original = Object.getOwnPropertyDescriptor(supabase, 'functions');
  const previousXHR = globalThis.XMLHttpRequest;
  const headers: string[] = [];
  const id = '1c6a902e-594c-48af-a19b-4dd1a45dc9d1';
  const objectKey = `meditation/tracks/${id}/audio.mp3`;
  class XHR {
    upload = {};
    status = 200;
    onload?: () => void;
    open() {}
    setRequestHeader(name: string) { headers.push(name); }
    send() { queueMicrotask(() => this.onload?.()); }
  }
  globalThis.XMLHttpRequest = XHR as any;
  Object.defineProperty(supabase, 'functions', { configurable: true, value: { invoke: async (_: string, { body }: any) => {
    if (body.action === 'sign') return { error: null, data: {
      upload_url: 'https://r2.example/signed', object_key: objectKey,
      allow_replace: true, media_type: 'audio', content_type: 'audio/mpeg',
    } };
    return { error: null, data: {
      object_key: objectKey, media_url: `https://r2.example/${objectKey}`, media_type: 'audio',
    } };
  } } });
  try {
    await sadhanaMediaService.upload(
      new File(['replacement audio fixture'], 'track.mp3', { type: 'audio/mpeg' }),
      'audio',
      () => {},
      { library: 'tracks', recordId: id, asset: 'audio' },
    );
    assert.ok(!headers.includes('If-None-Match'));
  } finally {
    globalThis.XMLHttpRequest = previousXHR;
    if (original) Object.defineProperty(supabase, 'functions', original);
    else delete (supabase as any).functions;
  }
});
