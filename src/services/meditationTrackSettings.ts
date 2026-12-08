export interface MeditationTrackSettings {
  meditation_mode: 'audio_based' | 'audio_less';
  guidance_title: string;
  guidance_script: string;
  suggested_duration_minutes: number;
  timer_enabled: boolean;
  timer_options_minutes: number[];
  default_timer_minutes: number;
  completion_bell_enabled: boolean;
  completion_bell_id: string | null;
}
export const TIMER_OPTIONS = [5, 10, 15, 20, 30];
export function trackSettings(row: Partial<MeditationTrackSettings> = {}): MeditationTrackSettings {
  return {
    meditation_mode: row.meditation_mode ?? 'audio_based',
    guidance_title: row.guidance_title ?? '', guidance_script: row.guidance_script ?? '',
    suggested_duration_minutes: row.suggested_duration_minutes ?? 10,
    timer_enabled: row.timer_enabled ?? false,
    timer_options_minutes: row.timer_options_minutes ?? [...TIMER_OPTIONS],
    default_timer_minutes: row.default_timer_minutes ?? 10,
    completion_bell_enabled: row.completion_bell_enabled ?? false,
    completion_bell_id: row.completion_bell_id ?? null,
  };
}
export function validateTrackSettings(
  row: Partial<MeditationTrackSettings> & { status: string; audio_url?: string | null },
  bells: Array<{ id: string; status: string; audio_url: string | null }>,
): string | null {
  const s = trackSettings(row);
  if (s.meditation_mode === 'audio_based' && !row.audio_url?.trim()) return 'Upload an audio file before saving an audio-based track.';
  if (s.meditation_mode === 'audio_less' && row.status === 'published' &&
      (!s.guidance_title.trim() || !s.guidance_script.replace(/[#*_\s>-]/g, '').trim())) return 'Guidance title and instructions are required before publishing.';
  if (!Number.isInteger(s.suggested_duration_minutes) || s.suggested_duration_minutes <= 0) return 'Suggested duration must be a positive whole number.';
  if (s.timer_options_minutes.some(n => !TIMER_OPTIONS.includes(n)) ||
      (s.timer_enabled && (!s.timer_options_minutes.length || !s.timer_options_minutes.includes(s.default_timer_minutes)))) return 'Choose timer options and a default included in those options.';
  if (s.completion_bell_enabled && !bells.some(b => b.id === s.completion_bell_id && b.status === 'published' && b.audio_url)) return 'Select an available published completion bell.';
  return null;
}
