import React, { useEffect, useState } from 'react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip } from 'recharts';
import { sadhanaManagementService } from '../services/sadhanaManagementService';
import { verifyAdminSession } from '../services/adminSession';
import { categories, referenceLevels, validateQuery, type Query, type ProgressRow } from '../services/sadhanaManagementModel';
import { readingEvents, readingEvidence, validateRuleProposal, type XpReport, type XpRuleProposal } from '../services/sadhanaXpModel';

const input = 'mt-1 w-full rounded-lg border border-white/20 bg-[#19202e] px-3 py-2 text-sm';
const button = 'rounded-lg border border-[#f2ca50]/40 px-4 py-2 text-sm text-[#f2ca50] disabled:opacity-40 disabled:cursor-not-allowed';
const name = (value: string) => value.replaceAll('_', ' ').replace(/^./, c => c.toUpperCase());
const Panel: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => <section className="rounded-2xl border border-white/10 bg-[#19202e] p-5 space-y-4"><h2 className="text-lg text-[#f2ca50] font-semibold">{title}</h2>{children}</section>;
const Note: React.FC<{ children: React.ReactNode }> = ({ children }) => <p className="text-sm text-[#d0c5af] leading-relaxed">{children}</p>;

export const XpRuleProposalView: React.FC = () => {
  const [canEdit, setCanEdit] = useState(false);
  const [rule, setRule] = useState<XpRuleProposal>({ category: 'scripture_reading', readingEvent: 'sloka', amount: null, maxAwards: null, repeatPolicy: 'never', eligibility: readingEvidence.sloka, effectiveDate: '' });
  const [review, setReview] = useState(false);
  useEffect(() => {
    let alive = true;
    verifyAdminSession().then(session => { if (alive) setCanEdit(['editor', 'super_admin'].includes(session.role)); }).catch(() => { if (alive) setCanEdit(false); });
    return () => { alive = false; };
  }, []);
  const errors = validateRuleProposal(rule);
  const change = (patch: Partial<XpRuleProposal>) => { setRule(value => ({ ...value, ...patch })); setReview(false); };
  return <Panel title="XP rule design · unsaved proposal">
    <Note>All five activities can be reviewed here. No approved shared configuration is connected. This proposal has no published version or audit record and is discarded when you leave. Entering values never changes customer rewards.</Note>
    {!canEdit && <Note>Only an editor or super administrator may edit this local proposal.</Note>}
    <fieldset disabled={!canEdit} className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
      <legend className="sr-only">Proposed XP rule</legend>
      <label className="text-sm">Activity<select className={input} value={rule.category} onChange={e => change({ category: e.target.value as XpRuleProposal['category'], amount: null, eligibility: e.target.value === 'scripture_reading' ? readingEvidence[rule.readingEvent] : '' })}>{categories.map(category => <option key={category} value={category}>{name(category)}</option>)}</select></label>
      {rule.category === 'scripture_reading' && <label className="text-sm">Reading event<select className={input} value={rule.readingEvent} onChange={e => { const event = e.target.value as XpRuleProposal['readingEvent']; change({ readingEvent: event, amount: null, eligibility: readingEvidence[event] }); }}>{readingEvents.map(event => <option key={event} value={event}>{name(event)}</option>)}</select></label>}
      <label className="text-sm">Proposed XP amount<input className={input} type="number" min="0" step="1" value={rule.amount ?? ''} placeholder="Not approved" onChange={e => change({ amount: e.target.value === '' ? null : Number(e.target.value) })} /></label>
      <label className="text-sm">Maximum eligible awards<input className={input} type="number" min="1" step="1" value={rule.maxAwards ?? ''} placeholder="Unspecified; scope needs review" onChange={e => change({ maxAwards: e.target.value === '' ? null : Number(e.target.value) })} /></label>
      <label className="text-sm">Repeat-reward proposal<select className={input} value={rule.repeatPolicy} onChange={e => change({ repeatPolicy: e.target.value as XpRuleProposal['repeatPolicy'] })}><option value="never">No repeat rewards</option><option value="approval_required">Request repeat-policy review</option></select></label>
      <label className="text-sm">Proposed effective date<input className={input} type="date" value={rule.effectiveDate} onChange={e => change({ effectiveDate: e.target.value })} /></label>
      <label className="text-sm sm:col-span-2 lg:col-span-3">Server-verified eligibility and award-limit scope<textarea className={input} rows={3} maxLength={2000} value={rule.eligibility} onChange={e => change({ eligibility: e.target.value })} /></label>
    </fieldset>
    <Note>Reading proposals require verified content ownership and explicit completion. Opening, scrolling, changing position and bookmarks are ineligible. The existing processor has no approved milestone/streak reward rules. Chapter/verse overlap and repeat scope must be approved before activation. Scripture Reading stays outside the four-category daily completion formula.</Note>
    <div className="flex flex-wrap gap-3"><button className={button} disabled={!canEdit} onClick={() => setReview(true)}>Validate proposal</button><button className={button} disabled title="Versioned storage, audit history and customer activation are not connected">Publish unavailable</button></div>
    {review && (errors.length ? <ul role="alert" className="text-rose-300 text-sm">{errors.map(error => <li key={error}>{error}</li>)}</ul> : <p role="status" className="text-amber-200 text-sm">Proposal fields are valid for review only. Eligibility, limit scope, publication time zone and repeat policy still require backend approval. Nothing was saved or activated.</p>)}
  </Panel>;
};

export const SadhanaXpView: React.FC<{ uid?: string; snapshot?: ProgressRow; embedded?: boolean }> = ({ uid, snapshot, embedded = false }) => {
  const [query, setQuery] = useState<Query>(() => {
    const through = new Date().toISOString().slice(0, 10);
    return { through, from: new Date(Date.parse(through) - 29 * 86400000).toISOString().slice(0, 10), category: 'all', search: '', page: 1, sort: 'updated_at', ascending: false };
  });
  const [report, setReport] = useState<XpReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [trend, setTrend] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [rankPage, setRankPage] = useState(1);
  const change = (patch: Partial<Query>) => { setReport(null); setQuery(q => ({ ...q, ...patch, page: patch.page ?? 1 })); setRankPage(1); };
  useEffect(() => {
    let alive = true;
    setReport(null); setError(''); setLoading(true);
    try { validateQuery(query); } catch (issue) { setError((issue as Error).message); setLoading(false); return; }
    const timer = setTimeout(() => {
      sadhanaManagementService.xp(query, uid).then(value => { if (alive) setReport(value); }).catch(issue => { if (alive) setError(issue instanceof Error ? issue.message : 'XP data unavailable.'); }).finally(() => { if (alive) setLoading(false); });
    }, 250);
    return () => { alive = false; clearTimeout(timer); };
  }, [query, uid, revision]);
  const audit = report?.audit.available === true ? report.audit.value : null;
  const next = snapshot?.level_number && snapshot.level_number < 10 ? referenceLevels[snapshot.level_number] : null;
  return <div className={embedded ? 'space-y-6' : 'p-4 sm:p-8 space-y-6 max-w-[1600px] mx-auto'}>
    <header><p className="text-xs uppercase tracking-widest text-[#d0c5af]">Sadhana Management</p><h1 className="text-3xl font-serif-headline text-[#f2ca50] mt-2">{uid ? 'Customer XP' : 'XP Analytics'}</h1>{uid && <p className="text-sm break-all mt-2">Firebase UID: {uid}</p>}</header>
    <Panel title="Verified XP coverage">
      <Note>{report?.ledger.reason ?? 'The authoritative customer XP ledger is not connected. Legacy logs below are stored records, not verified rewards or lifetime balances.'}</Note>
      <dl className="grid grid-cols-2 lg:grid-cols-4 gap-4">{['Lifetime XP', 'XP today', 'XP this week', 'XP this month', 'Total XP distributed', 'Scripture Reading XP', 'Achievement XP', 'Failed / rejected awards'].map(metric => <div key={metric}><dt className="text-sm text-[#d0c5af]">{metric}</dt><dd className="mt-1">Unavailable</dd></div>)}</dl>
    </Panel>
    {snapshot && <Panel title="Level and progression">
      <dl className="grid sm:grid-cols-3 gap-4"><div><dt className="text-sm text-[#d0c5af]">Stored level</dt><dd>{snapshot.level_name ?? 'Unavailable'}</dd></div><div><dt className="text-sm text-[#d0c5af]">Stored XP (unreconciled)</dt><dd>{snapshot.current_xp ?? 'Unavailable'}</dd></div><div><dt className="text-sm text-[#d0c5af]">Next XP threshold (source reference only)</dt><dd>{next ? `${next[0]}: ${next[1].toLocaleString()} XP` : snapshot.level_number === 10 ? 'Final defined level' : 'Unavailable'}</dd></div></dl>
      <Note>Snapshot updated {snapshot.updated_at}. Remaining XP, progression percentage, current eligibility, consistency and rolling-average requirements are unavailable until the shared server projection is connected. No level is inferred from these logs.</Note>
    </Panel>}
    <Panel title="Legacy XP audit filters">
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <label className="text-sm">From (UTC)<input type="date" className={input} value={query.from} onChange={e => change({ from: e.target.value })} /></label>
        <label className="text-sm">Through (UTC)<input type="date" className={input} value={query.through} onChange={e => change({ through: e.target.value })} /></label>
        <label className="text-sm">Activity<select className={input} value={query.category} onChange={e => change({ category: e.target.value as Query['category'] })}><option value="all">All five activities</option>{categories.map(c => <option key={c} value={c}>{name(c)}</option>)}</select></label>
        {!uid && <label className="text-sm">Exact customer Firebase UID<input className={input} maxLength={128} value={query.search} placeholder="All linked customers" onChange={e => change({ search: e.target.value })} /></label>}
      </div>
      <Note>These filters apply to legacy log timestamps. UTC audit periods are not customer-local practice days. Weekly buckets start Monday; boundary weeks/months include only the selected dates. Unmapped legacy users are excluded.</Note>
      <button className={button} onClick={() => setRevision(n => n + 1)}>Refresh XP records</button>
    </Panel>
    {loading && <div role="status" aria-label="Loading XP records" className="h-32 rounded-xl bg-white/5 animate-pulse"><span className="sr-only">Loading XP records</span></div>}
    {error && <p role="alert" className="text-rose-300">{error}</p>}
    {!loading && report?.audit.available === false && <Panel title="Legacy records unavailable"><Note>{report.audit.reason}</Note></Panel>}
    <Panel title="Activity-wise XP coverage"><div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-4">{categories.map(category => {
      const metric = audit?.categories.find(c => c.category === category)?.xp;
      return <div key={category}><h3 className="text-sm font-semibold">{name(category)}</h3><p className="text-2xl mt-2">{metric?.available === true ? metric.value.toLocaleString() : 'Unavailable'}</p><p className="text-xs text-[#d0c5af] mt-2">{metric?.available === true ? 'Recorded legacy XP · unverified' : category === 'scripture_reading' ? 'Reading rewards are not approved or connected.' : metric?.available === false ? metric.reason : 'No readable audit data.'}</p></div>;
    })}</div></Panel>
    {audit && <>
      <Panel title="Legacy XP trends · not verified distribution">
        <p className="text-2xl">{audit.recordedXp.toLocaleString()} <span className="text-sm">recorded XP in selected logs</span></p>
        <label className="text-sm block max-w-xs">Grouping<select className={input} value={trend} onChange={e => setTrend(e.target.value as typeof trend)}><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option></select></label>
        {audit[trend].length ? <><div className="h-64" role="img" aria-label={`${trend} recorded legacy XP`}><ResponsiveContainer width="100%" height="100%"><BarChart data={audit[trend]}><XAxis dataKey="period" stroke="#d0c5af" fontSize={11} /><YAxis stroke="#d0c5af" /><Tooltip contentStyle={{ background: '#19202e' }} /><Bar dataKey="xp" fill="#d4af37" /></BarChart></ResponsiveContainer></div><details><summary className="cursor-pointer text-[#f2ca50]">Trend data table</summary><table className="w-full text-sm"><thead><tr><th>Period (UTC)</th><th>Recorded XP</th></tr></thead><tbody>{audit[trend].map(row => <tr key={row.period}><td>{row.period}</td><td>{row.xp}</td></tr>)}</tbody></table></details></> : <Note>No legacy XP records match this range. This does not prove that the customer earned no XP.</Note>}
      </Panel>
      {!uid && <Panel title="Customer ranking by selected legacy logs">
        <Note>This is an audit ranking of recorded values, not a verified lifetime leaderboard. Level distribution remains under XP &amp; Levels as stored snapshots.</Note>
        <div className="overflow-x-auto"><table className="w-full text-sm text-left"><thead><tr><th className="p-2">Firebase UID</th><th className="p-2">Recorded XP</th></tr></thead><tbody>{audit.rankings.slice((rankPage - 1) * 25, rankPage * 25).map(row => <tr key={row.firebaseUid}><td className="p-2 break-all">{row.firebaseUid}</td><td className="p-2">{row.recordedXp}</td></tr>)}</tbody></table></div>
        <div className="flex gap-3 items-center"><button className={button} disabled={rankPage === 1} onClick={() => setRankPage(n => n - 1)}>Previous rankings</button><span>{rankPage} / {Math.max(1, Math.ceil(audit.rankings.length / 25))}</span><button className={button} disabled={rankPage * 25 >= audit.rankings.length} onClick={() => setRankPage(n => n + 1)}>Next rankings</button></div>
      </Panel>}
      <Panel title="XP record history · legacy logs">
        <Note>No authoritative transaction ledger is connected. IDs below identify stored log rows. The log has no verified award timestamp, rule version, transaction status or idempotency key; those fields remain unavailable. Meditation source IDs are shown only when explicitly persisted.</Note>
        {audit.rows.length ? <div className="overflow-x-auto"><table className="w-full text-sm text-left"><thead><tr>{['Log ID', 'Customer', 'Activity', 'Recorded XP', 'Logged at', 'Source event ID', 'Rule version', 'Award status', 'Idempotency key'].map(h => <th key={h} className="p-3 whitespace-nowrap">{h}</th>)}</tr></thead><tbody>{audit.rows.map(row => <tr className="border-t border-white/10" key={row.id}>{[row.id, row.firebase_uid, name(row.practice_type), row.xp_awarded, row.logged_at, row.meditation_session_id ?? 'Unavailable', 'Unavailable', 'Unavailable', 'Unavailable'].map((value, i) => <td className="p-3" key={i}>{value}</td>)}</tr>)}</tbody></table></div> : <Note>No records on this page.</Note>}
        <div className="flex flex-wrap items-center gap-3"><button className={button} disabled={query.page === 1} onClick={() => change({ page: query.page - 1 })}>Previous records</button><span className="text-sm">Page {query.page} / {Math.max(1, Math.ceil(audit.total / 25))} · {audit.total} logs</span><button className={button} disabled={query.page * 25 >= audit.total} onClick={() => change({ page: query.page + 1 })}>Next records</button></div>
      </Panel>
    </>}
    <Panel title="Scripture-wise XP, achievements and failures"><Note>Scripture-wise XP breakdown, milestone/streak rewards, permanent achievement history and rejected-award statistics are unavailable. No server-authoritative source for these records has been verified. A saved reading position, bookmark or client-reported completion is never used to fill them.</Note></Panel>
    {report && <p className="text-xs text-[#d0c5af]">Report retrieved {report.asOf}</p>}
  </div>;
};
