import { supabase } from './supabaseClient';
import {
  validateChant,
  validateChantCategory,
  validateChantMedia,
  validateChantTranslation,
  type Chant,
  type ChantCatalogue,
  type ChantCategory,
  type ChantMedia,
  type ChantTranslation,
} from './chantModel';

async function invoke(body: object) {
  const { data, error } = await supabase.functions.invoke('chant-admin', { body });
  if (error) {
    const context = 'context' in error ? error.context : null;
    if (context instanceof Response) {
      const responseBody: unknown = await context.clone().json().catch(() => null);
      if (typeof responseBody === 'object' && responseBody !== null &&
          'error' in responseBody && typeof responseBody.error === 'string') {
        throw new Error(responseBody.error);
      }
    }
    throw new Error(error.message || 'Chant request failed. Check your administrator session and retry.');
  }
  if (data?.error) throw new Error(data.error);
  if (!data) throw new Error('The Chant service did not confirm the operation.');
  return data;
}

export async function fetchChantCatalogue(): Promise<ChantCatalogue> {
  const data = await invoke({ action: 'list' });
  if (!Array.isArray(data.categories) || !Array.isArray(data.chants) ||
      !Array.isArray(data.translations) || !Array.isArray(data.media) ||
      !['viewer', 'editor', 'super_admin'].includes(data.role)) {
    throw new Error('The Chant service returned an invalid catalogue.');
  }
  return {
    ...data,
    categories: data.categories.map((row: ChantCategory) => ({
      ...row,
      description: row.description ?? '',
      icon_url: row.icon_url ?? null,
      cover_image_url: row.cover_image_url ?? null,
    })),
    chants: data.chants.map((row: Chant) => ({
      ...row,
      short_description: row.short_description ?? '',
      original_text: row.original_text ?? '',
      transliteration: row.transliteration ?? '',
      pronunciation_guide: row.pronunciation_guide ?? '',
      source_title: row.source_title ?? '',
      source_reference: row.source_reference ?? '',
      copyright_status: row.copyright_status ?? '',
      rights_notes: row.rights_notes ?? '',
      cover_image_url: row.cover_image_url ?? null,
      cover_image_r2_key: row.cover_image_r2_key ?? null,
    })),
    translations: data.translations.map((row: ChantTranslation) => ({
      ...row,
      display_title: row.display_title ?? '',
      transliteration: row.transliteration ?? '',
      pronunciation_guide: row.pronunciation_guide ?? '',
      meaning: row.meaning ?? '',
      explanation: row.explanation ?? '',
      life_context: row.life_context ?? '',
    })),
    media: data.media.map((row: ChantMedia) => ({ ...row, title: row.title ?? '' })),
  } as ChantCatalogue;
}

export async function saveChantCategory(id: string, item: ChantCategory): Promise<void> {
  validateChantCategory(item);
  const data = await invoke({ action: 'save-category', id, item });
  if (data.item?.id !== id) throw new Error('Category save was not confirmed.');
}

export async function saveChant(
  item: Chant,
  translations: ChantTranslation[],
  media: ChantMedia[],
  removedTranslationIds: string[],
  removedMediaIds: string[],
): Promise<void> {
  validateChant(item);
  translations.forEach(translation => validateChantTranslation(translation));
  media.forEach(row => validateChantMedia(row));
  const data = await invoke({
    action: 'save-chant',
    id: item.id,
    item,
    translations,
    media,
    removedTranslationIds,
    removedMediaIds,
  });
  if (data.item?.id !== item.id) throw new Error('Chant save was not confirmed.');
}
