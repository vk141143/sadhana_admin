import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSadhanaManagementHandler, readAll, progressFields } from '../supabase/functions/_shared/sadhanaManagement.ts';
import { AccessError } from '../supabase/functions/_shared/adminPolicy.ts';
import { validateQuery, validateWeights, previewWeights, referenceWeights, referenceLevels, sessionSummary, validateResponse } from '../src/services/sadhanaManagementModel.ts';
const query = { from: '2026-11-01', through: '2026-11-14', category: 'all', search: '', page: 1, sort: 'updated_at', ascending: false };
const request = (body: unknown) => new Request('https://example.test', { method: 'POST', body: JSON.stringify(body) });
type Call = { table: string; method: string; args: any[] };
function database(resolver: (table: string, calls: Call[]) => any) {
  const calls: Call[] = [];
  return { calls, from(table: string) {
    const local: Call[] = [];
    const chain: any = {};
    for (const method of ['select', 'eq', 'not', 'gte', 'lte', 'lt', 'ilike', 'in', 'order', 'range', 'limit', 'maybeSingle']) {
      chain[method] = (...args: any[]) => { const call = { table, method, args }; calls.push(call); local.push(call); return chain; };
    }
    chain.then = (resolve: any, reject: any) => Promise.resolve(resolver(table, local)).then(resolve, reject);
    return chain;
  } };
}
const empty = () => ({ data: [], error: null, count: 0 });
const handler = (db: any, role = 'viewer') => createSadhanaManagementHandler(async () => ({ db, admin: { role } }));
test('query validation rejects invalid dates, excessive ranges, injection and pagination', () => {
  assert.equal(validateQuery(query).page, 1);
  for (const patch of [{ from: '2026-02-30' }, { from: '2024-01-01' }, { page: 0 }, { page: 1.5 }, { sort: 'email.desc' }, { category: 'private_reflections' }, { through: '2026-10-01' }, { ascending: 'true' }]) assert.throws(() => validateQuery({ ...query, ...patch }));
});
test('formula preview validates totals, threshold and exclusion of scripture', () => {
  assert.deepEqual(validateWeights(referenceWeights, 60), []);
  assert.deepEqual(previewWeights(referenceWeights, 60, ['meditation', 'japa']), { percent: 70, complete: true });
  assert.deepEqual(previewWeights(referenceWeights, 60, ['meditation', 'mantra']), { percent: 55, complete: false });
  assert.deepEqual(previewWeights(referenceWeights, 60, ['meditation', 'meditation']), { percent: 35, complete: false });
  for (const threshold of [0, -1, 101, NaN, Infinity]) assert.ok(validateWeights(referenceWeights, threshold).length);
  assert.ok(validateWeights({ ...referenceWeights, meditation: 36 }, 60).length);
  assert.ok(validateWeights({ ...referenceWeights, meditation: NaN }, 60).length);
  assert.ok(validateWeights({ ...referenceWeights, scripture_reading: 0 } as any, 60).length);
  assert.equal(previewWeights({ ...referenceWeights, japa: 2 }, 60, []), null);
  assert.equal(referenceLevels.length, 10);
  assert.equal(referenceLevels[9][1], 100000);
});
for (const status of [401, 403, 503]) test(`authorization ${status} fails before any data access`, async () => {
  const h = createSadhanaManagementHandler(async () => { throw new AccessError(status, 'Denied'); });
  assert.equal((await h(request({ action: 'summary', query }))).status, status);
});
for (const role of ['viewer', 'editor', 'super_admin']) test(`${role} can read; publishing and award operations are unavailable`, async () => {
  const db = database(empty);
  assert.equal((await handler(db, role)(request({ action: 'summary', query }))).status, 200);
  for (const action of ['publish', 'award-xp', 'update-streak', 'delete-achievement', 'save-draft']) assert.equal((await handler(db, role)(request({ action, query }))).status, 400);
  assert.ok(db.calls.every(c => !['insert', 'update', 'delete', 'upsert', 'rpc'].includes(c.method)));
});
test('dashboard separates unavailable sources from real empty sources', async () => {
  const db = database(table => table === 'customer_sadhana_practice_sessions' ? { data: null, error: { code: 'PGRST205' } } : empty());
  const result = await (await handler(db)(request({ action: 'summary', query }))).json();
  assert.equal(result.sources[0].data.value.sessions, 0);
  assert.equal(result.sources[1].data.available, false);
  assert.equal(result.sources[1].data.value, undefined);
  assert.equal(result.snapshots.value.count, 0);
});
test('customer pagination, dates, sorting and category filter reach database', async () => {
  const db = database(empty);
  const response = await handler(db)(request({ action: 'customers', query: { ...query, page: 3, category: 'meditation' } }));
  assert.equal(response.status, 200);
  assert.ok(db.calls.some(c => c.method === 'range' && c.args[0] === 50 && c.args[1] === 74));
  assert.ok(db.calls.some(c => c.method === 'eq' && c.args[0] === 'today_meditation_done'));
  assert.ok(db.calls.some(c => c.method === 'gte' && c.args[0] === 'today_date' && c.args[1] === query.from));
  assert.ok(db.calls.some(c => c.method === 'order' && c.args[0] === 'id'));
});
test('search uses profiles only for explicit Firebase identity selection and escapes wildcards', async () => {
  const db = database(table => table === 'users' ? { data: [{ firebase_uid: 'firebase-A' }], count: 1, error: null } : empty());
  await handler(db)(request({ action: 'customers', query: { ...query, search: 'a_%' } }));
  assert.equal(db.calls.filter(c => c.method === 'ilike').length, 3);
  assert.ok(db.calls.filter(c => c.method === 'ilike').every(c => c.args[1] === '%a\\_\\%%'));
  assert.ok(db.calls.some(c => c.table === 'sadhana_progress' && c.method === 'in' && c.args[0] === 'firebase_uid' && c.args[1][0] === 'firebase-A'));
});
test('profile search failure is not represented as no customers', async () => {
  const db = database(() => ({ data: null, error: {} }));
  assert.equal((await handler(db)(request({ action: 'customers', query: { ...query, search: 'a' } }))).status, 503);
});
test('customer history maps chant identity, never UUID-casts Firebase or exposes journals', async () => {
  const db = database(table => table === 'sadhana_progress' ? { data: { id: 'progress', firebase_uid: 'firebase-A' }, error: null } : table === 'chant_identities' ? { data: { id: 'chant-uuid' }, error: null } : empty());
  const response = await handler(db)(request({ action: 'customer', uid: 'firebase-A', query }));
  assert.equal(response.status, 200);
  assert.ok(db.calls.some(c => c.table === 'chant_identities' && c.method === 'eq' && c.args[0] === 'firebase_uid' && c.args[1] === 'firebase-A'));
  assert.ok(db.calls.some(c => c.table === 'chant_sessions' && c.method === 'eq' && c.args[0] === 'user_id' && c.args[1] === 'chant-uuid'));
  assert.ok(db.calls.filter(c => c.method === 'select').every(c => !/reflection|journal|\*/.test(c.args[0])));
  assert.ok(!progressFields.includes('user_id'));
});
test('source pagination retrieves later pages and rejects truncation', async () => {
  let pages = 0;
  const result = await readAll(() => ({ range: async () => ({ data: pages++ === 0 ? Array(500).fill({}) : [{}], error: null }) }));
  assert.equal(result.length, 501);
  await assert.rejects(readAll(() => ({ range: async () => ({ data: Array(500).fill({}), error: null }) })), /exceeds/);
  await assert.rejects(readAll(() => ({ range: async () => ({ data: null, error: {} }) })), /unavailable/);
});
test('session summary counts saved records, not XP or customer eligibility', () => {
  const result = sessionSummary([{ id: '1', firebase_uid: 'a', status: 'completed', started_at: '2026-11-01T12:00:00Z', completed_at: '2026-11-01T12:05:00Z' }, { id: '2', firebase_uid: 'a', status: 'active', started_at: '2026-11-01T13:00:00Z', completed_at: null }]);
  assert.equal(result.sessions, 2); assert.equal(result.completed, 1); assert.equal(result.participants, 1);
  assert.equal(result.trend[0].sessions, 2);
  assert.equal('xp' in result, false);
  assert.throws(() => sessionSummary([{ id: '1', status: 'completed', started_at: '2026-11-01T00:00:00Z', completed_at: null }]), /incomplete/);
});
test('malformed responses fail closed while explicit unavailable sources and genuine zeros are accepted', () => {
  const data = { asOf: '2026-11-14T00:00:00Z', sources: [{ key: 'meditation', label: 'Meditation', data: { available: true, value: { sessions: 0, completed: 0, participants: 0, trend: [] } } }], snapshots: { available: false, reason: 'Unavailable' } };
  assert.doesNotThrow(() => validateResponse('summary', data));
  for (const bad of [null, {}, { ...data, sources: [{}] }, { ...data, snapshots: { available: true, value: {} } }]) assert.throws(() => validateResponse('summary', bad));
  assert.doesNotThrow(() => validateResponse('customers', { rows: [], total: 0, page: 1 }));
  assert.throws(() => validateResponse('customers', { rows: [], total: null, page: 1 }));
});
test('category analytics filter each saved source independently', async () => {
  const db = database(empty);
  const result = await (await handler(db)(request({ action: 'summary', query: { ...query, category: 'scripture_reading' } }))).json();
  assert.equal(result.sources.length, 1);
  assert.equal(result.sources[0].key, 'scripture_reading');
  assert.ok(db.calls.some(c => c.method === 'eq' && c.args[0] === 'category' && c.args[1] === 'scripture_reading'));
  assert.ok(!db.calls.some(c => c.table === 'chant_sessions' || c.table === 'user_meditation_sessions'));
});
test('production entry point uses existing authorization; new backend has no mutation path', () => {
  const entry = readFileSync(new URL('../supabase/functions/sadhana-management/index.ts', import.meta.url), 'utf8');
  const shared = readFileSync(new URL('../supabase/functions/_shared/sadhanaManagement.ts', import.meta.url), 'utf8');
  assert.match(entry, /requireAdmin\(request\)/);
  assert.doesNotMatch(shared, /\.(insert|update|upsert|delete|rpc)\(/);
});
