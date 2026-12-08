import React, { useEffect, useState } from 'react';
import { uploadMeditationAudio } from '../services/r2Client';
import {
  bellSoundsService,
  type BellSound,
  type BellStatus,
} from '../services/meditationSimpleLibraryService';

const input = 'w-full rounded-xl border border-white/10 bg-[#0c1321] px-3 py-2.5 text-sm text-[#dce2f6] outline-none focus:border-[#f2ca50]/60';
const label = 'mb-1.5 block text-xs font-semibold text-[#f2ca50]';
type BellForm = {
  name: string;
  description: string;
  display_order: number;
  is_default: boolean;
  status: BellStatus;
  audioFile: File | null;
  audio_url: string;
  audio_file_key: string;
  duration_seconds: string;
  localAudioUrl: string;
};
const emptyForm = (): BellForm => ({
  name: '', description: '', display_order: 0, is_default: false, status: 'draft',
  audioFile: null, audio_url: '', audio_file_key: '', duration_seconds: '',
  localAudioUrl: '',
});

export const MeditationBellSoundsView: React.FC = () => {
  const [bells, setBells] = useState<BellSound[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<BellSound | null>(null);
  const [form, setForm] = useState<BellForm>(emptyForm());
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState(0);

  const load = async () => {
    setLoading(true);
    setError('');
    try { setBells(await bellSoundsService.list()); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Bell sounds could not be loaded.'); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);
  const setField = <K extends keyof BellForm>(key: K, value: BellForm[K]) => setForm(current => ({ ...current, [key]: value }));

  const create = () => { setEditing(null); setForm(emptyForm()); setError(''); setEditorOpen(true); };
  const edit = (bell: BellSound) => {
    setEditing(bell);
    setForm({
      ...emptyForm(), name: bell.name, description: bell.description ?? '',
      display_order: bell.display_order, is_default: bell.is_default, status: bell.status,
      audio_url: bell.audio_url ?? '', audio_file_key: bell.audio_file_key ?? '',
      duration_seconds: bell.duration_seconds == null ? '' : String(bell.duration_seconds),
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

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    const duration = form.duration_seconds === '' ? null : Number(form.duration_seconds);
    if (!form.name.trim()) { setError('Bell sound name is required.'); return; }
    if (!form.audio_file_key && !form.audioFile) { setError('Upload an audio file before saving.'); return; }
    if (duration !== null && (!Number.isInteger(duration) || duration < 0)) { setError('Duration must be a non-negative number of seconds.'); return; }
    const id = editing?.id ?? crypto.randomUUID();
    setSaving(true);
    setError('');
    try {
      let audio_url = form.audio_url;
      let audio_file_key = form.audio_file_key;
      if (form.audioFile) {
        const uploaded = await uploadMeditationAudio(form.audioFile, 'bells', id, setProgress);
        audio_url = uploaded.url;
        audio_file_key = uploaded.key;
      }
      const payload = {
        id,
        name: form.name.trim(),
        description: form.description.trim(),
        audio_file_key,
        audio_url,
        duration_seconds: duration,
        file_size_bytes: form.audioFile?.size ?? editing?.file_size_bytes ?? null,
        display_order: Math.max(0, Math.trunc(form.display_order)),
        is_default: Boolean(editing?.is_default && form.is_default),
        status: editing?.is_default && form.is_default ? 'published' as const : form.status,
      };
      if (editing) {
        const { id: _savedId, ...updatePayload } = payload;
        await bellSoundsService.update(id, updatePayload);
      }
      else await bellSoundsService.create(payload);
      if (form.is_default && !editing?.is_default) await bellSoundsService.setDefault(id);
      setEditorOpen(false);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Bell sound could not be saved.');
    } finally {
      setSaving(false);
      setProgress(0);
    }
  };

  const togglePublished = async (bell: BellSound) => {
    try {
      await bellSoundsService.setStatus(bell.id, bell.status === 'published' ? 'draft' : 'published');
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Bell publication status could not be changed.'); }
  };

  const makeDefault = async (bell: BellSound) => {
    try {
      await bellSoundsService.setDefault(bell.id);
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Default bell could not be changed.'); }
  };

  const reorder = async (bell: BellSound, direction: -1 | 1) => {
    const ordered = [...bells].sort((a, b) => a.display_order - b.display_order);
    const index = ordered.findIndex(item => item.id === bell.id);
    const other = ordered[index + direction];
    if (!other) return;
    try {
      await Promise.all([
        bellSoundsService.update(bell.id, { display_order: other.display_order }),
        bellSoundsService.update(other.id, { display_order: bell.display_order }),
      ]);
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Bell order could not be changed.'); }
  };

  const remove = async (bell: BellSound) => {
    if (!window.confirm(`Delete "${bell.name}"? Its R2 audio file will be retained.`)) return;
    try { await bellSoundsService.delete(bell.id); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Bell sound could not be deleted.'); }
  };

  return (
    <div className="relative space-y-6 p-4 pb-24 md:p-10">
      <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#f2ca50]/60">Meditation Library</p>
          <h1 className="mt-1 font-serif-headline text-3xl text-[#f2ca50]">Bell Sounds</h1>
          <p className="mt-1 text-sm text-[#d0c5af]/60">Shared sounds for the meditation player. Only one published sound can be default.</p>
        </div>
        <button onClick={create} className="rounded-xl bg-[#f2ca50] px-5 py-3 text-sm font-bold text-[#3c2f00]">Add Bell Sound</button>
      </header>

      {error && <div role="alert" className="rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-sm text-rose-200">{error}</div>}
      {loading ? <p className="py-16 text-center text-[#d0c5af]/60">Loading bell sounds…</p> : bells.length === 0 ?
        <div className="rounded-2xl border border-white/10 bg-[#19202e] p-12 text-center text-sm text-[#d0c5af]/60">No bell sounds yet.</div> :
        <div className="overflow-x-auto rounded-2xl border border-white/10 bg-[#19202e]">
          <table className="w-full min-w-[800px] text-left text-sm">
            <thead className="border-b border-[#f2ca50]/20 bg-[#0c1321] text-xs uppercase tracking-wide text-[#d0c5af]/60">
              <tr><th className="p-4">Bell Sound</th><th className="p-4">Preview</th><th className="p-4">Default</th><th className="p-4">Status</th><th className="p-4">Order</th><th className="p-4 text-right">Actions</th></tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {bells.map(bell => (
                <tr key={bell.id} className="hover:bg-white/[0.02]">
                  <td className="p-4"><div className="font-medium text-[#dce2f6]">{bell.name}</div><div className="mt-1 text-xs text-[#d0c5af]/45">{bell.description || '—'}</div></td>
                  <td className="p-4">{bell.audio_url ? <audio controls preload="none" src={bell.audio_url} className="h-9 w-48" aria-label={`Preview ${bell.name}`} /> : <span className="text-xs text-rose-300">Missing audio</span>}</td>
                  <td className="p-4">{bell.is_default ? <span className="rounded-full border border-[#f2ca50]/30 bg-[#f2ca50]/10 px-2.5 py-1 text-xs text-[#f2ca50]">Default</span> : <button disabled={bell.status !== 'published'} onClick={() => void makeDefault(bell)} className="text-xs text-[#d0c5af]/60 hover:text-[#f2ca50] disabled:opacity-30">Set default</button>}</td>
                  <td className="p-4"><span className={`rounded-full border px-2.5 py-1 text-xs ${bell.status === 'published' ? 'border-emerald-400/20 bg-emerald-400/10 text-emerald-300' : 'border-white/10 text-[#d0c5af]/60'}`}>{bell.status === 'published' ? 'Published' : bell.status}</span></td>
                  <td className="p-4 text-[#d0c5af]/70">{bell.display_order}</td>
                  <td className="p-4"><div className="flex justify-end gap-1">
                    <button aria-label={`Move ${bell.name} up`} onClick={() => void reorder(bell, -1)} className="rounded-lg p-2 text-[#d0c5af]/60 hover:text-[#f2ca50]">↑</button>
                    <button aria-label={`Move ${bell.name} down`} onClick={() => void reorder(bell, 1)} className="rounded-lg p-2 text-[#d0c5af]/60 hover:text-[#f2ca50]">↓</button>
                    <button onClick={() => void togglePublished(bell)} className="rounded-lg p-2 text-[#d0c5af]/60 hover:text-[#f2ca50]">{bell.status === 'published' ? 'Unpublish' : 'Publish'}</button>
                    <button onClick={() => edit(bell)} className="rounded-lg p-2 text-[#d0c5af]/60 hover:text-[#f2ca50]">Edit</button>
                    <button onClick={() => void remove(bell)} className="rounded-lg p-2 text-rose-300/70 hover:text-rose-200">Delete</button>
                  </div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      }

      {editorOpen && (
        <div className="fixed inset-0 z-[150] flex items-center justify-center p-4">
          <button aria-label="Close bell editor" className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => !saving && setEditorOpen(false)} />
          <form onSubmit={event => void save(event)} className="relative max-h-[92vh] w-full max-w-xl space-y-4 overflow-y-auto rounded-3xl border border-[#f2ca50]/20 bg-[#19202e] p-6 shadow-2xl">
            <div className="flex items-center justify-between"><h2 className="font-serif-headline text-2xl text-[#f2ca50]">{editing ? 'Edit Bell Sound' : 'Add Bell Sound'}</h2><button type="button" disabled={saving} onClick={() => setEditorOpen(false)} className="text-[#d0c5af]">Close</button></div>
            <div><label className={label}>Bell Sound Name *</label><input required value={form.name} onChange={event => setField('name', event.target.value)} className={input} placeholder="e.g. Soft Temple Bell" /></div>
            <div><label className={label}>Short Description</label><textarea rows={2} value={form.description} onChange={event => setField('description', event.target.value)} className={input} /></div>
            <div><label className={label}>Audio File {editing ? '(optional; upload to replace)' : '*'}</label><input type="file" accept="audio/mpeg,audio/mp4,audio/wav,audio/ogg,audio/webm,audio/x-wav,.mp3,.m4a,.wav,.ogg,.webm" onChange={event => chooseAudio(event.target.files?.[0])} className="block w-full text-sm text-[#d0c5af]" />{(form.localAudioUrl || form.audio_url) && <audio controls preload="metadata" src={form.localAudioUrl || form.audio_url} className="mt-3 h-10 w-full" aria-label="Bell audio preview" />}</div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div><label className={label}>Display Order</label><input type="number" min={0} step={1} value={form.display_order} onChange={event => setField('display_order', Number(event.target.value))} className={input} /></div>
              <div><label className={label}>Duration (seconds)</label><input type="number" min={0} step={1} value={form.duration_seconds} onChange={event => setField('duration_seconds', event.target.value)} className={input} /></div>
              <div><label className={label}>Status</label><select value={form.status} onChange={event => setField('status', event.target.value as BellStatus)} className={input}><option value="draft">Draft</option><option value="published">Published</option><option value="archived">Archived</option></select></div>
              <label className="flex items-center gap-3 self-end rounded-xl border border-white/10 bg-[#0c1321] p-3 text-sm text-[#dce2f6]"><input type="checkbox" checked={form.is_default} onChange={event => setField('is_default', event.target.checked)} className="accent-[#f2ca50]" />Default bell</label>
            </div>
            {form.is_default && <p className="text-xs text-[#d0c5af]/60">Setting this as default publishes it and clears the previous default.</p>}
            {error && <p role="alert" className="rounded-lg bg-rose-500/10 p-3 text-sm text-rose-200">{error}</p>}
            {saving && <p className="text-sm text-[#f2ca50]">Saving and uploading media: {progress}%</p>}
            <div className="flex justify-end gap-3 border-t border-white/10 pt-4"><button type="button" disabled={saving} onClick={() => setEditorOpen(false)} className="rounded-xl border border-white/10 px-4 py-2 text-sm text-[#d0c5af]">Cancel</button><button disabled={saving} className="rounded-xl bg-[#f2ca50] px-5 py-2 text-sm font-bold text-[#3c2f00]">{saving ? 'Saving…' : 'Save Bell Sound'}</button></div>
          </form>
        </div>
      )}
    </div>
  );
};
