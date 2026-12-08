export const CHANT_LANGUAGES = ['en', 'te', 'hi', 'kn', 'ta', 'ml'] as const;
export type ChantLanguage = typeof CHANT_LANGUAGES[number];
export type ChantStatus = 'draft' | 'published' | 'archived';
export type ChantMantraType = 'mantra' | 'nama_japa' | 'stotram';
export type ChantMediaType = 'audio' | 'pronunciation' | 'artwork' | 'ambience';

export interface ChantCategory {
  id: string;
  name: string;
  slug: string;
  description: string;
  icon_url: string | null;
  cover_image_url: string | null;
  sort_order: number;
  status: ChantStatus;
  created_by?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface Chant {
  id: string;
  title: string;
  slug: string;
  short_description: string;
  category_id: string | null;
  mantra_type: ChantMantraType;
  original_text: string;
  transliteration: string;
  pronunciation_guide: string;
  source_title: string;
  source_reference: string;
  copyright_status: string;
  rights_notes: string;
  default_repetition_target: number;
  available_targets: number[];
  is_beginner_friendly: boolean;
  sort_order: number;
  featured: boolean;
  status: ChantStatus;
  cover_image_url: string | null;
  cover_image_r2_key: string | null;
  created_by?: string | null;
  updated_by?: string | null;
  published_at?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface ChantTranslation {
  id: string;
  chant_id: string;
  language_code: ChantLanguage;
  display_title: string;
  transliteration: string;
  pronunciation_guide: string;
  meaning: string;
  explanation: string;
  life_context: string;
  status: ChantStatus;
}

export interface ChantMedia {
  id: string;
  chant_id: string;
  media_type: ChantMediaType;
  language_code: ChantLanguage | null;
  title: string;
  storage_provider: string;
  storage_key: string;
  public_url: string;
  duration_seconds: number | null;
  mime_type: string;
  file_size_bytes: number;
  is_default: boolean;
  status: ChantStatus;
  display_order: number;
  created_by?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface ChantCatalogue {
  categories: ChantCategory[];
  chants: Chant[];
  translations: ChantTranslation[];
  media: ChantMedia[];
  role: 'viewer' | 'editor' | 'super_admin';
}

export const emptyChant = (id = crypto.randomUUID()): Chant => ({
  id,
  title: '',
  slug: '',
  short_description: '',
  category_id: null,
  mantra_type: 'mantra',
  original_text: '',
  transliteration: '',
  pronunciation_guide: '',
  source_title: '',
  source_reference: '',
  copyright_status: '',
  rights_notes: '',
  default_repetition_target: 108,
  available_targets: [11, 27, 54, 108],
  is_beginner_friendly: false,
  sort_order: 0,
  featured: false,
  status: 'draft',
  cover_image_url: null,
  cover_image_r2_key: null,
});

export const emptyTranslation = (chantId: string, language: ChantLanguage): ChantTranslation => ({
  id: crypto.randomUUID(),
  chant_id: chantId,
  language_code: language,
  display_title: '',
  transliteration: '',
  pronunciation_guide: '',
  meaning: '',
  explanation: '',
  life_context: '',
  status: 'draft',
});

export const emptyCategory = (): ChantCategory => ({
  id: crypto.randomUUID(),
  name: '',
  slug: '',
  description: '',
  icon_url: null,
  cover_image_url: null,
  sort_order: 0,
  status: 'draft',
});

export function applyCurrentChantArtwork(chant: Chant, media: readonly ChantMedia[]): Chant {
  const artwork = media.find(row => row.media_type === 'artwork' && row.is_default && row.storage_key);
  return artwork
    ? { ...chant, cover_image_url: artwork.public_url, cover_image_r2_key: artwork.storage_key }
    : chant;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const nonEmpty = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

const validStatus = (value: unknown): value is ChantStatus =>
  value === 'draft' || value === 'published' || value === 'archived';

const validSlug = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);

export function validateChantCategory(value: unknown): asserts value is ChantCategory {
  if (!isRecord(value) || !nonEmpty(value.name) || !validSlug(value.slug) || !validStatus(value.status)) {
    throw new Error('Category name, stable lowercase slug, and valid publication status are required.');
  }
  if (typeof value.description !== 'string' ||
      (value.icon_url !== null && typeof value.icon_url !== 'string') ||
      (value.cover_image_url !== null && typeof value.cover_image_url !== 'string')) {
    throw new Error('Category descriptions and image URLs must be text.');
  }
  if (!Number.isInteger(value.sort_order) || Number(value.sort_order) < 0) {
    throw new Error('Category display order must be a non-negative whole number.');
  }
}

export function validateChant(value: unknown): asserts value is Chant {
  if (!isRecord(value) || !nonEmpty(value.title) || !validSlug(value.slug) || !validStatus(value.status)) {
    throw new Error('Title, stable lowercase slug, and valid publication status are required.');
  }
  if (!['mantra', 'nama_japa', 'stotram'].includes(String(value.mantra_type))) {
    throw new Error('Select a supported chanting content type.');
  }
  for (const field of [
    'short_description', 'original_text', 'transliteration', 'pronunciation_guide', 'source_title',
    'source_reference', 'copyright_status', 'rights_notes',
  ]) {
    if (typeof value[field] !== 'string') throw new Error(`${field.replace(/_/g, ' ')} must be text.`);
  }
  if (typeof value.featured !== 'boolean' || typeof value.is_beginner_friendly !== 'boolean') {
    throw new Error('Featured and beginner-friendly options must be selected.');
  }
  if (!Number.isInteger(value.sort_order) || Number(value.sort_order) < 0) {
    throw new Error('Display order must be a non-negative whole number.');
  }
  if (!Number.isInteger(value.default_repetition_target) || Number(value.default_repetition_target) < 1 || Number(value.default_repetition_target) > 1_000_000) {
    throw new Error('Default repetition target must be between 1 and 1,000,000.');
  }
  if (!Array.isArray(value.available_targets) || value.available_targets.length === 0 ||
      value.available_targets.some(target => !Number.isInteger(target) || target < 1 || target > 1_000_000)) {
    throw new Error('Provide at least one valid repetition target (1–1,000,000).');
  }
  if (value.category_id !== null && typeof value.category_id !== 'string') {
    throw new Error('Select a valid category.');
  }
  if (value.status === 'published' &&
      (!nonEmpty(value.category_id) || !nonEmpty(value.original_text) ||
       !nonEmpty(value.source_title) || !nonEmpty(value.copyright_status))) {
    throw new Error('Publishing requires a category, original text, source title, and copyright status.');
  }
}

export function validateChantTranslation(value: unknown): asserts value is ChantTranslation {
  if (!isRecord(value) || typeof value.chant_id !== 'string' ||
      !CHANT_LANGUAGES.includes(value.language_code as ChantLanguage) || !validStatus(value.status)) {
    throw new Error('Translation must include a supported language and publication status.');
  }
  if (value.status === 'published' && !nonEmpty(value.meaning)) {
    throw new Error('Publishing a translation requires its meaning.');
  }
  for (const field of ['display_title', 'transliteration', 'pronunciation_guide', 'meaning', 'explanation', 'life_context']) {
    if (typeof value[field] !== 'string') throw new Error(`Translation ${field.replaceAll('_', ' ')} must be text.`);
  }
}

export function validateChantMedia(value: unknown): asserts value is ChantMedia {
  if (!isRecord(value) || typeof value.chant_id !== 'string' ||
      !['audio', 'pronunciation', 'artwork', 'ambience'].includes(String(value.media_type)) ||
      !validStatus(value.status) || typeof value.public_url !== 'string' ||
      typeof value.storage_key !== 'string' || typeof value.mime_type !== 'string' ||
      typeof value.title !== 'string' || typeof value.is_default !== 'boolean') {
    throw new Error('Media is missing a valid type, storage reference, URL, or status.');
  }
  if (value.language_code !== null && !CHANT_LANGUAGES.includes(value.language_code as ChantLanguage)) {
    throw new Error('Select a supported media language.');
  }
  if (!Number.isInteger(value.file_size_bytes) || Number(value.file_size_bytes) < 1 || Number(value.file_size_bytes) > 26_214_400) {
    throw new Error('Media file size must be between 1 byte and 25 MB.');
  }
  if (value.duration_seconds !== null && (!Number.isInteger(value.duration_seconds) || Number(value.duration_seconds) < 0)) {
    throw new Error('Media duration must be a non-negative whole number of seconds.');
  }
  if (!Number.isInteger(value.display_order) || Number(value.display_order) < 0) {
    throw new Error('Media display order must be a non-negative whole number.');
  }
}

export function validateChantUpload(key: string, mimeType: string, size: number): void {
  const match = /^chants\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\/(audio|pronunciation|artwork|ambience)\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.(jpg|png|webp|mp3|m4a|wav|ogg|webm)$/i.exec(key);
  if (!match) throw new Error('Invalid Chant media storage path.');
  if (!Number.isInteger(size) || size < 1 || size > 26_214_400) {
    throw new Error('Chant media file must be between 1 byte and 25 MB.');
  }
  const artwork = match[1] === 'artwork';
  const allowed = artwork
    ? ['image/jpeg', 'image/png', 'image/webp']
    : ['audio/mpeg', 'audio/mp4', 'audio/wav', 'audio/x-wav', 'audio/wave', 'audio/ogg', 'audio/webm'];
  if (!allowed.includes(mimeType)) throw new Error(artwork ? 'Artwork must be JPEG, PNG, or WebP.' : 'Audio must be MP3, M4A, WAV, OGG, or WebM.');
  const expectedExtensions: Record<string, string[]> = {
    'image/jpeg': ['jpg'],
    'image/png': ['png'],
    'image/webp': ['webp'],
    'audio/mpeg': ['mp3'],
    'audio/mp4': ['m4a'],
    'audio/wav': ['wav'],
    'audio/x-wav': ['wav'],
    'audio/wave': ['wav'],
    'audio/ogg': ['ogg'],
    'audio/webm': ['webm'],
  };
  if (!expectedExtensions[mimeType]?.includes(match[2].toLowerCase())) {
    throw new Error('Chant media file extension does not match its content type.');
  }
}
