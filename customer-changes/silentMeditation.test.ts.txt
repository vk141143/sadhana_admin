import test from 'node:test';
import assert from 'node:assert/strict';
import { SilentCountdown } from '../src/components/meditation/silentCountdown';
import { normalizeTrack } from '../src/lib/meditationLibrary';
test('timestamp countdown accounts for background time without restarting', () => {
  let now = 0; const timer = new SilentCountdown(() => now);
  timer.start(5); now = 120000; assert.equal(timer.tick(), 180);
  now = 400000; assert.equal(timer.tick(), 0); assert.equal(timer.state, 'complete');
  assert.equal(timer.tick(), 0);
});
test('pause/resume preserves remaining time and manual stop cannot complete', () => {
  let now = 0; const timer = new SilentCountdown(() => now);
  timer.start(5); now = 10000; timer.pause(); now = 100000;
  assert.equal(timer.tick(), 290); timer.resume(); now += 10000;
  assert.equal(timer.tick(), 280); timer.stop(); now += 1000000;
  assert.equal(timer.tick(), 0); assert.equal(timer.state, 'stopped');
});
test('loading accepts silent tracks without audio and preserves audio-based URL validation', () => {
  const row = {id:'track',album_id:'album',title:'Quiet',audio_url:null};
  assert.equal(normalizeTrack(row), null);
  assert.equal(normalizeTrack({...row,meditation_mode:'audio_less'})?.meditation_mode, 'audio_less');
  assert.equal(normalizeTrack({...row,audio_url:'https://example.com/audio.mp3'})?.meditation_mode,'audio_based');
  assert.equal(normalizeTrack({...row,meditation_mode:'audio_less',audio_url:'https://example.com/retained.mp3'})?.audio_url,'');
});
