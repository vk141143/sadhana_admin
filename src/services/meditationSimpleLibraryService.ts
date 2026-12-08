import type { MeditationTrackSettings } from './meditationTrackSettings';
import { supabase } from './supabaseClient';

// ── Types ─────────────────────────────────────────────────────────────────────

export type AlbumStatus = 'draft' | 'published';
export type TrackStatus = 'draft' | 'published';
export type BellStatus  = 'draft' | 'published' | 'archived';

export type TrackType =
  | 'guided_meditation'
  | 'breathing'
  | 'instrumental_ambient'
  | 'mantra_meditation'
  | 'sleep_relaxation'
  | 'other';

export type TrackLanguage =
  | 'English' | 'Telugu' | 'Hindi' | 'Kannada'
  | 'Tamil'   | 'Malayalam' | 'Sanskrit';

export interface MeditationAlbum {
  id: string;
  title: string;
  slug: string;
  description: string;
  category: string;
  cover_image_url: string | null;
  cover_image_key: string;
  display_order: number;
  is_featured: boolean;
  status: AlbumStatus;
  created_at: string;
  updated_at: string;
}

export interface MeditationTrack extends Partial<MeditationTrackSettings> {
  id: string;
  album_id: string;
  title: string;
  description: string;
  track_type: TrackType;
  language: TrackLanguage;
  audio_url: string | null;
  audio_file_key: string;
  thumbnail_url: string | null;
  thumbnail_key: string | null;
  duration_seconds: number | null;
  display_order: number;
  status: TrackStatus;
  created_at: string;
  updated_at: string;
}

export interface BellSound {
  id: string;
  name: string;
  description: string;
  audio_file_key: string;
  audio_url: string | null;
  duration_seconds: number | null;
  file_size_bytes: number | null;
  display_order: number;
  is_default: boolean;
  status: BellStatus;
  created_at: string;
  updated_at: string;
}

// ── Albums ────────────────────────────────────────────────────────────────────
// All queries target public.meditation_albums exclusively.

export const albumsService = {
  list: async (): Promise<MeditationAlbum[]> => {
    const { data, error } = await supabase
      .from('meditation_albums')
      .select('*')
      .order('display_order', { ascending: true })
      .order('created_at', { ascending: false });
    if (error) throw new Error(error.message);
    return (data ?? []) as MeditationAlbum[];
  },

  create: async (
    payload: Omit<MeditationAlbum, 'created_at' | 'updated_at'> & { id?: string },
  ): Promise<MeditationAlbum> => {
    const { data, error } = await supabase
      .from('meditation_albums')
      .insert(payload)
      .select()
      .single();
    if (error) throw new Error(error.message);
    return data as MeditationAlbum;
  },

  update: async (
    id: string,
    payload: Partial<Omit<MeditationAlbum, 'id' | 'created_at' | 'updated_at'>>,
  ): Promise<MeditationAlbum> => {
    const { data, error } = await supabase
      .from('meditation_albums')
      .update(payload)
      .eq('id', id)
      .select()
      .single();
    if (error) throw new Error(error.message);
    return data as MeditationAlbum;
  },

  delete: async (id: string): Promise<void> => {
    // Application-level guard: refuse if meditation tracks still reference this album.
    // This check targets meditation_tracks only — never public.audio_tracks.
    const { count, error: countError } = await supabase
      .from('meditation_tracks')
      .select('id', { count: 'exact', head: true })
      .eq('album_id', id);
    if (countError) throw new Error(countError.message);
    if ((count ?? 0) > 0) {
      throw new Error('Remove all tracks from this album before deleting it.');
    }
    const { error } = await supabase
      .from('meditation_albums')
      .delete()
      .eq('id', id);
    if (error) throw new Error(error.message);
  },

  setStatus: async (id: string, status: AlbumStatus): Promise<void> => {
    const { error } = await supabase
      .from('meditation_albums')
      .update({ status })
      .eq('id', id);
    if (error) throw new Error(error.message);
  },
};

// ── Tracks ────────────────────────────────────────────────────────────────────
// All queries target public.meditation_tracks exclusively.

export const tracksService = {
  list: async (): Promise<MeditationTrack[]> => {
    const { data, error } = await supabase
      .from('meditation_tracks')
      .select('*')
      .order('display_order', { ascending: true })
      .order('created_at', { ascending: false });
    if (error) throw new Error(error.message);
    return (data ?? []) as MeditationTrack[];
  },

  create: async (
    payload: Omit<MeditationTrack, 'created_at' | 'updated_at'> & { id?: string },
  ): Promise<MeditationTrack> => {
    const { data, error } = await supabase
      .from('meditation_tracks')
      .insert(payload)
      .select()
      .single();
    if (error) throw new Error(error.message);
    return data as MeditationTrack;
  },

  update: async (
    id: string,
    payload: Partial<Omit<MeditationTrack, 'id' | 'created_at' | 'updated_at'>>,
  ): Promise<MeditationTrack> => {
    const { data, error } = await supabase
      .from('meditation_tracks')
      .update(payload)
      .eq('id', id)
      .select()
      .single();
    if (error) throw new Error(error.message);
    return data as MeditationTrack;
  },

  delete: async (id: string): Promise<void> => {
    const { error } = await supabase
      .from('meditation_tracks')
      .delete()
      .eq('id', id);
    if (error) throw new Error(error.message);
  },

  setStatus: async (id: string, status: TrackStatus): Promise<void> => {
    const { error } = await supabase
      .from('meditation_tracks')
      .update({ status })
      .eq('id', id);
    if (error) throw new Error(error.message);
  },
};

// ── Bell Sounds ───────────────────────────────────────────────────────────────
// All queries target public.meditation_bell_sounds exclusively.

export const bellSoundsService = {
  list: async (): Promise<BellSound[]> => {
    const { data, error } = await supabase
      .from('meditation_bell_sounds')
      .select('*')
      .order('display_order', { ascending: true })
      .order('created_at', { ascending: false });
    if (error) throw new Error(error.message);
    return (data ?? []) as BellSound[];
  },

  create: async (
    payload: Omit<BellSound, 'created_at' | 'updated_at'> & { id?: string },
  ): Promise<BellSound> => {
    const { data, error } = await supabase
      .from('meditation_bell_sounds')
      .insert(payload)
      .select()
      .single();
    if (error) throw new Error(error.message);
    return data as BellSound;
  },

  update: async (
    id: string,
    payload: Partial<Omit<BellSound, 'id' | 'created_at' | 'updated_at'>>,
  ): Promise<BellSound> => {
    const { data, error } = await supabase
      .from('meditation_bell_sounds')
      .update(payload)
      .eq('id', id)
      .select()
      .single();
    if (error) throw new Error(error.message);
    return data as BellSound;
  },

  setDefault: async (id: string): Promise<void> => {
    const { error } = await supabase.rpc('set_default_meditation_bell_sound', { p_bell_id: id });
    if (error) throw new Error(error.message);
  },

  setStatus: async (id: string, status: BellStatus): Promise<void> => {
    const updates: Partial<BellSound> = { status };
    if (status !== 'published') updates.is_default = false;
    const { error } = await supabase
      .from('meditation_bell_sounds')
      .update(updates)
      .eq('id', id);
    if (error) throw new Error(error.message);
  },

  delete: async (id: string): Promise<void> => {
    const { error } = await supabase
      .from('meditation_bell_sounds')
      .delete()
      .eq('id', id);
    if (error) throw new Error(error.message);
  },
};

// ── R2 key helpers ────────────────────────────────────────────────────────────

export const meditationR2Keys = {
  albumCover:     (albumId: string, ext: string) => `meditation/albums/${albumId}/cover.${ext}`,
  trackAudio:     (trackId: string, ext: string) => `meditation/tracks/${trackId}/audio.${ext}`,
  trackThumbnail: (trackId: string, ext: string) => `meditation/tracks/${trackId}/thumbnail.${ext}`,
  bellAudio:      (bellId:  string, ext: string) => `meditation/bells/${bellId}/audio.${ext}`,
};

// ── Constants ─────────────────────────────────────────────────────────────────

export const TRACK_TYPE_LABELS: Record<TrackType, string> = {
  guided_meditation:    'Guided Meditation',
  breathing:            'Breathing',
  instrumental_ambient: 'Instrumental / Ambient',
  mantra_meditation:    'Mantra Meditation',
  sleep_relaxation:     'Sleep & Relaxation',
  other:                'Other',
};

export const TRACK_LANGUAGES: TrackLanguage[] = [
  'English', 'Telugu', 'Hindi', 'Kannada', 'Tamil', 'Malayalam', 'Sanskrit',
];

export const TRACK_TYPES: TrackType[] = [
  'guided_meditation', 'breathing', 'instrumental_ambient',
  'mantra_meditation', 'sleep_relaxation', 'other',
];
