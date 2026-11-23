import React, { useEffect, useRef, useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { xpAdmin, emptyXpDraft, sameXpDocument, ledgerCsv, type Row, type Page, type ConfigurationHistory } from '../services/sadhanaXpAdmin';
import { categories, type SadhanaSection } from '../services/sadhanaManagementModel';
import { verifyAdminSession } from '../services/adminSession';
import { SadhanaXpConfigurationEditor } from './SadhanaXpConfigurationEditor';
import { streamLedgerCsv } from '../services/sadhanaXpExport';
import { SadhanaXpReconciliationSummary } from './SadhanaXpReconciliationSummary';

const input = 'w-full rounded-lg border border-white/20 bg-[#19202e] p-2';
const button = 'rounded-lg border border-[#f2ca50]/40 px-4 py-2 text-[#f2ca50] disabled:opacity-40';
const title = (s: string) => s.replaceAll('_', ' ').replace(/([a-z])([A-Z])/g, '$1 $2');
const show = (v: unknown): string => v == null ? 'Unavailable' : typeof v === 'object' ? JSON.stringify(v) : String(v);
const normalizedInstant = (value: string): string | null => {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
};
function Panel({ name, children }: { name: string; children: React.ReactNode }) { return <section className="rounded-xl border border-white/10 bg-[#19202e] p-5 space-y-4"><h2 className="text-xl text-[#f2ca50]">{name}</h2>{children}</section>; }
function Table({ rows, select }: { rows: Row[]; select?: (row: Row) => void }) {
  if (!rows.length) return <p>No records match this view.</p>;
  const keys = Object.keys(rows[0]);
  return <div className="overflow-auto"><table className="w-full text-sm text-left"><thead><tr>{select && <th>Details</th>}{keys.map(k => <th className="p-3 whitespace-nowrap" key={k}>{title(k)}</th>)}</tr></thead><tbody>{rows.map((r, i) => <tr key={String(r.id ?? r.customer_id ?? i)} className="border-t border-white/10">{select && <td><button className={button} onClick={() => select(r)}>Open</button></td>}{keys.map(k => <td key={k} className="p-3 max-w-md break-words">{show(r[k])}</td>)}</tr>)}</tbody></table></div>;
}
function Report({ value }: { value: Row }) {
  return <div className="space-y-4">{Object.entries(value).map(([key, v]) => <div key={key}><h3 className="text-[#f2ca50] capitalize">{title(key)}</h3>{Array.isArray(v) && v.every(x => x !== null && typeof x === 'object' && !Array.isArray(x)) ? <Table rows={v as Row[]} /> : <p className="break-words text-sm">{show(v)}</p>}</div>)}</div>;
}

export function SadhanaXpAdminView({ section = 'xp' }: { section?: SadhanaSection }) {
  const configSection = ['configuration','levels','achievements'].includes(section);
  const [tab, setTab] = useState(section === 'achievements' ? 'achievements' : configSection ? 'configuration' : ['customers','streaks'].includes(section) ? 'customers' : 'overview');
  const [role, setRole] = useState('');
  const [from, setFrom] = useState(new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10));
  const [through, setThrough] = useState(new Date().toISOString().slice(0, 10));
  const [category, setCategory] = useState('all');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [combinedFilters, setCombinedFilters] = useState(false);
  const [ledgerSearch, setLedgerSearch] = useState('');
  const [trend, setTrend] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [level, setLevel] = useState('');
  const [data, setData] = useState<Row | null>(null);
  const [listing, setListing] = useState<Page | null>(null);
  const [history, setHistory] = useState<ConfigurationHistory | null>(null);
  const [document, setDocument] = useState(JSON.stringify(emptyXpDraft(), null, 2));
  const [effective, setEffective] = useState('');
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);
  const [reviewSubmitting, setReviewSubmitting] = useState(false);
  const reviewSubmittingRef = useRef(false);
  const [selected, setSelected] = useState<Row | null>(null);
  const [review, setReview] = useState<Row | null>(null);
  const [opening, setOpening] = useState('');
  const [highest, setHighest] = useState('');
  const [reason, setReason] = useState('');
  const [transaction, setTransaction] = useState('');
  const [previewCustomer, setPreviewCustomer] = useState('');
  const [preview, setPreview] = useState<Row | null>(null);
  const [delta, setDelta] = useState('');
  const [key, setKey] = useState(crypto.randomUUID());
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [confirmation, setConfirmation] = useState<{ text: string; action: () => Promise<unknown> } | null>(null);
  const canEdit = role === 'editor' || role === 'super_admin';
  const isSuper = role === 'super_admin';
  const q = { from, through, category, page };
  useEffect(() => {
    if (!confirmation) return;
    const previous = window.document.activeElement as HTMLElement | null;
    window.document.getElementById('xp-confirm')?.parentElement?.querySelector('button')?.focus();
    return () => previous?.focus();
  }, [confirmation]);
  useEffect(() => { let active = true; verifyAdminSession().then(s => { if (active) setRole(s.role); }).catch(() => { if (active) setRole(''); }); return () => { active = false; }; }, []);
  useEffect(() => {
    let active = true; setBusy(true); setError(''); setData(null); setListing(null); setHistory(null);
    const timer = setTimeout(async () => {
      try {
        if (tab === 'audit') {
          const result = await xpAdmin.audit(page); if (active) setListing(result);
          if (isSuper) { const config = await xpAdmin.configurations(); if (active) setHistory(config); }
        }
        else if (tab === 'configuration') { const result = await xpAdmin.configurations(); if (active) setHistory(result); }
        else if (tab === 'ledger') { const result = await xpAdmin.searchLedger(q, selected ? String(selected.customer_id) : null, ledgerSearch); if (active) setListing(result); }
        else if (tab === 'achievements') { const result = await xpAdmin.achievements(search, page); if (active) { setListing(result); setData({ eligibilityChecks: result.eligibilityChecks }); } }
        else if (tab === 'customers') {
          if (selected) { const result = await xpAdmin.customer(String(selected.firebase_uid), q); if (active) setData(result); }
          else { const result = combinedFilters ? await xpAdmin.filteredCustomers(search, page, level ? Number(level) : null, q) : await xpAdmin.customers(search, page, level ? Number(level) : null); if (active) setListing(result); }
        } else { const result = await xpAdmin.overview(q); if (active) setData(result); }
      } catch (e) { if (active) setError(e instanceof Error ? e.message : 'Unavailable'); }
      finally { if (active) setBusy(false); }
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [tab, from, through, category, page, search, level, selected, revision, combinedFilters, ledgerSearch, role]);
  async function act(action: () => Promise<unknown>, success: string) {
    setBusy(true); setError(''); setMessage('');
    try { await action(); setMessage(success); setRevision(n => n + 1); }
    catch (e) { setError(e instanceof Error ? e.message : 'Action failed'); }
    finally { setBusy(false); }
  }
  const parse = () => { const value: unknown = JSON.parse(document); if (!value || Array.isArray(value) || typeof value !== 'object') throw new Error('Configuration must be an object.'); return value as Row; };
  const selectedVersion = history?.versions.find(v => v.id === selectedVersionId);
  const selectedVersionMatchesDraft = (version: ConfigurationHistory['versions'][number] | undefined) => {
    if (!version) return false;
    try {
      return sameXpDocument(parse(), version.document)
        && normalizedInstant(effective) !== null
        && normalizedInstant(effective) === normalizedInstant(version.effective_at);
    } catch {
      return false;
    }
  };
  const canReviewSelected = canEdit && !busy && selectedVersion?.status === 'draft'
    && !selectedVersion.reviewed && selectedVersionMatchesDraft(selectedVersion);
  const canPublishSelected = isSuper && !busy && selectedVersion?.status === 'draft'
    && selectedVersion.reviewed === true && Boolean(selectedVersion.reviewed_at)
    && selectedVersionMatchesDraft(selectedVersion);
  function invalidateSelectedReview() {
    if (selectedVersionId) {
      setSelectedVersionId(null);
      setConfirmation(null);
      setMessage('Draft changed. Select or save a version and record a new persisted review before publishing.');
    }
  }
  async function reviewSelectedConfiguration() {
    if (reviewSubmittingRef.current || !selectedVersionId) return;
    reviewSubmittingRef.current = true;
    setReviewSubmitting(true);
    const versionId = selectedVersionId;
    const draftDocument = document;
    const effectiveAt = normalizedInstant(effective);
    await act(async () => {
      const currentHistory = await xpAdmin.configurations();
      setHistory(currentHistory);
      const version = currentHistory.versions.find(v => v.id === versionId);
      if (!version || version.status !== 'draft' || !effectiveAt
        || !sameXpDocument(JSON.parse(draftDocument), version.document)
        || effectiveAt !== normalizedInstant(version.effective_at)) {
        throw new Error('The selected draft changed. Refresh and select the exact persisted version before reviewing.');
      }
      if (version.reviewed) throw new Error('This version already has a persisted review. Refresh the configuration history.');
      const validation = await xpAdmin.validate(version.document);
      if (!validation.valid) throw new Error(validation.reason || 'Configuration validation failed.');
      const reviewId = await xpAdmin.reviewConfiguration(version.id);
      if (!reviewId) throw new Error('The review service did not return a review identifier.');
      const refreshedHistory = await xpAdmin.configurations();
      setHistory(refreshedHistory);
      const reviewedVersion = refreshedHistory.versions.find(v => v.id === version.id);
      if (!reviewedVersion || reviewedVersion.status !== 'draft'
        || !sameXpDocument(reviewedVersion.document, version.document)
        || normalizedInstant(reviewedVersion.effective_at) !== normalizedInstant(version.effective_at)
        || reviewedVersion.reviewed !== true || !reviewedVersion.reviewed_at) {
        throw new Error('The review was submitted, but matching persisted review status could not be confirmed. Refresh before continuing.');
      }
    }, 'Draft validated; matching review is persisted. Super Admin publication remains separate.');
    reviewSubmittingRef.current = false;
    setReviewSubmitting(false);
  }
  async function saveDraft() {
    await act(async () => {
      const versionId = await xpAdmin.draft(parse(), new Date(effective).toISOString());
      const refreshedHistory = await xpAdmin.configurations();
      const savedVersion = refreshedHistory.versions.find(v => v.id === versionId);
      if (!savedVersion || savedVersion.status !== 'draft') {
        throw new Error('Draft was saved, but the persisted version could not be confirmed. Refresh configuration history.');
      }
      setHistory(refreshedHistory);
      setSelectedVersionId(savedVersion.id);
      setDocument(JSON.stringify(savedVersion.document, null, 2));
      setEffective(savedVersion.effective_at);
    }, 'New persisted draft saved and selected. Validate and record its review before publication.');
  }
  function confirmPublishSelected() {
    if (!canPublishSelected || !selectedVersion) return;
    const versionId = selectedVersion.id;
    const draftDocument = document;
    const effectiveAt = normalizedInstant(effective);
    setConfirmation({
      text: `Publish reviewed version ${selectedVersion.version} effective ${selectedVersion.effective_at}?`,
      action: async () => {
        const latestHistory = await xpAdmin.configurations();
        setHistory(latestHistory);
        const version = latestHistory.versions.find(v => v.id === versionId);
        if (!version || version.status !== 'draft' || version.reviewed !== true || !version.reviewed_at
          || !effectiveAt || !sameXpDocument(JSON.parse(draftDocument), version.document)
          || effectiveAt !== normalizedInstant(version.effective_at)) {
          throw new Error('Publication requires the exact selected draft with a matching persisted review. Refresh and review it again.');
        }
        await xpAdmin.publish(version.id, latestHistory.control.revision);
        setHistory(await xpAdmin.configurations());
      },
    });
  }
  async function exportAll() {
    const snapshot = await xpAdmin.beginExport(q, selected ? String(selected.customer_id) : null, ledgerSearch);
    const chunks: BlobPart[] = [];
    await streamLedgerCsv(after => xpAdmin.exportPage(snapshot.token, after), async chunk => { chunks.push(chunk); }, snapshot.total);
    const url = URL.createObjectURL(new Blob(chunks, { type: 'text/csv;charset=utf-8' }));
    const a = window.document.createElement('a'); a.href = url; a.download = 'sadhana-xp-ledger.csv'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <div className="p-4 sm:p-8 max-w-[1600px] mx-auto space-y-6">
    <header><p className="text-sm">Sadhana Management · Verified infrastructure</p><h1 className="text-3xl text-[#f2ca50] mt-2">Sadhana XP Administration</h1><p className="mt-3">Awards remain disabled pending trusted evidence and customer integration. Legacy balances are never counted as verified awards.</p></header>
    <nav aria-label="XP management" className="flex flex-wrap gap-2">{['overview','customers','ledger','configuration','achievements',...(['viewer','editor','super_admin'].includes(role) ? ['audit'] : [])].map(t => <button className={button} aria-pressed={tab === t} key={t} onClick={() => { setTab(t); setPage(1); setSearch(''); setReview(null); }}>{title(t)}</button>)}</nav>
    {tab === 'achievements' && <label className="block">Exact achievement code (blank for all)<input className={input} maxLength={100} value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} /></label>}
    {!['configuration','audit','achievements'].includes(tab) && <Panel name="Filters"><div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4"><label>From (customer local date)<input className={input} type="date" value={from} onChange={e => { setFrom(e.target.value); setPage(1); }} /></label><label>Through<input className={input} type="date" value={through} onChange={e => { setThrough(e.target.value); setPage(1); }} /></label><label>Activity<select className={input} value={category} onChange={e => { setCategory(e.target.value); setPage(1); }}><option value="all">All five activities</option>{categories.map(c => <option key={c}>{c}</option>)}</select></label><button className={button} disabled={busy} onClick={() => setRevision(n => n + 1)}>Refresh</button></div>
      {tab === 'customers' && !selected && <div className="grid sm:grid-cols-2 gap-4"><label>Name, exact UUID or Firebase UID<input className={input} value={search} maxLength={128} onChange={e => { setSearch(e.target.value); setPage(1); }} /></label><label>Highest earned level<select className={input} value={level} onChange={e => { setLevel(e.target.value); setPage(1); }}><option value="">All</option>{Array.from({ length: 10 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select></label><p>Directory filters use name and highest level. Date and category filters apply to customer detail and ledger.</p></div>}
    </Panel>}
    {error && <p role="alert" className="text-rose-300">{error}</p>}{message && <p role="status">{message}</p>}{busy && <p role="status">{reviewSubmitting ? 'Validating and recording configuration review…' : 'Loading…'}</p>}
    {selected && <Panel name="Selected customer"><p className="break-all">{show(selected.display_name)} · {show(selected.customer_id)}</p><button className={button} onClick={() => { setSelected(null); setReview(null); setPage(1); }}>Clear customer</button></Panel>}
    {tab === 'customers' && !selected && <label className="flex gap-2"><input type="checkbox" checked={combinedFilters} onChange={e => { setCombinedFilters(e.target.checked); setPage(1); }} />Require verified activity matching the date and category filters, together with name and level</label>}
    {tab === 'ledger' && <Panel name="Full-range ledger export"><label>Event, customer, source, configuration, adjustment reference or idempotency key<input className={input} value={ledgerSearch} maxLength={128} onChange={e => { setLedgerSearch(e.target.value); setPage(1); }} /></label><p>Exports the entire matching date/category/customer range from a fixed database snapshot. Network pages contain at most 500 events; the browser assembles the download in memory.</p><button className={button} disabled={busy} onClick={() => act(exportAll, 'Full snapshot exported successfully.')}>Export all matching events</button></Panel>}
    {data && <Panel name={tab === 'overview' ? 'Verified XP overview' : tab === 'achievements' ? 'Eligibility preview history (includes failed criteria)' : 'Customer XP detail'}>
      {tab === 'overview' && <><label>Trend period<select className={input} value={trend} onChange={e => setTrend(e.target.value as typeof trend)}><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option></select></label>{Array.isArray(data[trend]) && (data[trend] as Row[]).length > 0 && <><div className="h-64" role="img" aria-label={`Verified ${trend} XP`}><ResponsiveContainer><BarChart data={data[trend] as Row[]}><XAxis dataKey="period" /><YAxis /><Tooltip /><Bar dataKey="xp" fill="#f2ca50" /></BarChart></ResponsiveContainer></div><Table rows={(data[trend] as Row[]).map((r, i, rows) => ({ ...r, changeFromPreviousBucket: i ? Number(r.xp) - Number(rows[i-1].xp) : null }))} /><p>Boundary buckets cover only the selected dates. Changes compare consecutive returned buckets; missing periods are not inferred.</p></>}{(['currentLevelDistribution','activeStreakDistribution'] as const).map(key => Array.isArray(data[key]) && (data[key] as Row[]).length > 0 && <div key={key} className="h-64" role="img" aria-label={title(key)}><ResponsiveContainer><BarChart data={(data[key] as Row[]).map(r => ({ ...r, label: key === 'currentLevelDistribution' ? String(r.level) : `${r.category}: ${r.days}` }))}><XAxis dataKey="label" /><YAxis /><Tooltip /><Bar dataKey="customers" fill="#f2ca50" /></BarChart></ResponsiveContainer></div>)}</>}
      <Report value={data} />
      {tab === 'customers' && selected && typeof data.transactionCount === 'number' && <div className="flex flex-wrap gap-3 items-center" aria-label="Customer ledger pagination"><button className={button} disabled={page <= 1 || busy} onClick={() => setPage(n => n - 1)}>Previous ledger page</button><span>Page {page} · {data.transactionCount} ledger events</span><button className={button} disabled={busy || page * 25 >= data.transactionCount} onClick={() => setPage(n => n + 1)}>Next ledger page</button></div>}
    </Panel>}
    {listing && <Panel name={tab === 'audit' ? 'Audit history (private detail excluded)' : tab === 'ledger' ? 'Immutable XP ledger' : tab === 'achievements' ? 'Unlocked customers' : 'Customer XP directory'}><Table rows={listing.rows} select={tab === 'customers' ? r => { setSelected(r); setPage(1); setReview(null); } : undefined} /><div className="flex flex-wrap gap-3 items-center"><button className={button} disabled={page <= 1 || busy} onClick={() => setPage(n => n - 1)}>Previous</button><span>Page {page} · {listing.total} records</span><button className={button} disabled={page * 25 >= listing.total || busy} onClick={() => setPage(n => n + 1)}>Next</button>{tab === 'ledger' && <button className={button} onClick={() => { const url = URL.createObjectURL(new Blob([ledgerCsv(listing.rows)], { type: 'text/csv;charset=utf-8' })); const a = window.document.createElement('a'); a.href = url; a.download = `xp-ledger-page-${page}.csv`; a.click(); URL.revokeObjectURL(url); }}>Export this page</button>}</div></Panel>}
    {tab === 'customers' && selected && canEdit && <Panel name="Historical reconciliation"><p>Review unverified evidence independently. Opening balances require Super Admin approval; approval does not initialize or activate awards.</p><button className={button} disabled={busy} onClick={() => act(async () => setReview(await xpAdmin.review(String(selected.customer_id))), 'Review retrieved. No balances changed.')}>Generate reconciliation report</button>{review && <><SadhanaXpReconciliationSummary value={review} />{isSuper && <><label className="block">Approved opening XP<input className={input} type="number" min="0" value={opening} onChange={e => setOpening(e.target.value)} /></label><label className="block">Preserved highest level<input className={input} type="number" min="1" max="10" value={highest} onChange={e => setHighest(e.target.value)} /></label><label className="block">Approval note (at least 20 characters; no private evidence)<textarea className={input} value={reason} onChange={e => setReason(e.target.value)} /></label><button className={button} disabled={busy || opening === '' || highest === '' || reason.trim().length < 20} onClick={() => setConfirmation({ text: 'Approve this exact historical report and proposed opening balance?', action: () => xpAdmin.approve(String(selected.customer_id), review, Number(opening), Number(highest), reason) })}>Approve reconciliation</button></>}</>}</Panel>}
    {tab === 'ledger' && isSuper && <Panel name="Manual adjustment"><p>Creates a new immutable correction against an existing event. Reuse the same key after a timeout; changed payloads are rejected.</p><div className="grid sm:grid-cols-2 gap-4"><label>Original ledger event UUID<input className={input} value={transaction} onChange={e => setTransaction(e.target.value)} /></label><label>XP delta<input className={input} type="number" value={delta} onChange={e => setDelta(e.target.value)} /></label><label>Idempotency UUID<input className={input} value={key} onChange={e => setKey(e.target.value as typeof key)} /></label><label>Reason<textarea className={input} value={reason} onChange={e => setReason(e.target.value)} /></label></div><button className={button} disabled={busy || !transaction || !delta || reason.trim().length < 20} onClick={() => setConfirmation({ text: `Approve an immutable adjustment of ${delta} XP?`, action: () => xpAdmin.adjust(transaction, Number(delta), reason, key) })}>Review adjustment</button><button className={button} onClick={() => { setKey(crypto.randomUUID()); setTransaction(''); setDelta(''); setReason(''); }}>Start new adjustment</button></Panel>}
    {tab === 'configuration' && <Panel name="Versioned XP, formula, levels and achievements"><p>Drafts may contain missing decisions (null). Saving an edited draft or rolling back creates a new version. Publication requires complete approved values. Formula: 35/35/20/10, threshold 60%; Mantra listening 80%; Scripture excluded.</p>
      {history && <Table rows={history.versions.map(v => ({ id: v.id, version: v.version, status: v.status === 'published' ? 'published' : v.reviewed ? 'reviewed' : 'draft', reviewed_at: v.reviewed_at ?? null, effective_at: v.effective_at }))} select={r => { if (busy || reviewSubmittingRef.current) return; setConfirmation(null); const v = history.versions.find(v => v.id === r.id)!; setSelectedVersionId(v.id); setDocument(JSON.stringify(v.document, null, 2)); setEffective(v.effective_at); setMessage(`Persisted version ${v.version} selected. Review status is read from refreshed configuration history.`); }} />}
      <p role="status">{selectedVersion ? `Selected persisted version ${selectedVersion.version}: ${selectedVersion.status}; ${selectedVersion.reviewed ? 'matching review recorded' : 'no matching review recorded'}.` : 'No persisted configuration version selected.'}</p>
      <p>Save a draft, select its persisted version, validate and record its review, then publish only that reviewed version as Super Admin. Editing the document or effective instant clears the selected review state. Publication never enables XP processing.</p>
      {canEdit && <button className={button} disabled={!canReviewSelected || reviewSubmitting} onClick={() => void reviewSelectedConfiguration()}>{reviewSubmitting ? 'Validating and recording review…' : `Validate and record review for selected ${selectedVersion ? `version ${selectedVersion.version}` : 'draft'}`}</button>}
      <SadhanaXpConfigurationEditor value={document} onChange={value => { invalidateSelectedReview(); setDocument(value); }} disabled={!canEdit || busy} />
      <label className="block">Reconciled customer UUID for level and achievement preview<input className={input} value={previewCustomer} onChange={e => setPreviewCustomer(e.target.value)} /></label><button className={button} disabled={!canEdit || busy || !previewCustomer} onClick={() => act(async () => setPreview(await xpAdmin.preview(parse(), previewCustomer)), 'Eligibility preview saved. No XP or achievements granted.')}>Preview customer eligibility</button>{preview && <Report value={preview} />}
      <details><summary className="cursor-pointer">Advanced configuration document</summary><label className="block">Configuration JSON<textarea className={`${input} font-mono text-sm`} rows={22} value={document} disabled={!canEdit || busy} onChange={e => { invalidateSelectedReview(); setDocument(e.target.value); }} spellCheck={false} /></label></details>
      <label className="block">Effective instant (UTC, ISO 8601)<input className={input} placeholder="YYYY-MM-DDTHH:mm:ssZ" value={effective} onChange={e => { invalidateSelectedReview(); setEffective(e.target.value); }} disabled={!canEdit || busy} /></label>
      <div className="flex flex-wrap gap-3"><button className={button} disabled={!canEdit || busy} onClick={() => act(async () => { const result = await xpAdmin.validate(parse()); if (!result.valid) throw new Error(result.reason); }, 'Configuration validation passed. Historical events remain unchanged; award activation is blocked.')}>Validate / preview safety</button><button className={button} disabled={!canEdit || busy || !effective} onClick={() => void saveDraft()}>Save new draft version</button></div>
      {isSuper && <button className={button} disabled={!canPublishSelected} onClick={confirmPublishSelected}>Publish selected reviewed draft</button>}
    </Panel>}
    {tab === 'audit' && history && isSuper && <Panel name="Complete administrator audit"><Table rows={history.audit} /><p>Award processing: {history.control.awards_enabled ? 'Enabled' : 'Disabled'}. Activation is blocked in this phase.</p><label>Disable reason<textarea className={input} value={reason} onChange={e => setReason(e.target.value)} /></label><button className={button} disabled={busy || reason.trim().length < 10} onClick={() => setConfirmation({ text: 'Disable award processing and record this reason?', action: () => xpAdmin.disable(reason) })}>Disable processing</button></Panel>}
    {confirmation && <div role="dialog" onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); setConfirmation(null); } if (e.key === 'Tab') { const buttons = (e.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>('button:not(:disabled)'); const first = buttons[0], last = buttons[buttons.length - 1]; if (e.shiftKey && window.document.activeElement === first) { e.preventDefault(); last?.focus(); } else if (!e.shiftKey && window.document.activeElement === last) { e.preventDefault(); first?.focus(); } } }} aria-modal="true" aria-labelledby="xp-confirm" className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-6"><div className="bg-[#19202e] border border-white/20 rounded-xl p-6 max-w-lg space-y-4"><h2 id="xp-confirm">{confirmation.text}</h2><button className={button} onClick={() => setConfirmation(null)}>Cancel</button><button className={button} disabled={busy} onClick={() => { const action = confirmation.action; setConfirmation(null); void act(action, 'Action completed and audited.'); }}>Confirm</button></div></div>}
  </div>;
}
