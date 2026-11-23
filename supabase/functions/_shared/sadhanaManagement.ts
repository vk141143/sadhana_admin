import { AccessError } from './adminPolicy.ts';
import { readXpReport } from './sadhanaXp.ts';
import { categories, present, unavailable, sessionSummary, validateQuery } from '../../../src/services/sadhanaManagementModel.ts';
import type { Query, SessionRow, ProgressRow, SourceReport, Category } from '../../../src/services/sadhanaManagementModel.ts';

export const progressFields = 'id,firebase_uid,current_xp,level_number,level_name,current_streak,longest_streak,last_completed_date,today_date,today_meditation_done,today_japa_done,today_mantra_done,today_gratitude_done,completion_percentage,updated_at';
const sessionFields = 'id,firebase_uid,status,started_at,completed_at';
const sources: { key: string; label: string; table: string; fields: string; category?: Category }[] = [
  { key: 'meditation', label: 'Meditation sessions', table: 'user_meditation_sessions', fields: sessionFields },
  ...categories.filter(category => category !== 'meditation').map(category => ({ key: category, category, label: category.replaceAll('_', ' ') + ' (customer-reported sessions)', table: 'customer_sadhana_practice_sessions', fields: sessionFields + ',category' })),
  { key: 'chant', label: 'Chant sessions (separate catalogue)', table: 'chant_sessions', fields: 'id,user_id,status,started_at,completed_at' },
];
const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
const pattern = (text: string) => '%' + text.replace(/[\\%_]/g, '\\$&') + '%';
async function withProfiles(db: any, rows: ProgressRow[]): Promise<ProgressRow[]> {
  if (!rows.length) return rows;
  const profiles = await db.from('users').select('firebase_uid,full_name,email').in('firebase_uid', rows.map(r => r.firebase_uid));
  if (profiles.error || !Array.isArray(profiles.data)) return rows.map(row => ({ ...row, full_name: null, email: null }));
  return rows.map(row => {
    const profile = profiles.data.find((p: any) => p.firebase_uid === row.firebase_uid);
    return { ...row, full_name: profile?.full_name ?? null, email: profile?.email ?? null };
  });
}
function period(query: any, q: Query) {
  return query.gte('started_at', q.from + 'T00:00:00Z').lt('started_at', new Date(Date.parse(q.through) + 86400000).toISOString());
}
// Bounded and deterministic. A truncated or failed source is unavailable, never a partial total.
export async function readAll(makeQuery: () => any): Promise<any[]> {
  const result: any[] = [];
  for (let offset = 0; offset <= 10000; offset += 500) {
    const page = await makeQuery().range(offset, offset + 499);
    if (page.error || !Array.isArray(page.data)) throw new Error('Source unavailable.');
    result.push(...page.data);
    if (result.length > 10000) throw new Error('Report exceeds 10,000 records. Narrow the date range.');
    if (page.data.length < 500) return result;
  }
  throw new Error('Report exceeds the supported size.');
}
function selectedSources(q: Query) {
  return sources.filter(s => q.category === 'all' || s.key === q.category);
}
async function sourceRows(db: any, source: typeof sources[number], q: Query, uid?: string) {
  let chantId: string | undefined;
  if (uid && source.key === 'chant') {
    const mapping = await db.from('chant_identities').select('id').eq('firebase_uid', uid).maybeSingle();
    if (mapping.error) throw new Error('Identity mapping unavailable.');
    if (!mapping.data) return [];
    chantId = mapping.data.id;
  }
  return readAll(() => {
    let request = period(db.from(source.table).select(source.fields), q).order('started_at').order('id');
    if (source.category) request = request.eq('category', source.category);
    if (uid) request = request.eq(source.key === 'chant' ? 'user_id' : 'firebase_uid', chantId ?? uid);
    return request;
  }) as Promise<SessionRow[]>;
}
function failure(error: unknown) {
  return error instanceof Error && error.message.startsWith('Report exceeds') ? error.message : 'This source could not be read. Its deployment, schema or permissions may be unavailable.';
}
export function createSadhanaManagementHandler(authorize: (r: Request) => Promise<{ db: any; admin: { role: string } }>) {
  return async (request: Request): Promise<Response> => {
    if (request.method === 'OPTIONS') return new Response(null, { headers });
    if (request.method !== 'POST') return reply({ error: 'Method not allowed.' }, 405);
    try {
      const { db } = await authorize(request);
      let body: any;
      try { body = await request.json(); } catch { return reply({ error: 'A JSON request is required.' }, 400); }
      if (!['summary', 'customers', 'customer', 'xp'].includes(body?.action)) return reply({ error: 'Only read operations are available. Configuration publishing requires the shared customer backend.' }, 400);
      let q: Query;
      try { q = validateQuery(body.query); } catch (error) { return reply({ error: (error as Error).message }, 400); }
      if (body.action === 'xp') {
        if (body.uid !== undefined && (typeof body.uid !== 'string' || !body.uid.trim() || body.uid.length > 128)) return reply({ error: 'A valid Firebase customer identifier is required.' }, 400);
        return reply(await readXpReport(db, q, body.uid));
      }
      if (body.action === 'summary') {
        const reports: SourceReport[] = await Promise.all(selectedSources(q).map(async source => {
          try { return { key: source.key, label: source.label, data: present(sessionSummary(await sourceRows(db, source, q))) }; }
          catch (error) { return { key: source.key, label: source.label, data: unavailable(failure(error)) }; }
        }));
        let snapshots;
        try {
          const rows = await readAll(() => db.from('sadhana_progress').select('id,level_number,current_streak').not('firebase_uid', 'is', null).order('id'));
          if (rows.some(row => !Number.isInteger(row.level_number) || row.level_number < 1 || row.level_number > 10 || !Number.isInteger(row.current_streak) || row.current_streak < 0)) throw new Error('Incomplete snapshot values.');
          snapshots = present({ count: rows.length,
            levels: Array.from({ length: 10 }, (_, i) => ({ level: i + 1, customers: rows.filter(r => r.level_number === i + 1).length })),
            streaks: [{ days: '0', customers: rows.filter(r => r.current_streak === 0).length }, { days: '1–6', customers: rows.filter(r => r.current_streak >= 1 && r.current_streak <= 6).length }, { days: '7–29', customers: rows.filter(r => r.current_streak >= 7 && r.current_streak <= 29).length }, { days: '30+', customers: rows.filter(r => r.current_streak >= 30).length }],
          });
        } catch (error) { snapshots = unavailable(failure(error)); }
        return reply({ sources: reports, snapshots, asOf: new Date().toISOString() });
      }
      if (body.action === 'customers') {
        let query = db.from('sadhana_progress').select(progressFields, { count: 'exact' }).not('firebase_uid', 'is', null)
          .gte('today_date', q.from).lte('today_date', q.through);
        if (q.search) {
          const matches = await Promise.all(['firebase_uid', 'full_name', 'email'].map(field =>
            db.from('users').select('firebase_uid', { count: 'exact' }).ilike(field, pattern(q.search)).order('firebase_uid').limit(1000)));
          if (matches.some(result => result.error || !Array.isArray(result.data) || !Number.isInteger(result.count))) return reply({ error: 'Customer profile search is unavailable. Clear the search to browse snapshots.' }, 503);
          if (matches.some(result => result.count > 1000 || result.count !== result.data.length)) return reply({ error: 'Too many profile matches. Use a more specific search.' }, 400);
          const ids = [...new Set(matches.flatMap(result => result.data.map((row: any) => row.firebase_uid)).filter(Boolean))];
          if (ids.length > 1000) return reply({ error: 'Too many profile matches. Use a more specific search.' }, 400);
          if (!ids.length) return reply({ rows: [], total: 0, page: q.page });
          query = query.in('firebase_uid', ids);
        }
        if (q.category === 'scripture_reading') return reply({ error: 'Scripture progress is not present in legacy snapshots. Use Practice Analytics for saved reading reports.' }, 409);
        if (q.category !== 'all') query = query.eq('today_' + q.category + '_done', true);
        const result = await query.order(q.sort, { ascending: q.ascending, nullsFirst: false }).order('id').range((q.page - 1) * 25, q.page * 25 - 1);
        if (result.error || !Array.isArray(result.data) || typeof result.count !== 'number') return reply({ error: 'Customer snapshots could not be retrieved.' }, 503);
        return reply({ rows: await withProfiles(db, result.data), total: result.count, page: q.page });
      }
      if (typeof body.uid !== 'string' || !body.uid || body.uid.length > 128) return reply({ error: 'A valid Firebase customer identifier is required.' }, 400);
      const result = await db.from('sadhana_progress').select(progressFields).eq('firebase_uid', body.uid).maybeSingle();
      if (result.error) return reply({ error: 'Customer snapshot unavailable.' }, 503);
      if (!result.data) return reply({ error: 'Customer snapshot not found.' }, 404);
      const history = await Promise.all(selectedSources(q).map(async source => {
        try { return { label: source.label, data: present(await sourceRows(db, source, q, body.uid)) }; }
        catch (error) { return { label: source.label, data: unavailable(failure(error)) }; }
      }));
      return reply({ progress: (await withProfiles(db, [result.data]))[0], history });
    } catch (error) {
      if (error instanceof AccessError) return reply({ error: error.message }, error.status);
      return reply({ error: 'Sadhana management is temporarily unavailable.' }, 503);
    }
  };
}
