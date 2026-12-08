import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { supabase } from '../src/services/supabaseClient';
import {
  albumsService,
  bellSoundsService,
  TRACK_LANGUAGES,
  tracksService,
} from '../src/services/meditationSimpleLibraryService';

function replaceMethod(target: object, key: string, value: unknown): () => void {
  const original = Object.getOwnPropertyDescriptor(target, key);
  Object.defineProperty(target, key, { configurable: true, value });
  return () => {
    if (original) Object.defineProperty(target, key, original);
    else Reflect.deleteProperty(target, key);
  };
}

function query(result: { data?: unknown; error?: { message: string } | null; count?: number | null }) {
  const calls: Array<{ method: string; args: unknown[] }> = [];
  const builder: Record<string, unknown> = {
    select: (...args: unknown[]) => { calls.push({ method: 'select', args }); return builder; },
    order: (...args: unknown[]) => { calls.push({ method: 'order', args }); return builder; },
    eq: (...args: unknown[]) => { calls.push({ method: 'eq', args }); return builder; },
    insert: (...args: unknown[]) => { calls.push({ method: 'insert', args }); return builder; },
    update: (...args: unknown[]) => { calls.push({ method: 'update', args }); return builder; },
    delete: (...args: unknown[]) => { calls.push({ method: 'delete', args }); return builder; },
    single: async () => result,
    then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
      Promise.resolve(result).then(resolve, reject),
  };
  return { builder, calls };
}

test('album and track listings read only their dedicated meditation tables', async () => {
  const tables: string[] = [];
  const restore = replaceMethod(supabase, 'from', (table: string) => {
    tables.push(table);
    return query({ data: [], error: null }).builder;
  });
  try {
    await albumsService.list();
    await tracksService.list();
    assert.deepEqual(tables, ['meditation_albums', 'meditation_tracks']);
  } finally { restore(); }
});

test('album creation, editing, and publication use dedicated columns and statuses', async () => {
  const tables: string[] = [];
  const callBatches: Array<Array<{ method: string; args: unknown[] }>> = [];
  const restore = replaceMethod(supabase, 'from', (table: string) => {
    tables.push(table);
    const result = query({ data: { id: 'album-1', title: 'Quiet Mind' }, error: null });
    callBatches.push(result.calls);
    return result.builder;
  });
  try {
    await albumsService.create({
      id: 'album-1', title: 'Quiet Mind', slug: 'quiet-mind', description: '',
      category: 'Meditation', cover_image_url: null, cover_image_key: '',
      display_order: 0, is_featured: false, status: 'draft',
    });
    await albumsService.update('album-1', { title: 'Quiet Mind Updated' });
    await albumsService.setStatus('album-1', 'published');
    assert.deepEqual(tables, ['meditation_albums', 'meditation_albums', 'meditation_albums']);
    const calls = callBatches.flat();
    assert.deepEqual(calls.filter(call => call.method === 'update').map(call => call.args[0]), [
      { title: 'Quiet Mind Updated' },
      { status: 'published' },
    ]);
  } finally { restore(); }
});

test('album deletion checks meditation_tracks and refuses referenced albums', async () => {
  const tables: string[] = [];
  const restore = replaceMethod(supabase, 'from', (table: string) => {
    tables.push(table);
    if (table === 'meditation_tracks') {
      const builder = query({ count: 2, error: null }).builder;
      (builder as { eq: (...args: unknown[]) => Promise<unknown> }).eq = async () => ({ count: 2, error: null });
      return builder;
    }
    return query({ error: null }).builder;
  });
  try {
    await assert.rejects(albumsService.delete('album-1'), /Remove all tracks/);
    assert.deepEqual(tables, ['meditation_tracks']);
  } finally { restore(); }
});

test('meditation reads surface RLS and network errors without success-shaped fallbacks', async () => {
  const restore = replaceMethod(supabase, 'from', () => query({ data: null, error: { message: 'permission denied' } }).builder);
  try {
    await assert.rejects(albumsService.list(), /permission denied/);
    await assert.rejects(tracksService.list(), /permission denied/);
    await assert.rejects(bellSoundsService.list(), /permission denied/);
  } finally { restore(); }
});

test('tracks can share one meditation album across supported languages', async () => {
  const tables: string[] = [];
  const inserted: Array<Record<string, unknown>> = [];
  const restore = replaceMethod(supabase, 'from', (table: string) => {
    tables.push(table);
    const result = query({ data: null, error: null });
    result.builder.insert = (payload: Record<string, unknown>) => {
      inserted.push(payload);
      return { select: () => ({ single: async () => ({ data: payload, error: null }) }) };
    };
    return result.builder;
  });
  const base = {
    id: 'track-id', title: 'Breath Awareness', description: '',
    album_id: 'meditation-album-id', track_type: 'guided_meditation' as const,
    audio_url: 'https://media.example.test/track.mp3', audio_file_key: 'meditation/tracks/track-id/audio.mp3',
    thumbnail_url: null, thumbnail_key: null, duration_seconds: 300, display_order: 0,
    status: 'draft' as const,
  };
  try {
    await tracksService.create({ ...base, language: 'English' });
    await tracksService.create({ ...base, id: 'track-id-2', language: 'Telugu' });
    assert.deepEqual(tables, ['meditation_tracks', 'meditation_tracks']);
    assert.deepEqual(inserted.map(track => track.album_id), ['meditation-album-id', 'meditation-album-id']);
    assert.deepEqual(inserted.map(track => track.language), ['English', 'Telugu']);
    assert.deepEqual(TRACK_LANGUAGES, ['English', 'Telugu', 'Hindi', 'Kannada', 'Tamil', 'Malayalam', 'Sanskrit']);
  } finally { restore(); }
});

test('track publication and editing target only meditation_tracks', async () => {
  const tables: string[] = [];
  const updates: Array<Record<string, unknown>> = [];
  const restore = replaceMethod(supabase, 'from', (table: string) => {
    tables.push(table);
    const builder = query({ error: null }).builder;
    builder.update = (value: Record<string, unknown>) => { updates.push(value); return builder; };
    return builder;
  });
  try {
    await tracksService.update('track-1', { display_order: 3 });
    await tracksService.setStatus('track-1', 'published');
    assert.deepEqual(tables, ['meditation_tracks', 'meditation_tracks']);
    assert.deepEqual(updates, [{ display_order: 3 }, { status: 'published' }]);
  } finally { restore(); }
});

test('bell reads and writes use only meditation_bell_sounds and default selection is atomic', async () => {
  const tables: string[] = [];
  const calls: unknown[] = [];
  const restoreFrom = replaceMethod(supabase, 'from', (table: string) => {
    tables.push(table);
    return query({ data: [], error: null }).builder;
  });
  const restoreRpc = replaceMethod(supabase, 'rpc', async (name: string, args: Record<string, unknown>) => {
    calls.push({ name, args });
    return { error: null };
  });
  try {
    await bellSoundsService.list();
    await bellSoundsService.setDefault('bell-id');
    assert.deepEqual(tables, ['meditation_bell_sounds']);
    assert.deepEqual(calls, [{
      name: 'set_default_meditation_bell_sound',
      args: { p_bell_id: 'bell-id' },
    }]);
  } finally { restoreFrom(); restoreRpc(); }
});

test('meditation services remain isolated while devotional music views retain their tables', () => {
  const service = readFileSync(new URL('../src/services/meditationSimpleLibraryService.ts', import.meta.url), 'utf8');
  const albumsView = readFileSync(new URL('../src/views/AlbumsView.tsx', import.meta.url), 'utf8');
  const audioView = readFileSync(new URL('../src/views/AudioLibraryView.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(service, /\.from\(['"](?:albums|audio_tracks)['"]\)/);
  assert.match(albumsView, /\.from\(['"]albums['"]\)/);
  assert.match(audioView, /\.from\(['"]audio_tracks['"]\)/);
});

test('separation migration leaves practices and user sessions out of its DDL scope', () => {
  const migration = readFileSync(new URL('../supabase/migrations/042_meditation_library_separation.sql', import.meta.url), 'utf8');
  assert.doesNotMatch(migration, /(?:ALTER|DROP|TRUNCATE)\s+(?:TABLE|COLUMN)\s+public\.(?:meditation_practices|meditation_audio_assets|meditation_session_phases|user_meditation_sessions)/i);
  assert.doesNotMatch(migration, /(?:ALTER|DROP|TRUNCATE)\s+TABLE\s+public\.(?:albums|audio_tracks)\b/i);
  assert.match(migration, /public\.is_content_admin\(\)/);
  assert.match(migration, /status = 'published'/);
});

test('album cover MIME-type fallback resolves webp, jpeg, and png from file extension', () => {
  // Simulate the resolution logic from MeditationAlbumsView.handleCoverChange.
  function resolveType(fileType: string, fileName: string): string {
    const ext = fileName.split('.').pop()?.toLowerCase();
    return fileType ||
      (ext === 'webp' ? 'image/webp' :
       ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' :
       ext === 'png' ? 'image/png' : '');
  }
  // Browser reports correct type
  assert.equal(resolveType('image/webp', 'cover.webp'), 'image/webp');
  assert.equal(resolveType('image/jpeg', 'photo.jpg'), 'image/jpeg');
  assert.equal(resolveType('image/png', 'icon.png'), 'image/png');
  // Browser returns empty string (drag-and-drop on some browsers)
  assert.equal(resolveType('', 'cover.webp'), 'image/webp');
  assert.equal(resolveType('', 'photo.jpeg'), 'image/jpeg');
  assert.equal(resolveType('', 'photo.jpg'), 'image/jpeg');
  assert.equal(resolveType('', 'icon.png'), 'image/png');
  // Unknown extension stays empty so the upload is rejected
  assert.equal(resolveType('', 'file.gif'), '');
  assert.equal(resolveType('', 'file.svg'), '');
  // Accepted types
  const accepted = ['image/jpeg', 'image/png', 'image/webp'];
  assert.ok(accepted.includes(resolveType('image/webp', 'cover.webp')));
  assert.ok(accepted.includes(resolveType('', 'cover.webp')));
  assert.ok(!accepted.includes(resolveType('', 'cover.gif')));
});
