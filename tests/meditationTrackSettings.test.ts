import test from 'node:test';
import assert from 'node:assert/strict';
import { trackSettings, validateTrackSettings } from '../src/services/meditationTrackSettings';
const bells = [{ id: 'bell', status: 'published', audio_url: 'https://example.com/bell.mp3' }];
const silent = { ...trackSettings(), meditation_mode: 'audio_less' as const, status: 'published', guidance_title: 'Quiet', guidance_script: '# Begin\n\nSit comfortably.' };
test('audio-based creation requires audio and legacy settings default to audio-based', () => {
  assert.equal(trackSettings().meditation_mode, 'audio_based');
  assert.match(validateTrackSettings({status:'draft'}, [])!, /audio file/);
  assert.equal(validateTrackSettings({status:'published',audio_url:'https://example.com/a.mp3'}, []), null);
});
test('silent creation supports no audio and validates guidance before publishing', () => {
  assert.equal(validateTrackSettings(silent, []), null);
  assert.match(validateTrackSettings({...silent,guidance_script:'#  '}, [])!, /Guidance/);
  assert.equal(validateTrackSettings({...silent,status:'draft',guidance_script:''}, []), null);
});
test('timer default must be enabled and options must be supported', () => {
  assert.match(validateTrackSettings({...silent,timer_enabled:true,timer_options_minutes:[5]}, [])!, /timer options/);
  assert.equal(validateTrackSettings({...silent,timer_enabled:true,timer_options_minutes:[5],default_timer_minutes:5}, []), null);
  assert.match(validateTrackSettings({...silent,timer_options_minutes:[7]}, [])!, /timer options/);
});
test('completion bell must be published and available; disabled bells need no selection', () => {
  assert.equal(validateTrackSettings({...silent,completion_bell_enabled:true,completion_bell_id:'bell'}, bells), null);
  assert.match(validateTrackSettings({...silent,completion_bell_enabled:true,completion_bell_id:'bell'}, [{...bells[0],status:'archived'}])!, /published/);
  assert.match(validateTrackSettings({...silent,completion_bell_enabled:true}, [])!, /published/);
  assert.equal(validateTrackSettings(silent, []), null);
});
test('editing and mode switching retain guidance, audio and saved timer settings', () => {
  const original = {...silent,audio_url:'https://example.com/old.mp3',timer_options_minutes:[5,20],default_timer_minutes:20};
  const edited = {...original,...trackSettings({...original,meditation_mode:'audio_based'})};
  assert.equal(edited.audio_url, original.audio_url);
  assert.equal(edited.guidance_script, original.guidance_script);
  assert.deepEqual(edited.timer_options_minutes, [5,20]);
  assert.equal(validateTrackSettings(edited, []), null);
});
