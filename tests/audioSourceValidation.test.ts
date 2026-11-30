import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeYouTubeVideoUrl, validateAudioSource } from '../src/services/audioSourceValidation';

test('normalizes supported YouTube watch, short, and embed URLs', () => {
  const expected = 'https://www.youtube.com/embed/abcdefghijk';
  assert.equal(normalizeYouTubeVideoUrl('https://www.youtube.com/watch?v=abcdefghijk&t=30'), expected);
  assert.equal(normalizeYouTubeVideoUrl('https://youtu.be/abcdefghijk?si=share'), expected);
  assert.equal(normalizeYouTubeVideoUrl('https://www.youtube.com/embed/abcdefghijk'), expected);
  assert.equal(normalizeYouTubeVideoUrl('https://www.youtube-nocookie.com/embed/abcdefghijk'), expected);
});

test('rejects invalid IDs, arbitrary domains, and iframe markup', () => {
  for (const value of [
    'https://youtube.com.evil.example/watch?v=abcdefghijk',
    'https://example.com/watch?v=abcdefghijk',
    'https://www.youtube.com/watch?v=too-short',
    'https://youtu.be/abcdefghijk/extra',
    '<iframe src="https://youtube.com/embed/abcdefghijk"></iframe>',
  ]) {
    assert.equal(normalizeYouTubeVideoUrl(value), null, value);
  }
});

test('source metadata is optional as a whole and requires all fields when started', () => {
  assert.deepEqual(validateAudioSource('', '', ''), { source: null, error: null });
  assert.match(validateAudioSource('', 'Channel', 'Source').error ?? '', /URL is required/);
  assert.match(validateAudioSource('https://youtu.be/abcdefghijk', '', 'Source').error ?? '', /Channel Name is required/);
  assert.match(validateAudioSource('https://youtu.be/abcdefghijk', 'Channel', '').error ?? '', /Description is required/);
  assert.deepEqual(
    validateAudioSource('https://youtu.be/abcdefghijk', '  Channel  ', '  Source details  '),
    {
      source: {
        youtubeUrl: 'https://www.youtube.com/embed/abcdefghijk',
        channelName: 'Channel',
        description: 'Source details',
      },
      error: null,
    },
  );
});
