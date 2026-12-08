import React, { useEffect, useState } from 'react';
import { meditationLibraryService } from '../../services/meditationLibraryService';
import { defaultExperience, type MeditationExperience } from '../../services/meditationExperience';
import type { MeditationPractice, MeditationAudioAsset, MeditationChant } from '../../services/meditationLibraryService';

const input = 'w-full rounded-lg border border-white/10 bg-[#0c1321] px-3 py-2 text-sm';
export function MeditationExperienceFields({ draft, change, audio, chants }: {
  draft: Partial<MeditationPractice>; change: (value: Partial<MeditationPractice>) => void;
  audio: MeditationAudioAsset[]; chants: MeditationChant[];
}) {
  const [chantTranslations, setChantTranslations] = useState<Awaited<ReturnType<typeof meditationLibraryService.listChantTranslations>>>([]);
  const [chantMedia, setChantMedia] = useState<Awaited<ReturnType<typeof meditationLibraryService.listChantMedia>>>([]);
  const [chantError, setChantError] = useState('');
  useEffect(() => { let current=true; setChantTranslations([]); setChantMedia([]); setChantError('');
    if (draft.chant_id) Promise.all([meditationLibraryService.listChantTranslations(draft.chant_id),meditationLibraryService.listChantMedia(draft.chant_id)])
      .then(([translations,media])=>{if(current){setChantTranslations(translations);setChantMedia(media);}}).catch(error=>{if(current)setChantError(error.message);});
    return ()=>{current=false;};
  },[draft.chant_id]);
  const config = { ...defaultExperience, ...draft.experience_config };
  const set = <K extends keyof MeditationExperience>(key: K, value: MeditationExperience[K]) => change({ experience_config: { ...config, [key]: value } });
  const toggle = (key: keyof MeditationExperience, label: string) => <label key={key} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={Boolean(config[key])} onChange={event => set(key, event.target.checked as never)} />{label}</label>;
  const number = (key: keyof MeditationExperience, label: string, min = 0) => <label key={key} className="space-y-1 text-sm">{label}<input className={input} type="number" required min={min} max={86400} value={Number(config[key])} onChange={event => set(key, Number(event.target.value) as never)} /></label>;
  const asset = (key: 'start_bell_asset_id' | 'interval_bell_asset_id' | 'end_bell_asset_id' | 'preview_audio_asset_id' | 'breathing_audio_asset_id', label: string, bell = false) => <label className="space-y-1 text-sm" key={key}>{label}<select className={input} value={draft[key] ?? ''} onChange={event => change({ [key]: event.target.value || null })}>
    <option value="">{bell ? 'Common default bell' : 'None'}</option>{audio.filter(row => bell ? row.audio_type === 'bell' : row.practice_id === draft.id).map(row => <option key={row.id} value={row.id}>{row.title || row.audio_type}{row.is_default ? ' (default)' : ''}{row.is_active ? '' : ' (inactive)'}</option>)}
  </select></label>;
  const selectedChant = chants.find(row => row.id === draft.chant_id);
  return <div className="space-y-4 md:col-span-2">
    <details open className="rounded-xl border border-white/10 p-4"><summary className="cursor-pointer font-semibold text-[#f2ca50]">Experience mode</summary>
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <label>Experience<select className={input} value={config.mode} onChange={event => {
          const mode = event.target.value as MeditationExperience['mode'];
          change({ experience_config: { ...config, mode }, requires_audio: mode === 'audio', allow_silent_mode: mode !== 'audio' });
        }}><option value="audio">Audio-based</option><option value="non_audio">Non-audio</option><option value="both">Both</option></select></label>
        {toggle('script_enabled', 'Show script')}{toggle('background_enabled', 'Background audio enabled')}
        {asset('preview_audio_asset_id', 'Preview audio')}
      </div>
    </details>
    <details className="rounded-xl border border-white/10 p-4"><summary className="cursor-pointer font-semibold text-[#f2ca50]">Timer and bells</summary>
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        {toggle('timer_enabled', 'Enable timer')}{toggle('selectable_duration', 'User-selectable duration')}{toggle('custom_duration', 'Allow custom duration')}
        {number('min_seconds', 'Minimum duration (seconds)', 1)}{number('max_seconds', 'Maximum duration (seconds)', 1)}
        {toggle('start_bell', 'Enable start bell')}{config.start_bell && asset('start_bell_asset_id', 'Start bell sound', true)}
        {toggle('interval_bell', 'Enable interval bell')}{config.interval_bell && <>{number('interval_seconds', 'Bell interval (seconds)', 1)}{asset('interval_bell_asset_id', 'Interval bell sound', true)}</>}
        {toggle('end_bell', 'Enable end bell')}{config.end_bell && asset('end_bell_asset_id', 'End bell sound', true)}
        <p className="text-xs text-[#d0c5af]/70 md:col-span-2">Upload a bell once under Audio assets. A published default bell can be reused for all three sounds. A selected sound overrides the common default.</p>
      </div>
    </details>
    {draft.meditation_type === 'breathing' && <details open className="rounded-xl border border-white/10 p-4"><summary className="font-semibold text-[#f2ca50]">Breathing configuration</summary>
      <div className="mt-3 grid gap-3 md:grid-cols-2">{number('inhale_seconds', 'Inhale (seconds)', 1)}{number('hold_seconds', 'Hold (seconds)')}{number('exhale_seconds', 'Exhale (seconds)', 1)}{number('rest_seconds', 'Rest (seconds)')}{number('cycles', 'Cycles', 1)}
        <p>Total breathing time: {(config.inhale_seconds + config.hold_seconds + config.exhale_seconds + config.rest_seconds) * config.cycles} seconds</p>
        {toggle('breathing_animation', 'Enable breathing animation')}
        <label>Animation<select className={input} value={config.animation_style} onChange={event => set('animation_style', event.target.value as MeditationExperience['animation_style'])}>{['circle', 'wave', 'none'].map(value => <option key={value}>{value}</option>)}</select></label>
        {asset('breathing_audio_asset_id', 'Breathing instruction audio')}
      </div>
    </details>}
    {draft.meditation_type === 'mantra' && <details open className="rounded-xl border border-white/10 p-4"><summary className="font-semibold text-[#f2ca50]">Mantra configuration</summary>
      <label className="mt-3 block">Existing chant<select className={input} value={draft.chant_id ?? ''} onChange={event => change({ chant_id: event.target.value || null })}><option value="">Choose a chant</option>{chants.map(row => <option key={row.id} value={row.id}>{row.title} ({row.status})</option>)}</select></label>
      {selectedChant && <div className="my-3 space-y-2 text-sm"><p className="whitespace-pre-wrap">{selectedChant.original_text}</p><p>{selectedChant.transliteration}</p><p>Repetition target: {selectedChant.default_repetition_target}. Available: {selectedChant.available_targets.join(', ')}.</p></div>}
      {chantError && <p role="alert" className="text-red-300">{chantError}</p>}
      {chantTranslations.map(row=><details key={row.id}><summary>{row.language_code.toUpperCase()} meaning ({row.status})</summary><p>{row.meaning}</p><p>{row.pronunciation_guide}</p></details>)}
      {chantMedia.filter(row=>['audio','pronunciation'].includes(row.media_type)).map(row=><div key={row.id}><p>{row.title || row.media_type} ({row.status})</p><audio controls preload="none" src={row.public_url}/></div>)}
      {toggle('repetition_counter', 'Enable repetition counter')}
      <p className="mt-2 text-xs text-[#d0c5af]/70">Text, meaning, pronunciation and chanting audio use the linked chant and its existing translations/media.</p>
    </details>}
    <details className="rounded-xl border border-white/10 p-4"><summary className="cursor-pointer font-semibold text-[#f2ca50]">Completion and Sadhana</summary>
      <div className="mt-3 grid gap-3 md:grid-cols-2"><label>Completion rule<select className={input} value={config.completion_rule} onChange={event => set('completion_rule', event.target.value as MeditationExperience['completion_rule'])}>{['timer_elapsed', 'audio_completed', 'repetitions_reached', 'manual'].map(value => <option key={value}>{value}</option>)}</select></label>
        {number('minimum_completion_percentage', 'Minimum completion percentage', 1)}{toggle('sync_sadhana', 'Synchronize eligible completion with Sadhana')}
        <p className="text-xs text-[#d0c5af]/70 md:col-span-2">These settings describe the experience. Session completion and XP remain subject to the Customer App backend. Preview never records a session.</p>
      </div>
    </details>
  </div>;
}
