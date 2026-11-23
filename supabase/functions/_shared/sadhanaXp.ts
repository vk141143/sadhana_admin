import { present, unavailable, type Query } from '../../../src/services/sadhanaManagementModel.ts';
import { summarizeXpAudit, type XpReport, type LegacyXpRecord } from '../../../src/services/sadhanaXpModel.ts';

export const xpLogFields = 'id,firebase_uid,practice_type,xp_awarded,logged_at,meditation_session_id';
export async function readXpReport(db: any, query: Query, uid?: string): Promise<XpReport> {
  const ledger = { available: false as const, reason: 'The shared customer ledger has no verified deployed repository. Lifetime XP, customer-local period totals, award status, configuration versions, idempotency and failure history are unavailable.' };
  const base = { asOf: new Date().toISOString(), ledger };
  if (query.category === 'scripture_reading') return { ...base, audit: unavailable('Scripture Reading has no approved persisted XP source. Reading positions and client completion claims are not XP evidence.') };
  try {
    const rows: LegacyXpRecord[] = [];
    let expected: number | null = null;
    // Exact counts detect provider row caps and avoid reporting a partial total as complete.
    while (true) {
      let request = db.from('sadhana_practice_log').select(xpLogFields, { count: 'exact' })
        .not('firebase_uid', 'is', null).gte('logged_at', query.from + 'T00:00:00Z')
        .lt('logged_at', new Date(Date.parse(query.through) + 86400000).toISOString()).order('logged_at').order('id');
      if (query.category !== 'all') request = request.eq('practice_type', query.category);
      if (uid || query.search) request = request.eq('firebase_uid', uid ?? query.search);
      const result = await request.range(rows.length, rows.length + 499);
      const count: unknown = result.count;
      if (result.error || !Array.isArray(result.data) || typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) throw new Error('Legacy XP records could not be retrieved.');
      if (count > 10000) throw new Error('More than 10,000 records match. Narrow the date range or select a customer.');
      if (expected !== null && expected !== count) throw new Error('XP records changed during this report. Refresh to retry.');
      expected = count;
      rows.push(...result.data);
      if (rows.length === expected) break;
      if (!result.data.length || rows.length > expected) throw new Error('Incomplete XP record page.');
    }
    return { ...base, audit: present(summarizeXpAudit(rows, query.page, query.category)) };
  } catch (error) {
    return { ...base, audit: unavailable(error instanceof Error ? error.message : 'Legacy XP reports are unavailable.') };
  }
}
