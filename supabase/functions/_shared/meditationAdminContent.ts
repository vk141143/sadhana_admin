import { validateMeditationRecord } from '../../../src/services/meditationExperience.ts';
const resources = {
  phase_translations: {
    table: 'meditation_phase_translations',
    fields: ['id', 'phase_id', 'language_code', 'phase_name', 'instructions'],
    order: ['language_code'], conflict: 'phase_id,language_code',
  },
  chants: {
    table: 'chants', fields: ['id', 'title', 'original_text', 'transliteration', 'default_repetition_target', 'available_targets', 'status'], order: ['title'],
  },
  chant_translations: {
    table: 'chant_translations',
    fields: ['id', 'chant_id', 'language_code', 'meaning', 'pronunciation_guide', 'status'],
    order: ['language_code'],
  },
  chant_media: {
    table: 'chant_media',
    fields: ['id', 'chant_id', 'media_type', 'title', 'public_url', 'status'],
    order: ['media_type'],
  },
  practices: {
    table: 'meditation_practices',
    fields: ['id', 'category_id', 'stage_id', 'name', 'slug', 'subtitle', 'description',
      'instructions', 'meditation_type', 'difficulty', 'default_duration_seconds',
      'available_durations_seconds', 'requires_audio', 'has_ambient_audio', 'has_bell',
      'allow_silent_mode', 'cover_image_url', 'benefits', 'tags', 'is_featured',
      'is_active', 'display_order', 'status', 'short_description', 'player_background_url', 'thumbnail_url', 'experience_config', 'chant_id', 'start_bell_asset_id', 'interval_bell_asset_id', 'end_bell_asset_id', 'preview_audio_asset_id', 'breathing_audio_asset_id'],
    order: ['display_order', 'name'],
  },
  categories: {
    table: 'meditation_categories',
    fields: ['id', 'name', 'slug', 'description', 'icon_url', 'cover_image_url', 'display_order', 'is_active'],
    order: ['display_order', 'name'],
  },
  stages: {
    table: 'meditation_stages',
    fields: ['id', 'category_id', 'name', 'slug', 'description', 'stage_number', 'difficulty',
      'estimated_duration_minutes', 'cover_image_url', 'is_active', 'display_order'],
    order: ['display_order', 'stage_number'],
  },
  translations: {
    table: 'meditation_practice_translations',
    fields: ['id', 'practice_id', 'language_code', 'display_name', 'subtitle', 'description',
      'instructions', 'benefits'],
    order: ['language_code'],
    conflict: 'practice_id,language_code',
  },
  phases: {
    table: 'meditation_session_phases',
    fields: ['id', 'practice_id', 'phase_name', 'phase_type', 'duration_seconds',
      'instructions', 'audio_asset_id', 'display_order', 'ambient_audio_asset_id', 'language_code'],
    order: ['display_order', 'created_at'],
  },
  audio: {
    table: 'meditation_audio_assets',
    fields: ['id', 'practice_id', 'audio_type', 'language_code', 'title', 'storage_provider',
      'storage_key', 'public_url', 'duration_seconds', 'file_size_bytes', 'mime_type',
      'is_default', 'display_order', 'is_active'],
    order: ['display_order', 'created_at'],
  },
  assignments: {
    table: 'meditation_stage_practices',
    fields: ['id', 'stage_id', 'practice_id', 'sequence_number', 'is_required'],
    order: ['sequence_number', 'created_at'],
    conflict: 'stage_id,practice_id',
  },
  recommendations: {
    table: 'meditation_daily_recommendations',
    fields: ['id', 'practice_id', 'recommendation_date', 'title', 'description',
      'display_order', 'is_active'],
    order: ['recommendation_date', 'display_order'],
    conflict: 'practice_id,recommendation_date',
  },
} as const;

type Resource = keyof typeof resources;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

export function isResource(value: unknown): value is Resource {
  return typeof value === 'string' && Object.hasOwn(resources, value);
}

export async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > 30000) return null;
  try {
    const body: unknown = JSON.parse(text);
    return isRecord(body) ? body : null;
  } catch {
    return null;
  }
}

function filteredItem(resource: Resource, value: unknown): Record<string, unknown> | null {
  if (!isRecord(value)) return null;
  const config = resources[resource];
  const allowedFields: readonly string[] = config.fields;
  if (Object.keys(value).some(key => !allowedFields.includes(key))) return null;
  const item: Record<string, unknown> = {};
  for (const field of config.fields) {
    if (Object.hasOwn(value, field)) item[field] = value[field];
  }
  return item;
}

export function validDays(value: unknown): value is 7 | 30 | 90 {
  return value === 7 || value === 30 || value === 90;
}

export interface MeditationSessionRow {
  id?: string;
  firebase_uid: string;
  practice_id?: string | null;
  stage_id?: string | null;
  status: string;
  planned_duration_seconds?: number;
  elapsed_duration_seconds: number;
  completion_percentage?: number;
  xp_awarded: number;
  sadhana_synced: boolean;
  started_at: string;
  completed_at?: string | null;
}

export async function listResource(db: any, resource: Resource, body: Record<string, unknown>) {
  const config = resources[resource];
  const fields = resource === 'practices' ? [...config.fields, 'created_at', 'updated_at'] : config.fields;
  const items: unknown[] = [];
  for (let offset = 0; ; offset += 500) {
    let query = db.from(config.table).select(fields.join(','));
    for (const key of ['practice_id', 'phase_id', 'chant_id']) {
      if (body[key] !== undefined) {
        if (!isUuid(body[key]) || !(config.fields as readonly string[]).includes(key)) return { error: 'Invalid relationship filter.', status: 400 };
        query = query.eq(key, body[key]);
      }
    }
    for (const field of config.order) query = query.order(field, { ascending: true });
    const result = await query.order('id').range(offset, offset + 499);
    if (result.error) throw result.error;
    items.push(...(result.data ?? []));
    if ((result.data ?? []).length < 500) return { items };
  }
}


export async function saveResource(db: any, resource: Resource, value: unknown, request: Request, verifyUpload: (request: Request, url: unknown, kind: 'image' | 'audio') => Promise<string>) {
  const config = resources[resource];
  const item = filteredItem(resource, value);
  if (!item || Object.keys(item).length === 0) {
    return { error: 'The submitted Meditation content fields are invalid.', status: 400 };
  }
  if (item.id !== undefined && !isUuid(item.id)) {
    return { error: 'Record ID must be a valid UUID.', status: 400 };
  }
  for (const field of ['icon_url', 'cover_image_url', 'public_url']) {
    if (item[field] == null || item[field] === '') continue;
    try {
      const url = new URL(String(item[field]));
      if (url.protocol !== 'https:' || url.username || url.password) throw new Error();
    } catch {
      return { error: `${field} must be an HTTPS URL without credentials.`, status: 400 };
    }
  }
  if (resource === 'phases' && item.audio_asset_id) {
    let practiceId = item.practice_id;
    if (!practiceId && item.id) {
      const existing = await db.from(config.table).select('practice_id').eq('id', item.id).maybeSingle();
      if (existing.error) throw existing.error;
      practiceId = existing.data?.practice_id;
    }
    const asset = await db.from('meditation_audio_assets').select('practice_id').eq('id', item.audio_asset_id).maybeSingle();
    if (asset.error) throw asset.error;
    if (!practiceId || asset.data?.practice_id !== practiceId) {
      return { error: 'Phase audio must belong to the same meditation practice.', status: 400 };
    }
  }
  if (!item.id && resource === 'practices') item.is_active = false;

  if (resource === 'chants') return { error: 'Chant content is read-only in Meditation Library.', status: 403 };
  let previous: Record<string, any> = {};
  if (item.id) {
    const existing = await db.from(config.table).select('*').eq('id', item.id).maybeSingle();
    if (existing.error) throw existing.error;
    if (!existing.data) return { error: 'Record not found.', status: 404 };
    previous = existing.data;
    for (const key of ['practice_id', 'phase_id']) if (key in item && item[key] !== previous[key]) return { error: 'Content cannot be moved to another practice or phase.', status: 400 };
  }
  try {
    if (resource === 'practices') {
      if (!item.id) { item.status = 'draft'; item.is_active = false; }
      else if (item.status != null) {
        if (!['draft', 'published', 'inactive', 'archived'].includes(String(item.status))) throw new Error('Invalid publication status.');
        item.is_active = item.status === 'published';
      } else if ('is_active' in item) item.is_active = previous.is_active;
    }
    const merged = { ...previous, ...item };
    validateMeditationRecord(resource, merged);
    if (resource === 'practices' && merged.stage_id) {
      const stage = await db.from('meditation_stages').select('category_id').eq('id', merged.stage_id).maybeSingle();
      if (stage.error) throw stage.error;
      if (!stage.data || stage.data.category_id !== merged.category_id) throw new Error('Stage must belong to the selected category.');
    }
    const ownPractice = resource === 'practices' ? item.id : merged.practice_id;
    const audioFields = resource === 'practices'
      ? ['start_bell_asset_id', 'interval_bell_asset_id', 'end_bell_asset_id', 'preview_audio_asset_id', 'breathing_audio_asset_id']
      : resource === 'phases' ? ['audio_asset_id', 'ambient_audio_asset_id'] : [];
    for (const field of audioFields) {
      if (!merged[field]) continue;
      const audio = await db.from('meditation_audio_assets').select('practice_id,audio_type,is_active').eq('id', merged[field]).maybeSingle();
      if (audio.error) throw audio.error;
      const bell = field.includes('bell');
      if (!audio.data || (!bell && audio.data.practice_id !== ownPractice)) throw new Error('Audio must belong to this meditation.');
      if (bell && audio.data.audio_type !== 'bell') throw new Error('Select a bell audio asset.');
      if (field === 'ambient_audio_asset_id' && !['ambient', 'background'].includes(audio.data.audio_type)) throw new Error('Select ambient or background audio.');
      if (merged.status === 'published' && !audio.data.is_active) throw new Error('Publish referenced audio before publishing the meditation.');
    }
    for (const field of ['icon_url', 'cover_image_url', 'player_background_url', 'public_url']) {
      if (item[field] && item[field] !== previous[field]) {
        const key = await verifyUpload(request, item[field], field === 'public_url' ? 'audio' : 'image');
        if (field === 'public_url') { item.storage_key = key; item.storage_provider = 'cloudflare_r2'; }
      }
    }
    if (resource === 'audio' && item.public_url === previous.public_url) { item.storage_key = previous.storage_key; item.storage_provider = previous.storage_provider; }
    if (resource === 'audio' && (!merged.public_url || (item.storage_key && item.storage_key !== previous.storage_key && !item.public_url))) throw new Error('Upload and verify the audio before saving metadata.');
    if (resource === 'practices' && merged.status === 'published') {
      if (merged.chant_id) {
        const chant = await db.from('chants').select('status').eq('id', merged.chant_id).maybeSingle();
        if (chant.error) throw chant.error;
        if (chant.data?.status !== 'published') throw new Error('Publish the linked chant first.');
      }
      if (merged.requires_audio || merged.experience_config?.completion_rule === 'audio_completed') {
        const audio = await db.from('meditation_audio_assets').select('id').eq('practice_id', item.id).eq('is_active', true).eq('audio_type', 'guided').limit(1);
        if (audio.error) throw audio.error;
        if (!audio.data?.length) throw new Error('Publish a guided audio asset first.');
      }
    }
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Invalid meditation content.', status: 400 };
  }

  const responseFields = resource === 'practices' ? [...config.fields, 'created_at', 'updated_at'].join(',') : config.fields.join(',');
  let query;
  if (item.id) {
    const id = item.id;
    delete item.id;
    query = db.from(config.table).update(item).eq('id', id).select(responseFields).maybeSingle();
  } else if ('conflict' in config) {
    query = db.from(config.table).upsert(item, { onConflict: config.conflict }).select(responseFields).single();
  } else {
    query = db.from(config.table).insert(item).select(responseFields).single();
  }
  const result = await query;
  if (result.error) {
    if (result.error.code === '23505') {
      return { error: 'A record with the same slug or relationship already exists.', status: 409 };
    }
    if (result.error.code === '23503' || result.error.code === '23514' || result.error.code === '22P02') {
      return { error: 'The submitted content references an invalid record or value.', status: 400 };
    }
    throw result.error;
  }
  if (!result.data) return { error: 'The requested record was not found.', status: 404 };
  return { item: result.data };
}

export async function deleteResource(db: any, resource: unknown, id: unknown) {
  if (!['translations', 'phase_translations', 'phases', 'assignments', 'recommendations'].includes(String(resource))) {
    return { error: 'This Meditation record cannot be deleted.', status: 400 };
  }
  if (!isResource(resource) || !isUuid(id)) return { error: 'A valid record ID is required.', status: 400 };
  const result = await db.from(resources[resource].table).delete().eq('id', id).select('id').maybeSingle();
  if (result.error) throw result.error;
  if (!result.data) return { error: 'The requested record was not found.', status: 404 };
  return { item: true };
}

