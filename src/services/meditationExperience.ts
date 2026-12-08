export const meditationTypes = ['guided', 'silent', 'breathing', 'mantra', 'visualization', 'mindfulness', 'relaxation', 'other'];
export const meditationLanguages = ['en', 'te', 'hi', 'kn', 'ta', 'ml'];
export interface MeditationExperience {
  mode: 'audio' | 'non_audio' | 'both';
  timer_enabled: boolean;
  script_enabled: boolean;
  background_enabled: boolean;
  breathing_animation: boolean;
  repetition_counter: boolean;
  selectable_duration: boolean;
  custom_duration: boolean;
  min_seconds: number;
  max_seconds: number;
  start_bell: boolean;
  interval_bell: boolean;
  end_bell: boolean;
  interval_seconds: number;
  inhale_seconds: number;
  hold_seconds: number;
  exhale_seconds: number;
  rest_seconds: number;
  cycles: number;
  animation_style: 'circle' | 'wave' | 'none';
  completion_rule: 'timer_elapsed' | 'audio_completed' | 'repetitions_reached' | 'manual';
  minimum_completion_percentage: number;
  sync_sadhana: boolean;
}
export const defaultExperience: MeditationExperience = {
  mode: 'both', timer_enabled: true, script_enabled: true, background_enabled: false,
  breathing_animation: false, repetition_counter: false, selectable_duration: true,
  custom_duration: false, min_seconds: 60, max_seconds: 7200,
  start_bell: false, interval_bell: false, end_bell: false, interval_seconds: 300,
  inhale_seconds: 4, hold_seconds: 0, exhale_seconds: 6, rest_seconds: 0, cycles: 1,
  animation_style: 'circle', completion_rule: 'timer_elapsed', minimum_completion_percentage: 100,
  sync_sadhana: true,
};
export function contentStatus(row: { status?: string | null; is_active?: boolean }): string {
  return row.status ?? (row.is_active ? 'published' : 'inactive');
}
export function validateExperience(value: unknown): asserts value is MeditationExperience {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Experience settings must be an object.');
  const v = value as Record<string, unknown>;
  for (const key of Object.keys(v)) if (!(key in defaultExperience)) throw new Error(`Unsupported experience setting: ${key}.`);
  for (const [key, fallback] of Object.entries(defaultExperience)) {
    if (typeof v[key] !== typeof fallback) throw new Error(`Provide a valid ${key.replaceAll('_', ' ')}.`);
    if (typeof fallback === 'number' && (!Number.isInteger(v[key]) || Number(v[key]) < 0 || Number(v[key]) > 86400)) throw new Error(`Invalid ${key}.`);
  }
  if (!['audio', 'non_audio', 'both'].includes(String(v.mode))) throw new Error('Invalid experience mode.');
  if (!['circle', 'wave', 'none'].includes(String(v.animation_style))) throw new Error('Invalid animation style.');
  if (!['timer_elapsed', 'audio_completed', 'repetitions_reached', 'manual'].includes(String(v.completion_rule))) throw new Error('Invalid completion rule.');
  if (Number(v.min_seconds) < 1 || Number(v.max_seconds) < Number(v.min_seconds)) throw new Error('Duration bounds are inconsistent.');
  if (v.interval_bell && Number(v.interval_seconds) < 1) throw new Error('Bell interval must be positive.');
  if (Number(v.inhale_seconds) < 1 || Number(v.exhale_seconds) < 1 || Number(v.cycles) < 1) throw new Error('Inhale, exhale and cycles must be positive; hold and rest may be zero.');
  if (Number(v.minimum_completion_percentage) < 1 || Number(v.minimum_completion_percentage) > 100) throw new Error('Completion percentage must be 1–100.');
  if (v.completion_rule === 'timer_elapsed' && !v.timer_enabled) throw new Error('Timer completion requires the timer.');
  if (v.completion_rule === 'audio_completed' && v.mode === 'non_audio') throw new Error('Audio completion requires an audio experience.');
  if (v.completion_rule === 'repetitions_reached' && !v.repetition_counter) throw new Error('Repetition completion requires the counter.');
}

export function validateMeditationRecord(resource: string, row: Record<string, any>): void {
  for (const key of ['display_order', 'duration_seconds', 'estimated_duration_minutes', 'sequence_number', 'stage_number']) {
    if (row[key] != null && (!Number.isInteger(row[key]) || row[key] < (key.includes('number') ? 1 : 0))) throw new Error(`${key} must be a valid non-negative integer.`);
  }
  for (const key of ['name', 'phase_name']) if (key in row && (typeof row[key] !== 'string' || !row[key].trim() || row[key].length > 200)) throw new Error(`${key} is required (up to 200 characters).`);
  if ('slug' in row && !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(row.slug)) throw new Error('Slug must use lowercase letters, numbers and hyphens.');
  if (row.language_code != null && !meditationLanguages.includes(row.language_code)) throw new Error('Unsupported language.');
  if (resource === 'practices') {
    if (!row.name?.trim() || !row.slug) throw new Error('Name and slug are required.');
    if (!meditationTypes.includes(row.meditation_type)) throw new Error('Unsupported meditation type.');
    if (!['beginner', 'intermediate', 'advanced'].includes(row.difficulty)) throw new Error('Unsupported difficulty.');
    if (!Number.isInteger(row.default_duration_seconds) || row.default_duration_seconds < 1 || row.default_duration_seconds > 86400) throw new Error('Default duration must be 1–86400 seconds.');
    if (!Array.isArray(row.available_durations_seconds) || row.available_durations_seconds.length > 30 || !row.available_durations_seconds.length || row.available_durations_seconds.some((v: unknown) => !Number.isInteger(v) || Number(v) < 1 || Number(v) > 86400)) throw new Error('Provide 1–30 positive duration presets.');
    if (row.experience_config != null) {
      validateExperience(row.experience_config);
      const config = row.experience_config as MeditationExperience;
      if (row.default_duration_seconds < config.min_seconds || row.default_duration_seconds > config.max_seconds || row.available_durations_seconds.some((v: number) => v < config.min_seconds || v > config.max_seconds)) throw new Error('Default and preset durations must be within the configured bounds.');
      if (row.meditation_type === 'silent' && config.mode === 'audio') throw new Error('Silent meditation must allow non-audio sessions.');
      if (row.meditation_type === 'breathing' && (config.inhale_seconds + config.hold_seconds + config.exhale_seconds + config.rest_seconds) * config.cycles > row.default_duration_seconds) throw new Error('Breathing cycles exceed the default duration.');
      if (config.repetition_counter && (row.meditation_type !== 'mantra' || !row.chant_id)) throw new Error('Select a chant for the mantra repetition counter.');
    }
    if (row.meditation_type === 'silent' && row.requires_audio) throw new Error('Silent meditation cannot require audio.');
  }
}
