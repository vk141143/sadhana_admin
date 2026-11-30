export interface AudioSourceInformation {
  youtubeUrl: string;
  channelName: string;
  description: string;
}

interface AudioSourceValidation {
  source: AudioSourceInformation | null;
  error: string | null;
}

const videoIdPattern = /^[A-Za-z0-9_-]{11}$/;
const youtubeHosts = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);

export function normalizeYouTubeVideoUrl(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }

  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password || url.port) return null;

  let videoId: string | null = null;
  const host = url.hostname.toLowerCase();
  if (host === 'youtu.be' || host === 'www.youtu.be') {
    const match = url.pathname.match(/^\/([A-Za-z0-9_-]{11})\/?$/);
    videoId = match?.[1] ?? null;
  } else if (youtubeHosts.has(host)) {
    if (url.pathname === '/watch') {
      videoId = url.searchParams.get('v');
    } else {
      const match = url.pathname.match(/^\/embed\/([A-Za-z0-9_-]{11})\/?$/);
      videoId = match?.[1] ?? null;
    }
  }

  if (!videoId || !videoIdPattern.test(videoId)) return null;
  return `https://www.youtube.com/embed/${videoId}`;
}

export function validateAudioSource(
  youtubeUrl: string,
  channelName: string,
  description: string,
): AudioSourceValidation {
  const trimmedUrl = youtubeUrl.trim();
  const trimmedChannel = channelName.trim();
  const trimmedDescription = description.trim();
  if (!trimmedUrl && !trimmedChannel && !trimmedDescription) return { source: null, error: null };
  if (!trimmedUrl) return { source: null, error: 'YouTube Video URL is required when providing source information.' };

  const normalizedUrl = normalizeYouTubeVideoUrl(trimmedUrl);
  if (!normalizedUrl) {
    return {
      source: null,
      error: 'Enter a valid YouTube watch, youtu.be, or embed URL.',
    };
  }
  if (!trimmedChannel) return { source: null, error: 'YouTube Channel Name is required when providing source information.' };
  if (!trimmedDescription) return { source: null, error: 'Source Description is required when providing source information.' };

  return {
    source: { youtubeUrl: normalizedUrl, channelName: trimmedChannel, description: trimmedDescription },
    error: null,
  };
}
