import { validateEmotionImage } from './emotionValidation';
import { validateFestivalMedia } from './festivalMediaValidation';
import { validateChantUpload, type ChantMediaType } from './chantModel';
import { supabase, supabaseUrl, supabaseAnonKey } from './supabaseClient';

// Browser uploads are proxied through the authenticated r2-upload Edge Function.
// R2 credentials (R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY) are
// Deno env vars in the edge function — never exposed to the browser or Vite.

const upload = async (file: File, key: string): Promise<string> => {
  const { data, error } = await supabase.functions.invoke('r2-upload', {
    body: file,
    headers: {
      'x-r2-key': key,
      'x-file-name': file.name,
      'content-type': file.type || 'application/octet-stream',
    },
  });
  if (error) throw error;
  if (!data?.url || !/^https?:\/\//i.test(data.url))
    throw new Error('R2 upload did not return a public URL. Check the R2_PUBLIC_URL configuration.');
  return data.url;
};

// ── Non-festival uploads (unchanged) ─────────────────────────────────────────

async function uploadWithProgress(
  file: File,
  key: string,
  onProgress: (value: number) => void,
  timeoutMs: number | null,
  progressLimit = 99,
): Promise<string> {
  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session) throw new Error('Sign in as an administrator to upload media.');
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('POST', `${supabaseUrl}/functions/v1/r2-upload`);
    request.setRequestHeader('Authorization', `Bearer ${data.session.access_token}`);
    request.setRequestHeader('apikey', supabaseAnonKey);
    request.setRequestHeader('x-r2-key', key);
    request.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    request.timeout = timeoutMs ?? 0;
    request.upload.onprogress = event => { if (event.lengthComputable) onProgress(Math.min(progressLimit, Math.round(event.loaded / event.total * 100))); };
    request.onerror = () => reject(new Error('Media upload failed. Check your connection and retry.'));
    request.ontimeout = () => reject(new Error('Media upload timed out.'));
    request.onabort = () => reject(new Error('Media upload was interrupted.'));
    request.onload = () => {
      try {
        const result = JSON.parse(request.responseText);
        if (request.status < 200 || request.status >= 300) throw new Error(result.error || 'Secure upload failed.');
        if (typeof result.url !== 'string' || !result.url.startsWith('https://')) throw new Error('Upload returned an invalid URL.');
        onProgress(100); resolve(result.url);
      } catch (error) { reject(error); }
    };
    onProgress(0); request.send(file);
  });
}

// Same authenticated r2-upload endpoint, using XHR for byte-level progress.
async function uploadFestivalFile(file: File, key: string, onProgress: (value: number) => void): Promise<string> {
  return uploadWithProgress(file, key, onProgress, 180000);
}

export const uploadToR2 = async (file: File, subfolder: string) => {
  if (subfolder.startsWith('emotions/')) {
    validateEmotionImage(file.type, file.size);
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))).map(b => b.toString(16).padStart(2, '0')).join('');
    const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[file.type];
    return upload(file, `images/banners/${subfolder}/${digest}.${extension}`);
  }
  return upload(file, `images/banners/${subfolder}/${Date.now()}-${Math.random().toString(36).slice(2)}.${file.name.split('.').pop() || 'jpg'}`);
};

export const uploadImageToR2 = (file: File, folder: string) =>
  upload(file, `images/${folder}/${Date.now()}-${Math.random().toString(36).slice(2)}.${file.name.split('.').pop() || 'jpg'}`);

export const uploadScriptureImageToR2 = (file: File, folder: string) => {
  const ext = file.name.split('.').pop()?.toLowerCase() || 'webp';
  return upload(file, `images/scriptures/${folder}/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`);
};

export const uploadChapterImageToR2 = (file: File, scriptureId: string) => {
  const ext = file.name.split('.').pop()?.toLowerCase() || 'webp';
  return upload(file, `images/chapters/${scriptureId}/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`);
};

const audioR2Key = (file: File) =>
  `audio/${Date.now()}-${Math.random().toString(36).slice(2)}.${file.name.split('.').pop() || 'mp3'}`;

export const uploadAudioToR2 = (file: File) => upload(file, audioR2Key(file));

export const uploadAudioReplacementToR2 = async (
  file: File,
  onProgress: (value: number) => void,
): Promise<{ key: string; url: string }> => {
  const key = audioR2Key(file);
  return { key, url: await uploadWithProgress(file, key, onProgress, null, 100) };
};

// ── Festival uploads — slug/year path structure ───────────────────────────────
// Path: festivals/{festival-slug}/{year}/{subfolder}/{timestamp}-{random}.{ext}
// Example: festivals/krishna-janmashtami/2027/images/cover.webp

const festivalSubfolder = (mediaType: string): string => {
  if (mediaType === 'audio') return 'audio';
  if (mediaType === 'video') return 'video';
  if (mediaType === 'story_json' || mediaType === 'puja_json') return 'content';
  return 'images'; // image, banner, gallery, cover → images/
};

// Successful uploads survive metadata failures and step navigation in this tab.
// Re-selecting the same bytes retries Supabase without creating another R2 object.
const festivalUploads = new Map<string, { key: string; url: string }>();
async function reusableFestivalUpload(file: File, identity: string, folder: string, year: number, onProgress: (value: number) => void) {
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer())))
    .map(byte => byte.toString(16).padStart(2, '0')).join('');
  const cacheKey = `${identity}/${year}/${folder}/${file.type}/${digest}`;
  const previous = festivalUploads.get(cacheKey);
  if (previous) { onProgress(100); return previous; }
  const ext = file.name.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
  const key = `festivals/${identity}/${year}/${folder}/${crypto.randomUUID()}.${ext}`;
  const result = { key, url: await uploadFestivalFile(file, key, onProgress) };
  festivalUploads.set(cacheKey, result);
  return result;
}

export const uploadFestivalMediaToR2 = async (
  file: File,
  festivalSlugOrId: string,
  mediaType: string,
  year?: number,
  onProgress: (value: number) => void = () => {},
): Promise<{ key: string; url: string }> => {
  const subfolder = festivalSubfolder(mediaType);
  validateFestivalMedia(file.type, file.size, subfolder);
  const yr = year ?? new Date().getFullYear();
  return reusableFestivalUpload(file, festivalSlugOrId, subfolder, yr, onProgress);
};

export const uploadFestivalJsonToR2 = async (
  json: object,
  festivalSlugOrId: string,
  contentType: 'story' | 'puja',
  year?: number,
  onProgress: (value: number) => void = () => {},
): Promise<{ key: string; url: string }> => {
  const yr = year ?? new Date().getFullYear();
  const fileName = contentType === 'story' ? 'story.json' : 'puja-vidhi.json';
  const file = new File([JSON.stringify(json, null, 2)], fileName, { type: 'application/json' });
  validateFestivalMedia(file.type, file.size, 'content');
  return reusableFestivalUpload(file, festivalSlugOrId, 'content', yr, onProgress);
};

export const deleteFromR2 = async (key: string): Promise<void> => {
  const { error } = await supabase.functions.invoke('r2-upload', {
    method: 'DELETE',
    body: { key },
  });
  if (error) throw error;
};

// ── Meditation Library uploads ───────────────────────────────────────────────
// All use the same r2-upload Edge Function as every other image/audio upload.

const ALLOWED_COVER_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png':  'png',
  'image/webp': 'webp',
};

const ALLOWED_AUDIO_TYPES: Record<string, string> = {
  'audio/mpeg':  'mp3',
  'audio/mp4':   'm4a',
  'audio/wav':   'wav',
  'audio/ogg':   'ogg',
  'audio/webm':  'webm',
  'audio/x-wav': 'wav',
  'audio/wave':  'wav',
};

const AUDIO_EXT_FALLBACK: Record<string, string> = {
  mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav',
  ogg: 'audio/ogg', webm: 'audio/webm',
};

const IMAGE_EXT_FALLBACK: Record<string, string> = {
  webp: 'image/webp', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png',
};

function resolveFile(file: File, extFallback: Record<string, string>): { file: File; mime: string } {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  const mime = file.type || extFallback[ext] || '';
  const resolved = mime !== file.type ? new File([file], file.name, { type: mime, lastModified: file.lastModified }) : file;
  return { file: resolved, mime };
}

export async function uploadChantMediaToR2(
  file: File,
  chantId: string,
  mediaType: ChantMediaType,
  onProgress: (value: number) => void,
): Promise<{ key: string; url: string; mimeType: string }> {
  const imageTypes: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
  const audioTypes: Record<string, string> = {
    'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/wav': 'wav', 'audio/x-wav': 'wav',
    'audio/wave': 'wav', 'audio/ogg': 'ogg', 'audio/webm': 'webm',
  };
  const { file: uploadFile, mime } = resolveFile(file, mediaType === 'artwork'
    ? { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }
    : { mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg', webm: 'audio/webm' });
  const extension = (mediaType === 'artwork' ? imageTypes : audioTypes)[mime];
  if (!extension) throw new Error(mediaType === 'artwork'
    ? 'Artwork must be JPEG, PNG, or WebP.'
    : 'Audio must be MP3, M4A, WAV, OGG, or WebM.');
  const key = `chants/${chantId}/${mediaType}/${crypto.randomUUID()}.${extension}`;
  validateChantUpload(key, mime, file.size);
  const url = await uploadWithProgress(uploadFile, key, onProgress, 300_000, 100);
  return { key, url, mimeType: mime };
}

export async function uploadMeditationAudio(
  file: File,
  folder: 'bells' | 'tracks',
  recordId: string,
  onProgress: (value: number) => void,
): Promise<{ key: string; url: string }> {
  const { file: uploadFile, mime } = resolveFile(file, AUDIO_EXT_FALLBACK);
  if (!ALLOWED_AUDIO_TYPES[mime])
    throw new Error('Audio file must be MP3, M4A, WAV, OGG, or WebM.');
  if (file.size <= 0 || file.size > 200 * 1024 * 1024)
    throw new Error('Audio file must be between 1 byte and 200 MB.');
  const key = `meditation/${folder}/${recordId}/audio.${ALLOWED_AUDIO_TYPES[mime]}`;
  const url = await uploadWithProgress(uploadFile, key, onProgress, 600_000);
  return { key, url };
}

export async function uploadMeditationThumbnail(
  file: File,
  recordId: string,
  onProgress: (value: number) => void,
): Promise<{ key: string; url: string }> {
  const { file: uploadFile, mime } = resolveFile(file, IMAGE_EXT_FALLBACK);
  if (!ALLOWED_COVER_TYPES[mime])
    throw new Error('Thumbnail must be a JPEG, PNG, or WebP file.');
  if (file.size <= 0 || file.size > 10 * 1024 * 1024)
    throw new Error('Thumbnail must be between 1 byte and 10 MB.');
  const key = `meditation/tracks/${recordId}/thumbnail.${ALLOWED_COVER_TYPES[mime]}`;
  const url = await uploadWithProgress(uploadFile, key, onProgress, 120_000);
  return { key, url };
}

export async function uploadMeditationCover(
  file: File,
  albumId: string,
  onProgress: (value: number) => void,
): Promise<{ key: string; url: string }> {
  const { file: uploadFile, mime } = resolveFile(file, IMAGE_EXT_FALLBACK);
  if (!ALLOWED_COVER_TYPES[mime])
    throw new Error('Cover image must be a JPEG, PNG, or WebP file.');
  if (file.size <= 0 || file.size > 10 * 1024 * 1024)
    throw new Error('Cover image must be between 1 byte and 10 MB.');
  const key = `meditation/albums/${albumId}/cover.${ALLOWED_COVER_TYPES[mime]}`;
  const url = await uploadWithProgress(uploadFile, key, onProgress, 120_000);
  return { key, url };
}
