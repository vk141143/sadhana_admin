-- Optional source metadata for audio tracks. Existing records remain unchanged.
ALTER TABLE public.audio_tracks
  ADD COLUMN source_youtube_url text,
  ADD COLUMN source_channel_name text,
  ADD COLUMN source_description text;
