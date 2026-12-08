import React, { useEffect, useState } from 'react';
import { meditationLibraryService, type MeditationPhaseTranslation, type MeditationLanguage } from '../../services/meditationLibraryService';
import { meditationLanguages } from '../../services/meditationExperience';

export function MeditationPhaseLanguages({ phaseId, readOnly = false }: { phaseId: string; readOnly?: boolean }) {
  const [rows, setRows] = useState<MeditationPhaseTranslation[]>([]);
  const [language, setLanguage] = useState<MeditationLanguage>('en');
  const [name, setName] = useState(''); const [script, setScript] = useState('');
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { let current = true; setRows([]); setError('');
    meditationLibraryService.listPhaseTranslations(phaseId).then(value => { if (current) setRows(value); }).catch(cause => { if (current) setError(cause.message); });
    return () => { current = false; };
  }, [phaseId]);
  useEffect(() => { const row = rows.find(item => item.language_code === language); setName(row?.phase_name ?? ''); setScript(row?.instructions ?? ''); }, [rows, language]);
  return <details className="my-3 rounded-lg border border-white/10 p-3"><summary>Phase translations</summary>
    <p className="my-2 text-xs">{meditationLanguages.map(code => `${code.toUpperCase()}: ${rows.some(row => row.language_code === code && row.instructions.trim()) ? 'script saved' : 'missing'}`).join(' · ')}</p>
    <select aria-label="Phase translation language" className="bg-[#0c1321] p-2" value={language} onChange={event => setLanguage(event.target.value as MeditationLanguage)}>{meditationLanguages.map(code => <option key={code}>{code}</option>)}</select>
    <input aria-label="Translated phase name" readOnly={readOnly} className="my-2 w-full rounded bg-[#0c1321] p-2" value={name} onChange={event => setName(event.target.value)} />
    <textarea aria-label="Translated phase script" readOnly={readOnly} className="w-full rounded bg-[#0c1321] p-2" value={script} onChange={event => setScript(event.target.value)} />
    {error && <p role="alert" className="text-red-300">{error}</p>}
    {!readOnly && <button type="button" disabled={busy} onClick={async () => { setBusy(true); setError(''); try {
      const saved = await meditationLibraryService.savePhaseTranslation({ phase_id: phaseId, language_code: language, phase_name: name, instructions: script });
      setRows(current => [...current.filter(row => row.language_code !== language), saved]);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Translation failed.'); } finally { setBusy(false); } }}>Save phase translation</button>}
  </details>;
}
