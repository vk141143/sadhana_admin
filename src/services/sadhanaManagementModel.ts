/** Read models only. This module never computes customer XP, eligibility or streaks. */
export const categories = ['meditation', 'japa', 'mantra', 'gratitude', 'scripture_reading'] as const;
export type Category = typeof categories[number];
export const sections = ['overview', 'customers', 'analytics', 'xp', 'streaks', 'levels', 'achievements', 'configuration'] as const;
export type SadhanaSection = typeof sections[number];
export type Availability<T> = { available: true; value: T } | { available: false; reason: string };
export type ProgressRow = {
  full_name?: string | null; email?: string | null;
  id: string; firebase_uid: string; current_xp: number | null; level_number: number | null;
  level_name: string | null; current_streak: number | null; longest_streak: number | null;
  last_completed_date: string | null; today_date: string | null; completion_percentage: number | null;
  today_meditation_done: boolean | null; today_japa_done: boolean | null;
  today_mantra_done: boolean | null; today_gratitude_done: boolean | null; updated_at: string;
};
export type SessionRow = { id: string; firebase_uid?: string; user_id?: string; category?: Category; status: string; started_at: string; completed_at: string | null };
export type SourceReport = { key: string; label: string; data: Availability<{ sessions: number; completed: number; participants: number; trend: { date: string; sessions: number; completed: number }[] }> };
export type Summary = { sources: SourceReport[]; snapshots: Availability<{ count: number; levels: { level: number; customers: number }[]; streaks: { days: string; customers: number }[] }>; asOf: string };
export type CustomerPage = { rows: ProgressRow[]; total: number; page: number };
export type CustomerDetail = { progress: ProgressRow; history: { label: string; data: Availability<SessionRow[]> }[] };
export type Query = { from: string; through: string; category: 'all' | Category; search: string; page: number; sort: 'updated_at' | 'current_xp' | 'current_streak'; ascending: boolean };
export function validateQuery(value: unknown): Query {
  const q = value as Query;
  const date = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
  if (!q || !date(q.from) || !date(q.through) || q.from > q.through || Date.parse(q.through) - Date.parse(q.from) > 366 * 86400000 ||
    !['all', ...categories].includes(q.category) || typeof q.search !== 'string' || q.search.length > 128 ||
    !Number.isInteger(q.page) || q.page < 1 || q.page > 10000 || !['updated_at', 'current_xp', 'current_streak'].includes(q.sort) || typeof q.ascending !== 'boolean') throw new Error('Choose a valid date range (up to 367 days), category and page.');
  return { from: q.from, through: q.through, category: q.category, search: q.search.trim(), page: q.page, sort: q.sort, ascending: q.ascending };
}
export const unavailable = <T>(reason: string): Availability<T> => ({ available: false, reason });
export const present = <T>(value: T): Availability<T> => ({ available: true, value });
export function sessionSummary(rows: SessionRow[]) {
  if (rows.some(row => !row || typeof row.id !== 'string' || !row.id ||
    !(typeof row.firebase_uid === 'string' && row.firebase_uid || typeof row.user_id === 'string' && row.user_id) ||
    !Number.isFinite(Date.parse(row.started_at)) || !['active', 'paused', 'in_progress', 'completed', 'abandoned'].includes(row.status))) {
    throw new Error('Session source returned incomplete data.');
  }
  const days = new Map<string, { date: string; sessions: number; completed: number }>();
  for (const row of rows) {
    const date = row.started_at.slice(0, 10);
    const day = days.get(date) ?? { date, sessions: 0, completed: 0 };
    day.sessions++; if (row.status === 'completed') day.completed++;
    days.set(date, day);
  }
  return { sessions: rows.length, completed: rows.filter(r => r.status === 'completed').length,
    participants: new Set(rows.map(r => r.firebase_uid ?? r.user_id).filter(Boolean)).size,
    trend: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)) };
}
// Reference copied from the inspected customer progressConfig.ts, NOT a live configuration.
export const referenceWeights = { meditation: 35, japa: 35, mantra: 20, gratitude: 10 };
export type Weights = typeof referenceWeights;
export function validateWeights(weights: Weights, threshold: number): string[] {
  const values = Object.values(weights);
  if (Object.keys(weights).sort().join() !== Object.keys(referenceWeights).sort().join()) return ['Exactly the four weighted categories are required.'];
  const errors: string[] = [];
  if (values.some(v => !Number.isFinite(v) || v < 0 || v > 100)) errors.push('Each weight must be between 0 and 100.');
  if (Math.abs(values.reduce((a, b) => a + b, 0) - 100) > 0.000001) errors.push('Weights must total 100%.');
  if (!Number.isFinite(threshold) || threshold <= 0 || threshold > 100) errors.push('The threshold must be greater than 0 and at most 100%.');
  return errors;
}
/** Hypothetical configuration preview only; never used for customer reports. */
export function previewWeights(weights: Weights, threshold: number, done: (keyof Weights)[]) {
  if (validateWeights(weights, threshold).length) return null;
  const percent = [...new Set(done)].reduce((total, category) => total + weights[category], 0);
  return { percent, complete: percent >= threshold };
}
export const referenceLevels = [
  ['Temple Entrance', 0], ['Sacred Garden', 100], ['Lotus Courtyard', 300], ['Temple Hall', 700],
  ['Sacred Mandapam', 1500], ['Inner Corridor', 3000], ['Divine Sanctum', 6000], ['Garbhagriha', 12000],
  ['Divine Light', 25000], ['Eternal Seeker', 100000],
] as const;

/** Reject malformed successful responses before they reach charts or customer tables. */
export function validateResponse(action: string, value: unknown): void {
  const record = (v: any) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const count = (v: any) => Number.isSafeInteger(v) && v >= 0;
  const text = (v: any) => typeof v === 'string';
  const list = (v: any, check: (item: any) => boolean) => Array.isArray(v) && v.every(check);
  const availability = (v: any, check: (item: any) => boolean) => record(v) &&
    (v.available === false && text(v.reason) && v.reason.length > 0 || v.available === true && check(v.value));
  const progress = (v: any) => record(v) && text(v.id) && text(v.firebase_uid) && text(v.updated_at) &&
    ['current_xp', 'level_number', 'current_streak', 'longest_streak', 'completion_percentage'].every(k => v[k] === null || count(v[k])) &&
    ['today_date', 'last_completed_date', 'level_name'].every(k => v[k] === null || text(v[k])) &&
    ['today_meditation_done', 'today_japa_done', 'today_mantra_done', 'today_gratitude_done'].every(k => v[k] === null || typeof v[k] === 'boolean');
  const session = (v: any) => record(v) && text(v.id) && text(v.status) && text(v.started_at) && (v.completed_at === null || text(v.completed_at));
  const data = value as any;
  const valid = record(data) && (
    action === 'summary' && text(data.asOf) && list(data.sources, s => record(s) && text(s.key) && text(s.label) && availability(s.data, v => record(v) && count(v.sessions) && count(v.completed) && count(v.participants) && list(v.trend, d => record(d) && text(d.date) && count(d.sessions) && count(d.completed)))) &&
      availability(data.snapshots, v => record(v) && count(v.count) && list(v.levels, l => record(l) && count(l.level) && count(l.customers)) && list(v.streaks, s => record(s) && text(s.days) && count(s.customers))) ||
    action === 'customers' && list(data.rows, progress) && count(data.total) && count(data.page) && data.page >= 1 ||
    action === 'customer' && progress(data.progress) && list(data.history, h => record(h) && text(h.label) && availability(h.data, v => list(v, session)))
  );
  if (!valid) throw new Error('The service returned incomplete Sadhana data. Retry or contact the project maintainer.');
}
