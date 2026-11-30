import { deleteFromR2 } from './r2Client';
import { supabase } from './supabaseClient';
import type { AudioSourceInformation } from './audioSourceValidation';

export interface AudioTrackEditRecord {
  title: string;
  artist: string | null;
  album_id: string | null;
  language: string | null;
  status: 'Active' | 'Draft';
  is_premium: boolean;
  duration: string | null;
  source_youtube_url: string | null;
  source_channel_name: string | null;
  source_description: string | null;
}

export interface AudioTrackEditValues {
  title: string;
  artist: string;
  albumId: string;
  language: string;
  status: 'Active' | 'Draft';
  isPremium: boolean;
  sourceChanged: boolean;
  source: AudioSourceInformation | null;
  replacement: { url: string; duration?: string } | null;
}

export type AudioTrackEditPayload = Record<string, string | boolean | null>;

export function buildAudioTrackEditPayload(
  original: AudioTrackEditRecord,
  values: AudioTrackEditValues,
): AudioTrackEditPayload {
  const payload: AudioTrackEditPayload = {};
  const title = values.title.trim();
  const artist = values.artist.trim() || null;

  if (title !== original.title) payload.title = title;
  if (artist !== original.artist) payload.artist = artist;
  if (values.albumId !== original.album_id) payload.album_id = values.albumId;
  if (values.language !== (original.language ?? '')) payload.language = values.language;
  if (values.status !== original.status) payload.status = values.status;
  if (values.isPremium !== original.is_premium) payload.is_premium = values.isPremium;

  if (values.sourceChanged) {
    payload.source_youtube_url = values.source?.youtubeUrl ?? null;
    payload.source_channel_name = values.source?.channelName ?? null;
    payload.source_description = values.source?.description ?? null;
  }

  if (values.replacement) {
    payload.audio_url = values.replacement.url;
    if (values.replacement.duration !== undefined && values.replacement.duration !== original.duration) {
      payload.duration = values.replacement.duration;
    }
  }

  return payload;
}

const errorMessage = (error: unknown): string => {
  if (error instanceof Error) return error.message;
  if (typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string') {
    return error.message;
  }
  return String(error);
};

export async function persistAudioTrackEdit(
  trackId: string,
  payload: AudioTrackEditPayload,
  replacementR2Key?: string,
): Promise<{ error: string | null; cleanupError: string | null }> {
  let updateError: string | null = null;
  try {
    const { error } = await supabase.from('audio_tracks').update(payload).eq('id', trackId);
    if (error) updateError = errorMessage(error);
  } catch (error) {
    updateError = errorMessage(error);
  }

  if (!updateError) return { error: null, cleanupError: null };
  if (!replacementR2Key) return { error: updateError, cleanupError: null };

  try {
    await deleteFromR2(replacementR2Key);
    return { error: updateError, cleanupError: null };
  } catch (error) {
    return { error: updateError, cleanupError: errorMessage(error) };
  }
}
