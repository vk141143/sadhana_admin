import { supabase } from './supabaseClient';
import { validateEmotion, type Emotion, type EmotionInput } from './emotionValidation';
async function invoke(body: object) {
  const { data, error } = await supabase.functions.invoke('emotions-admin', { body });
  if (error) throw new Error('Emotion request failed. Check your administrator session and retry.');
  if (data?.error) throw new Error(data.error);
  if (!data) throw new Error('The server did not confirm the operation.');
  return data;
}
export async function fetchEmotions(): Promise<Emotion[]> { const data = await invoke({ action: 'list' }); if (!Array.isArray(data.items)) throw new Error('Invalid emotion response.'); return data.items; }
export async function saveEmotion(id: string, item: EmotionInput): Promise<Emotion> { const data = await invoke({ action: 'save', id, item: validateEmotion(item) }); if (data.item?.id !== id) throw new Error('Save was not confirmed.'); return data.item; }
export async function setEmotionActive(id: string, is_active: boolean): Promise<Emotion> { const data = await invoke({ action: 'activate', id, is_active }); if (data.item?.id !== id) throw new Error('Status update was not confirmed.'); return data.item; }
export async function deleteEmotion(id: string): Promise<void> {
  const data = await invoke({ action: 'delete', id });
  if (data.deleted_id !== id) throw new Error('Deletion was not confirmed. Refresh the list before retrying.');
}
