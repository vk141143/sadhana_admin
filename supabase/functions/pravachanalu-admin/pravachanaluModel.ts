// Shared model — kept in sync with src/services/pravachanaluModel.ts
// Deno Deploy cannot resolve paths outside supabase/functions/, so this copy
// lives alongside the edge function and is imported with a relative path.

export const languages = ['Telugu', 'Sanskrit', 'Hindi', 'English', 'Kannada', 'Tamil', 'Malayalam'];
export const mediaTypes: Record<string, string[]> = {
  mp3: ['audio/mpeg', 'audio/mp3'], wav: ['audio/wav', 'audio/x-wav', 'audio/wave'],
  m4a: ['audio/mp4', 'audio/x-m4a'], aac: ['audio/aac'], ogg: ['audio/ogg', 'application/ogg'],
  jpg: ['image/jpeg'], jpeg: ['image/jpeg'], png: ['image/png'], webp: ['image/webp'],
};
export type Entity = 'discourses' | 'categories' | 'speakers';
export interface CatalogueItem {
  id: string; name: string; slug: string; description: string; is_active: boolean;
  display_order?: number; biography?: string; primary_language?: string;
  thumbnail_url?: string; profile_image_url?: string; updated_at: string;
}
export interface Pravachanam {
  id: string; title: string; slug: string; short_description: string; description: string;
  category_id: string; speaker_id: string; language: string; audio_url: string;
  audio_storage_key: string; audio_filename: string; audio_size_bytes: number;
  thumbnail_url: string | null; thumbnail_storage_key: string | null;
  duration_seconds: number; episode_number: number | null; tags: string[];
  is_featured: boolean; display_order: number; status: 'draft' | 'published';
  published_at: string | null; created_at: string; updated_at: string;
  category?: { name: string }; speaker?: { name: string };
}
export function validateMedia(name: string, type: string, size: number, kind: string, maxAudioBytes = 268435456) {
  const extension = name.split('.').pop()?.toLowerCase() || '';
  const allowed = kind === 'audio' ? ['mp3', 'wav', 'm4a', 'aac', 'ogg'] : ['jpg', 'jpeg', 'png', 'webp'];
  if (!allowed.includes(extension) || !mediaTypes[extension]?.includes(type)) throw new Error('File extension and media type must match a supported format.');
  const limit = kind === 'audio' ? maxAudioBytes : 10485760;
  if (!Number.isSafeInteger(size) || size <= 0 || size > limit) throw new Error(`File must be between 1 byte and ${Math.round(limit / 1048576)} MB.`);
  return extension;
}
export function mediaSignature(bytes: Uint8Array, extension: string) {
  const ascii = (start: number, length: number) => String.fromCharCode(...bytes.slice(start, start + length));
  if (['jpg', 'jpeg'].includes(extension)) return bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (extension === 'png') return bytes[0] === 137 && ascii(1, 3) === 'PNG' && bytes[4] === 13 && bytes[5] === 10;
  if (extension === 'webp') return ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP';
  if (extension === 'wav') return ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WAVE';
  if (extension === 'ogg') return ascii(0, 4) === 'OggS';
  if (extension === 'm4a') return ascii(4, 4) === 'ftyp';
  if (extension === 'aac') return bytes[0] === 255 && (bytes[1] & 246) === 240;
  return ascii(0, 3) === 'ID3' || (bytes[0] === 255 && (bytes[1] & 224) === 224);
}
export function validateDiscourse(value: Record<string, any>) {
  const text = (key: string, max: number, required = false) => {
    const result = typeof value[key] === 'string' ? value[key].trim() : '';
    if ((required && !result) || result.length > max) throw new Error(`${key.replaceAll('_', ' ')} is required or exceeds ${max} characters.`);
    return result;
  };
  const integer = (key: string, optional = false) => {
    if (optional && (value[key] === null || value[key] === '')) return null;
    const result = Number(value[key]);
    if (!Number.isSafeInteger(result) || result < 0 || result > 2147483647) throw new Error(`${key} must be a nonnegative integer.`);
    return result;
  };
  if (!['draft', 'published'].includes(value.status)) throw new Error('Invalid publication status.');
  for (const key of ['category_id', 'speaker_id']) if (!isUuid(value[key])) throw new Error(`Choose a ${key.replace('_id', '')}.`);
  if (!Array.isArray(value.tags) || value.tags.length > 30 || value.tags.some((t: unknown) => typeof t !== 'string' || t.length > 80)) throw new Error('Use at most 30 tags of 80 characters.');
  if (typeof value.is_featured !== 'boolean') throw new Error('Invalid featured status.');
  const published = value.published_at ? new Date(value.published_at) : null;
  if (published && !Number.isFinite(published.getTime())) throw new Error('Invalid publication date.');
  return { title: text('title', 300, true), short_description: text('short_description', 1000), description: text('description', 30000),
    category_id: value.category_id, speaker_id: value.speaker_id, language: text('language', 80, true),
    duration_seconds: integer('duration_seconds'), episode_number: integer('episode_number', true), tags: value.tags,
    is_featured: value.is_featured, display_order: integer('display_order'), status: value.status,
    published_at: value.status === 'published' ? (published?.toISOString() || new Date().toISOString()) : null };
}
export const isUuid = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
export const slugify = (value: string) => value.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'discourse';
export const durationLabel = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
