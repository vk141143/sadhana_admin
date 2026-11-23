export const emotionTextFields = ['name', 'tagline', 'card_image_url', 'banner_image_url', 'outside_image_url', 'gita_sanskrit', 'gita_reference', 'gita_transliteration', 'gita_translation', 'gita_image_url', 'what_it_means', 'means_image_url', 'example_text', 'example_image_url', 'mantra_sanskrit', 'mantra_transliteration', 'mantra_meaning', 'mantra_image_url'] as const;
export type EmotionStep = { title: string; sub: string };
export type EmotionInput = Record<typeof emotionTextFields[number], string | null> & { how_to_overcome: EmotionStep[]; is_active: boolean | null; sort_order: number | null };
export type Emotion = EmotionInput & { id: string; created_at: string | null };
export function filterEmotions(rows: Emotion[], search: string, sort: string): Emotion[] {
  return rows.filter(e => `${e.name} ${e.tagline ?? ''}`.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => sort === 'name' ? (a.name ?? '').localeCompare(b.name ?? '')
      : sort === 'created' ? (b.created_at ?? '').localeCompare(a.created_at ?? '')
      : (a.sort_order ?? 0) - (b.sort_order ?? 0));
}
export function parseEmotionSteps(raw: unknown): EmotionStep[] {
  const value = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (value == null) return [];
  if (!Array.isArray(value) || value.some(s => !s || typeof s.title !== 'string' || typeof s.sub !== 'string')) throw new Error('Overcoming steps must contain title and sub text.');
  return value.map(s => ({ ...s }));
}
export function validateEmotion(input: unknown): EmotionInput {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Emotion details are required.');
  const source = input as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  for (const field of emotionTextFields) {
    const value = source[field];
    if (value !== null && typeof value !== 'string') throw new Error(`${field} must be text.`);
    if (typeof value === 'string' && value.length > 100000) throw new Error(`${field} is too long.`);
    if (field.endsWith('_image_url') && value && !/^https?:\/\//i.test(value as string)) throw new Error('Image URLs must use HTTP or HTTPS.');
    result[field] = value;
  }
  if (typeof source.name !== 'string' || !source.name.trim()) throw new Error('Emotion name is required.');
  if (source.is_active !== null && typeof source.is_active !== 'boolean') throw new Error('Active status must be a boolean.');
  if (source.sort_order !== null && (!Number.isInteger(source.sort_order) || Number(source.sort_order) < 0 || Number(source.sort_order) > 2147483647)) throw new Error('Display order must be a nonnegative integer.');
  return { ...result, how_to_overcome: parseEmotionSteps(source.how_to_overcome), is_active: source.is_active, sort_order: source.sort_order } as EmotionInput;
}
export function validateEmotionImage(type: string, size: number) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(type)) throw new Error('Choose a JPEG, PNG or WebP image.');
  if (!Number.isSafeInteger(size) || size <= 0 || size > 10 * 1024 * 1024) throw new Error('Images must be nonempty and at most 10 MB.');
}
