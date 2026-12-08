import React, { useEffect, useMemo, useState } from 'react';
import { Eye, Music2, Plus, Search, Upload, X } from 'lucide-react';
import { uploadChantMediaToR2 } from '../services/r2Client';
import { fetchChantCatalogue, saveChant, saveChantCategory } from '../services/chantAdminService';
import {
  CHANT_LANGUAGES,
  applyCurrentChantArtwork,
  emptyCategory,
  emptyChant,
  emptyTranslation,
  type Chant,
  type ChantCatalogue,
  type ChantCategory,
  type ChantLanguage,
  type ChantMedia,
  type ChantMediaType,
  type ChantStatus,
  type ChantTranslation,
} from '../services/chantModel';

export type ChantManagementSection = 'overview' | 'categories' | 'slokas' | 'stotras' | 'mantras' | 'media';

const languageNames: Record<ChantLanguage, string> = {
  en: 'English', te: 'Telugu', hi: 'Hindi', kn: 'Kannada', ta: 'Tamil', ml: 'Malayalam',
};
const statusNames: Record<ChantStatus, string> = { draft: 'Draft', published: 'Published', archived: 'Archived' };
const inputClass = 'w-full rounded-xl border border-white/10 bg-[#0c1321] px-3 py-2.5 text-sm text-[#dce2f6] outline-none focus:border-[#f2ca50]/60';
const labelClass = 'mb-1.5 block text-xs font-semibold text-[#d0c5af]';
const panelClass = 'rounded-2xl border border-white/10 bg-[#19202e] p-5';

type MediaDraft = ChantMedia & { file?: File; progress?: number };

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Please retry.';
}

function formatBytes(bytes: number) {
  return bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(0)} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function audioDuration(file: File): Promise<number | null> {
  if (!file.type.startsWith('audio/')) return Promise.resolve(null);
  return new Promise(resolve => {
    const url = URL.createObjectURL(file);
    const audio = new Audio();
    audio.preload = 'metadata';
    audio.onloadedmetadata = () => {
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(audio.duration) ? Math.round(audio.duration) : null);
    };
    audio.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
    audio.src = url;
  });
}

function StatusBadge({ status }: { status: ChantStatus }) {
  const colors = {
    draft: 'border-amber-400/30 bg-amber-400/10 text-amber-200',
    published: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-200',
    archived: 'border-slate-400/30 bg-slate-400/10 text-slate-300',
  };
  return <span className={`inline-flex rounded-full border px-2.5 py-1 text-[11px] font-semibold ${colors[status]}`}>{statusNames[status]}</span>;
}

function ChantPreview({
  chant,
  category,
  translations,
  media,
  onClose,
}: {
  chant: Chant;
  category?: ChantCategory;
  translations: ChantTranslation[];
  media: ChantMedia[];
  onClose: () => void;
}) {
  const publishedMedia = media.filter(row => row.status !== 'archived');
  const visibleTranslations = translations.filter(row => row.display_title || row.meaning || row.explanation);
  return (
    <div className="fixed inset-0 z-[300] flex items-center justify-center bg-black/75 p-4" role="dialog" aria-modal="true" aria-label="Customer preview">
      <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-3xl border border-[#f2ca50]/30 bg-[#2a160c] shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
          <div><p className="text-xs uppercase tracking-[.2em] text-[#f2ca50]">Customer preview</p><p className="text-xs text-[#d0c5af]/70">Preview only · nothing is published</p></div>
          <button type="button" onClick={onClose} aria-label="Close preview" className="rounded-lg p-2 text-[#d0c5af] hover:bg-white/10"><X size={18} /></button>
        </div>
        {chant.cover_image_url && <img src={chant.cover_image_url} alt="" className="h-52 w-full object-cover" />}
        <div className="space-y-5 p-6">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-[#f2ca50]">{category?.name || 'Chanting'} · {chant.mantra_type.replace('_', ' ')}</p>
            <h2 className="mt-2 font-serif-headline text-3xl font-bold text-[#f6e8bd]">{chant.title || 'Untitled Chant'}</h2>
            <p className="mt-2 text-sm text-[#d0c5af]">{chant.short_description || 'Description preview'}</p>
          </div>
          <section className="rounded-2xl border border-[#f2ca50]/15 bg-[#44230f] p-5">
            <h3 className="mb-3 text-xs font-bold uppercase tracking-widest text-[#f2ca50]">Original lyrics</h3>
            <p className="whitespace-pre-wrap font-serif text-lg leading-8 text-[#f6e8bd]">{chant.original_text || 'Original text preview'}</p>
            {chant.transliteration && <p className="mt-4 whitespace-pre-wrap text-sm italic text-[#d0c5af]">{chant.transliteration}</p>}
            {chant.pronunciation_guide && <p className="mt-3 whitespace-pre-wrap text-sm text-[#d0c5af]/80">Pronunciation: {chant.pronunciation_guide}</p>}
          </section>
          {visibleTranslations.map(translation => (
            <section key={translation.id} className="rounded-2xl border border-[#f2ca50]/15 bg-[#44230f] p-5">
              <h3 className="mb-2 text-xs font-bold uppercase tracking-widest text-[#f2ca50]">{languageNames[translation.language_code]} meaning</h3>
              {translation.meaning && <p className="whitespace-pre-wrap text-sm leading-6 text-[#f6e8bd]">{translation.meaning}</p>}
              {translation.explanation && <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-[#d0c5af]">{translation.explanation}</p>}
              {translation.life_context && <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-[#d0c5af]/80">{translation.life_context}</p>}
            </section>
          ))}
          {(chant.source_title || chant.source_reference) && (
            <p className="text-xs text-[#d0c5af]/75">Reference: {chant.source_title}{chant.source_reference ? ` · ${chant.source_reference}` : ''}</p>
          )}
          {publishedMedia.length > 0 && (
            <section>
              <h3 className="mb-3 text-xs font-bold uppercase tracking-widest text-[#f2ca50]">Available audio and media</h3>
              <div className="space-y-3">
                {publishedMedia.map(row => (
                  <div key={row.id} className="rounded-xl border border-[#f2ca50]/15 bg-[#44230f] p-3">
                    <p className="mb-2 text-sm font-medium">{row.title || row.media_type} {row.language_code ? `· ${languageNames[row.language_code]}` : ''}</p>
                    {row.media_type !== 'artwork' && <audio controls preload="none" className="w-full" src={row.public_url}>Audio preview is not supported in this browser.</audio>}
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

function ChantEditor({
  initial,
  initialType,
  catalogue,
  onClose,
  onSaved,
}: {
  initial: Chant | null;
  initialType: Chant['mantra_type'];
  catalogue: ChantCatalogue;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [chant, setChant] = useState<Chant>(() => initial ? { ...initial } : { ...emptyChant(), mantra_type: initialType });
  const [translations, setTranslations] = useState<ChantTranslation[]>(() =>
    CHANT_LANGUAGES.map(language =>
      catalogue.translations.find(row => row.chant_id === chant.id && row.language_code === language) ??
      emptyTranslation(chant.id, language),
    ),
  );
  const [media, setMedia] = useState<MediaDraft[]>(() =>
    catalogue.media.filter(row => row.chant_id === initial?.id).map(row => ({ ...row })),
  );
  const [removedMediaIds, setRemovedMediaIds] = useState<string[]>([]);
  const [recordExists, setRecordExists] = useState(Boolean(initial));
  const [activeLanguage, setActiveLanguage] = useState<ChantLanguage>('en');
  const [newMediaType, setNewMediaType] = useState<ChantMediaType>('audio');
  const [newMediaLanguage, setNewMediaLanguage] = useState<ChantLanguage>('en');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [previewOpen, setPreviewOpen] = useState(false);
  const canEdit = catalogue.role !== 'viewer';

  const patchChant = (updates: Partial<Chant>) => setChant(current => ({ ...current, ...updates }));
  const patchTranslation = (language: ChantLanguage, updates: Partial<ChantTranslation>) =>
    setTranslations(current => current.map(row => row.language_code === language ? { ...row, ...updates } : row));

  const addMediaFile = async (file?: File) => {
    if (!file) return;
    const id = crypto.randomUUID();
    const duration = await audioDuration(file);
    const row: MediaDraft = {
      id,
      chant_id: chant.id,
      media_type: newMediaType,
      language_code: newMediaType === 'artwork' ? null : newMediaLanguage,
      title: file.name,
      storage_provider: 'cloudflare_r2',
      storage_key: '',
      public_url: '',
      duration_seconds: duration,
      mime_type: file.type,
      file_size_bytes: file.size,
      is_default: !media.some(existing => existing.media_type === newMediaType && existing.language_code === (newMediaType === 'artwork' ? null : newMediaLanguage) && existing.is_default),
      status: 'draft',
      display_order: media.length,
      file,
      progress: 0,
    };
    setMedia(current => [...current, row]);
  };

  const persistedMedia = (rows: MediaDraft[]) => rows
    .filter(row => !row.file && row.storage_key && !removedMediaIds.includes(row.id))
    .map(({ file: _file, progress: _progress, ...row }) => row);

  const removeMedia = (row: MediaDraft) => {
    setMedia(current => current.filter(existing => existing.id !== row.id));
    if (!row.file) setRemovedMediaIds(current => [...current, row.id]);
  };

  const setMediaDefault = (selected: MediaDraft) => {
    setMedia(current => current.map(row => ({
      ...row,
      is_default: row.media_type === selected.media_type && row.language_code === selected.language_code
        ? row.id === selected.id
        : row.is_default,
    })));
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canEdit) return;
    setError('');
    setSaving(true);
    try {
      const pendingRows = media.filter(row => row.file && !removedMediaIds.includes(row.id));
      if (pendingRows.length) {
        if (!recordExists) {
          await saveChant({ ...chant, status: 'draft' }, [], [], [], []);
          setRecordExists(true);
        } else await saveChant(chant, translations, persistedMedia(media), [], []);
        let currentRows = [...media];
        for (const pending of pendingRows) {
          if (!pending.file) continue;
          const result = await uploadChantMediaToR2(
            pending.file,
            chant.id,
            pending.media_type,
            progress => {
              currentRows = currentRows.map(row => row.id === pending.id ? { ...row, progress } : row);
              setMedia(currentRows);
            },
          );
          const uploaded: MediaDraft = {
            ...pending,
            storage_key: result.key,
            public_url: result.url,
            mime_type: result.mimeType,
            progress: 100,
            file: undefined,
          };
          currentRows = currentRows.map(row => row.id === pending.id ? uploaded : row);
          setMedia(currentRows);
          if (uploaded.media_type === 'artwork' && uploaded.is_default) {
            patchChant({ cover_image_url: uploaded.public_url, cover_image_r2_key: uploaded.storage_key });
          }
        }
        const finalMedia = persistedMedia(currentRows);
        const finalChant = applyCurrentChantArtwork(chant, currentRows);
        await saveChant(finalChant, translations, finalMedia, [], removedMediaIds);
      } else {
        await saveChant(applyCurrentChantArtwork(chant, media), translations, persistedMedia(media), [], removedMediaIds);
      }
      await onSaved();
      onClose();
    } catch (caught) {
      const text = messageOf(caught);
      setError(text);
    } finally {
      setSaving(false);
    }
  };

  const languageTranslation = translations.find(row => row.language_code === activeLanguage)!;
  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/75 p-3 md:p-6" role="dialog" aria-modal="true" aria-label={initial ? 'Edit chant' : 'Add chant'}>
      <form onSubmit={save} className="flex max-h-[94vh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl border border-[#f2ca50]/20 bg-[#111927] shadow-2xl">
        <header className="flex items-center justify-between border-b border-white/10 px-5 py-4 md:px-7">
          <div>
            <p className="text-xs uppercase tracking-[.2em] text-[#f2ca50]">Chanting Management</p>
            <h2 className="mt-1 text-xl font-bold">{initial ? 'Edit Chant' : initialType === 'stotram' ? 'Add Stotra' : 'Add Mantra'}</h2>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={() => setPreviewOpen(true)} className="flex items-center gap-2 rounded-xl border border-white/10 px-3 py-2 text-sm hover:bg-white/5"><Eye size={16} /> Preview</button>
            <button type="button" disabled={saving} onClick={onClose} aria-label="Close editor" className="rounded-xl p-2 text-[#d0c5af] hover:bg-white/10 disabled:opacity-40"><X size={18} /></button>
          </div>
        </header>
        <div className="flex-1 space-y-5 overflow-y-auto p-4 md:p-7">
          {!canEdit && <p className="rounded-xl border border-amber-400/20 bg-amber-400/10 p-3 text-sm text-amber-100">Viewer access is read-only.</p>}
          {error && <p role="alert" className="rounded-xl border border-rose-400/30 bg-rose-400/10 p-3 text-sm text-rose-200">{error}</p>}
          <section className={panelClass}>
            <h3 className="mb-4 text-sm font-bold uppercase tracking-widest text-[#f2ca50]">Basic information</h3>
            <div className="grid gap-4 md:grid-cols-2">
              <label><span className={labelClass}>Title *</span><input required disabled={!canEdit} className={inputClass} value={chant.title} onChange={event => patchChant({ title: event.target.value })} /></label>
              <label><span className={labelClass}>Stable slug *</span><input required disabled={!canEdit} pattern="[a-z0-9]+(?:-[a-z0-9]+)*" className={inputClass} value={chant.slug} onChange={event => patchChant({ slug: event.target.value })} /></label>
              <label><span className={labelClass}>Category</span><select disabled={!canEdit} className={inputClass} value={chant.category_id ?? ''} onChange={event => patchChant({ category_id: event.target.value || null })}><option value="">Select category</option>{catalogue.categories.map(category => <option key={category.id} value={category.id}>{category.name} ({statusNames[category.status]})</option>)}</select></label>
              <label><span className={labelClass}>Content type *</span><select disabled={!canEdit} className={inputClass} value={chant.mantra_type} onChange={event => patchChant({ mantra_type: event.target.value as Chant['mantra_type'] })}><option value="mantra">Mantra</option><option value="nama_japa">Nama Japa</option><option value="stotram">Stotra</option></select></label>
              <label className="md:col-span-2"><span className={labelClass}>Short description</span><textarea disabled={!canEdit} rows={2} className={inputClass} value={chant.short_description} onChange={event => patchChant({ short_description: event.target.value })} /></label>
              <label><span className={labelClass}>Display order</span><input disabled={!canEdit} type="number" min={0} step={1} className={inputClass} value={chant.sort_order} onChange={event => patchChant({ sort_order: Number(event.target.value) })} /></label>
              <label><span className={labelClass}>Publication status</span><select disabled={!canEdit} className={inputClass} value={chant.status} onChange={event => patchChant({ status: event.target.value as ChantStatus })}>{Object.entries(statusNames).map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select></label>
              <label><span className={labelClass}>Cover artwork URL</span><input disabled={!canEdit} type="url" className={inputClass} value={chant.cover_image_url ?? ''} onChange={event => patchChant({ cover_image_url: event.target.value || null, cover_image_r2_key: null })} /></label>
              <label><span className={labelClass}>Default repetition target</span><input disabled={!canEdit} type="number" min={1} max={1000000} className={inputClass} value={chant.default_repetition_target} onChange={event => patchChant({ default_repetition_target: Number(event.target.value) })} /></label>
              <label><span className={labelClass}>Available repetition targets (comma-separated)</span><input disabled={!canEdit} className={inputClass} value={chant.available_targets.join(', ')} onChange={event => patchChant({ available_targets: event.target.value.split(',').map(value => Number(value.trim())).filter(Number.isFinite) })} /></label>
              <div className="flex flex-wrap gap-5 pt-2 md:col-span-2">
                <label className="flex items-center gap-2 text-sm"><input disabled={!canEdit} type="checkbox" checked={chant.featured} onChange={event => patchChant({ featured: event.target.checked })} /> Featured</label>
                <label className="flex items-center gap-2 text-sm"><input disabled={!canEdit} type="checkbox" checked={chant.is_beginner_friendly} onChange={event => patchChant({ is_beginner_friendly: event.target.checked })} /> Beginner friendly</label>
              </div>
            </div>
          </section>

          <section className={panelClass}>
            <h3 className="mb-4 text-sm font-bold uppercase tracking-widest text-[#f2ca50]">Original content</h3>
            {chant.mantra_type === 'stotram' && <p className="mb-4 rounded-xl border border-blue-300/20 bg-blue-300/5 p-3 text-xs leading-5 text-blue-100">This Chant record stores one original-text payload. For a multi-verse Stotra that needs verse IDs, translations, or audio per verse, use Chanting Management → Slokas and the existing Scripture → Chapter → Sloka workflow.</p>}
            <div className="space-y-4">
              <label><span className={labelClass}>Original text *</span><textarea disabled={!canEdit} rows={5} className={`${inputClass} resize-y font-serif`} value={chant.original_text} onChange={event => patchChant({ original_text: event.target.value })} /></label>
              <label><span className={labelClass}>Transliteration</span><textarea disabled={!canEdit} rows={3} className={`${inputClass} resize-y`} value={chant.transliteration} onChange={event => patchChant({ transliteration: event.target.value })} /></label>
              <label><span className={labelClass}>Pronunciation guide</span><textarea disabled={!canEdit} rows={2} className={`${inputClass} resize-y`} value={chant.pronunciation_guide} onChange={event => patchChant({ pronunciation_guide: event.target.value })} /></label>
            </div>
          </section>

          <section className={panelClass}>
            <h3 className="mb-4 text-sm font-bold uppercase tracking-widest text-[#f2ca50]">Translations</h3>
            <div className="mb-4 flex flex-wrap gap-2" role="tablist" aria-label="Translation language">
              {CHANT_LANGUAGES.map(language => <button key={language} type="button" role="tab" aria-selected={activeLanguage === language} onClick={() => setActiveLanguage(language)} className={`rounded-lg px-3 py-2 text-xs font-semibold ${activeLanguage === language ? 'bg-[#f2ca50] text-[#3c2f00]' : 'border border-white/10 text-[#d0c5af] hover:bg-white/5'}`}>{languageNames[language]}</button>)}
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <label><span className={labelClass}>Display title</span><input disabled={!canEdit} className={inputClass} value={languageTranslation.display_title} onChange={event => patchTranslation(activeLanguage, { display_title: event.target.value })} /></label>
              <label><span className={labelClass}>Publication status</span><select disabled={!canEdit} className={inputClass} value={languageTranslation.status} onChange={event => patchTranslation(activeLanguage, { status: event.target.value as ChantStatus })}>{Object.entries(statusNames).map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select></label>
              <label><span className={labelClass}>Transliteration</span><textarea disabled={!canEdit} rows={2} className={inputClass} value={languageTranslation.transliteration} onChange={event => patchTranslation(activeLanguage, { transliteration: event.target.value })} /></label>
              <label><span className={labelClass}>Pronunciation guide</span><textarea disabled={!canEdit} rows={2} className={inputClass} value={languageTranslation.pronunciation_guide} onChange={event => patchTranslation(activeLanguage, { pronunciation_guide: event.target.value })} /></label>
              <label className="md:col-span-2"><span className={labelClass}>Meaning *</span><textarea disabled={!canEdit} rows={3} className={inputClass} value={languageTranslation.meaning} onChange={event => patchTranslation(activeLanguage, { meaning: event.target.value })} /></label>
              <label className="md:col-span-2"><span className={labelClass}>Detailed explanation</span><textarea disabled={!canEdit} rows={3} className={inputClass} value={languageTranslation.explanation} onChange={event => patchTranslation(activeLanguage, { explanation: event.target.value })} /></label>
              <label className="md:col-span-2"><span className={labelClass}>Life context</span><textarea disabled={!canEdit} rows={2} className={inputClass} value={languageTranslation.life_context} onChange={event => patchTranslation(activeLanguage, { life_context: event.target.value })} /></label>
            </div>
          </section>

          <section className={panelClass}>
            <h3 className="mb-4 text-sm font-bold uppercase tracking-widest text-[#f2ca50]">Source and rights</h3>
            <div className="grid gap-4 md:grid-cols-2">
              <label><span className={labelClass}>Source title *</span><input disabled={!canEdit} className={inputClass} value={chant.source_title} onChange={event => patchChant({ source_title: event.target.value })} /></label>
              <label><span className={labelClass}>Source reference</span><input disabled={!canEdit} className={inputClass} value={chant.source_reference} onChange={event => patchChant({ source_reference: event.target.value })} /></label>
              <label><span className={labelClass}>Copyright status *</span><input disabled={!canEdit} className={inputClass} value={chant.copyright_status} onChange={event => patchChant({ copyright_status: event.target.value })} /></label>
              <label><span className={labelClass}>Rights notes</span><textarea disabled={!canEdit} rows={2} className={inputClass} value={chant.rights_notes} onChange={event => patchChant({ rights_notes: event.target.value })} /></label>
            </div>
          </section>

          <section className={panelClass}>
            <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
              <div><h3 className="text-sm font-bold uppercase tracking-widest text-[#f2ca50]">Media</h3><p className="mt-1 text-xs text-[#d0c5af]/70">Uploads use the authenticated R2 service. Removing a reference never deletes its stored object.</p></div>
              <div className="flex flex-wrap gap-2">
                <select disabled={!canEdit} aria-label="New media type" className={`${inputClass} w-auto`} value={newMediaType} onChange={event => setNewMediaType(event.target.value as ChantMediaType)}>
                  <option value="audio">Chanting audio</option><option value="pronunciation">Pronunciation audio</option><option value="ambience">Ambience</option><option value="artwork">Artwork</option>
                </select>
                {newMediaType !== 'artwork' && <select disabled={!canEdit} aria-label="New media language" className={`${inputClass} w-auto`} value={newMediaLanguage} onChange={event => setNewMediaLanguage(event.target.value as ChantLanguage)}>{CHANT_LANGUAGES.map(language => <option key={language} value={language}>{languageNames[language]}</option>)}</select>}
                <label className={`inline-flex cursor-pointer items-center gap-2 rounded-xl bg-[#f2ca50] px-3 py-2 text-sm font-semibold text-[#3c2f00] ${!canEdit ? 'pointer-events-none opacity-50' : ''}`}>
                  <Upload size={15} /> Add media
                  <input className="sr-only" type="file" accept={newMediaType === 'artwork' ? 'image/jpeg,image/png,image/webp' : 'audio/mpeg,audio/mp4,audio/wav,audio/ogg,audio/webm'} disabled={!canEdit} onChange={event => { void addMediaFile(event.target.files?.[0]); event.currentTarget.value = ''; }} />
                </label>
              </div>
            </div>
            {media.length === 0 ? <p className="rounded-xl border border-dashed border-white/15 p-5 text-center text-sm text-[#d0c5af]/60">No media assets added.</p> : (
              <div className="space-y-3">
                {media.map(row => (
                  <div key={row.id} className="rounded-xl border border-white/10 bg-[#0c1321] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3"><Music2 size={18} className="text-[#f2ca50]" /><div><p className="text-sm font-semibold">{row.title || row.media_type}</p><p className="text-xs text-[#d0c5af]/70">{row.media_type} · {row.language_code ? languageNames[row.language_code] : 'Artwork'} · {formatBytes(row.file_size_bytes)}</p></div></div>
                      <div className="flex items-center gap-3">
                        <label className="flex items-center gap-2 text-xs"><input disabled={!canEdit} type="checkbox" checked={row.is_default} onChange={() => setMediaDefault(row)} /> Default</label>
                        <button type="button" disabled={!canEdit} onClick={() => removeMedia(row)} className="rounded-lg p-2 text-rose-300 hover:bg-rose-400/10 disabled:opacity-40" aria-label={`Remove ${row.title || 'media'}`}><X size={16} /></button>
                      </div>
                    </div>
                    <div className="mt-3 grid gap-3 md:grid-cols-3">
                      <label><span className={labelClass}>Title</span><input disabled={!canEdit} className={inputClass} value={row.title} onChange={event => setMedia(current => current.map(entry => entry.id === row.id ? { ...entry, title: event.target.value } : entry))} /></label>
                      <label><span className={labelClass}>Status</span><select disabled={!canEdit} className={inputClass} value={row.status} onChange={event => setMedia(current => current.map(entry => entry.id === row.id ? { ...entry, status: event.target.value as ChantStatus } : entry))}>{Object.entries(statusNames).map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select></label>
                      <label><span className={labelClass}>Display order</span><input disabled={!canEdit} type="number" min={0} className={inputClass} value={row.display_order} onChange={event => setMedia(current => current.map(entry => entry.id === row.id ? { ...entry, display_order: Number(event.target.value) } : entry))} /></label>
                    </div>
                    {row.progress !== undefined && row.progress < 100 && <div className="mt-3 h-1.5 overflow-hidden rounded bg-white/10"><div className="h-full bg-[#f2ca50]" style={{ width: `${row.progress}%` }} /></div>}
                    {!row.file && row.media_type !== 'artwork' && row.public_url && <audio controls preload="none" className="mt-3 w-full" src={row.public_url}>Audio preview is not supported in this browser.</audio>}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 px-5 py-4 md:px-7">
          <p className="text-xs text-[#d0c5af]/70">Draft changes are saved in the Chant catalogue. Publication is validated server-side.</p>
          <div className="flex gap-2">
            <button type="button" disabled={saving} onClick={onClose} className="rounded-xl border border-white/10 px-4 py-2.5 text-sm hover:bg-white/5 disabled:opacity-40">Cancel</button>
            {canEdit && <button type="submit" disabled={saving} className="rounded-xl bg-[#f2ca50] px-5 py-2.5 text-sm font-bold text-[#3c2f00] disabled:opacity-60">{saving ? 'Saving…' : `Save ${statusNames[chant.status]}`}</button>}
          </div>
        </footer>
      </form>
      {previewOpen && <ChantPreview chant={chant} category={catalogue.categories.find(row => row.id === chant.category_id)} translations={translations} media={media.filter(row => !row.file && !removedMediaIds.includes(row.id))} onClose={() => setPreviewOpen(false)} />}
    </div>
  );
}

function CategoryEditor({
  initial,
  onClose,
  onSave,
}: {
  initial: ChantCategory | null;
  onClose: () => void;
  onSave: (item: ChantCategory) => Promise<void>;
}) {
  const [item, setItem] = useState<ChantCategory>(() => initial ? { ...initial } : emptyCategory());
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const patch = (updates: Partial<ChantCategory>) => setItem(current => ({ ...current, ...updates }));
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    setSaving(true);
    try { await onSave(item); onClose(); }
    catch (caught) { setError(messageOf(caught)); }
    finally { setSaving(false); }
  };
  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/75 p-4" role="dialog" aria-modal="true" aria-label="Edit chanting category">
      <form onSubmit={submit} className="w-full max-w-xl rounded-3xl border border-[#f2ca50]/20 bg-[#111927] p-6 shadow-2xl">
        <div className="mb-5 flex items-center justify-between"><h2 className="text-xl font-bold">{initial ? 'Edit Category' : 'Add Category'}</h2><button type="button" aria-label="Close category editor" onClick={onClose}><X size={18} /></button></div>
        {error && <p role="alert" className="mb-4 rounded-lg bg-rose-400/10 p-3 text-sm text-rose-200">{error}</p>}
        <div className="space-y-4">
          <label><span className={labelClass}>Category name *</span><input required className={inputClass} value={item.name} onChange={event => patch({ name: event.target.value })} /></label>
          <label><span className={labelClass}>Stable slug * <span className="font-normal text-[#d0c5af]/50">(lowercase letters, numbers, hyphens)</span></span><input required pattern="[a-z0-9]+(?:-[a-z0-9]+)*" className={inputClass} value={item.slug} onChange={event => patch({ slug: event.target.value })} /></label>
          <label><span className={labelClass}>Description</span><textarea rows={3} className={inputClass} value={item.description} onChange={event => patch({ description: event.target.value })} /></label>
          <label><span className={labelClass}>Icon image URL</span><input type="url" className={inputClass} value={item.icon_url ?? ''} onChange={event => patch({ icon_url: event.target.value || null })} /></label>
          <label><span className={labelClass}>Cover image URL</span><input type="url" className={inputClass} value={item.cover_image_url ?? ''} onChange={event => patch({ cover_image_url: event.target.value || null })} /></label>
          <div className="grid gap-4 sm:grid-cols-2">
            <label><span className={labelClass}>Display order</span><input type="number" min={0} className={inputClass} value={item.sort_order} onChange={event => patch({ sort_order: Number(event.target.value) })} /></label>
            <label><span className={labelClass}>Status</span><select className={inputClass} value={item.status} onChange={event => patch({ status: event.target.value as ChantStatus })}>{Object.entries(statusNames).map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select></label>
          </div>
          {item.cover_image_url && <img src={item.cover_image_url} alt={`${item.name || 'Category'} cover preview`} className="h-36 w-full rounded-xl object-cover" />}
            <div className="rounded-xl border border-white/10 bg-[#0c1321] p-4">
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-widest text-[#f2ca50]">Preview</p>
              <div className="flex items-center gap-3">
                {item.icon_url ? <img src={item.icon_url} alt="" className="h-10 w-10 rounded-lg object-cover" /> : <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#f2ca50]/10 text-[#f2ca50]">ॐ</span>}
                <div><p className="font-semibold">{item.name || 'Category name'}</p><p className="text-xs text-[#d0c5af]/70">{item.slug || 'category-slug'}</p></div>
              </div>
              {item.description && <p className="mt-3 text-sm text-[#d0c5af]">{item.description}</p>}
            </div>
        </div>
        <div className="mt-6 flex justify-end gap-2"><button type="button" onClick={onClose} className="rounded-xl border border-white/10 px-4 py-2">Cancel</button><button disabled={saving} className="rounded-xl bg-[#f2ca50] px-4 py-2 font-semibold text-[#3c2f00] disabled:opacity-60">{saving ? 'Saving…' : 'Save category'}</button></div>
      </form>
    </div>
  );
}

export const ChantManagementView: React.FC<{ section: ChantManagementSection }> = ({ section }) => {
  const [catalogue, setCatalogue] = useState<ChantCatalogue | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [languageFilter, setLanguageFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [editor, setEditor] = useState<Chant | null | undefined>(undefined);
  const [categoryEditor, setCategoryEditor] = useState<ChantCategory | null | undefined>(undefined);
  const [preview, setPreview] = useState<Chant | null>(null);
  const [categorySearch, setCategorySearch] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    try { setCatalogue(await fetchChantCatalogue()); }
    catch (caught) { setError(messageOf(caught)); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);

  const canEdit = catalogue?.role !== 'viewer';
  const chants = catalogue?.chants ?? [];
  const filteredChants = useMemo(() => {
    let rows = [...chants];
    if (section === 'mantras') rows = rows.filter(row => row.mantra_type === 'mantra' || row.mantra_type === 'nama_japa');
    if (section === 'stotras') rows = rows.filter(row => row.mantra_type === 'stotram');
    if (categoryFilter) rows = rows.filter(row => row.category_id === categoryFilter);
    if (typeFilter) rows = rows.filter(row => row.mantra_type === typeFilter);
    if (statusFilter) rows = rows.filter(row => row.status === statusFilter);
    if (languageFilter) {
      const translated = new Set((catalogue?.translations ?? []).filter(row => row.language_code === languageFilter).map(row => row.chant_id));
      rows = rows.filter(row => translated.has(row.id));
    }
    const needle = search.trim().toLowerCase();
    if (needle) rows = rows.filter(row => `${row.title} ${row.slug} ${row.short_description}`.toLowerCase().includes(needle));
    return rows.sort((a, b) => a.sort_order - b.sort_order || a.title.localeCompare(b.title));
  }, [chants, catalogue?.translations, section, categoryFilter, typeFilter, statusFilter, languageFilter, search]);

  const filteredMedia = useMemo(() => {
    const rows = [...(catalogue?.media ?? [])].filter(row => {
      const chant = chants.find(record => record.id === row.chant_id);
      return (!categoryFilter || chant?.category_id === categoryFilter) &&
        (!typeFilter || chant?.mantra_type === typeFilter) &&
        (!statusFilter || row.status === statusFilter) &&
        (!languageFilter || row.language_code === languageFilter) &&
        (!search || `${row.title} ${chant?.title ?? ''} ${row.media_type}`.toLowerCase().includes(search.trim().toLowerCase()));
    });
    return rows.sort((a, b) => a.display_order - b.display_order || a.title.localeCompare(b.title));
  }, [catalogue?.media, chants, categoryFilter, typeFilter, statusFilter, languageFilter, search]);
  const categoryRows = useMemo(() => (catalogue?.categories ?? [])
    .filter(row => `${row.name} ${row.slug} ${row.description}`.toLowerCase().includes(categorySearch.trim().toLowerCase()))
    .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name)), [catalogue?.categories, categorySearch]);

  const persistCategory = async (item: ChantCategory) => {
    if (!catalogue) return;
    await saveChantCategory(item.id, item);
    await load();
  };

  const swapCategoryOrder = async (first: ChantCategory, second: ChantCategory) => {
    const ordered = [...(catalogue?.categories ?? [])].sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
    const firstIndex = ordered.findIndex(row => row.id === first.id);
    const secondIndex = ordered.findIndex(row => row.id === second.id);
    if (firstIndex < 0 || secondIndex < 0) throw new Error('Refresh categories before reordering.');
    [ordered[firstIndex], ordered[secondIndex]] = [ordered[secondIndex], ordered[firstIndex]];
    for (const [index, category] of ordered.entries()) {
      const sortOrder = (index + 1) * 10;
      if (category.sort_order !== sortOrder) await saveChantCategory(category.id, { ...category, sort_order: sortOrder });
    }
    await load();
  };

  const changeCategoryStatus = async (category: ChantCategory, status: ChantStatus) => {
    if (status === 'archived' && !window.confirm(`Archive "${category.name}"? Existing Chant records will remain unchanged.`)) return;
    await persistCategory({ ...category, status });
  };

  if (section === 'slokas') return null;
  const title = section === 'categories' ? 'Chanting Categories'
    : section === 'stotras' ? 'Stotra Management'
      : section === 'mantras' ? 'Mantra Management'
        : section === 'media' ? 'Media Management' : 'Chanting Overview';

  return (
    <div className="space-y-6 p-4 pb-28 md:p-10">
      <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div><p className="text-xs font-semibold uppercase tracking-[.25em] text-[#f2ca50]">Harived · Chanting</p><h1 className="mt-2 font-serif-headline text-3xl font-bold text-[#dce2f6] md:text-4xl">{title}</h1><p className="mt-2 text-sm text-[#d0c5af]/75">Manage catalogue content, translations, rights and media independently from Japa practice configuration.</p></div>
        {canEdit && section === 'categories' && <button type="button" onClick={() => setCategoryEditor(null)} className="inline-flex items-center gap-2 self-start rounded-xl bg-[#f2ca50] px-4 py-2.5 font-semibold text-[#3c2f00]"><Plus size={16} /> Add category</button>}
        {canEdit && ['overview', 'mantras', 'stotras'].includes(section) && <button type="button" onClick={() => setEditor(null)} className="inline-flex items-center gap-2 self-start rounded-xl bg-[#f2ca50] px-4 py-2.5 font-semibold text-[#3c2f00]"><Plus size={16} /> Add {section === 'stotras' ? 'Stotra' : 'Mantra'}</button>}
      </header>

      {error && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-400/30 bg-rose-400/10 p-4 text-sm text-rose-200"><span>{error}</span><button type="button" onClick={() => void load()} className="rounded-lg border border-rose-300/30 px-3 py-1.5">Retry</button></div>}
      {loading && <div className={`${panelClass} text-center text-sm text-[#d0c5af]`} role="status">Loading Chant catalogue…</div>}
      {!loading && !error && !catalogue && <div className={panelClass}>Chant catalogue unavailable.</div>}

      {!loading && catalogue && section === 'categories' && (
        <section className="space-y-4">
          <div className="flex max-w-lg items-center gap-2 rounded-xl border border-white/10 bg-[#19202e] px-3"><Search size={16} className="text-[#d0c5af]/60" /><input className="w-full bg-transparent py-3 text-sm outline-none" placeholder="Search categories" value={categorySearch} onChange={event => setCategorySearch(event.target.value)} /></div>
          {categoryRows.length === 0
            ? <div className={`${panelClass} text-center text-sm text-[#d0c5af]/70`}>No categories match. Create a category to organize chanting content.</div>
            : <div className="grid gap-4 xl:grid-cols-2">{categoryRows.map((category, index, list) => (
              <article key={category.id} className={`${panelClass} flex flex-col gap-4 sm:flex-row`}>
                {category.cover_image_url ? <img src={category.cover_image_url} alt="" className="h-24 w-full rounded-xl object-cover sm:w-28" /> : <div className="flex h-24 w-full items-center justify-center rounded-xl bg-white/5 text-[#f2ca50] sm:w-28">ॐ</div>}
                <div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><h2 className="font-semibold">{category.name}</h2><StatusBadge status={category.status} /></div><p className="mt-1 text-xs text-[#d0c5af]/65">/{category.slug} · Order {category.sort_order}</p><p className="mt-2 line-clamp-2 text-sm text-[#d0c5af]">{category.description || 'No description'}</p>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <button type="button" onClick={() => setCategoryEditor(category)} disabled={!canEdit} className="rounded-lg border border-white/10 px-3 py-1.5 text-xs disabled:opacity-40">Edit / preview</button>
                    <button type="button" disabled={!canEdit || categorySearch.trim() !== '' || index === 0} onClick={() => { void swapCategoryOrder(category, list[index - 1]).catch(caught => setError(messageOf(caught))); }} className="rounded-lg border border-white/10 px-3 py-1.5 text-xs disabled:opacity-40" aria-label={`Move ${category.name} up`}>Move up</button>
                    <button type="button" disabled={!canEdit || categorySearch.trim() !== '' || index === list.length - 1} onClick={() => { void swapCategoryOrder(category, list[index + 1]).catch(caught => setError(messageOf(caught))); }} className="rounded-lg border border-white/10 px-3 py-1.5 text-xs disabled:opacity-40" aria-label={`Move ${category.name} down`}>Move down</button>
                    {category.status !== 'published' && <button type="button" disabled={!canEdit} onClick={() => { void changeCategoryStatus(category, 'published').catch(caught => setError(messageOf(caught))); }} className="rounded-lg bg-emerald-400/10 px-3 py-1.5 text-xs text-emerald-200 disabled:opacity-40">Publish</button>}
                    {category.status !== 'archived' && <button type="button" disabled={!canEdit} onClick={() => { void changeCategoryStatus(category, 'archived').catch(caught => setError(messageOf(caught))); }} className="rounded-lg bg-slate-400/10 px-3 py-1.5 text-xs text-slate-200 disabled:opacity-40">Archive</button>}
                  </div>
                </div>
              </article>
            ))}</div>}
        </section>
      )}

      {!loading && catalogue && section === 'overview' && (
        <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
          {[
            ['Total content', chants.length],
            ['Published', chants.filter(row => row.status === 'published').length],
            ['Draft', chants.filter(row => row.status === 'draft').length],
            ['Archived', chants.filter(row => row.status === 'archived').length],
            ['Categories', catalogue.categories.length],
            ['Audio assets', catalogue.media.filter(row => row.media_type !== 'artwork').length],
          ].map(([label, count]) => <article key={label} className={panelClass}><p className="text-xs uppercase tracking-wider text-[#d0c5af]/65">{label}</p><p className="mt-3 text-3xl font-bold text-[#f2ca50]">{count}</p></article>)}
        </section>
      )}

      {!loading && catalogue && section !== 'categories' && section !== 'slokas' && (
        <section className="space-y-4">
          <div className="grid gap-3 rounded-2xl border border-white/10 bg-[#19202e] p-4 sm:grid-cols-2 xl:grid-cols-5">
            <label className="relative sm:col-span-2 xl:col-span-1"><span className="sr-only">Search chanting</span><Search size={15} className="absolute left-3 top-3 text-[#d0c5af]/60" /><input className={`${inputClass} pl-9`} placeholder="Search title or slug" value={search} onChange={event => setSearch(event.target.value)} /></label>
            <select aria-label="Filter by category" className={inputClass} value={categoryFilter} onChange={event => setCategoryFilter(event.target.value)}><option value="">All categories</option>{catalogue.categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</select>
            <select aria-label="Filter by content type" className={inputClass} value={typeFilter} onChange={event => setTypeFilter(event.target.value)}><option value="">All content types</option><option value="mantra">Mantra</option><option value="nama_japa">Nama Japa</option><option value="stotram">Stotra</option></select>
            <select aria-label="Filter by language" className={inputClass} value={languageFilter} onChange={event => setLanguageFilter(event.target.value)}><option value="">All languages</option>{CHANT_LANGUAGES.map(language => <option key={language} value={language}>{languageNames[language]}</option>)}</select>
            <select aria-label="Filter by publication status" className={inputClass} value={statusFilter} onChange={event => setStatusFilter(event.target.value)}><option value="">All statuses</option>{Object.entries(statusNames).map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select>
          </div>
          {section === 'media' ? (
            filteredMedia.length === 0 ? <div className={`${panelClass} text-center text-sm text-[#d0c5af]/70`}>No media assets match the filters.</div> :
              <div className="space-y-3">{filteredMedia.map(row => {
                const chant = chants.find(record => record.id === row.chant_id);
                return <article key={row.id} className={`${panelClass} flex flex-col justify-between gap-4 lg:flex-row lg:items-center`}>
                  <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h2 className="font-semibold">{row.title || row.media_type}</h2><StatusBadge status={row.status} /></div><p className="mt-1 text-xs text-[#d0c5af]/65">{chant?.title ?? 'Unknown Chant'} · {row.media_type} · {row.language_code ? languageNames[row.language_code] : 'Artwork'} · {formatBytes(row.file_size_bytes)} · {row.duration_seconds ? `${row.duration_seconds}s` : 'Duration unavailable'}</p><p className="mt-1 truncate text-xs text-[#d0c5af]/50">{row.storage_key}</p></div>
                  <div className="flex flex-wrap items-center gap-3">{row.media_type !== 'artwork' && <audio controls preload="none" className="max-w-xs" src={row.public_url}>Audio preview is not supported.</audio>}{chant && <button type="button" disabled={!canEdit} onClick={() => setEditor(chant)} className="rounded-lg border border-white/10 px-3 py-2 text-xs disabled:opacity-40">Manage Chant media</button>}</div>
                </article>;
              })}</div>
          ) : filteredChants.length === 0 ? (
            <div className={`${panelClass} py-12 text-center`}><Music2 className="mx-auto mb-3 text-[#f2ca50]" size={28} /><p className="font-semibold">No chanting content found</p><p className="mt-1 text-sm text-[#d0c5af]/65">Adjust your filters or add a new item.</p></div>
          ) : (
            <div className="space-y-3">{filteredChants.map(chant => {
              const category = catalogue.categories.find(row => row.id === chant.category_id);
              const langs = catalogue.translations.filter(row => row.chant_id === chant.id).map(row => row.language_code);
              return <article key={chant.id} className={`${panelClass} flex flex-col justify-between gap-4 lg:flex-row lg:items-center`}>
                <div className="flex min-w-0 items-center gap-4">
                  {chant.cover_image_url ? <img src={chant.cover_image_url} alt="" className="h-16 w-16 shrink-0 rounded-xl object-cover" /> : <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl bg-white/5 text-[#f2ca50]">ॐ</div>}
                  <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h2 className="truncate font-semibold">{chant.title}</h2><StatusBadge status={chant.status} /></div><p className="mt-1 text-xs text-[#d0c5af]/65">{category?.name ?? 'Uncategorized'} · {chant.mantra_type.replace('_', ' ')} · Order {chant.sort_order}</p><p className="mt-1 truncate text-sm text-[#d0c5af]/80">{chant.short_description || chant.slug}</p><p className="mt-1 text-[11px] text-[#d0c5af]/55">Languages: {langs.length ? langs.map(language => languageNames[language]).join(', ') : 'None'} · {catalogue.media.filter(row => row.chant_id === chant.id && row.media_type !== 'artwork').length} audio assets</p></div>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  <button type="button" onClick={() => setPreview(chant)} className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-2 text-xs"><Eye size={14} /> Preview</button>
                  {canEdit && <button type="button" onClick={() => setEditor(chant)} className="rounded-lg bg-[#f2ca50] px-3 py-2 text-xs font-semibold text-[#3c2f00]">Edit</button>}
                </div>
              </article>;
            })}</div>
          )}
        </section>
      )}

      {editor !== undefined && catalogue && <ChantEditor initial={editor} initialType={section === 'stotras' ? 'stotram' : 'mantra'} catalogue={catalogue} onClose={() => setEditor(undefined)} onSaved={load} />}
      {categoryEditor !== undefined && catalogue && <CategoryEditor initial={categoryEditor} onClose={() => setCategoryEditor(undefined)} onSave={persistCategory} />}
      {preview && <ChantPreview chant={preview} category={catalogue?.categories.find(row => row.id === preview.category_id)} translations={catalogue?.translations.filter(row => row.chant_id === preview.id) ?? []} media={catalogue?.media.filter(row => row.chant_id === preview.id) ?? []} onClose={() => setPreview(null)} />}
    </div>
  );
};
