import { meditationDiagnostic } from './meditationDiagnostics';
// Lazy import — avoids touching import.meta.env at module load time (matches practiceCatalog.ts pattern)
async function getSupabase() {
  const { supabase } = await import('./supabase');
  if (import.meta.env?.DEV) {
    const configuredUrl = import.meta.env.VITE_SUPABASE_URL;
    let project = 'unconfigured';
    try { project = new URL(configuredUrl).hostname; } catch {}
    meditationDiagnostic('client', { client: 'src/lib/supabase.ts', project });
  }
  return supabase;
}

export interface MeditationAlbum {
  id: string;
  title: string;
  slug: string;
  description: string | null;
  category: string | null;
  cover_image_url: string | null;
  display_order: number;
  is_featured: boolean;
}

export interface MeditationTrack {
  id: string;
  album_id: string;
  title: string;
  description: string | null;
  track_type: string | null;
  language: string;
  audio_url: string;
  meditation_mode?: 'audio_based' | 'audio_less';
  guidance_title?: string;
  guidance_script?: string;
  suggested_duration_minutes?: number;
  timer_enabled?: boolean;
  timer_options_minutes?: number[];
  default_timer_minutes?: number;
  completion_bell_enabled?: boolean;
  completion_bell_id?: string | null;
  thumbnail_url: string | null;
  duration_seconds: number | null;
  display_order: number;
}

export interface MeditationBellSound {
  id: string;
  name: string;
  description: string | null;
  audio_url: string;
  duration_seconds: number | null;
  display_order: number;
  is_default: boolean;
}

const ALBUM_COLUMNS = 'id,title,slug,description,category,cover_image_url,display_order,is_featured';
const TRACK_COLUMNS = 'id,album_id,title,description,track_type,language,audio_url,thumbnail_url,duration_seconds,display_order,meditation_mode,guidance_title,guidance_script,suggested_duration_minutes,timer_enabled,timer_options_minutes,default_timer_minutes,completion_bell_enabled,completion_bell_id';
const BELL_COLUMNS = 'id,name,description,audio_url,duration_seconds,display_order,is_default';

function isSafeUrl(value: unknown): value is string {
  if (typeof value !== 'string' || !value.trim()) return false;
  try {
    const { protocol } = new URL(value);
    return protocol === 'https:' || protocol === 'http:';
  } catch {
    return false;
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function optStr(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

function optNum(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function normalizeAlbum(value: unknown): MeditationAlbum | null {
  const row = asRecord(value);
  if (typeof row.id !== 'string' || typeof row.title !== 'string' || !row.title.trim()) return null;
  return {
    id: row.id,
    title: row.title.trim(),
    slug: optStr(row.slug) ?? row.id,
    description: optStr(row.description),
    category: optStr(row.category),
    cover_image_url: isSafeUrl(row.cover_image_url) ? row.cover_image_url : null,
    display_order: optNum(row.display_order) ?? 0,
    is_featured: row.is_featured === true,
  };
}

export function normalizeTrack(value: unknown): MeditationTrack | null {
  const row = asRecord(value);
  if (
    typeof row.id !== 'string' ||
    typeof row.album_id !== 'string' ||
    typeof row.title !== 'string' ||
    !row.title.trim() ||
    (row.meditation_mode !== 'audio_less' && !isSafeUrl(row.audio_url))
  ) return null;
  return {
    id: row.id,
    album_id: row.album_id,
    title: row.title.trim(),
    description: optStr(row.description),
    track_type: optStr(row.track_type),
    language: normalizeMeditationLanguage(row.language),
    // Silent tracks never expose retained audio to playback callers.
    audio_url: row.meditation_mode === 'audio_less' ? '' : row.audio_url as string,
    meditation_mode: row.meditation_mode === 'audio_less' ? 'audio_less' : 'audio_based',
    guidance_title: optStr(row.guidance_title) ?? '',
    guidance_script: optStr(row.guidance_script) ?? '',
    suggested_duration_minutes: optNum(row.suggested_duration_minutes) ?? 10,
    timer_enabled: row.timer_enabled === true,
    timer_options_minutes: Array.isArray(row.timer_options_minutes) ? row.timer_options_minutes.filter(n => [5,10,15,20,30].includes(n)) : [],
    default_timer_minutes: optNum(row.default_timer_minutes) ?? 10,
    completion_bell_enabled: row.completion_bell_enabled === true,
    completion_bell_id: optStr(row.completion_bell_id),
    thumbnail_url: isSafeUrl(row.thumbnail_url) ? row.thumbnail_url : null,
    duration_seconds: optNum(row.duration_seconds),
    display_order: optNum(row.display_order) ?? 0,
  };
}

function normalizeBell(value: unknown): MeditationBellSound | null {
  const row = asRecord(value);
  if (
    typeof row.id !== 'string' ||
    typeof row.name !== 'string' ||
    !row.name.trim() ||
    !isSafeUrl(row.audio_url)
  ) return null;
  return {
    id: row.id,
    name: row.name.trim(),
    description: optStr(row.description),
    audio_url: row.audio_url,
    duration_seconds: optNum(row.duration_seconds),
    display_order: optNum(row.display_order) ?? 0,
    is_default: row.is_default === true,
  };
}

export async function fetchMeditationAlbums(): Promise<MeditationAlbum[]> {
  const supabase = await getSupabase();
  const { data, error } = await supabase
    .from('meditation_albums')
    .select(ALBUM_COLUMNS)
    .eq('status', 'published')
    .order('display_order', { ascending: true });
  meditationDiagnostic('query', { client: 'src/lib/supabase.ts', table: 'meditation_albums', count: data?.length ?? 0, errorCode: error?.code ?? null });
  if (error) throw new Error('Meditation albums could not be loaded.');
  return (data ?? []).map(normalizeAlbum).filter((a): a is MeditationAlbum => a !== null);
}

export async function fetchMeditationTracks(albumId: string): Promise<MeditationTrack[]> {
  const supabase = await getSupabase();
  const { data, error } = await supabase
    .from('meditation_tracks')
    .select(TRACK_COLUMNS)
    .eq('album_id', albumId)
    .eq('status', 'published')
    .order('display_order', { ascending: true });
  meditationDiagnostic('query', { client: 'src/lib/supabase.ts', table: 'meditation_tracks', count: data?.length ?? 0, errorCode: error?.code ?? null });
  if (error) throw new Error('Meditation tracks could not be loaded.');
  return (data ?? []).map(normalizeTrack).filter((t): t is MeditationTrack => t !== null);
}

export async function fetchMeditationBellSounds(): Promise<MeditationBellSound[]> {
  const supabase = await getSupabase();
  const { data, error } = await supabase
    .from('meditation_bell_sounds')
    .select(BELL_COLUMNS)
    .eq('status', 'published')
    .order('display_order', { ascending: true });
  meditationDiagnostic('query', { client: 'src/lib/supabase.ts', table: 'meditation_bell_sounds', count: data?.length ?? 0, errorCode: error?.code ?? null });
  if (error) throw new Error('Bell sounds could not be loaded.');
  return (data ?? []).map(normalizeBell).filter((b): b is MeditationBellSound => b !== null);
}

export function formatTrackDuration(seconds: number | null): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return '';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const SUPPORTED_MEDITATION_LANGUAGES: Array<{ code: string; label: string }> = [
  { code: 'en', label: 'English' },
  { code: 'te', label: 'Telugu' },
  { code: 'hi', label: 'Hindi' },
  { code: 'kn', label: 'Kannada' },
  { code: 'ml', label: 'Malayalam' },
  { code: 'ta', label: 'Tamil' },
  { code: 'sa', label: 'Sanskrit' },
];

function normalizeMeditationLanguage(value: unknown): string {
  const language = optStr(value) ?? 'en';
  const supported = SUPPORTED_MEDITATION_LANGUAGES.find(item =>
    item.code === language.toLowerCase() || item.label.toLowerCase() === language.toLowerCase());
  return supported?.code ?? language;
}
