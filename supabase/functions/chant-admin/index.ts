import { requireAdmin } from '../_shared/requireAdmin.ts';
import { AccessError } from '../_shared/adminPolicy.ts';
import {
  validateChant,
  validateChantCategory,
  validateChantMedia,
  validateChantTranslation,
  validateChantUpload,
} from '../../../src/services/chantModel.ts';

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers });
const uuidPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

async function listAll(db: any, table: string, order: string) {
  const rows = [];
  for (let offset = 0; ; offset += 1000) {
    const result = await db.from(table).select('*').order(order).order('id').range(offset, offset + 999);
    if (result.error) throw result.error;
    rows.push(...(result.data || []));
    if ((result.data || []).length < 1000) return rows;
  }
}

function categoryFields(item: Record<string, unknown>) {
  return {
    name: item.name,
    slug: item.slug,
    description: item.description ?? '',
    icon_url: item.icon_url ?? null,
    cover_image_url: item.cover_image_url ?? null,
    sort_order: item.sort_order,
    status: item.status,
  };
}

function chantFields(item: Record<string, unknown>) {
  const fields = [
    'title', 'slug', 'short_description', 'category_id', 'mantra_type', 'original_text',
    'transliteration', 'pronunciation_guide', 'source_title', 'source_reference',
    'copyright_status', 'rights_notes', 'default_repetition_target', 'available_targets',
    'is_beginner_friendly', 'sort_order', 'featured', 'status', 'cover_image_url',
    'cover_image_r2_key',
  ];
  return Object.fromEntries(fields.map(field => [field, item[field]]));
}

async function saveCategory(db: any, admin: { id: string }, id: string, item: unknown) {
  if (!uuidPattern.test(id) || !item || typeof item !== 'object' || Array.isArray(item)) {
    return reply({ error: 'A valid category and ID are required.' }, 400);
  }
  try { validateChantCategory(item); }
  catch (error) { return reply({ error: (error as Error).message }, 400); }
  const existing = await db.from('chant_categories').select('id').eq('id', id).maybeSingle();
  if (existing.error) throw existing.error;
  const payload = {
    ...categoryFields(item as Record<string, unknown>),
    id,
    updated_at: new Date().toISOString(),
    ...(!existing.data ? { created_by: admin.id, created_at: new Date().toISOString() } : {}),
  };
  const result = await db.from('chant_categories').upsert(payload, { onConflict: 'id' }).select('*').single();
  if (result.error) throw result.error;
  return reply({ item: result.data });
}

async function saveChant(
  db: any,
  admin: { id: string },
  id: string,
  item: unknown,
  translations: unknown,
  media: unknown,
  removedTranslationIds: unknown,
  removedMediaIds: unknown,
) {
  if (!uuidPattern.test(id) || !item || typeof item !== 'object' || Array.isArray(item) ||
      !Array.isArray(translations) || !Array.isArray(media) ||
      !Array.isArray(removedTranslationIds) || !Array.isArray(removedMediaIds)) {
    return reply({ error: 'Chant, translations, and media are required.' }, 400);
  }
  try {
    validateChant(item);
    translations.forEach(translation => validateChantTranslation(translation));
    media.forEach(row => validateChantMedia(row));
  } catch (error) { return reply({ error: (error as Error).message }, 400); }

  const chant = item as Record<string, unknown>;
  if (chant.id !== id || translations.some(row => row.chant_id !== id) || media.some(row => row.chant_id !== id)) {
    return reply({ error: 'Chant, translation, and media IDs must match.' }, 400);
  }
  const publicBase = (Deno.env.get('R2_PUBLIC_URL') || '').replace(/\/$/, '');
  if (media.length && !publicBase) return reply({ error: 'R2 public URL is not configured.' }, 503);
  try {
    media.forEach(row => {
      validateChantUpload(row.storage_key, row.mime_type, row.file_size_bytes);
      if (!row.storage_key.startsWith(`chants/${id}/`) ||
          row.public_url !== `${publicBase}/${row.storage_key}` ||
          row.storage_provider !== 'cloudflare_r2') {
        throw new Error('Media must reference an R2 object belonging to this Chant.');
      }
    });
  } catch (error) {
    return reply({ error: error instanceof Error ? error.message : 'Invalid Chant media reference.' }, 400);
  }
  if (chant.status === 'published') {
    const coverUrl = typeof chant.cover_image_url === 'string' ? chant.cover_image_url : '';
    const coverKey = typeof chant.cover_image_r2_key === 'string' ? chant.cover_image_r2_key : '';
    if (coverKey.startsWith('chants/') || coverUrl.includes('/chants/')) {
      const selectedArtwork = media.some(row =>
        row.media_type === 'artwork' &&
        row.is_default &&
        row.status === 'published' &&
        row.storage_key === coverKey &&
        row.public_url === coverUrl,
      );
      if (!selectedArtwork) {
        return reply({ error: 'Published Chant artwork must reference its selected, published artwork media.' }, 400);
      }
    }
  }
  if (media.some(row => !uuidPattern.test(row.id))) {
    return reply({ error: 'Every media record needs a valid ID.' }, 400);
  }
  if (translations.some(row => !uuidPattern.test(row.id))) {
    return reply({ error: 'Every translation needs a valid ID.' }, 400);
  }
  if ([...removedTranslationIds, ...removedMediaIds].some(value => typeof value !== 'string' || !uuidPattern.test(value))) {
    return reply({ error: 'A removed media or translation ID is invalid.' }, 400);
  }

  if (chant.status === 'published' && typeof chant.category_id === 'string') {
    const category = await db.from('chant_categories').select('status').eq('id', chant.category_id).maybeSingle();
    if (category.error) throw category.error;
    if (!category.data || category.data.status !== 'published') {
      return reply({ error: 'Publish the selected category before publishing this Chant.' }, 400);
    }
  }

  const existing = await db.from('chants').select('id,published_at').eq('id', id).maybeSingle();
  if (existing.error) throw existing.error;
  const existingTranslations = await db.from('chant_translations').select('id,language_code,status').eq('chant_id', id);
  if (existingTranslations.error) throw existingTranslations.error;
  const existingMedia = await db.from('chant_media').select('id,status').eq('chant_id', id);
  if (existingMedia.error) throw existingMedia.error;

  const currentTime = new Date().toISOString();
  const chantPayload = {
    ...chantFields(chant),
    id,
    updated_by: admin.id,
    updated_at: currentTime,
    published_at: chant.status === 'published'
      ? existing.data?.published_at ?? currentTime
      : chant.status === 'archived' ? existing.data?.published_at ?? null : null,
    ...(!existing.data ? { created_by: admin.id, created_at: currentTime } : {}),
  };
  const saved = await db.from('chants').upsert(chantPayload, { onConflict: 'id' }).select('*').single();
  if (saved.error) throw saved.error;

  if (translations.length) {
    const translationRows = translations.map(value => ({
      id: value.id,
      chant_id: id,
      language_code: value.language_code,
      display_title: value.display_title,
      transliteration: value.transliteration,
      pronunciation_guide: value.pronunciation_guide,
      meaning: value.meaning,
      explanation: value.explanation,
      life_context: value.life_context,
      status: value.status,
      updated_by: admin.id,
      updated_at: currentTime,
      ...(!(existingTranslations.data || []).some((row: { language_code: string }) => row.language_code === value.language_code)
        ? { created_by: admin.id }
        : {}),
    }));
    const result = await db.from('chant_translations').upsert(translationRows, { onConflict: 'chant_id,language_code' });
    if (result.error) throw result.error;
  }
  const removedTranslations = (removedTranslationIds as string[]).filter(
    removedId => (existingTranslations.data || []).some((row: { id: string }) => row.id === removedId),
  );
  if (removedTranslations.length) {
    const result = await db.from('chant_translations').delete().eq('chant_id', id).in('id', removedTranslations);
    if (result.error) throw result.error;
  }

  if (media.length) {
    const mediaRows = media.map(value => ({
      id: value.id,
      chant_id: id,
      media_type: value.media_type,
      language_code: value.language_code,
      title: value.title,
      storage_provider: 'cloudflare_r2',
      storage_key: value.storage_key,
      public_url: value.public_url,
      duration_seconds: value.duration_seconds,
      mime_type: value.mime_type,
      file_size_bytes: value.file_size_bytes,
      is_default: value.is_default,
      status: value.status,
      display_order: value.display_order,
      updated_at: currentTime,
      ...(!(existingMedia.data || []).some((row: { id: string }) => row.id === value.id)
        ? { created_by: admin.id }
        : {}),
    }));
    const result = await db.from('chant_media').upsert(mediaRows, { onConflict: 'id' });
    if (result.error) throw result.error;
  }
  const removedMedia = (removedMediaIds as string[]).filter(
    removedId => (existingMedia.data || []).some((row: { id: string }) => row.id === removedId),
  );
  if (removedMedia.length) {
    const result = await db.from('chant_media').delete().eq('chant_id', id).in('id', removedMedia);
    if (result.error) throw result.error;
  }
  return reply({ item: saved.data });
}

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response(null, { headers });
  if (request.method !== 'POST') return reply({ error: 'Method not allowed.' }, 405);
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return reply({ error: 'Invalid request.' }, 400);
    body = parsed as Record<string, unknown>;
  } catch { return reply({ error: 'Invalid JSON.' }, 400); }
  if (!['list', 'save-category', 'save-chant'].includes(String(body.action))) {
    return reply({ error: 'Unsupported action.' }, 400);
  }
  try {
    const { admin, db } = await requireAdmin(request, body.action !== 'list');
    if (body.action === 'list') {
      const [categories, chants, translations, media] = await Promise.all([
        listAll(db, 'chant_categories', 'sort_order'),
        listAll(db, 'chants', 'sort_order'),
        listAll(db, 'chant_translations', 'language_code'),
        listAll(db, 'chant_media', 'display_order'),
      ]);
      return reply({ categories, chants, translations, media, role: admin.role });
    }
    if (body.action === 'save-category') {
      if (typeof body.id !== 'string') return reply({ error: 'A category ID is required.' }, 400);
      return await saveCategory(db, admin, body.id, body.item);
    }
    if (typeof body.id !== 'string') return reply({ error: 'A Chant ID is required.' }, 400);
    return await saveChant(
      db, admin, body.id, body.item, body.translations, body.media,
      body.removedTranslationIds, body.removedMediaIds,
    );
  } catch (error) {
    if (error instanceof AccessError) return reply({ error: error.message }, error.status);
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === '23505') {
      return reply({ error: 'A slug, language entry, or published default-media selection conflicts with an existing record.' }, 409);
    }
    console.error('Chant admin request failed.', error);
    return reply({ error: 'Chant service is unavailable. Your changes may be incomplete; reload before retrying.' }, 503);
  }
});
