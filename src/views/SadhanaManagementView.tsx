import React, { useEffect, useState } from 'react';
import { SadhanaXpView, XpRuleProposalView } from './SadhanaXpView';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';
import { sadhanaManagementService as api } from '../services/sadhanaManagementService';
import { verifyAdminSession } from '../services/adminSession';
import { categories, referenceLevels, referenceWeights, validateWeights, previewWeights, validateQuery } from '../services/sadhanaManagementModel';
import type { SadhanaSection, Query, Summary, CustomerPage, CustomerDetail, Weights, ProgressRow } from '../services/sadhanaManagementModel';

const titles: Record<SadhanaSection, string> = { xp: 'XP Analytics', overview: 'Overview', customers: 'Customer Progress', analytics: 'Practice Analytics', streaks: 'Streak Management', levels: 'XP & Levels', achievements: 'Achievements', configuration: 'Configuration' };
const input = 'rounded-lg border border-white/20 bg-[#19202e] px-3 py-2 text-sm w-full';
const button = 'rounded-lg border border-[#f2ca50]/40 px-4 py-2 text-sm text-[#f2ca50] disabled:opacity-40 disabled:cursor-not-allowed';
const label = (value: string) => value.replaceAll('_', ' ').replace(/^./, c => c.toUpperCase());
const show = (value: unknown) => value === null || value === undefined ? 'Unavailable' : typeof value === 'boolean' ? value ? 'Done' : 'Not done' : String(value);
const range = (days: number) => {
  const through = new Date().toISOString().slice(0, 10);
  return { through, from: new Date(Date.parse(through) - (days - 1) * 86400000).toISOString().slice(0, 10) };
};
const Panel: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => {
  return <section className="rounded-2xl border border-white/10 bg-[#19202e] p-5 space-y-4"><h2 className="text-lg font-semibold text-[#f2ca50]">{title}</h2>{children}</section>;
}
function Note({ children }: { children: React.ReactNode }) { return <p className="text-sm text-[#d0c5af] leading-relaxed">{children}</p>; }
function Chart({ data, x, y }: { data: object[]; x: string; y: string }) {
  return <div className="h-60" role="img" aria-label={`${label(y)} by ${label(x)}`}><ResponsiveContainer width="100%" height="100%"><BarChart data={data}><CartesianGrid stroke="#ffffff15" /><XAxis dataKey={x} stroke="#d0c5af" fontSize={11} /><YAxis stroke="#d0c5af" allowDecimals={false} /><Tooltip contentStyle={{ background: '#19202e', borderColor: '#d4af37' }} /><Bar dataKey={y} fill="#d4af37" /></BarChart></ResponsiveContainer></div>;
}
function Pager({ page, total, size = 25, onChange }: { page: number; total: number; size?: number; onChange: (n: number) => void }) {
  return <div className="flex flex-wrap items-center gap-4"><button className={button} disabled={page <= 1} onClick={() => onChange(page - 1)}>Previous</button><span className="text-sm">Page {page} of {Math.max(1, Math.ceil(total / size))} · {total} records</span><button className={button} disabled={page * size >= total} onClick={() => onChange(page + 1)}>Next</button></div>;
}
const History: React.FC<{ detail: CustomerDetail }> = ({ detail }) => {
  const [page, setPage] = useState(1);
  const rows = detail.history.flatMap(source => source.data.available ? source.data.value.map(row => ({ ...row, source: source.label })) : []).sort((a, b) => b.started_at.localeCompare(a.started_at));
  return <Panel title="Saved session history">
    <Note>Dates are session timestamps in UTC, not customer logical practice days. These records are not an XP ledger or proof of reward eligibility.</Note>
    {detail.history.map(source => source.data.available === false && <p key={source.label} role="status" className="text-amber-300 text-sm">{source.label}: {source.data.reason}</p>)}
    {rows.length ? <><div className="overflow-x-auto"><table className="w-full text-sm text-left"><thead><tr>{['Source', 'Started (UTC)', 'Status', 'Category'].map(h => <th className="p-3" key={h}>{h}</th>)}</tr></thead><tbody>{rows.slice((page - 1) * 25, page * 25).map(row => <tr key={row.source + row.id} className="border-t border-white/10"><td className="p-3">{row.source}</td><td className="p-3">{row.started_at}</td><td className="p-3">{row.status}</td><td className="p-3">{show(row.category)}</td></tr>)}</tbody></table></div><Pager page={page} total={rows.length} onChange={setPage} /></> : <Note>No readable session records in this range. Unavailable sources are listed above.</Note>}
  </Panel>;
}
function Snapshot({ row }: { row: ProgressRow }) {
  return <Panel title="Stored customer snapshot"><p className="break-all font-mono text-sm">Firebase UID: {row.firebase_uid}</p><Note>Snapshot date: {show(row.today_date)}. Updated: {row.updated_at}. Stored values may be stale; they are not recalculated here.</Note><dl className="grid grid-cols-2 lg:grid-cols-4 gap-5">{[
    ['Name', row.full_name], ['Email', row.email], ['Stored XP', row.current_xp], ['Stored level', row.level_name], ['Stored current streak', row.current_streak], ['Longest streak', row.longest_streak], ['Last completed day', row.last_completed_date], ['Snapshot completion %', row.completion_percentage],
    ['Meditation', row.today_meditation_done], ['Japa', row.today_japa_done], ['Mantra', row.today_mantra_done], ['Gratitude', row.today_gratitude_done], ['Scripture progress', null], ['Permanent achievements', null],
  ].map(([name, value]) => <div key={String(name)}><dt className="text-sm text-[#d0c5af]">{name}</dt><dd className="mt-1 font-semibold">{show(value)}</dd></div>)}</dl><Note>Verified lifetime XP, level eligibility, timezone-aware weekly/monthly completion, category streak history and permanent unlocks require the unified customer progress service. Profile data is joined only through the explicit Firebase UID. Missing profile fields remain unavailable.</Note></Panel>;
}
function Configuration({ canDraft, openPractices }: { canDraft: boolean; openPractices: () => void }) {
  const [weights, setWeights] = useState<Weights>({ ...referenceWeights });
  const [threshold, setThreshold] = useState(60);
  const [done, setDone] = useState<(keyof Weights)[]>(['meditation', 'japa']);
  const errors = validateWeights(weights, threshold);
  const preview = previewWeights(weights, threshold, done);
  return <div className="space-y-6"><XpRuleProposalView /><Panel title="Practice category content"><Note>Manage the existing five-category practice catalogue: availability, names, descriptions, targets, completion rules, XP eligibility and display order. These are practice definitions, not a global reward configuration.</Note><button className={button} onClick={openPractices}>Open existing practice configuration</button></Panel>
    <Panel title="Daily completion · unsaved preview"><Note>Customer source reference: Meditation 35%, Japa 35%, Mantra 20%, Gratitude 10%; completion threshold 60%. Live active configuration and version history are unavailable. This preview is held in memory and is discarded when you leave.</Note>
      {!canDraft && <Note>Your role can view the reference formula. An editor or super administrator is required to edit this preview.</Note>}
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">{(Object.keys(weights) as (keyof Weights)[]).map(key => <label key={key} className="text-sm space-y-2 block"><span>{label(key)} weight (%)</span><input className={input} type="number" min="0" max="100" step="0.1" disabled={!canDraft} value={Number.isNaN(weights[key]) ? '' : weights[key]} onChange={e => setWeights({ ...weights, [key]: e.target.value === '' ? NaN : Number(e.target.value) })} /></label>)}</div>
      <label className="text-sm block max-w-xs">Completion threshold (%)<input className={input} type="number" min="0.1" max="100" step="0.1" disabled={!canDraft} value={Number.isNaN(threshold) ? '' : threshold} onChange={e => setThreshold(e.target.value === '' ? NaN : Number(e.target.value))} /></label>
      <fieldset className="flex flex-wrap gap-5"><legend className="mb-3 text-sm">Sample completed practices</legend>{(Object.keys(weights) as (keyof Weights)[]).map(key => <label key={key} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={done.includes(key)} onChange={e => setDone(e.target.checked ? [...done, key] : done.filter(v => v !== key))} />{label(key)}</label>)}</fieldset>
      {errors.length ? <ul role="alert" className="text-rose-300">{errors.map(error => <li key={error}>{error}</li>)}</ul> : <p role="status" className="text-xl text-[#f2ca50]">Sample completion: {preview?.percent}% · {preview?.complete ? 'Threshold reached' : 'Below threshold'}</p>}
      <Note>Scripture Reading remains outside this four-category formula. Publishing is unavailable until versioned storage, audit records, a super-admin publishing operation and the customer configuration reader are implemented together.</Note>
      <button className={button} onClick={() => { setWeights({ ...referenceWeights }); setThreshold(60); }}>Reset preview</button> <button className={button} disabled title="Shared configuration publishing backend is unavailable">Publish unavailable</button>
    </Panel></div>;
}
export const SadhanaManagementView: React.FC<{ section: SadhanaSection; openPractices: () => void }> = ({ section, openPractices }) => {
  const [query, setQuery] = useState<Query>({ ...range(30), category: 'all', search: '', page: 1, sort: 'updated_at', ascending: false });
  const [summary, setSummary] = useState<Summary | null>(null);
  const [customers, setCustomers] = useState<CustomerPage | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<CustomerDetail | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [revision, setRevision] = useState(0);
  const [canDraft, setCanDraft] = useState(false);
  useEffect(() => { let alive = true; verifyAdminSession().then(session => { if (alive) setCanDraft(['editor', 'super_admin'].includes(session.role)); }).catch(() => { if (alive) setCanDraft(false); }); return () => { alive = false; }; }, []);
  useEffect(() => {
    let alive = true;
    setSummary(null); setCustomers(null); setDetail(null); setError('');
    if (section === 'configuration' || section === 'achievements') { setLoading(false); return; }
    try { validateQuery(query); } catch (issue) { setError((issue as Error).message); setLoading(false); return; }
    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        if (selected && (section === 'customers' || section === 'streaks')) { const value = await api.customer(query, selected); if (alive) setDetail(value); }
        else if (section === 'customers' || section === 'streaks') { const value = await api.customers(query); if (alive) setCustomers(value); }
        else { const value = await api.summary(query); if (alive) setSummary(value); }
      } catch (issue) { if (alive) setError(issue instanceof Error ? issue.message : 'Data unavailable.'); }
      finally { if (alive) setLoading(false); }
    }, 250);
    return () => { alive = false; clearTimeout(timer); };
  }, [section, query, selected, revision]);
  const change = (patch: Partial<Query>) => { setQuery(q => ({ ...q, ...patch, page: patch.page ?? 1 })); };
  const listing = section === 'customers' || section === 'streaks';
  return <div className="p-4 sm:p-8 space-y-6 max-w-[1600px] mx-auto">
    <header><p className="text-xs uppercase tracking-widest text-[#d0c5af]">Sadhana Management</p><h1 className="text-3xl font-serif-headline text-[#f2ca50] mt-2">{titles[section]}</h1><p className="text-sm text-[#d0c5af] mt-3">Saved source records, clear availability, and protected customer history.</p></header>
    {section !== 'configuration' && section !== 'achievements' && section !== 'levels' && <Panel title="Filters"><div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-4"><label className="text-sm">Period<select className={input} value="custom" onChange={e => change(range(Number(e.target.value)))}><option value="custom">Custom range</option><option value="1">Daily</option><option value="7">Weekly</option><option value="30">Monthly (30 days)</option></select></label><label className="text-sm">From<input className={input} type="date" value={query.from} onChange={e => change({ from: e.target.value })} /></label><label className="text-sm">Through<input className={input} type="date" value={query.through} onChange={e => change({ through: e.target.value })} /></label><label className="text-sm">Category<select className={input} value={query.category} onChange={e => change({ category: e.target.value as Query['category'] })}><option value="all">All sources</option>{categories.map(c => <option key={c} value={c}>{label(c)}</option>)}</select></label><button className={button} onClick={() => setRevision(n => n + 1)}>Refresh</button></div><Note>{listing ? 'Filters apply to the stored snapshot date and its category completion flags, not lifetime activity. Search matches authorized names, emails and Firebase identifiers.' : 'Session filters use UTC start timestamps for operational reporting. They do not calculate customer-local days or daily Sadhana completion. Chant remains a separate source and is included only with All sources.'}</Note></Panel>}
    {listing && !selected && <div className="grid sm:grid-cols-3 gap-4"><label className="text-sm">Search customer<input type="search" className={input} maxLength={128} placeholder="Name, email or Firebase UID" value={query.search} onChange={e => change({ search: e.target.value })} /></label><label className="text-sm">Sort by<select className={input} value={query.sort} onChange={e => change({ sort: e.target.value as Query['sort'] })}><option value="updated_at">Last updated</option><option value="current_xp">Stored XP</option><option value="current_streak">Stored streak</option></select></label><label className="text-sm">Order<select className={input} value={String(query.ascending)} onChange={e => change({ ascending: e.target.value === 'true' })}><option value="false">Descending</option><option value="true">Ascending</option></select></label></div>}
    {listing && selected && <button className={button} onClick={() => setSelected(null)}>Back to customers</button>}
    {error && <div role="alert" className="rounded-xl border border-rose-400/30 p-5 text-rose-200">{error} <button className={button} onClick={() => setRevision(n => n + 1)}>Retry</button></div>}
    {loading && <div role="status" aria-label="Loading Sadhana data" className="grid sm:grid-cols-3 gap-4">{[1, 2, 3].map(n => <div key={n} className="h-32 rounded-xl bg-white/5 animate-pulse" />)}<span className="sr-only">Loading Sadhana data</span></div>}
    {!loading && customers && <Panel title={section === 'streaks' ? 'Stored daily Sadhana streaks' : 'Customer snapshots'}><Note>XP, levels and streaks are stored legacy values, not verified current eligibility. Missing values remain unavailable. Category streaks and streak retention have no verified shared source.</Note>{customers.rows.length ? <><div className="overflow-x-auto"><table className="w-full text-sm text-left whitespace-nowrap"><thead><tr>{['Customer', 'Snapshot day', 'Last completed', 'Meditation', 'Japa', 'Mantra', 'Gratitude', 'Current streak', 'Longest', 'Stored XP', 'Stored level'].map(h => <th className="p-3" key={h}>{h}</th>)}</tr></thead><tbody>{customers.rows.map(row => <tr key={row.id} className="border-t border-white/10"><td className="p-3"><button className="text-[#f2ca50] underline" onClick={() => setSelected(row.firebase_uid)}>{row.firebase_uid}</button><div className="text-xs text-[#d0c5af] mt-1">{show(row.full_name)} ? {show(row.email)}</div></td>{[row.today_date, row.last_completed_date, row.today_meditation_done, row.today_japa_done, row.today_mantra_done, row.today_gratitude_done, row.current_streak, row.longest_streak, row.current_xp, row.level_name].map((v, i) => <td key={i} className="p-3">{show(v)}</td>)}</tr>)}</tbody></table></div><Pager page={query.page} total={customers.total} onChange={page => change({ page })} /></> : <Note>No customer snapshots match these filters.</Note>}</Panel>}
    {!loading && detail && <CustomerDetailTabs key={detail.progress.id + JSON.stringify(query)} detail={detail} />}
    {summary && section !== 'levels' && <><div className="grid xl:grid-cols-3 gap-5">{summary.sources.map(source => <Panel key={source.key} title={source.label}>{source.data.available ? <><dl className="grid grid-cols-3 gap-3">{[['Started', source.data.value.sessions], ['Completed', source.data.value.completed], ['Participants', source.data.value.participants]].map(([k, v]) => <div key={k}><dt className="text-xs text-[#d0c5af]">{k}</dt><dd className="text-2xl mt-2">{v}</dd></div>)}</dl>{source.data.value.sessions ? <><Chart data={source.data.value.trend} x="date" y="sessions" /><details className="text-sm"><summary className="cursor-pointer text-[#f2ca50]">Activity table</summary><table className="w-full mt-3"><thead><tr><th>Date (UTC)</th><th>Started</th><th>Completed</th></tr></thead><tbody>{source.data.value.trend.map(day => <tr key={day.date}><td>{day.date}</td><td>{day.sessions}</td><td>{day.completed}</td></tr>)}</tbody></table></details></> : <Note>No sessions in this range.</Note>}<Note>Participants are unique within this source. Sources are not summed, which avoids double-counting customers or practice events.</Note></> : <Note>Unavailable — {source.data.reason}</Note>}</Panel>)}</div><Panel title="Stored progress coverage · all time">{summary.snapshots.available ? <><p className="text-3xl">{summary.snapshots.value.count} <span className="text-base">Firebase-linked snapshots</span></p><Note>This is snapshot coverage, not the total participating customer population. Legacy records without a verified Firebase UID are excluded. These distributions ignore the session filters and may include stale snapshots.</Note><div className="grid lg:grid-cols-2 gap-4"><Chart data={summary.snapshots.value.levels} x="level" y="customers" /><Chart data={summary.snapshots.value.streaks} x="days" y="customers" /></div></> : <Note>Unavailable — {summary.snapshots.reason}</Note>}</Panel><Panel title="Unified progress metrics unavailable"><Note>Active practitioners by customer-local day, daily and average completion, lifetime XP distribution, category streak retention, inactivity and achievement trends require the authoritative shared progress backend. Session records cannot safely substitute for these metrics.</Note></Panel><p className="text-xs text-[#d0c5af]">Retrieved {summary.asOf}</p></>}
    {section === 'levels' && <Panel title="Ten-level customer source reference"><Note>These XP thresholds match the inspected customer source. They are not a live published configuration or a complete eligibility rule. Consistency and rolling-average requirements exist in an unapproved server proposal and are not activated here. Editing and publishing require the shared configuration backend.</Note><div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr>{['Level', 'Name', 'XP reference', 'Stored customers'].map(h => <th key={h} className="p-3">{h}</th>)}</tr></thead><tbody>{referenceLevels.map(([name, xp], i) => <tr key={name} className="border-t border-white/10"><td className="p-3">{i + 1}</td><td className="p-3">{name}</td><td className="p-3">{xp.toLocaleString()}</td><td className="p-3">{summary?.snapshots.available ? show(summary.snapshots.value.levels.find(l => l.level === i + 1)?.customers) : 'Unavailable'}</td></tr>)}</tbody></table></div><Note>Stored customer counts are all-time snapshots, not recalculated eligibility. Level 10 is the final level.</Note></Panel>}
    {section === 'achievements' && <Panel title="Permanent achievements · unavailable"><Note>The customer has achievement presentation contracts, but no verified persistent unlock ledger or shared definition-publishing API was found. The existing admin achievement screen uses demonstration storage, so it is not used for customer monitoring.</Note><Note>Unlock counts, criteria editing, publication and deactivation remain unavailable. Existing milestone history is not treated as permanent achievement history. No earned achievements or notification acknowledgements are changed.</Note></Panel>}
    {section === 'configuration' && <Configuration canDraft={canDraft} openPractices={openPractices} />}
  </div>;
}

const CustomerDetailTabs: React.FC<{ detail: CustomerDetail }> = ({ detail }) => {
  const [tab, setTab] = useState<'progress' | 'xp'>('progress');
  return <div className="space-y-6">
    <div className="flex gap-3" role="group" aria-label="Customer detail view">
      <button className={button} aria-pressed={tab === 'progress'} onClick={() => setTab('progress')}>Progress &amp; history</button>
      <button className={button} aria-pressed={tab === 'xp'} onClick={() => setTab('xp')}>XP</button>
    </div>
    {tab === 'xp' ? <SadhanaXpView embedded uid={detail.progress.firebase_uid} snapshot={detail.progress} /> : <><Snapshot row={detail.progress} /><History detail={detail} /></>}
  </div>;
};
