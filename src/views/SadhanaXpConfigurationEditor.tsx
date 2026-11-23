import React, { useState } from 'react';
import { categories } from '../services/sadhanaManagementModel';
import { emptyXpAchievement, type Row, type Json } from '../services/sadhanaXpAdmin';

const input = 'w-full rounded-lg border border-white/20 bg-[#19202e] p-2';
const button = 'rounded-lg border border-[#f2ca50]/40 px-4 py-2 text-[#f2ca50] disabled:opacity-40';
export function SadhanaXpConfigurationEditor({ value, onChange, disabled }: { value: string; onChange: (s: string) => void; disabled: boolean }) {
  const [completed, setCompleted] = useState<string[]>([]);
  let doc: Row;
  try { doc = JSON.parse(value); if (!doc || Array.isArray(doc) || typeof doc !== 'object') return null; } catch { return <p>Fix the configuration JSON to use the form editor.</p>; }
  function update(path: (string | number)[], v: Json) {
    const next = structuredClone(doc); let target: Record<string | number, Json> = next;
    for (const key of path.slice(0, -1)) { if (!target[key] || typeof target[key] !== 'object') target[key] = {}; target = target[key] as Record<string | number, Json>; }
    target[path.at(-1)!] = v; onChange(JSON.stringify(next, null, 2));
  }
  const field = (label: string, path: (string | number)[], type: 'text' | 'number' = 'number') => {
    let current: Json | undefined = doc; for (const k of path) current = current != null && typeof current === 'object' ? (current as Record<string | number, Json>)[k] : undefined;
    return <label key={path.join('.')} className="block text-sm">{label}<input className={input} type={type} value={typeof current === 'number' || typeof current === 'string' ? current : ''} placeholder="Unconfigured" onChange={e => update(path, e.target.value === '' ? null : type === 'number' ? Number(e.target.value) : e.target.value)} /></label>;
  };
  const weights = { meditation: 35, japa: 35, mantra: 20, gratitude: 10 };
  const requirements = (entry: Row, path: (string | number)[]) => <div className="space-y-4 sm:col-span-2 lg:col-span-3">
    {(['activityRequirements', 'streakRequirements'] as const).map(key => {
      const rows = Array.isArray(entry[key]) ? entry[key] as Row[] : null;
      const streak = key === 'streakRequirements';
      return <fieldset key={key} className="border border-white/10 rounded p-3 space-y-3"><legend>{streak ? 'Verified streak requirements' : 'Verified activity requirements'}</legend>
        <p>{rows === null ? 'Unconfigured. Explicitly approve no additional requirements or enter the approved conditions.' : rows.length ? 'All listed conditions must be met using verified customer-local activity dates.' : 'No additional requirements explicitly selected.'}</p>
        {rows?.map((r, i) => <div key={i} className="grid sm:grid-cols-3 gap-3"><label>Activity<select className={input} value={typeof r.category === 'string' ? r.category : ''} onChange={e => update([...path,key,i,'category'], e.target.value || null)}><option value="">Choose activity</option>{[...(streak ? ['daily_sadhana'] : []),...categories].map(c => <option key={c} value={c}>{c.replaceAll('_',' ')}</option>)}</select></label>
          {streak ? field('Consecutive verified days', [...path,key,i,'days']) : <>{field('Window in days', [...path,key,i,'windowDays'])}{field('Verified completion count', [...path,key,i,'count'])}</>}
          <button type="button" className={button} onClick={() => update([...path,key], rows.filter((_,n)=>n!==i))}>Remove condition</button>
        </div>)}
        <div className="flex flex-wrap gap-3"><button type="button" className={button} onClick={() => update([...path,key], [...(rows ?? []),streak ? {category:null,days:null} : {category:null,windowDays:null,count:null}])}>Add {streak ? 'streak' : 'activity'} condition</button>
        {rows === null && <button type="button" className={button} onClick={() => update([...path,key], [])}>Approve no additional {streak ? 'streak' : 'activity'} conditions</button>}</div>
      </fieldset>;
    })}
  </div>;
  const completion = completed.reduce((sum, c) => sum + weights[c as keyof typeof weights], 0);
  return <div className="space-y-5"><fieldset disabled={disabled} className="space-y-5"><legend className="text-lg">Configuration form</legend>
    <div className="grid sm:grid-cols-2 gap-4">{field('Rolling average window (days)', ['averageWindowDays'])}{field('Minimum XP (approval required)', ['minimumXp'])}</div>
    {categories.map(c => <details key={c} className="border border-white/10 rounded-lg p-4"><summary className="cursor-pointer capitalize">{c.replaceAll('_', ' ')} · inactive until trusted evidence approval</summary><div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 mt-4">
      {field('XP per eligible completion', ['rules', c, 'amount'])}{field('Minimum completion ratio (0–1)', ['rules', c, 'minimumRatio'])}{field('Daily XP cap (draft decision)', ['rules', c, 'dailyXpCap'])}{field('Maximum awards per day', ['rules', c, 'maxPerDay'])}{field('Verifier version (approval required)', ['rules', c, 'verifierVersion'], 'text')}{field('Description', ['rules', c, 'description'], 'text')}{field('Effective start (ISO 8601 with timezone)', ['rules', c, 'effectiveStart'], 'text')}{field('Effective end (optional, ISO 8601 with timezone)', ['rules', c, 'effectiveEnd'], 'text')}
    </div><p className="text-sm mt-3">Eligibility stays inactive until trusted source approval. Configured caps and effective intervals are enforced at the ledger boundary. No XP is activated by editing a draft.</p></details>)}
    <details className="border border-white/10 rounded-lg p-4" open><summary className="cursor-pointer">Ten level definitions</summary><p className="my-3">Existing names and XP thresholds are preserved. Consistency and rolling requirements need explicit approval; missing values remain blank.</p>{Array.isArray(doc.levels) && (doc.levels as Row[]).map((l, i) => <div key={i} className="border-t border-white/10 py-3"><h3>{String(l.level)} · {String(l.name)} · {String(l.requiredXp)} XP</h3><div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 mt-2">{field('Description', ['levels', i, 'description'], 'text')}{field('Consistency days', ['levels', i, 'consistencyDays'])}{field('Rolling average (%)', ['levels', i, 'averagePercent'])}{field('XP multiplier (0–1)', ['levels', i, 'multiplier'])}{requirements(l, ['levels', i])}</div></div>)}</details>
    <details className="border border-white/10 rounded-lg p-4" open><summary className="cursor-pointer">Achievement definitions</summary><p className="my-3">Historical unlocks are preserved. Criteria use verified XP, level, consistency and rolling completion. Activity counts and streak conditions use only verified completions. No extra reward amount is inferred.</p>{Array.isArray(doc.achievements) && (doc.achievements as Row[]).map((a, i) => <div key={i} className="border-t border-white/10 py-3 grid sm:grid-cols-2 lg:grid-cols-3 gap-4">{field('Code', ['achievements', i, 'code'], 'text')}{field('Name', ['achievements', i, 'name'], 'text')}{field('Description', ['achievements', i, 'description'], 'text')}{field('Icon', ['achievements', i, 'icon'], 'text')}{field('Achievement category (classification)', ['achievements', i, 'category'], 'text')}{field('Required level', ['achievements', i, 'requiredLevel'])}{field('Required verified XP', ['achievements', i, 'requiredXp'])}{field('Consistency days', ['achievements', i, 'consistencyDays'])}{field('Rolling average (%)', ['achievements', i, 'averagePercent'])}<label className="flex items-center gap-2"><input type="checkbox" checked={a.active === true} onChange={e => update(['achievements', i, 'active'], e.target.checked)} />Active definition</label>{requirements(a, ['achievements', i])}</div>)}<button type="button" className={button} onClick={() => update(['achievements'], [...(Array.isArray(doc.achievements) ? doc.achievements : []), emptyXpAchievement()])}>Add achievement draft</button></details>
  </fieldset><div className="space-y-3"><h3>Daily formula preview · version 1</h3><p>Meditation 35% + Japa 35% + Mantra 20% + Gratitude 10% = 100%. Threshold 60%; Mantra listening threshold 80%. Scripture is excluded.</p><div className="flex flex-wrap gap-4">{Object.keys(weights).map(c => <label key={c}><input type="checkbox" checked={completed.includes(c)} onChange={e => setCompleted(e.target.checked ? [...completed, c] : completed.filter(x => x !== c))} /> {c}</label>)}</div><p role="status">Preview: {completion}% · {completion >= 60 ? 'Daily completion reached' : 'Below threshold'}</p></div></div>;
}
