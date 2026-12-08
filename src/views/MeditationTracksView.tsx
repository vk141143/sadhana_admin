import { trackSettings, validateTrackSettings, TIMER_OPTIONS, type MeditationTrackSettings } from '../services/meditationTrackSettings';
import React, { useEffect, useMemo, useState } from 'react';
import { uploadMeditationAudio, uploadMeditationThumbnail } from '../services/r2Client';
import {
  albumsService, bellSoundsService, type BellSound,
  TRACK_LANGUAGES,
  TRACK_TYPE_LABELS,
  TRACK_TYPES,
  tracksService,
  type MeditationAlbum,
  type MeditationTrack,
  type TrackLanguage,
  type TrackStatus,
  type TrackType,
} from '../services/meditationSimpleLibraryService';

const input = 'w-full rounded-xl border border-white/10 bg-[#211711] px-3 py-2.5 text-sm text-[#f5eedf] outline-none focus:border-[#f2ca50]/60';
const label = 'mb-1.5 block text-xs font-semibold text-[#f2ca50]';
const languages = TRACK_LANGUAGES;
type TrackForm = MeditationTrackSettings & {
  title: string;
  album_id: string;
  description: string;
  track_type: TrackType;
  language: TrackLanguage | '';
  duration_seconds: string;
  display_order: number;
  status: TrackStatus;
  audioFile: File | null;
  audio_url: string;
  audio_file_key: string;
  thumbnailFile: File | null;
  thumbnail_url: string;
  thumbnail_key: string | null;
  localAudioUrl: string;
};

const blankForm = (): TrackForm => ({
  ...trackSettings(),
  title: '', album_id: '', description: '', track_type: 'guided_meditation',
  language: '', duration_seconds: '', display_order: 0, status: 'draft',
  audioFile: null, audio_url: '', audio_file_key: '', thumbnailFile: null,
  thumbnail_url: '', thumbnail_key: null, localAudioUrl: '',
});

export const MeditationTracksView: React.FC = () => {
  const [tracks, setTracks] = useState<MeditationTrack[]>([]);
  const [bells, setBells] = useState<BellSound[]>([]);
  const [albums, setAlbums] = useState<MeditationAlbum[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editorOpen, setEditorOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState(0);
  const [editing, setEditing] = useState<MeditationTrack | null>(null);
  const [form, setForm] = useState<TrackForm>(blankForm());
  const [albumFilter, setAlbumFilter] = useState('');
  const [languageFilter, setLanguageFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const [trackRows, albumRows, bellRows] = await Promise.all([tracksService.list(), albumsService.list(), bellSoundsService.list()]);
      setBells(bellRows);
      setTracks(trackRows);
      setAlbums(albumRows);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Audio tracks could not be loaded.');
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { void load(); }, []);

  const filtered = useMemo(() => tracks.filter(track =>
    (!albumFilter || track.album_id === albumFilter) &&
    (!languageFilter || track.language === languageFilter) &&
    (!typeFilter || track.track_type === typeFilter) &&
    (!statusFilter || track.status === statusFilter),
  ), [tracks, albumFilter, languageFilter, typeFilter, statusFilter]);
  const albumName = (id: string) => albums.find(album => album.id === id)?.title ?? 'Unassigned';
  const setField = <K extends keyof TrackForm>(key: K, value: TrackForm[K]) => setForm(current => ({ ...current, [key]: value }));

  const beginCreate = () => { setEditing(null); setForm(blankForm()); setError(''); setEditorOpen(true); };
  const beginEdit = (track: MeditationTrack) => {
    setEditing(track);
    setForm({
      ...blankForm(),
      ...trackSettings(track),
      title: track.title,
      album_id: track.album_id ?? '',
      description: track.description ?? '',
      track_type: track.track_type,
      language: track.language ?? '',
      duration_seconds: track.duration_seconds == null ? '' : String(track.duration_seconds),
      display_order: track.display_order,
      status: track.status,
      audio_url: track.audio_url ?? '',
      audio_file_key: track.audio_file_key ?? '',
      thumbnail_url: track.thumbnail_url ?? '',
      thumbnail_key: track.thumbnail_key,
    });
    setError('');
    setEditorOpen(true);
  };

  const chooseAudio = (file: File | undefined) => {
    if (!file) return;
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    const resolvedType = file.type || { mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg', webm: 'audio/webm' }[ext] || '';
    if (!['audio/mpeg', 'audio/mp4', 'audio/wav', 'audio/ogg', 'audio/webm', 'audio/x-wav', 'audio/wave'].includes(resolvedType)) {
      setError('Choose an MP3, M4A, WAV, OGG, or WebM audio file.');
      return;
    }
    if (file.size <= 0 || file.size > 25 * 1024 * 1024) {
      setError('Audio file must be between 1 byte and 25 MB.');
      return;
    }
    if (form.localAudioUrl.startsWith('blob:')) URL.revokeObjectURL(form.localAudioUrl);
    const localAudioUrl = URL.createObjectURL(file);
    setField('audioFile', file);
    setField('localAudioUrl', localAudioUrl);
    setError('');
    const audio = new Audio(localAudioUrl);
    audio.addEventListener('loadedmetadata', () => {
      if (Number.isFinite(audio.duration)) setField('duration_seconds', String(Math.round(audio.duration)));
    }, { once: true });
  };

  const chooseThumbnail = (file: File | undefined) => {
    if (!file) return;
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    const resolvedType = file.type || { webp: 'image/webp', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' }[ext] || '';
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(resolvedType)) {
      setError('Choose a JPEG, PNG, or WebP thumbnail.');
      return;
    }
    if (file.size <= 0 || file.size > 10 * 1024 * 1024) {
      setError('Thumbnail must be between 1 byte and 10 MB.');
      return;
    }
    setField('thumbnailFile', file);
    setField('thumbnail_url', URL.createObjectURL(file));
    setError('');
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    const duration = form.meditation_mode === 'audio_based' ? Number(form.duration_seconds) : null;
    if (!form.title.trim() || !form.album_id || !form.language) {
      setError('Track name, album, and language are required.');
      return;
    }
    if (duration !== null && (!Number.isInteger(duration) || duration < 0)) {
      setError('Enter the track duration in whole seconds.');
      return;
    }
    const validation = validateTrackSettings({ ...form, audio_url: form.audioFile ? 'pending-upload' : form.audio_url }, bells);
    if (validation) { setError(validation); return; }
    const id = editing?.id ?? crypto.randomUUID();
    setSaving(true);
    setError('');
    try {
      let audio_url = form.audio_url;
      let audio_file_key = form.audio_file_key;
      let thumbnail_url = form.thumbnail_url || null;
      let thumbnail_key = form.thumbnail_key;
      if (form.meditation_mode === 'audio_based' && form.audioFile) {
        const uploaded = await uploadMeditationAudio(form.audioFile, 'tracks', id, setProgress);
        audio_url = uploaded.url;
        audio_file_key = uploaded.key;
      }
      if (form.thumbnailFile) {
        const uploaded = await uploadMeditationThumbnail(form.thumbnailFile, id, setProgress);
        thumbnail_url = uploaded.url;
        thumbnail_key = uploaded.key;
      }
      const payload = {
        ...trackSettings(form),
        id,
        title: form.title.trim(),
        album_id: form.album_id,
        description: form.description.trim(),
        track_type: form.track_type,
        language: form.language,
        duration_seconds: duration,
        display_order: Math.max(0, Math.trunc(form.display_order)),
        status: form.status,
        audio_url: audio_url || null,
        audio_file_key,
        thumbnail_url,
        thumbnail_key,
      };
      if (editing) {
        const { id: _savedId, ...updatePayload } = payload;
        await tracksService.update(id, updatePayload);
      }
      else await tracksService.create(payload);
      setEditorOpen(false);
      setNotice(editing ? 'Track updated.' : 'Track created.');
      window.setTimeout(() => setNotice(''), 3000);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Track could not be saved.');
    } finally {
      setSaving(false);
      setProgress(0);
    }
  };

  const toggleStatus = async (track: MeditationTrack) => {
    const status: TrackStatus = track.status === 'published' ? 'draft' : 'published';
    const validation = status === 'published' ? validateTrackSettings({ ...track, status }, bells) : null;
    if (validation) { setError(validation); return; }
    try {
      await tracksService.setStatus(track.id, status);
      setTracks(current => current.map(item => item.id === track.id ? { ...item, status } : item));
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Track status could not be changed.');
    }
  };

  const deleteTrack = async (track: MeditationTrack) => {
    if (!window.confirm(`Delete "${track.title}"? Its R2 files will be retained and not deleted.`)) return;
    try {
      await tracksService.delete(track.id);
      setTracks(current => current.filter(item => item.id !== track.id));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Track could not be deleted.');
    }
  };

  const moveTrack = async (track: MeditationTrack, direction: -1 | 1) => {
    const ordered = tracks.filter(item => item.album_id === track.album_id)
      .sort((a, b) => a.display_order - b.display_order);
    const index = ordered.findIndex(item => item.id === track.id);
    const other = ordered[index + direction];
    if (!other) return;
    try {
      await Promise.all([
        tracksService.update(track.id, { display_order: other.display_order }),
        tracksService.update(other.id, { display_order: track.display_order }),
      ]);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Track order could not be changed.');
    }
  };

  return (
    <div className="relative space-y-6 p-4 pb-24 md:p-10">
      <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#f2ca50]/60">Meditation Library</p>
          <h1 className="mt-1 font-serif-headline text-3xl text-[#f2ca50]">Audio Tracks</h1>
          <p className="mt-1 text-sm text-[#d0c5af]/60">One album can contain tracks in multiple languages.</p>
        </div>
        <button onClick={beginCreate} className="rounded-xl bg-[#f2ca50] px-5 py-3 text-sm font-bold text-[#3c2f00]">Add Track</button>
      </header>

      {error && <div role="alert" className="rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-sm text-rose-200">{error}</div>}
      {notice && <div role="status" className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 p-3 text-sm text-emerald-200">{notice}</div>}

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Track filters">
        <select aria-label="Filter by album" value={albumFilter} onChange={event => setAlbumFilter(event.target.value)} className={input}>
          <option value="">All albums</option>{albums.map(album => <option key={album.id} value={album.id}>{album.title}</option>)}
        </select>
        <select aria-label="Filter by language" value={languageFilter} onChange={event => setLanguageFilter(event.target.value)} className={input}>
          <option value="">All languages</option>{languages.map(language => <option key={language}>{language}</option>)}
        </select>
        <select aria-label="Filter by track type" value={typeFilter} onChange={event => setTypeFilter(event.target.value)} className={input}>
          <option value="">All track types</option>{TRACK_TYPES.map(type => <option key={type} value={type}>{TRACK_TYPE_LABELS[type]}</option>)}
        </select>
        <select aria-label="Filter by publication status" value={statusFilter} onChange={event => setStatusFilter(event.target.value)} className={input}>
          <option value="">All statuses</option><option value="published">Published</option><option value="draft">Draft</option>
        </select>
      </section>

      {loading ? <p className="py-16 text-center text-[#d0c5af]/60">Loading tracks…</p> : filtered.length === 0 ?
        <div className="rounded-2xl border border-white/10 bg-[#30221b] p-12 text-center text-sm text-[#d0c5af]/60">No tracks match these filters.</div> :
        <div className="overflow-x-auto rounded-2xl border border-white/10 bg-[#30221b]">
          <table className="w-full min-w-[850px] text-left text-sm">
            <thead className="border-b border-[#f2ca50]/20 bg-[#211711] text-xs uppercase tracking-wide text-[#d0c5af]/60">
              <tr><th className="p-4">Track</th><th className="p-4">Album</th><th className="p-4">Type</th><th className="p-4">Language</th><th className="p-4">Duration</th><th className="p-4">Audio</th><th className="p-4">Status</th><th className="p-4 text-right">Actions</th></tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {filtered.map(track => (
                <tr key={track.id} className="hover:bg-white/[0.02]">
                  <td className="p-4"><div className="font-medium text-[#f5eedf]">{track.title}</div><div className="mt-1 text-xs text-[#d0c5af]/45">{track.description || '—'}</div></td>
                  <td className="p-4 text-[#d0c5af]/70">{albumName(track.album_id)}</td>
                  <td className="p-4 text-[#d0c5af]/70">{TRACK_TYPE_LABELS[track.track_type]}</td>
                  <td className="p-4 text-[#d0c5af]/70">{track.language || '—'}</td>
                  <td className="p-4 text-[#d0c5af]/70">{track.duration_seconds == null ? '—' : `${Math.floor(track.duration_seconds / 60)}:${String(track.duration_seconds % 60).padStart(2, '0')}`}</td>
                  <td className="p-4">{track.meditation_mode === 'audio_less' ? <span>Read & Meditate</span> : track.audio_url ? <audio controls preload="none" src={track.audio_url} className="h-9 w-40" aria-label={`Preview ${track.title}`} /> : <span className="text-xs text-rose-300">Missing</span>}</td>
                  <td className="p-4"><span className={`rounded-full border px-2.5 py-1 text-xs ${track.status === 'published' ? 'border-emerald-400/20 bg-emerald-400/10 text-emerald-300' : 'border-white/10 text-[#d0c5af]/60'}`}>{track.status === 'published' ? 'Published' : 'Draft'}</span></td>
                  <td className="p-4"><div className="flex justify-end gap-1">
                    <button title="Move up" aria-label={`Move ${track.title} up`} onClick={() => void moveTrack(track, -1)} className="rounded-lg p-2 text-[#d0c5af]/60 hover:text-[#f2ca50]">↑</button>
                    <button title="Move down" aria-label={`Move ${track.title} down`} onClick={() => void moveTrack(track, 1)} className="rounded-lg p-2 text-[#d0c5af]/60 hover:text-[#f2ca50]">↓</button>
                    <button title="Publish or unpublish" onClick={() => void toggleStatus(track)} className="rounded-lg p-2 text-[#d0c5af]/60 hover:text-[#f2ca50]">{track.status === 'published' ? 'Unpublish' : 'Publish'}</button>
                    <button title="Edit track" onClick={() => beginEdit(track)} className="rounded-lg p-2 text-[#d0c5af]/60 hover:text-[#f2ca50]">Edit</button>
                    <button title="Delete track" onClick={() => void deleteTrack(track)} className="rounded-lg p-2 text-rose-300/70 hover:text-rose-200">Delete</button>
                  </div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      }

      {editorOpen && (
        <div className="fixed inset-0 z-[150] flex items-center justify-center p-4">
          <button aria-label="Close track editor" className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => !saving && setEditorOpen(false)} />
          <form onSubmit={event => void save(event)} className="relative max-h-[92vh] w-full max-w-2xl space-y-4 overflow-y-auto rounded-3xl border border-[#f2ca50]/20 bg-[#30221b] p-6 shadow-2xl">
            <div className="flex items-center justify-between"><h2 className="font-serif-headline text-2xl text-[#f2ca50]">{editing ? 'Edit Track' : 'Add Track'}</h2><button type="button" disabled={saving} onClick={() => setEditorOpen(false)} className="text-[#d0c5af]">Close</button></div>
            <div><label className={label}>Track Name *</label><input required value={form.title} onChange={event => setField('title', event.target.value)} className={input} /></div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div><label className={label}>Album *</label><select required value={form.album_id} onChange={event => setField('album_id', event.target.value)} className={input}><option value="">Select album</option>{albums.map(album => <option key={album.id} value={album.id}>{album.title}</option>)}</select></div>
              <div><label className={label}>Track Type *</label><select value={form.track_type} onChange={event => setField('track_type', event.target.value as TrackType)} className={input}>{TRACK_TYPES.map(type => <option key={type} value={type}>{TRACK_TYPE_LABELS[type]}</option>)}</select></div>
              <div><label className={label}>Language *</label><select required value={form.language} onChange={event => setField('language', event.target.value as TrackLanguage)} className={input}><option value="">Select language</option>{languages.map(language => <option key={language}>{language}</option>)}</select></div>
              {form.meditation_mode === 'audio_based' && <div><label className={label}>Duration (seconds) *</label><input required type="number" min={0} step={1} value={form.duration_seconds} onChange={event => setField('duration_seconds', event.target.value)} className={input} /></div>}
            </div>
            <div><label className={label} htmlFor="meditation-mode">Meditation Mode *</label><select id="meditation-mode" className={input} value={form.meditation_mode} onChange={e => setField('meditation_mode', e.target.value as MeditationTrackSettings['meditation_mode'])}><option value="audio_based">Audio-Based</option><option value="audio_less">Audio-Less</option></select></div>
            <fieldset className="space-y-3 rounded-xl border border-white/10 p-4"><legend className={label}>Written Meditation Guidance</legend>
              <label className={label}>Guidance Title<input className={input} value={form.guidance_title} onChange={e => setField('guidance_title', e.target.value)} /></label>
              <label className={label}>Meditation Script / Instructions<textarea className={input} rows={8} value={form.guidance_script} onChange={e => setField('guidance_script', e.target.value)} /></label>
              <p className="text-xs text-[#d0c5af]">Use # for headings, ## for subheadings, and blank lines between paragraphs. Required before publishing Audio-Less tracks.</p>
              <label className={label}>Suggested Duration (minutes)<input className={input} type="number" min={1} step={1} value={form.suggested_duration_minutes} onChange={e => setField('suggested_duration_minutes', Number(e.target.value))} /></label>
            </fieldset>
            {form.meditation_mode === 'audio_less' && <fieldset className="space-y-3 rounded-xl border border-white/10 p-4"><legend className={label}>Timer & Completion Bell</legend>
              <label className={label}><input type="checkbox" checked={form.timer_enabled} onChange={e => setField('timer_enabled', e.target.checked)} /> Enable Timer</label>
              {form.timer_enabled && <>
                <div className="flex flex-wrap gap-4">{TIMER_OPTIONS.map(minutes => <label key={minutes} className={label}><input type="checkbox" checked={form.timer_options_minutes.includes(minutes)} onChange={e => setField('timer_options_minutes', e.target.checked ? [...form.timer_options_minutes, minutes].sort((a,b) => a-b) : form.timer_options_minutes.filter(n => n !== minutes))} /> {minutes} minutes</label>)}</div>
                <label className={label}>Default Timer Duration<select className={input} value={form.default_timer_minutes} onChange={e => setField('default_timer_minutes', Number(e.target.value))}><option value="" disabled>Select enabled duration</option>{form.timer_options_minutes.map(n => <option key={n} value={n}>{n} minutes</option>)}</select></label>
              </>}
              <label className={label}><input type="checkbox" checked={form.completion_bell_enabled} onChange={e => setField('completion_bell_enabled', e.target.checked)} /> Enable Completion Bell</label>
              {form.completion_bell_enabled && <label className={label}>Completion Bell<select className={input} value={form.completion_bell_id ?? ''} onChange={e => setField('completion_bell_id', e.target.value || null)}><option value="">Select published bell</option>{bells.filter(b => b.status === 'published' && b.audio_url).map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>}
            </fieldset>}
            <div><label className={label}>Short Description</label><textarea rows={2} value={form.description} onChange={event => setField('description', event.target.value)} className={input} /></div>
            {form.meditation_mode === 'audio_based' && <div><label className={label}>Audio File {editing ? '(optional; upload to replace)' : '*'}</label><input type="file" accept="audio/mpeg,audio/mp4,audio/wav,audio/ogg,audio/webm,audio/x-wav,.mp3,.m4a,.wav,.ogg,.webm" onChange={event => chooseAudio(event.target.files?.[0])} className="block w-full text-sm text-[#d0c5af]" />{(form.localAudioUrl || form.audio_url) && <audio controls preload="metadata" src={form.localAudioUrl || form.audio_url} className="mt-3 h-10 w-full" aria-label="Audio preview" />}</div>}
            <div><label className={label}>Track Thumbnail (optional)</label><input type="file" accept="image/jpeg,image/png,image/webp" onChange={event => chooseThumbnail(event.target.files?.[0])} className="block w-full text-sm text-[#d0c5af]" />{form.thumbnail_url && <img src={form.thumbnail_url} alt="Track thumbnail preview" className="mt-2 h-20 w-20 rounded-lg object-cover" />}</div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div><label className={label}>Display Order</label><input type="number" min={0} step={1} value={form.display_order} onChange={event => setField('display_order', Number(event.target.value))} className={input} /></div>
              <div><label className={label}>Status</label><select value={form.status} onChange={event => setField('status', event.target.value as TrackStatus)} className={input}><option value="draft">Draft</option><option value="published">Published</option></select></div>
            </div>
            {error && <p role="alert" className="rounded-lg bg-rose-500/10 p-3 text-sm text-rose-200">{error}</p>}
            {saving && <p className="text-sm text-[#f2ca50]">Saving and uploading media: {progress}%</p>}
            <div className="flex justify-end gap-3 border-t border-white/10 pt-4"><button type="button" disabled={saving} onClick={() => setEditorOpen(false)} className="rounded-xl border border-white/10 px-4 py-2 text-sm text-[#d0c5af]">Cancel</button><button disabled={saving} className="rounded-xl bg-[#f2ca50] px-5 py-2 text-sm font-bold text-[#3c2f00]">{saving ? 'Saving…' : 'Save Track'}</button></div>
          </form>
        </div>
      )}
    </div>
  );
};
