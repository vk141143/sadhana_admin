import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { SadhanaXpView, XpRuleProposalView } from '../src/views/SadhanaXpView';
import { summarizeXpAudit, parseXpReport, validateRuleProposal, readingEvidence, type LegacyXpRecord } from '../src/services/sadhanaXpModel';
import { readXpReport, xpLogFields } from '../supabase/functions/_shared/sadhanaXp';
import { createSadhanaManagementHandler } from '../supabase/functions/_shared/sadhanaManagement';
import { AccessError } from '../supabase/functions/_shared/adminPolicy';
import { categories, type Query } from '../src/services/sadhanaManagementModel';

const query: Query = { from: '2026-11-01', through: '2026-11-14', category: 'all', search: '', page: 1, sort: 'updated_at', ascending: false };
const row = (patch: Partial<LegacyXpRecord> = {}): LegacyXpRecord => ({ id: 'log-1', firebase_uid: 'firebase-A', practice_type: 'meditation', xp_awarded: 10, logged_at: '2026-11-01T23:30:00Z', meditation_session_id: 'session-1', ...patch });
function dbFixture(pages: { data: unknown; count: number | null; error?: unknown }[]) {
  const calls: { method: string; args: any[] }[] = [];
  let index = 0;
  return { calls, from: (table: string) => {
    calls.push({ method: 'from', args: [table] });
    const chain: any = {};
    for (const method of ['select', 'not', 'gte', 'lt', 'order', 'eq', 'range']) chain[method] = (...args: any[]) => { calls.push({ method, args }); return chain; };
    chain.then = (resolve: any, reject: any) => Promise.resolve(pages[index++] ?? { data: [], count: 0 }).then(resolve, reject);
    return chain;
  } };
}
const body = (action = 'xp', patch: object = {}) => new Request('https://example.test', { method: 'POST', body: JSON.stringify({ action, query, ...patch }) });
test('activity summaries add only stored logs; Scripture stays unavailable rather than zero', () => {
  const rows = categories.slice(0, 4).map((category, i) => row({ id: String(i), practice_type: category as LegacyXpRecord['practice_type'], xp_awarded: i }));
  const result = summarizeXpAudit(rows, 1, 'all');
  assert.equal(result.recordedXp, 6);
  assert.deepEqual(result.categories[0].xp, { available: true, value: 0 });
  assert.equal(result.categories[4].xp.available, false);
  assert.equal(result.trust, 'legacy_unverified');
  assert.equal('lifetimeXp' in result, false);
});
test('filters exclude other activities without presenting them as zero', () => {
  const result = summarizeXpAudit([row()], 1, 'meditation');
  assert.equal(result.categories[0].xp.available, true);
  assert.equal(result.categories[1].xp.available, false);
});
test('UTC audit grouping handles Monday boundaries and month boundaries without changing customer days', () => {
  const result = summarizeXpAudit([row(), row({ id: '2', logged_at: '2026-11-02T00:00:00Z', xp_awarded: 20 }), row({ id: '3', logged_at: '2026-12-01T00:00:00Z', xp_awarded: 30 })], 1, 'all');
  assert.deepEqual(result.weekly, [{ period: '2026-10-26', xp: 10 }, { period: '2026-11-02', xp: 20 }, { period: '2026-11-30', xp: 30 }]);
  assert.deepEqual(result.monthly, [{ period: '2026-11', xp: 30 }, { period: '2026-12', xp: 30 }]);
});
test('log pagination is deterministic and preserves historical input', () => {
  const rows = Array.from({ length: 30 }, (_, i) => row({ id: String(i).padStart(2, '0') }));
  const original = structuredClone(rows);
  const result = summarizeXpAudit(rows, 2, 'all');
  assert.equal(result.rows.length, 5); assert.equal(result.rows[0].id, '25');
  assert.deepEqual(rows, original);
});
test('invalid and duplicate log IDs cannot inflate reports', () => {
  assert.throws(() => summarizeXpAudit([row(), row()], 1, 'all'), /Duplicate/);
  for (const patch of [{ xp_awarded: -1 }, { xp_awarded: null }, { firebase_uid: null }, { practice_type: 'scripture_reading' }, { logged_at: 'bad' }]) assert.throws(() => summarizeXpAudit([row(patch as any)], 1, 'all'));
  assert.throws(() => summarizeXpAudit([row({ xp_awarded: Number.MAX_SAFE_INTEGER }), row({ id: '2' })], 1, 'all'), /range/);
});
test('XP reads use explicit safe columns, exclusive end date and exact owner mapping', async () => {
  const db = dbFixture([{ data: [row()], count: 1 }]);
  const result = await readXpReport(db, { ...query, category: 'meditation', search: 'other' }, 'firebase-A');
  assert.equal(result.audit.available, true);
  assert.ok(db.calls.some(c => c.method === 'eq' && c.args[0] === 'firebase_uid' && c.args[1] === 'firebase-A'));
  assert.ok(!db.calls.some(c => c.args.includes('other')));
  assert.ok(db.calls.some(c => c.method === 'gte' && c.args[0] === 'logged_at' && c.args[1] === '2026-11-01T00:00:00Z'));
  assert.ok(db.calls.some(c => c.method === 'lt' && c.args[1] === '2026-11-15T00:00:00.000Z'));
  assert.ok(db.calls.some(c => c.method === 'select' && c.args[0] === xpLogFields));
  assert.doesNotMatch(xpLogFields, /reflection|password|\*/);
  assert.doesNotThrow(() => parseXpReport(result));
});
test('provider row caps are paginated using actual counts', async () => {
  const db = dbFixture([{ data: [row()], count: 2 }, { data: [row({ id: '2' })], count: 2 }]);
  const result = await readXpReport(db, query);
  assert.equal(result.audit.available && result.audit.value.total, 2);
  assert.deepEqual(db.calls.filter(c => c.method === 'range').map(c => c.args[0]), [0, 1]);
});
test('missing, truncated, oversized or changing datasets are unavailable, not partial totals', async () => {
  for (const pages of [
    [{ data: null, count: null, error: {} }], [{ data: [row()], count: 10001 }],
    [{ data: [], count: 1 }], [{ data: [row()], count: 2 }, { data: [], count: 3 }],
  ]) {
    const result = await readXpReport(dbFixture(pages), query);
    assert.equal(result.audit.available, false); assert.equal(result.ledger.available, false);
  }
});
test('genuine empty legacy log result stays zero without inventing lifetime XP', async () => {
  const result = await readXpReport(dbFixture([{ data: [], count: 0 }]), query);
  assert.equal(result.audit.available && result.audit.value.recordedXp, 0);
  assert.equal(result.ledger.available, false);
});
test('reading selection never queries position, client reports or invented ledgers', async () => {
  const db = dbFixture([]);
  const result = await readXpReport(db, { ...query, category: 'scripture_reading' });
  assert.equal(result.audit.available, false); assert.equal(db.calls.length, 0);
});
for (const status of [401, 403]) test(`XP denies unauthorized access (${status})`, async () => {
  const handler = createSadhanaManagementHandler(async () => { throw new AccessError(status, 'Denied'); });
  assert.equal((await handler(body())).status, status);
});
for (const role of ['viewer', 'editor', 'super_admin']) test(`${role} reads XP but cannot publish or edit XP`, async () => {
  const db = dbFixture([{ data: [], count: 0 }]);
  const handler = createSadhanaManagementHandler(async () => ({ db, admin: { role } }));
  assert.equal((await handler(body())).status, 200);
  for (const action of ['award-xp', 'publish', 'save-xp-rule', 'update-xp']) assert.equal((await handler(body(action))).status, 400);
  assert.equal((await handler(body('xp', { uid: '' }))).status, 400);
});
test('all reading proposal types require explicit amounts, eligibility and dates; none publish', () => {
  for (const readingEvent of ['sloka', 'chapter', 'milestone', 'streak'] as const) {
    const proposal = { category: 'scripture_reading' as const, readingEvent, amount: null, maxAwards: null, repeatPolicy: 'never' as const, eligibility: readingEvidence[readingEvent], effectiveDate: '' };
    assert.equal(validateRuleProposal(proposal).length, 2);
    assert.deepEqual(validateRuleProposal({ ...proposal, amount: 2, effectiveDate: '2026-11-20' }), []);
    assert.ok(validateRuleProposal({ ...proposal, amount: -1, maxAwards: 0, effectiveDate: '2026-02-30' }).length >= 3);
  }
});
test('XP response parser rejects malformed data and fake authoritative status', () => {
  const value = { asOf: '2026-11-14T00:00:00Z', ledger: { available: false, reason: 'Not deployed' }, audit: { available: true, value: summarizeXpAudit([], 1, 'all') } };
  assert.doesNotThrow(() => parseXpReport(value));
  for (const bad of [null, {}, { ...value, ledger: { available: true } }, { ...value, audit: { available: true, value: {} } }]) assert.throws(() => parseXpReport(bad));
});
test('XP screens show all five activities, unavailable verified metrics and disabled publication', () => {
  const html = renderToStaticMarkup(createElement(SadhanaXpView, { uid: 'customer-A', embedded: true }));
  for (const value of ['Meditation', 'Japa', 'Mantra', 'Gratitude', 'Scripture reading', 'Lifetime XP', 'XP today', 'XP this week', 'XP this month', 'Loading XP records']) assert.ok(html.includes(value), value);
  const proposal = renderToStaticMarkup(createElement(XpRuleProposalView));
  assert.match(proposal, /unsaved proposal/); assert.match(proposal, /disabled=""[^>]*>Publish unavailable/);
  assert.match(proposal, /Opening, scrolling, changing position and bookmarks are ineligible/);
});
test('new XP backend has no writes, reward calculator or direct table fallback', () => {
  const code = readFileSync(new URL('../supabase/functions/_shared/sadhanaXp.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(code, /\.(insert|update|upsert|delete|rpc)\(/);
  assert.doesNotMatch(code, /reading_progress|current_xp|calculateXP/);
});
