import React, { useState, useEffect, useRef, useCallback } from 'react';
import { uploadMeditationCover } from '../services/r2Client';
import {
  albumsService,
  tracksService,
  type MeditationAlbum,
  type MeditationTrack,
  type AlbumStatus,
} from '../services/meditationSimpleLibraryService';

// ── Shared style tokens ───────────────────────────────────────────────────────
const inp = 'w-full bg-[#0c1321] border border-white/10 rounded-xl py-2.5 px-3.5 text-xs text-[#dce2f6] placeholder-[#d0c5af]/30 focus:ring-1 focus:ring-[#f2ca50] outline-none transition-all';
const lbl = 'text-[10px] font-semibold text-[#f2ca50] block mb-1.5';

function slugify(v: string) {
  return v.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function statusBadge(s: AlbumStatus) {
  if (s === 'published') return 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20';
  return 'bg-white/5 text-[#d0c5af]/50 border-white/10';
}

function errorMessage(cause: unknown, fallback: string): string {
  return cause instanceof Error ? cause.message : fallback;
}

type FormState = {
  title: string; slug: string; category: string; description: string;
  status: AlbumStatus; display_order: number; is_featured: boolean;
  coverFile: File | null; coverPreview: string;
};

const emptyForm = (): FormState => ({
  title: '', slug: '', category: '', description: '',
  status: 'draft', display_order: 0, is_featured: false,
  coverFile: null, coverPreview: '',
});

// ── Component ─────────────────────────────────────────────────────────────────
export const MeditationAlbumsView: React.FC = () => {
  const [albums,       setAlbums]       = useState<MeditationAlbum[]>([]);
  const [trackCounts,  setTrackCounts]  = useState<Record<string, number>>({});
  const [loading,      setLoading]      = useState(true);
  const [toast,        setToast]        = useState<{ msg: string; type: 'success' | 'error' } | null>(null);
  const [modalOpen,    setModalOpen]    = useState(false);
  const [editAlbum,    setEditAlbum]    = useState<MeditationAlbum | null>(null);
  const [saving,       setSaving]       = useState(false);
  const [uploading,    setUploading]    = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [deleteTarget, setDeleteTarget] = useState<MeditationAlbum | null>(null);
  const [deleting,     setDeleting]     = useState(false);
  const [previewAlbum, setPreviewAlbum] = useState<MeditationAlbum | null>(null);
  const [previewTracks, setPreviewTracks] = useState<MeditationTrack[]>([]);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [slugEdited,   setSlugEdited]   = useState(false);
  const [form,         setForm]         = useState<FormState>(emptyForm());
  const coverRef = useRef<HTMLInputElement>(null);

  const showToast = useCallback((msg: string, type: 'success' | 'error' = 'success') => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 3500);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [albumRows, trackRows] = await Promise.all([albumsService.list(), tracksService.list()]);
      setAlbums(albumRows);
      setTrackCounts(trackRows.reduce<Record<string, number>>((counts, track) => {
        counts[track.album_id] = (counts[track.album_id] ?? 0) + 1;
        return counts;
      }, {}));
    }
    catch (cause) { showToast(errorMessage(cause, 'Albums could not be loaded.'), 'error'); }
    finally { setLoading(false); }
  }, [showToast]);

  useEffect(() => { void load(); }, [load]);

  // ── Form helpers ────────────────────────────────────────────────────────────
  const setField = <K extends keyof FormState>(k: K, v: FormState[K]) =>
    setForm(f => ({ ...f, [k]: v }));

  const openCreate = () => {
    setEditAlbum(null);
    setSlugEdited(false);
    setForm(emptyForm());
    setModalOpen(true);
  };

  const openEdit = (a: MeditationAlbum) => {
    setEditAlbum(a);
    setSlugEdited(true);
    setForm({
      title: a.title, slug: a.slug, category: a.category ?? '',
      description: a.description ?? '', status: a.status,
      display_order: a.display_order, is_featured: a.is_featured,
      coverFile: null, coverPreview: a.cover_image_url ?? '',
    });
    setModalOpen(true);
  };

  const handleCoverChange = (file: File) => {
    // Resolve MIME type: some browsers return '' for dragged WebP files.
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    const extFallback: Record<string, string> = { webp: 'image/webp', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' };
    const mimeType = file.type || extFallback[ext] || '';
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)) {
      showToast('Choose a JPEG, PNG, or WebP cover image.', 'error');
      return;
    }
    if (file.size <= 0 || file.size > 10 * 1024 * 1024) {
      showToast('Cover image must be between 1 byte and 10 MB.', 'error');
      return;
    }
    if (form.coverPreview.startsWith('blob:')) URL.revokeObjectURL(form.coverPreview);
    // Reconstruct with resolved MIME type so Content-Type is correct on upload.
    const uploadFile = mimeType !== file.type
      ? new File([file], file.name, { type: mimeType, lastModified: file.lastModified })
      : file;
    setField('coverFile', uploadFile);
    setField('coverPreview', URL.createObjectURL(uploadFile));
  };

  // ── Save ────────────────────────────────────────────────────────────────────
  const handleSave = async () => {
    if (!form.title.trim()) { showToast('Album name is required.', 'error'); return; }
    if (!form.slug.trim())  { showToast('Slug is required.', 'error'); return; }
    if (!form.category.trim()) { showToast('Category is required.', 'error'); return; }
    setSaving(true);

    try {
      let cover_image_url = editAlbum?.cover_image_url ?? null;
      let cover_image_key = editAlbum?.cover_image_key ?? '';
      const id = editAlbum?.id ?? crypto.randomUUID();

      if (form.coverFile) {
        setUploading(true);
        const uploaded = await uploadMeditationCover(
          form.coverFile, id, setUploadProgress,
        );
        cover_image_url = uploaded.url;
        cover_image_key = uploaded.key;
        setUploading(false);
      }

      const payload = {
        id,
        title:           form.title.trim(),
        slug:            form.slug.trim(),
        category:        form.category.trim(),
        description:     form.description.trim(),
        status:          form.status,
        display_order:   form.display_order,
        is_featured:     form.is_featured,
        cover_image_url,
        cover_image_key,
      };

      if (editAlbum) {
        const { id: _savedId, ...updatePayload } = payload;
        await albumsService.update(editAlbum.id, updatePayload);
        showToast('Album updated.');
      } else {
        await albumsService.create(payload);
        showToast('Album created.');
      }
      setModalOpen(false);
      void load();
    } catch (cause) {
      showToast(errorMessage(cause, 'Album could not be saved.'), 'error');
    } finally {
      setSaving(false);
      setUploading(false);
      setUploadProgress(0);
    }
  };

  const openPreview = async (album: MeditationAlbum) => {
    setPreviewAlbum(album);
    setPreviewLoading(true);
    try {
      const tracks = await tracksService.list();
      setPreviewTracks(tracks.filter(track => track.album_id === album.id && track.status === 'published'));
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Album preview could not be loaded.', 'error');
      setPreviewAlbum(null);
    } finally {
      setPreviewLoading(false);
    }
  };

  // ── Delete ──────────────────────────────────────────────────────────────────
  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await albumsService.delete(deleteTarget.id);
      showToast('Album deleted.');
      setDeleteTarget(null);
      void load();
    } catch (cause) {
      showToast(errorMessage(cause, 'Album could not be deleted.'), 'error');
    } finally {
      setDeleting(false);
    }
  };

  // ── Toggle publish ──────────────────────────────────────────────────────────
  const togglePublish = async (a: MeditationAlbum) => {
    const next: AlbumStatus = a.status === 'published' ? 'draft' : 'published';
    try {
      await albumsService.setStatus(a.id, next);
      setAlbums(prev => prev.map(x => x.id === a.id ? { ...x, status: next } : x));
    } catch (cause) { showToast(errorMessage(cause, 'Album status could not be changed.'), 'error'); }
  };

  // ── Reorder (drag) ──────────────────────────────────────────────────────────
  const dragId = useRef<string | null>(null);

  const handleDrop = async (targetId: string) => {
    if (!dragId.current || dragId.current === targetId) return;
    const reordered = [...albums];
    const from = reordered.findIndex(a => a.id === dragId.current);
    const to   = reordered.findIndex(a => a.id === targetId);
    reordered.splice(to, 0, reordered.splice(from, 1)[0]);
    const updated = reordered.map((a, i) => ({ ...a, display_order: i }));
    setAlbums(updated);
    dragId.current = null;
    try {
      await Promise.all(updated.map(a => albumsService.update(a.id, { display_order: a.display_order })));
    } catch (cause) { showToast('Reorder failed: ' + errorMessage(cause, 'Unknown error.'), 'error'); void load(); }
  };

  // ── Render ──────────────────────────────────────────────────────────────────
  return (
    <div className="p-4 md:p-10 space-y-8 pb-28 relative">

      {/* Toast */}
      {toast && (
        <div className={`fixed top-6 right-6 z-[200] px-5 py-3 rounded-2xl text-sm font-semibold shadow-2xl flex items-center gap-2
          ${toast.type === 'success' ? 'bg-emerald-500/20 border border-emerald-500/40 text-emerald-300' : 'bg-rose-500/20 border border-rose-500/40 text-rose-300'}`}>
          <span className="material-symbols-outlined text-base">{toast.type === 'success' ? 'check_circle' : 'error'}</span>
          {toast.msg}
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <p className="text-[11px] font-semibold text-[#f2ca50]/60 uppercase tracking-widest mb-1">Meditation Library</p>
          <h2 className="font-serif-headline text-3xl md:text-4xl text-[#dce2f6] tracking-tight">Albums</h2>
          <p className="text-sm text-[#d0c5af]/60 mt-1">
            <span className="text-[#f2ca50] font-semibold">{albums.length}</span> albums · Drag rows to reorder
          </p>
        </div>
        <button onClick={openCreate}
          className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#f2ca50] text-[#3c2f00] font-bold text-xs hover:brightness-110 transition-all shadow-lg shadow-[#f2ca50]/10">
          <span className="material-symbols-outlined text-base">add</span>Add Album
        </button>
      </div>

      {/* Table */}
      {loading ? (
        <div className="flex items-center justify-center h-48">
          <span className="material-symbols-outlined animate-spin text-4xl text-[#f2ca50]">progress_activity</span>
        </div>
      ) : albums.length === 0 ? (
        <div className="glass-card rounded-2xl flex flex-col items-center justify-center py-24 gap-4 border border-white/10">
          <span className="material-symbols-outlined text-5xl text-[#d0c5af]/20">album</span>
          <p className="text-[#d0c5af]/40 text-sm">No albums yet. <button onClick={openCreate} className="text-[#f2ca50] underline">Create one</button></p>
        </div>
      ) : (
        <div className="glass-card rounded-2xl overflow-hidden border border-white/10">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#19202e] border-b-2 border-[#f2ca50]/20 text-[11px] text-[#d0c5af]/60 uppercase tracking-wider font-semibold">
                  <th className="py-3 px-4 w-8"></th>
                  <th className="py-3 px-4">Album</th>
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4">Tracks</th>
                  <th className="py-3 px-4">Featured</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Updated</th>
                  <th className="py-3 px-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {albums.map(a => (
                  <tr key={a.id} draggable
                    onDragStart={() => { dragId.current = a.id; }}
                    onDragOver={e => e.preventDefault()}
                    onDrop={() => void handleDrop(a.id)}
                    className="hover:bg-white/[0.02] transition-colors group cursor-grab active:cursor-grabbing">
                    <td className="py-3 px-4 text-[#d0c5af]/20">
                      <span className="material-symbols-outlined text-base">drag_indicator</span>
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-lg overflow-hidden bg-[#0c1321] flex-shrink-0 border border-white/10">
                          {a.cover_image_url
                            ? <img src={a.cover_image_url} alt={a.title} className="w-full h-full object-cover" />
                            : <div className="w-full h-full flex items-center justify-center">
                                <span className="material-symbols-outlined text-lg text-[#d0c5af]/20">album</span>
                              </div>
                          }
                        </div>
                        <div>
                          <p className="text-xs font-semibold text-[#dce2f6] group-hover:text-[#f2ca50] transition-colors">{a.title}</p>
                          <p className="text-[10px] text-[#d0c5af]/40 font-mono">{a.slug}</p>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs text-[#d0c5af]/60">{a.category || '—'}</td>
                    <td className="py-3 px-4 text-xs text-[#d0c5af]/60">{trackCounts[a.id] ?? 0}</td>
                    <td className="py-3 px-4">
                      {a.is_featured
                        ? <span className="text-[#f2ca50] text-xs font-semibold flex items-center gap-1"><span className="material-symbols-outlined text-sm" style={{ fontVariationSettings: "'FILL' 1" }}>star</span>Featured</span>
                        : <span className="text-[#d0c5af]/30 text-xs">—</span>
                      }
                    </td>
                    <td className="py-3 px-4">
                      <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold border ${statusBadge(a.status)}`}>{a.status === 'published' ? 'Published' : 'Draft'}</span>
                    </td>
                    <td className="py-3 px-4 text-[11px] text-[#d0c5af]/40">
                      {a.updated_at ? new Date(a.updated_at).toLocaleDateString() : '—'}
                    </td>
                    <td className="py-3 px-6">
                      <div className="flex items-center justify-end gap-1">
                        <button onClick={() => togglePublish(a)} title={a.status === 'published' ? 'Unpublish' : 'Publish'}
                          className={`w-7 h-7 rounded-lg flex items-center justify-center transition-all
                            ${a.status === 'published' ? 'hover:bg-amber-500/20 hover:text-amber-400 text-emerald-400' : 'hover:bg-emerald-500/20 hover:text-emerald-400 text-[#d0c5af]/40'}`}>
                          <span className="material-symbols-outlined text-[16px]">{a.status === 'published' ? 'unpublished' : 'publish'}</span>
                        </button>
                        <button onClick={() => void openPreview(a)} title="Preview album"
                          className="w-7 h-7 rounded-lg flex items-center justify-center hover:bg-[#f2ca50]/15 hover:text-[#f2ca50] text-[#d0c5af]/40 transition-all">
                          <span className="material-symbols-outlined text-[16px]">play_circle</span>
                        </button>
                        <button onClick={() => openEdit(a)}
                          className="w-7 h-7 rounded-lg flex items-center justify-center hover:bg-blue-500/20 hover:text-blue-400 text-[#d0c5af]/40 transition-all">
                          <span className="material-symbols-outlined text-[16px]">edit</span>
                        </button>
                        <button onClick={() => setDeleteTarget(a)}
                          className="w-7 h-7 rounded-lg flex items-center justify-center hover:bg-rose-500/20 hover:text-rose-400 text-[#d0c5af]/40 transition-all">
                          <span className="material-symbols-outlined text-[16px]">delete</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Create / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-[150] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => { if (!saving) setModalOpen(false); }} />
          <div className="relative w-full max-w-lg bg-[#19202e] border border-[#f2ca50]/20 rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">

            <div className="px-6 pt-6 pb-4 border-b border-white/10 flex items-center justify-between flex-shrink-0">
              <h3 className="font-serif-headline text-lg font-bold text-[#f2ca50]">
                {editAlbum ? 'Edit Album' : 'Add Album'}
              </h3>
              <button onClick={() => setModalOpen(false)} disabled={saving}
                className="w-8 h-8 rounded-xl flex items-center justify-center text-[#d0c5af]/60 hover:text-white hover:bg-white/10 transition-all disabled:opacity-40">
                <span className="material-symbols-outlined text-lg">close</span>
              </button>
            </div>

            <div className="px-6 py-5 space-y-4 overflow-y-auto">

              {/* Cover upload */}
              <div>
                <label className={lbl}>Cover Image</label>
                <input ref={coverRef} type="file" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp" className="hidden"
                  onChange={e => e.target.files?.[0] && handleCoverChange(e.target.files[0])} />
                <div onClick={() => coverRef.current?.click()}
                  onDragOver={e => e.preventDefault()}
                  onDrop={e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) handleCoverChange(f); }}
                  className="relative w-full aspect-video rounded-xl border-2 border-dashed border-white/10 hover:border-[#f2ca50]/40 bg-[#0c1321] cursor-pointer overflow-hidden flex items-center justify-center transition-all group">
                  {form.coverPreview
                    ? <img src={form.coverPreview} className="w-full h-full object-cover" alt="cover" />
                    : <div className="flex flex-col items-center gap-2 text-[#d0c5af]/40 group-hover:text-[#f2ca50]/60 transition-colors">
                        <span className="material-symbols-outlined text-3xl">add_photo_alternate</span>
                        <p className="text-xs">Click or drag & drop · JPEG, PNG, WebP · max 10 MB</p>
                      </div>
                  }
                  {form.coverPreview && (
                    <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                      <span className="text-xs text-white font-semibold">Change Cover</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Title */}
              <div>
                <label className={lbl}>Album Name *</label>
                <input value={form.title} onChange={e => {
                  const title = e.target.value;
                  setForm(f => ({ ...f, title, ...(!slugEdited ? { slug: slugify(title) } : {}) }));
                }} placeholder="e.g. Morning Mantras" className={inp} />
              </div>

              {/* Slug */}
              <div>
                <label className={lbl}>Slug *</label>
                <input value={form.slug} onChange={e => { setSlugEdited(true); setField('slug', e.target.value); }}
                  placeholder="morning-mantras" className={`${inp} font-mono`} />
              </div>

              {/* Category */}
              <div>
                <label className={lbl}>Category *</label>
                <input value={form.category} onChange={e => setField('category', e.target.value)}
                  placeholder="e.g. Guided Meditation, Sleep, Breathing" className={inp} />
              </div>

              {/* Description */}
              <div>
                <label className={lbl}>Short Description <span className="text-[#d0c5af]/30 font-normal">(optional)</span></label>
                <textarea rows={3} value={form.description} onChange={e => setField('description', e.target.value)}
                  placeholder="Brief description of this album..." className={`${inp} resize-none`} />
              </div>

              {/* Display order + Featured */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={lbl}>Display Order</label>
                  <input type="number" min={0} value={form.display_order}
                    onChange={e => setField('display_order', Number(e.target.value))} className={inp} />
                </div>
                <div className="flex flex-col justify-end">
                  <label className="flex items-center gap-3 cursor-pointer bg-[#0c1321] rounded-xl px-3 py-3 border border-white/10">
                    <button type="button" role="switch" aria-checked={form.is_featured} aria-label="Featured"
                      onClick={() => setField('is_featured', !form.is_featured)}
                      className={`relative w-10 h-5 rounded-full transition-colors ${form.is_featured ? 'bg-[#f2ca50]' : 'bg-white/10'}`}>
                      <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-all ${form.is_featured ? 'left-5' : 'left-0.5'}`} />
                    </button>
                    <p className="text-xs font-semibold text-[#dce2f6]">Featured</p>
                  </label>
                </div>
              </div>

              {/* Status */}
              <div>
                <label className={lbl}>Status</label>
                <select value={form.status} onChange={e => setField('status', e.target.value as AlbumStatus)} className={inp}>
                  <option value="draft">Draft</option>
                  <option value="published">Published</option>
                </select>
              </div>
            </div>

            <div className="px-6 pb-6 pt-4 border-t border-white/10 flex items-center justify-end gap-3 flex-shrink-0">
              <button onClick={() => setModalOpen(false)} disabled={saving}
                className="px-4 py-2.5 rounded-xl border border-white/10 text-[#d0c5af] text-xs font-semibold hover:bg-white/5 transition-all disabled:opacity-50">
                Cancel
              </button>
              <button onClick={() => void handleSave()} disabled={saving}
                className="flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-[#f2ca50] text-[#3c2f00] font-bold text-xs hover:brightness-110 transition-all disabled:opacity-50">
                {(saving || uploading) && <span className="material-symbols-outlined text-sm animate-spin">progress_activity</span>}
                {uploading ? `Uploading ${uploadProgress}%` : saving ? 'Saving...' : editAlbum ? 'Update Album' : 'Create Album'}
              </button>
            </div>
          </div>
        </div>
      )}

      {previewAlbum && (
        <div className="fixed inset-0 z-[155] flex items-center justify-center p-4">
          <button aria-label="Close album preview" className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => setPreviewAlbum(null)} />
          <section className="relative w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-3xl border border-[#f2ca50]/20 bg-[#19202e] p-6 shadow-2xl">
            <header className="flex items-start justify-between gap-4">
              <div className="flex gap-4">
                {previewAlbum.cover_image_url && <img src={previewAlbum.cover_image_url} alt="" className="h-20 w-20 rounded-xl object-cover" />}
                <div>
                  <p className="text-xs uppercase tracking-widest text-[#f2ca50]/60">Album preview</p>
                  <h3 className="mt-1 font-serif-headline text-2xl text-[#f2ca50]">{previewAlbum.title}</h3>
                  <p className="mt-1 text-sm text-[#d0c5af]/70">{previewAlbum.description || 'No description'}</p>
                </div>
              </div>
              <button onClick={() => setPreviewAlbum(null)} aria-label="Close preview" className="text-[#d0c5af]/70 hover:text-white">✕</button>
            </header>
            <div className="mt-6 space-y-3">
              <h4 className="text-sm font-semibold text-[#dce2f6]">Published tracks</h4>
              {previewLoading ? <p className="text-sm text-[#d0c5af]/60">Loading tracks…</p> :
                previewTracks.length === 0 ? <p className="text-sm text-[#d0c5af]/60">No published tracks in this album yet.</p> :
                previewTracks.map(track => (
                  <div key={track.id} className="rounded-xl border border-white/10 bg-[#0c1321] p-3">
                    <div className="flex justify-between gap-3">
                      <span className="text-sm text-[#dce2f6]">{track.title}</span>
                      <span className="text-xs text-[#d0c5af]/50">{track.language || '—'}</span>
                    </div>
                    {track.audio_url && <audio controls preload="none" src={track.audio_url} className="mt-2 h-9 w-full" />}
                  </div>
                ))}
            </div>
          </section>
        </div>
      )}

      {/* Delete Confirm */}
      {deleteTarget && (
        <div className="fixed inset-0 z-[160] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => setDeleteTarget(null)} />
          <div className="relative w-full max-w-sm bg-[#19202e] border border-rose-500/20 rounded-3xl shadow-2xl p-6 space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-rose-500/10 border border-rose-500/20 flex items-center justify-center mx-auto">
              <span className="material-symbols-outlined text-rose-400 text-2xl">delete_forever</span>
            </div>
            <div className="text-center space-y-1">
              <h4 className="font-serif-headline text-base font-bold text-[#dce2f6]">Delete Album?</h4>
              <p className="text-xs text-[#d0c5af]/60">
                "<span className="text-[#dce2f6] font-semibold">{deleteTarget.title}</span>" will be permanently removed.
                All tracks must be removed first.
              </p>
            </div>
            <div className="flex gap-3">
              <button onClick={() => setDeleteTarget(null)}
                className="flex-1 py-2.5 rounded-xl border border-white/10 text-[#d0c5af] text-xs font-semibold hover:bg-white/5 transition-all">
                Cancel
              </button>
              <button onClick={() => void handleDelete()} disabled={deleting}
                className="flex-1 py-2.5 rounded-xl bg-rose-500 text-white text-xs font-bold hover:bg-rose-400 transition-all disabled:opacity-50 flex items-center justify-center gap-1.5">
                {deleting && <span className="material-symbols-outlined text-sm animate-spin">progress_activity</span>}
                {deleting ? 'Deleting...' : 'Yes, Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
