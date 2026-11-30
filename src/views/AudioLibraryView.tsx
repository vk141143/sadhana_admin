import React, { useState, useEffect, useRef } from 'react';
import { supabase } from '../services/supabaseClient';
import { deleteFromR2, uploadAudioReplacementToR2, uploadAudioToR2 } from '../services/r2Client';
import { buildAudioTrackEditPayload, persistAudioTrackEdit } from '../services/audioTrackEditing';
import { validateAudioSource, type AudioSourceInformation } from '../services/audioSourceValidation';

interface Album { id: string; title: string; artist: string; cover_url: string; }
interface Track {
  id: string;
  title: string;
  artist: string | null;
  album_id: string | null;
  language: string | null;
  duration: string | null;
  is_premium: boolean;
  audio_url: string | null;
  status: 'Active' | 'Draft';
  created_at: string;
  source_youtube_url: string | null;
  source_channel_name: string | null;
  source_description: string | null;
}

type ReplacementUpload = { key: string; url: string };
type ReplacementStatus = 'idle' | 'uploading' | 'processing' | 'success' | 'error';
const supportedAudioExtensions = new Set(['mp3', 'wav', 'flac', 'm4a']);
const inputCls = 'w-full bg-[#0c1321] border border-white/10 rounded-xl py-2.5 px-3.5 text-xs text-[#dce2f6] placeholder-[#d0c5af]/30 focus:ring-1 focus:ring-[#f2ca50] outline-none transition-all';
const labelCls = 'text-[10px] font-semibold text-[#f2ca50] block mb-1.5';

const audioFileName = (url: string): string => {
  const path = url.split('?')[0].split('/').pop() || url;
  try { return decodeURIComponent(path); } catch { return path; }
};

export const AudioLibraryView: React.FC = () => {
  const [albums,          setAlbums]          = useState<Album[]>([]);
  const [tracks,          setTracks]          = useState<Track[]>([]);
  const [selectedAlbumId, setSelectedAlbumId] = useState<string>('');
  const [loading,         setLoading]         = useState(true);
  const [toast,           setToast]           = useState<{ msg: string; type: 'success' | 'error' } | null>(null);

  // Modal
  const [modalOpen,    setModalOpen]    = useState(false);
  const [editTrack,    setEditTrack]    = useState<Track | null>(null);
  const [formStep,     setFormStep]     = useState<1 | 2>(1);
  const [saving,       setSaving]       = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Track | null>(null);
  const [deleting,     setDeleting]     = useState(false);

  // Form
  const [title,      setTitle]      = useState('');
  const [artist,     setArtist]     = useState('');
  const [albumId,    setAlbumId]    = useState('');
  const [language,   setLanguage]   = useState('Sanskrit');
  const [isPremium,  setIsPremium]  = useState(false);
  const [status,     setStatus]     = useState<Track['status']>('Active');
  const [audioFile,  setAudioFile]  = useState<File | null>(null);
  const [uploadedAudioUrl, setUploadedAudioUrl] = useState('');
  const [sourceYouTubeUrl, setSourceYouTubeUrl] = useState('');
  const [sourceChannelName, setSourceChannelName] = useState('');
  const [sourceDescription, setSourceDescription] = useState('');
  const [replacementUpload, setReplacementUpload] = useState<ReplacementUpload | null>(null);
  const [replacementStatus, setReplacementStatus] = useState<ReplacementStatus>('idle');
  const [replacementProgress, setReplacementProgress] = useState(0);
  const [replacementError, setReplacementError] = useState('');
  const [dragOver,   setDragOver]   = useState(false);
  const [uploading,  setUploading]  = useState(false);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const replacementInputRef = useRef<HTMLInputElement>(null);
  const replacementUploadTask = useRef<Promise<void> | null>(null);
  const saveInFlight = useRef(false);

  const showToast = (msg: string, type: 'success' | 'error' = 'success') => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 3000);
  };

  useEffect(() => { fetchAll(); }, []);

  const fetchAll = async () => {
    setLoading(true);
    const [{ data: albs }, { data: trks }] = await Promise.all([
      supabase.from('albums').select('id,title,artist,cover_url').order('created_at', { ascending: false }),
      supabase.from('audio_tracks').select('*').order('created_at', { ascending: false }),
    ]);
    const albumList = (albs as Album[]) || [];
    setAlbums(albumList);
    setTracks((trks as Track[]) || []);
    if (albumList.length > 0 && !selectedAlbumId) setSelectedAlbumId(albumList[0].id);
    setLoading(false);
  };

  const filteredTracks = tracks.filter(t => t.album_id === selectedAlbumId);
  const selectedAlbum  = albums.find(a => a.id === selectedAlbumId);
  const replacementBusy = replacementStatus === 'uploading' || replacementStatus === 'processing';

  const openAdd = () => {
    setEditTrack(null);
    setTitle(''); setArtist(''); setAlbumId(selectedAlbumId || albums[0]?.id || '');
    setLanguage('Sanskrit'); setIsPremium(false); setStatus('Active');
    setAudioFile(null); setUploadedAudioUrl('');
    setSourceYouTubeUrl(''); setSourceChannelName(''); setSourceDescription('');
    setReplacementUpload(null); setReplacementStatus('idle'); setReplacementProgress(0); setReplacementError('');
    setFormStep(1);
    setModalOpen(true);
  };

  const openEdit = (t: Track) => {
    setEditTrack(t);
    setTitle(t.title); setArtist(t.artist ?? ''); setAlbumId(t.album_id || '');
    setLanguage(t.language ?? ''); setIsPremium(t.is_premium); setStatus(t.status);
    setAudioFile(null); setUploadedAudioUrl('');
    setSourceYouTubeUrl(t.source_youtube_url ?? '');
    setSourceChannelName(t.source_channel_name ?? '');
    setSourceDescription(t.source_description ?? '');
    setReplacementUpload(null); setReplacementStatus('idle'); setReplacementProgress(0); setReplacementError('');
    setFormStep(1);
    setModalOpen(true);
  };

  const validateAudioFile = (file: File): boolean => {
    const extension = file.name.split('.').pop()?.toLowerCase();
    if (!file.type.startsWith('audio/') || !extension || !supportedAudioExtensions.has(extension)) {
      showToast('Please select an MP3, WAV, FLAC, or M4A audio file', 'error');
      return false;
    }
    return true;
  };

  const handleReplacementAudioFile = async (file: File) => {
    if (replacementUploadTask.current || saveInFlight.current || !validateAudioFile(file)) return;
    setAudioFile(file);
    setReplacementUpload(null);
    setReplacementProgress(0);
    setReplacementError('');
    setReplacementStatus('uploading');

    const task = uploadAudioReplacementToR2(file, percent => {
      setReplacementProgress(percent);
      if (percent >= 100) setReplacementStatus('processing');
    }).then(upload => {
      setReplacementUpload(upload);
      setReplacementStatus('success');
      showToast('Replacement audio uploaded. Save Changes to apply it.');
    }).catch(error => {
      const message = error instanceof Error ? error.message : 'Unknown upload error';
      setReplacementError(message);
      setReplacementStatus('error');
      showToast('Replacement upload failed: ' + message, 'error');
    }).finally(() => {
      replacementUploadTask.current = null;
    });
    replacementUploadTask.current = task;
    await task;
  };

  const handleAudioFile = (file: File) => {
    if (saveInFlight.current || uploading) return;
    if (!validateAudioFile(file)) return;
    if (editTrack) {
      void handleReplacementAudioFile(file);
      return;
    }
    setAudioFile(file);
    setUploadedAudioUrl('');
  };

  const uploadSelectedAudio = async (): Promise<string | null> => {
    if (!audioFile) return uploadedAudioUrl || null;
    if (uploadedAudioUrl) return uploadedAudioUrl;

    setUploading(true);
    try {
      const url = await uploadAudioToR2(audioFile);
      setUploadedAudioUrl(url);
      return url;
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Unknown upload error';
      showToast('Audio upload failed: ' + message, 'error');
      return null;
    } finally {
      setUploading(false);
    }
  };

  const handleNextStep = async () => {
    if (!title.trim() || !albumId) { showToast('Title and album are required', 'error'); return; }
    if (editTrack) { setFormStep(2); return; }
    if (!audioFile) { showToast('Please upload an audio file', 'error'); return; }
    if (saveInFlight.current) return;

    saveInFlight.current = true;
    setSaving(true);
    try {
      const audioUrl = await uploadSelectedAudio();
      if (!audioUrl) return;
      showToast('Audio uploaded successfully.');
      setFormStep(2);
    } finally {
      setSaving(false);
      saveInFlight.current = false;
    }
  };

  const readAudioDuration = async (file: File): Promise<string | null> => {
    try {
      const objectUrl = URL.createObjectURL(file);
      return await new Promise<string | null>(resolve => {
        const audio = document.createElement('audio');
        audio.preload = 'metadata';
        audio.onloadedmetadata = () => {
          const seconds = Math.floor(audio.duration);
          URL.revokeObjectURL(objectUrl);
          resolve(Number.isFinite(seconds) ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : null);
        };
        audio.onerror = () => {
          URL.revokeObjectURL(objectUrl);
          resolve(null);
        };
        audio.src = objectUrl;
      });
    } catch {
      return null;
    }
  };

  const saveNewTrack = async (sourceInfo: AudioSourceInformation | null = null) => {
    if (!title.trim() || !albumId) { showToast('Title and album are required', 'error'); return; }
    if (!audioFile) { showToast('Please upload an audio file', 'error'); return; }
    if (saveInFlight.current) return;

    saveInFlight.current = true;
    setSaving(true);
    try {
      const audioUrl = await uploadSelectedAudio();
      if (!audioUrl) return;
      const duration = await readAudioDuration(audioFile);
      const payload = {
        title: title.trim(),
        artist: artist.trim() || null,
        album_id: albumId,
        language,
        is_premium: isPremium,
        status,
        audio_url: audioUrl,
        duration: duration ?? '0:00',
        source_youtube_url: sourceInfo?.youtubeUrl ?? null,
        source_channel_name: sourceInfo?.channelName ?? null,
        source_description: sourceInfo?.description ?? null,
      };
      const { error } = await supabase.from('audio_tracks').insert(payload);
      if (error) { showToast(error.message, 'error'); return; }
      showToast('Track added!');
      setModalOpen(false);
      fetchAll();
    } finally {
      setSaving(false);
      saveInFlight.current = false;
    }
  };

  const saveEditedTrack = async () => {
    if (!editTrack || !title.trim() || !albumId) {
      showToast('Title and album are required', 'error');
      return;
    }
    if (replacementStatus === 'uploading' || replacementStatus === 'processing' || saveInFlight.current) return;

    const sourceChanged =
      sourceYouTubeUrl.trim() !== (editTrack.source_youtube_url ?? '').trim() ||
      sourceChannelName.trim() !== (editTrack.source_channel_name ?? '').trim() ||
      sourceDescription.trim() !== (editTrack.source_description ?? '').trim();
    let sourceInfo: AudioSourceInformation | null = null;
    if (sourceChanged) {
      const validation = validateAudioSource(sourceYouTubeUrl, sourceChannelName, sourceDescription);
      if (validation.error) { showToast(validation.error, 'error'); return; }
      sourceInfo = validation.source;
    }

    saveInFlight.current = true;
    setSaving(true);
    try {
      const replacementDuration = replacementUpload && audioFile
        ? await readAudioDuration(audioFile)
        : undefined;
      const payload = buildAudioTrackEditPayload(editTrack, {
        title,
        artist,
        albumId,
        language,
        status,
        isPremium,
        sourceChanged,
        source: sourceInfo,
        replacement: replacementUpload
          ? { url: replacementUpload.url, ...(replacementDuration ? { duration: replacementDuration } : {}) }
          : null,
      });
      if (Object.keys(payload).length === 0) {
        showToast('No changes to save.');
        return;
      }

      const result = await persistAudioTrackEdit(editTrack.id, payload, replacementUpload?.key);
      if (result.error) {
        if (replacementUpload && !result.cleanupError) {
          setReplacementUpload(null);
          setAudioFile(null);
          setReplacementStatus('error');
          setReplacementError('The replacement was removed after the update failed. Select it again to retry.');
          if (replacementInputRef.current) replacementInputRef.current.value = '';
        }
        showToast(
          result.cleanupError
            ? `Track update failed: ${result.error}. Replacement cleanup failed: ${result.cleanupError}. The original audio is unchanged.`
            : replacementUpload
              ? `Track update failed: ${result.error}. The replacement was cleaned up; the original audio is unchanged.`
              : `Track update failed: ${result.error}`,
          'error',
        );
        return;
      }

      showToast('Track updated!');
      setModalOpen(false);
      fetchAll();
    } finally {
      setSaving(false);
      saveInFlight.current = false;
    }
  };

  const handleSaveWithSource = () => {
    if (editTrack) {
      void saveEditedTrack();
      return;
    }
    const { source, error } = validateAudioSource(sourceYouTubeUrl, sourceChannelName, sourceDescription);
    if (error) { showToast(error, 'error'); return; }
    void saveNewTrack(source);
  };

  const removeReplacementUpload = async () => {
    if (!replacementUpload || replacementStatus !== 'success' || saveInFlight.current) return;
    saveInFlight.current = true;
    setReplacementStatus('processing');
    try {
      await deleteFromR2(replacementUpload.key);
      setReplacementUpload(null);
      setAudioFile(null);
      setReplacementStatus('idle');
      setReplacementProgress(0);
      setReplacementError('');
      if (replacementInputRef.current) replacementInputRef.current.value = '';
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown cleanup error';
      setReplacementStatus('success');
      setReplacementError(`Could not remove the pending replacement: ${message}`);
      showToast(`Could not remove replacement upload: ${message}`, 'error');
    } finally {
      saveInFlight.current = false;
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    const { error } = await supabase.from('audio_tracks').delete().eq('id', deleteTarget.id);
    setDeleting(false);
    if (error) { showToast(error.message, 'error'); return; }
    showToast('Track deleted');
    setDeleteTarget(null);
    fetchAll();
  };

  const handleTogglePremium = async (t: Track) => {
    await supabase.from('audio_tracks').update({ is_premium: !t.is_premium }).eq('id', t.id);
    fetchAll();
  };

  return (
    <div className="p-4 md:p-10 space-y-8 pb-28 relative">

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
          <h2 className="font-serif-headline text-3xl md:text-5xl text-[#dce2f6] tracking-tight">Audio Library</h2>
          <p className="text-base text-[#d0c5af]/80 mt-2">
            <span className="text-[#f2ca50] font-semibold">{tracks.length}</span> tracks across <span className="text-[#f2ca50] font-semibold">{albums.length}</span> albums
          </p>
        </div>
        <button onClick={openAdd} className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#f2ca50] text-[#3c2f00] font-bold text-xs hover:brightness-110 transition-all shadow-lg shadow-[#f2ca50]/10">
          <span className="material-symbols-outlined text-base">add</span>Add Track
        </button>
      </div>

      {loading ? (
        <div className="flex items-center justify-center h-48">
          <span className="material-symbols-outlined animate-spin text-4xl text-[#f2ca50]">progress_activity</span>
        </div>
      ) : (
        <>
          {/* Album tabs */}
          {albums.length > 0 && (
            <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-hide">
              {albums.map(a => (
                <button
                  key={a.id}
                  onClick={() => setSelectedAlbumId(a.id)}
                  className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-all flex-shrink-0
                    ${selectedAlbumId === a.id ? 'bg-[#f2ca50] text-[#3c2f00]' : 'bg-[#19202e] border border-white/10 text-[#d0c5af]/70 hover:border-[#f2ca50]/30'}`}
                >
                  {a.cover_url && <img src={a.cover_url} className="w-5 h-5 rounded object-cover" alt="" />}
                  {a.title}
                </button>
              ))}
            </div>
          )}

          {/* Tracks table */}
          <div className="glass-card rounded-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between">
              <div>
                <p className="text-sm font-bold text-[#dce2f6]">{selectedAlbum?.title || 'All Tracks'}</p>
                <p className="text-xs text-[#d0c5af]/50 mt-0.5">{filteredTracks.length} tracks</p>
              </div>
            </div>

            {filteredTracks.length === 0 ? (
              <div className="py-20 text-center text-[#d0c5af]/40 text-sm">
                No tracks in this album yet.{' '}
                <button onClick={openAdd} className="text-[#f2ca50] underline">Add one</button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-[#19202e] border-b-2 border-[#f2ca50]/20 text-[11px] text-[#d0c5af] uppercase tracking-wider font-semibold">
                      <th className="py-3 px-4">#</th>
                      <th className="py-3 px-4">Title</th>
                      <th className="py-3 px-4">Artist</th>
                      <th className="py-3 px-4">Language</th>
                      <th className="py-3 px-4">Duration</th>
                      <th className="py-3 px-4">Premium</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4">Audio</th>
                      <th className="py-3 px-6 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {filteredTracks.map((t, i) => (
                      <tr key={t.id} className="hover:bg-white/[0.02] transition-colors group">
                        <td className="py-3 px-4 text-[11px] text-[#d0c5af]/30 font-mono">{i + 1}</td>
                        <td className="py-3 px-4 max-w-[160px]">
                          <p className="text-xs font-semibold text-[#dce2f6] truncate group-hover:text-[#f2ca50] transition-colors">{t.title}</p>
                        </td>
                        <td className="py-3 px-4 text-xs text-[#d0c5af]/60 max-w-[120px] truncate">{t.artist}</td>
                        <td className="py-3 px-4 text-xs text-[#d0c5af]/60">{t.language}</td>
                        <td className="py-3 px-4 text-xs text-[#d0c5af]/60 font-mono">{t.duration}</td>
                        <td className="py-3 px-4">
                          <button
                            onClick={() => handleTogglePremium(t)}
                            className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition-all hover:brightness-125
                              ${t.is_premium ? 'bg-[#f2ca50]/10 text-[#f2ca50] border-[#f2ca50]/20' : 'bg-white/5 text-[#d0c5af]/40 border-white/10'}`}
                          >
                            {t.is_premium ? '★ Premium' : 'Free'}
                          </button>
                        </td>
                        <td className="py-3 px-4">
                          <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold border
                            ${t.status === 'Active' ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' : 'bg-white/5 text-[#d0c5af]/40 border-white/10'}`}>
                            {t.status}
                          </span>
                        </td>
                        <td className="py-3 px-4">
                          {t.audio_url
                            ? <audio controls src={t.audio_url} className="h-7 w-36 opacity-70 hover:opacity-100 transition-opacity" />
                            : <span className="text-[10px] text-[#d0c5af]/30">—</span>
                          }
                        </td>
                        <td className="py-3 px-6 text-right">
                          <div className="flex items-center justify-end gap-1">
                            <button onClick={() => openEdit(t)} className="w-7 h-7 rounded-lg flex items-center justify-center hover:bg-blue-500/20 hover:text-blue-400 text-[#d0c5af]/50 transition-all">
                              <span className="material-symbols-outlined text-[16px]">edit</span>
                            </button>
                            <button onClick={() => setDeleteTarget(t)} className="w-7 h-7 rounded-lg flex items-center justify-center hover:bg-rose-500/20 hover:text-rose-400 text-[#d0c5af]/50 transition-all">
                              <span className="material-symbols-outlined text-[16px]">delete</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {/* Add / Edit Track Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-[150] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => { if (!saving && !uploading && !replacementBusy) setModalOpen(false); }} />
          <div className="relative w-full max-w-lg max-h-[90vh] bg-[#19202e] border border-[#f2ca50]/20 rounded-3xl shadow-2xl overflow-hidden flex flex-col">

            <div className="px-6 pt-6 pb-4 border-b border-white/10 flex items-center justify-between">
              <div>
                <h3 className="font-serif-headline text-lg font-bold text-[#f2ca50]">
                  {editTrack ? formStep === 1 ? 'Edit Track' : 'Audio & Source Information' : formStep === 1 ? 'Add Audio Track' : 'Source Information'}
                </h3>
                <p className="mt-1 text-[10px] text-[#d0c5af]/50">Step {formStep} of 2</p>
              </div>
              <button onClick={() => setModalOpen(false)} disabled={saving || uploading || replacementBusy} className="w-8 h-8 rounded-xl flex items-center justify-center text-[#d0c5af]/60 hover:text-white hover:bg-white/10 transition-all disabled:opacity-40">
                <span className="material-symbols-outlined text-lg">close</span>
              </button>
            </div>

            <div className="px-6 py-5 space-y-4 overflow-y-auto">

              {formStep === 1 ? (
                <>
                <div>
                  <label className={labelCls}>Track Title *</label>
                  <input value={title} onChange={e => setTitle(e.target.value)} placeholder="e.g. Mahamrityunjaya Mantra" className={inputCls} disabled={saving} />
                </div>
                <div>
                  <label className={labelCls}>Artist <span className="text-[#d0c5af]/30 font-normal">(optional)</span></label>
                  <input value={artist} onChange={e => setArtist(e.target.value)} placeholder="e.g. Traditional Chants" className={inputCls} disabled={saving} />
                </div>
                <div>
                  <label className={labelCls}>Album *</label>
                  {albums.length === 0 ? (
                    <p className="text-xs text-rose-400/80 bg-rose-500/10 border border-rose-500/20 rounded-xl px-3 py-2.5">
                      No albums found. <span className="font-semibold">Create an album first</span> from the Albums section.
                    </p>
                  ) : (
                    <select value={albumId} onChange={e => setAlbumId(e.target.value)} className={inputCls} disabled={saving}>
                      <option value="">— Select Album —</option>
                      {albums.map(a => (
                        <option key={a.id} value={a.id}>{a.title} — {a.artist}</option>
                      ))}
                    </select>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className={labelCls}>Language</label>
                    <input value={language} onChange={e => setLanguage(e.target.value)} placeholder="Sanskrit" className={inputCls} disabled={saving} />
                  </div>
                  <div>
                    <label className={labelCls}>Status</label>
                    <select value={status} onChange={e => setStatus(e.target.value as Track['status'])} className={inputCls} disabled={saving}>
                      <option value="Active">Active</option>
                      <option value="Draft">Draft</option>
                    </select>
                  </div>
                </div>
                <label className="flex items-center gap-3 cursor-pointer bg-[#0c1321] rounded-xl px-3 py-3 border border-white/10">
                  <div onClick={() => { if (!saving) setIsPremium(p => !p); }} className={`relative w-10 h-5 rounded-full transition-colors ${saving ? 'cursor-not-allowed' : 'cursor-pointer'} ${isPremium ? 'bg-[#f2ca50]' : 'bg-white/10'}`}>
                    <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-all ${isPremium ? 'left-5' : 'left-0.5'}`} />
                  </div>
                  <div>
                    <p className="text-xs font-semibold text-[#dce2f6]">Premium Only</p>
                    <p className="text-[10px] text-[#d0c5af]/40">Restrict to premium subscribers</p>
                  </div>
                </label>

                {!editTrack && (
                  <div>
                    <label className={labelCls}>Audio File *</label>
                    <input
                      ref={audioInputRef}
                      type="file"
                      accept=".mp3,.wav,.flac,.m4a,audio/mpeg,audio/wav,audio/flac,audio/mp4"
                      className="hidden"
                      disabled={saving || uploading}
                      onChange={e => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (file) handleAudioFile(file);
                      }}
                    />
                    <div
                      onClick={() => !saving && !uploading && audioInputRef.current?.click()}
                      onDragOver={e => { e.preventDefault(); setDragOver(true); }}
                      onDragLeave={() => setDragOver(false)}
                      onDrop={e => { e.preventDefault(); setDragOver(false); const f = e.dataTransfer.files[0]; if (f && !saving && !uploading) handleAudioFile(f); }}
                      className={`w-full rounded-xl border-2 border-dashed cursor-pointer transition-all p-5 flex flex-col items-center gap-2 text-center
                        ${dragOver ? 'border-[#f2ca50] bg-[#f2ca50]/5' : audioFile ? 'border-emerald-500/40 bg-emerald-500/5' : 'border-white/10 bg-[#0c1321] hover:border-[#f2ca50]/30'}`}
                    >
                      <span className={`material-symbols-outlined text-3xl ${audioFile ? 'text-emerald-400' : 'text-[#d0c5af]/30'}`}>
                        {audioFile ? 'audio_file' : 'upload_file'}
                      </span>
                      {audioFile ? (
                        <div>
                          <p className="text-xs font-semibold text-emerald-400">{audioFile.name}</p>
                          <p className="text-[10px] text-[#d0c5af]/40 mt-0.5">{(audioFile.size / 1024 / 1024).toFixed(2)} MB</p>
                        </div>
                      ) : (
                        <div>
                          <p className="text-xs text-[#d0c5af]/60">Drag & drop audio file here</p>
                          <p className="text-[10px] text-[#d0c5af]/30 mt-0.5">MP3, WAV, FLAC, M4A supported</p>
                        </div>
                      )}
                    </div>

                    {uploading && (
                      <div className="mt-3 space-y-2" role="status" aria-live="polite">
                        <p className="text-[10px] text-[#d0c5af]/60">Uploading and processing audio in Cloudflare R2. Large files may take several minutes.</p>
                        <div className="h-1.5 bg-white/10 rounded-full overflow-hidden">
                          <div className="h-full w-1/3 bg-[#f2ca50] rounded-full animate-pulse" />
                        </div>
                      </div>
                    )}
                  </div>
                )}
                </>
              ) : (
                <>
                  {editTrack && (
                    <section className="space-y-3 rounded-xl border border-white/10 bg-[#0c1321] p-4">
                      <div>
                        <h4 className="text-xs font-semibold text-[#dce2f6]">Current Audio File</h4>
                        <p className={`mt-1 text-[10px] ${editTrack.audio_url ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {editTrack.audio_url ? 'Stored audio reference available' : 'No audio URL is recorded'}
                        </p>
                      </div>
                      {editTrack.audio_url ? (
                        <div className="space-y-2">
                          <p className="text-xs text-[#dce2f6] break-all">{audioFileName(editTrack.audio_url)}</p>
                          <a href={editTrack.audio_url} target="_blank" rel="noreferrer" className="block truncate text-[10px] text-[#d0c5af]/50 underline" title={editTrack.audio_url}>
                            {editTrack.audio_url}
                          </a>
                        </div>
                      ) : null}
                      <div className="border-t border-white/10 pt-3">
                        <label className={labelCls}>Replace Audio <span className="text-[#d0c5af]/30 font-normal">(optional)</span></label>
                        <input
                          ref={replacementInputRef}
                          type="file"
                          accept=".mp3,.wav,.flac,.m4a,audio/mpeg,audio/wav,audio/flac,audio/mp4"
                          className="hidden"
                          disabled={saving || replacementBusy || replacementStatus === 'success'}
                          onChange={e => {
                            const file = e.target.files?.[0];
                            e.target.value = '';
                            if (file) handleAudioFile(file);
                          }}
                        />
                        <div
                          onClick={() => !saving && !replacementBusy && replacementStatus !== 'success' && replacementInputRef.current?.click()}
                          onDragOver={e => { e.preventDefault(); if (!saving && !replacementBusy && replacementStatus !== 'success') setDragOver(true); }}
                          onDragLeave={() => setDragOver(false)}
                          onDrop={e => {
                            e.preventDefault();
                            setDragOver(false);
                            const file = e.dataTransfer.files[0];
                            if (file && !saving && !replacementBusy && replacementStatus !== 'success') handleAudioFile(file);
                          }}
                          className={`rounded-xl border border-dashed p-4 text-center transition-colors
                            ${replacementBusy || replacementStatus === 'success' ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:border-[#f2ca50]/40'}
                            ${dragOver ? 'border-[#f2ca50] bg-[#f2ca50]/5' : 'border-white/10'}`}
                        >
                          <p className="text-xs text-[#d0c5af]/70">
                            {audioFile ? audioFile.name : 'Choose or drop a replacement audio file'}
                          </p>
                          <p className="mt-1 text-[10px] text-[#d0c5af]/40">MP3, WAV, FLAC, M4A</p>
                        </div>
                        {(replacementBusy || replacementStatus === 'success') && (
                          <div className="mt-3 space-y-1.5" role="status" aria-live="polite">
                            <div className="flex items-center justify-between text-[10px] text-[#d0c5af]/60">
                              <span>
                                {replacementStatus === 'uploading' ? 'Uploading replacement...' :
                                  replacementStatus === 'processing' ? 'Processing replacement...' :
                                    'Replacement uploaded successfully'}
                              </span>
                              <span>{replacementStatus === 'success' ? 100 : replacementProgress}%</span>
                            </div>
                            <div className="h-1.5 bg-white/10 rounded-full overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all ${replacementStatus === 'success' ? 'bg-emerald-400' : 'bg-[#f2ca50]'}`}
                                style={{ width: `${replacementStatus === 'processing' || replacementStatus === 'success' ? 100 : replacementProgress}%` }}
                              />
                            </div>
                            {replacementStatus === 'success' && (
                              <button type="button" onClick={() => void removeReplacementUpload()} disabled={saving} className="mt-1 text-[10px] text-[#d0c5af]/60 underline disabled:opacity-40">
                                Remove pending replacement
                              </button>
                            )}
                          </div>
                        )}
                        {replacementStatus === 'error' && (
                          <p className="mt-2 text-[10px] text-rose-400" role="alert">
                            Replacement upload failed: {replacementError}. The current audio will be kept.
                          </p>
                        )}
                      </div>
                    </section>
                  )}

                  <p className="text-xs text-[#d0c5af]/60">
                    {editTrack
                      ? 'Update the original YouTube source details. Clear all three fields to remove source information.'
                      : 'Add the original YouTube source details, or skip this step to save without source information.'}
                  </p>
                  <div>
                    <label className={labelCls}>YouTube Video URL</label>
                    <input value={sourceYouTubeUrl} onChange={e => setSourceYouTubeUrl(e.target.value)} placeholder="https://www.youtube.com/watch?v=..." className={inputCls} autoComplete="url" disabled={saving} />
                  </div>
                  <div>
                    <label className={labelCls}>YouTube Channel Name</label>
                    <input value={sourceChannelName} onChange={e => setSourceChannelName(e.target.value)} placeholder="Original channel name" className={inputCls} disabled={saving} />
                  </div>
                  <div>
                    <label className={labelCls}>Source Description</label>
                    <textarea value={sourceDescription} onChange={e => setSourceDescription(e.target.value)} placeholder="Briefly explain where this audio originated and its original content/source." className={`${inputCls} min-h-24 resize-y`} rows={4} disabled={saving} />
                  </div>
                </>
              )}
            </div>

            <div className="px-6 pb-6 pt-4 border-t border-white/10 flex flex-wrap items-center justify-end gap-3">
              {formStep === 1 ? (
                <>
                  <button onClick={() => setModalOpen(false)} disabled={saving || uploading} className="px-4 py-2.5 rounded-xl border border-white/10 text-[#d0c5af] text-xs font-semibold hover:bg-white/5 transition-all disabled:opacity-50">Cancel</button>
                  <button onClick={() => void handleNextStep()} disabled={saving || uploading} className="flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-[#f2ca50] text-[#3c2f00] font-bold text-xs hover:brightness-110 transition-all disabled:opacity-50">
                    {(saving || uploading) && <span className="material-symbols-outlined text-sm animate-spin">progress_activity</span>}
                    {uploading ? 'Uploading...' : saving ? 'Processing...' : editTrack ? 'Continue' : 'Add Track'}
                  </button>
                </>
              ) : editTrack ? (
                <>
                  <button onClick={() => setFormStep(1)} disabled={saving || replacementBusy} className="px-4 py-2.5 rounded-xl border border-white/10 text-[#d0c5af] text-xs font-semibold hover:bg-white/5 transition-all disabled:opacity-50">Back</button>
                  <button onClick={handleSaveWithSource} disabled={saving || replacementBusy} className="flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-[#f2ca50] text-[#3c2f00] font-bold text-xs hover:brightness-110 transition-all disabled:opacity-50">
                    {saving && <span className="material-symbols-outlined text-sm animate-spin">progress_activity</span>}
                    {saving ? 'Saving Changes...' : 'Save Changes'}
                  </button>
                </>
              ) : (
                <>
                  <button onClick={() => setFormStep(1)} disabled={saving || uploading} className="px-4 py-2.5 rounded-xl border border-white/10 text-[#d0c5af] text-xs font-semibold hover:bg-white/5 transition-all disabled:opacity-50">Back</button>
                  <button onClick={() => void saveNewTrack(null)} disabled={saving || uploading} className="px-4 py-2.5 rounded-xl border border-white/10 text-[#d0c5af] text-xs font-semibold hover:bg-white/5 transition-all disabled:opacity-50">Skip</button>
                  <button onClick={handleSaveWithSource} disabled={saving || uploading} className="flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-[#f2ca50] text-[#3c2f00] font-bold text-xs hover:brightness-110 transition-all disabled:opacity-50">
                    {saving && <span className="material-symbols-outlined text-sm animate-spin">progress_activity</span>}
                    {saving ? 'Saving...' : 'Save Track'}
                  </button>
                </>
              )}
            </div>
          </div>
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
              <h4 className="font-serif-headline text-base font-bold text-[#dce2f6]">Delete Track?</h4>
              <p className="text-xs text-[#d0c5af]/60">"<span className="text-[#dce2f6] font-semibold">{deleteTarget.title}</span>" will be permanently removed.</p>
            </div>
            <div className="flex gap-3">
              <button onClick={() => setDeleteTarget(null)} className="flex-1 py-2.5 rounded-xl border border-white/10 text-[#d0c5af] text-xs font-semibold hover:bg-white/5 transition-all">Cancel</button>
              <button onClick={handleDelete} disabled={deleting} className="flex-1 py-2.5 rounded-xl bg-rose-500 text-white text-xs font-bold hover:bg-rose-400 transition-all disabled:opacity-50 flex items-center justify-center gap-1.5">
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
