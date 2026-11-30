import test from 'node:test';
import assert from 'node:assert/strict';
import { supabase } from '../src/services/supabaseClient';
import { buildAudioTrackEditPayload, persistAudioTrackEdit } from '../src/services/audioTrackEditing';

const original = () => ({
  title: 'Old title',
  artist: 'Old artist',
  album_id: 'album-1',
  language: 'Sanskrit',
  status: 'Active' as const,
  is_premium: true,
  duration: '3:24',
  source_youtube_url: 'https://www.youtube.com/embed/abcdefghijk',
  source_channel_name: 'Original channel',
  source_description: 'Original source',
});

const values = () => ({
  title: 'Old title',
  artist: 'Old artist',
  albumId: 'album-1',
  language: 'Sanskrit',
  status: 'Active' as const,
  isPremium: true,
  sourceChanged: false,
  source: null,
  replacement: null,
});

test('builds a minimal title-only update and preserves album and premium values', () => {
  const updated = values();
  updated.title = 'New title';
  assert.deepEqual(buildAudioTrackEditPayload(original(), updated), { title: 'New title' });
});

test('source-only updates include only source columns and clearing source writes NULLs', () => {
  const sourceOnly = values();
  sourceOnly.sourceChanged = true;
  sourceOnly.source = {
    youtubeUrl: 'https://www.youtube.com/embed/lmnopqrstuv',
    channelName: 'Updated channel',
    description: 'Updated source',
  };
  assert.deepEqual(buildAudioTrackEditPayload(original(), sourceOnly), {
    source_youtube_url: 'https://www.youtube.com/embed/lmnopqrstuv',
    source_channel_name: 'Updated channel',
    source_description: 'Updated source',
  });

  const cleared = values();
  cleared.sourceChanged = true;
  assert.deepEqual(buildAudioTrackEditPayload(original(), cleared), {
    source_youtube_url: null,
    source_channel_name: null,
    source_description: null,
  });
});

test('audio is changed only when a successfully uploaded replacement is supplied', () => {
  assert.deepEqual(buildAudioTrackEditPayload(original(), values()), {});
  const replacement = values();
  replacement.replacement = { url: 'https://r2.example/audio/new.mp3', duration: '4:10' };
  assert.deepEqual(buildAudioTrackEditPayload(original(), replacement), {
    audio_url: 'https://r2.example/audio/new.mp3',
    duration: '4:10',
  });
});

test('database update failure cleans only the newly uploaded R2 key', async () => {
  const originalFrom = Object.getOwnPropertyDescriptor(supabase, 'from');
  const originalFunctions = Object.getOwnPropertyDescriptor(supabase, 'functions');
  const calls: Array<{ type: string; value: unknown }> = [];
  Object.defineProperty(supabase, 'from', {
    configurable: true,
    value: (table: string) => ({
      update: (payload: unknown) => ({
        eq: async (column: string, id: string) => {
          calls.push({ type: 'update', value: { table, payload, column, id } });
          return { error: new Error('database unavailable') };
        },
      }),
    }),
  });
  Object.defineProperty(supabase, 'functions', {
    configurable: true,
    value: {
      invoke: async (name: string, options: { body: { key: string } }) => {
        calls.push({ type: 'delete', value: { name, key: options.body.key } });
        return { data: { ok: true }, error: null };
      },
    },
  });

  try {
    const result = await persistAudioTrackEdit('track-1', { audio_url: 'https://r2.example/audio/new.mp3' }, 'audio/new.mp3');
    assert.deepEqual(result, { error: 'database unavailable', cleanupError: null });
    assert.deepEqual(calls.map(call => call.type), ['update', 'delete']);
    assert.deepEqual(calls[1].value, { name: 'r2-upload', key: 'audio/new.mp3' });
    assert.equal(calls[0].value && (calls[0].value as { id: string }).id, 'track-1');
  } finally {
    if (originalFrom) Object.defineProperty(supabase, 'from', originalFrom);
    else delete (supabase as { from?: unknown }).from;
    if (originalFunctions) Object.defineProperty(supabase, 'functions', originalFunctions);
    else delete (supabase as { functions?: unknown }).functions;
  }
});

test('successful edits update the existing ID and do not insert or delete audio', async () => {
  const originalFrom = Object.getOwnPropertyDescriptor(supabase, 'from');
  const originalFunctions = Object.getOwnPropertyDescriptor(supabase, 'functions');
  const calls: Array<{ type: string; value: unknown }> = [];
  Object.defineProperty(supabase, 'from', {
    configurable: true,
    value: (table: string) => ({
      update: (payload: unknown) => ({
        eq: async (column: string, id: string) => {
          calls.push({ type: 'update', value: { table, payload, column, id } });
          return { error: null };
        },
      }),
    }),
  });
  Object.defineProperty(supabase, 'functions', {
    configurable: true,
    value: { invoke: async () => { calls.push({ type: 'delete', value: null }); return { data: { ok: true }, error: null }; } },
  });

  try {
    const result = await persistAudioTrackEdit('track-1', { audio_url: 'https://r2.example/audio/new.mp3' }, 'audio/new.mp3');
    assert.deepEqual(result, { error: null, cleanupError: null });
    assert.deepEqual(calls, [{
      type: 'update',
      value: { table: 'audio_tracks', payload: { audio_url: 'https://r2.example/audio/new.mp3' }, column: 'id', id: 'track-1' },
    }]);
  } finally {
    if (originalFrom) Object.defineProperty(supabase, 'from', originalFrom);
    else delete (supabase as { from?: unknown }).from;
    if (originalFunctions) Object.defineProperty(supabase, 'functions', originalFunctions);
    else delete (supabase as { functions?: unknown }).functions;
  }
});

test('reports cleanup failure without hiding the database update failure', async () => {
  const originalFrom = Object.getOwnPropertyDescriptor(supabase, 'from');
  const originalFunctions = Object.getOwnPropertyDescriptor(supabase, 'functions');
  Object.defineProperty(supabase, 'from', {
    configurable: true,
    value: () => ({ update: () => ({ eq: async () => ({ error: new Error('database unavailable') }) }) }),
  });
  Object.defineProperty(supabase, 'functions', {
    configurable: true,
    value: { invoke: async () => ({ data: null, error: new Error('cleanup unavailable') }) },
  });

  try {
    assert.deepEqual(
      await persistAudioTrackEdit('track-1', { audio_url: 'https://r2.example/audio/new.mp3' }, 'audio/new.mp3'),
      { error: 'database unavailable', cleanupError: 'cleanup unavailable' },
    );
  } finally {
    if (originalFrom) Object.defineProperty(supabase, 'from', originalFrom);
    else delete (supabase as { from?: unknown }).from;
    if (originalFunctions) Object.defineProperty(supabase, 'functions', originalFunctions);
    else delete (supabase as { functions?: unknown }).functions;
  }
});
