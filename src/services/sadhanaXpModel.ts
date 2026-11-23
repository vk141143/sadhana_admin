import { categories, type Category, type Availability, present, unavailable } from './sadhanaManagementModel.ts';

// Existing legacy log contract, not the proposed customer XpLedgerEvent contract.
export interface LegacyXpRecord {
  id: string; firebase_uid: string; practice_type: Exclude<Category, 'scripture_reading'>;
  xp_awarded: number; logged_at: string; meditation_session_id: string | null;
}
export interface XpAudit {
  trust: 'legacy_unverified';
  recordedXp: number;
  categories: { category: Category; xp: Availability<number> }[];
  daily: { period: string; xp: number }[];
  weekly: { period: string; xp: number }[];
  monthly: { period: string; xp: number }[];
  rankings: { firebaseUid: string; recordedXp: number }[];
  rows: LegacyXpRecord[]; total: number; page: number;
}
export interface XpReport {
  asOf: string;
  ledger: { available: false; reason: string };
  audit: Availability<XpAudit>;
}
const count = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) >= 0;
const text = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
export function validateLegacyXpRecord(value: unknown): asserts value is LegacyXpRecord {
  const row = value as LegacyXpRecord;
  if (!row || !text(row.id) || !text(row.firebase_uid) || !categories.slice(0, 4).includes(row.practice_type) ||
    !count(row.xp_awarded) || !text(row.logged_at) || !Number.isFinite(Date.parse(row.logged_at)) ||
    !(row.meditation_session_id === null || text(row.meditation_session_id))) throw new Error('Incomplete legacy XP records.');
}
/** Summarizes stored logs on the server. Never awards XP or derives a lifetime balance. */
export function summarizeXpAudit(rows: LegacyXpRecord[], page: number, category: Category | 'all'): XpAudit {
  rows.forEach(validateLegacyXpRecord);
  if (new Set(rows.map(row => row.id)).size !== rows.length) throw new Error('Duplicate log IDs; report is unavailable.');
  const total = rows.reduce((sum, row) => sum + row.xp_awarded, 0);
  if (!count(total)) throw new Error('XP total is outside the supported range.');
  const grouped = (key: (row: LegacyXpRecord) => string) => {
    const values = new Map<string, number>();
    rows.forEach(row => { const id = key(row); values.set(id, (values.get(id) ?? 0) + row.xp_awarded); });
    return [...values].sort(([a], [b]) => a.localeCompare(b)).map(([period, xp]) => ({ period, xp }));
  };
  const day = (row: LegacyXpRecord) => new Date(row.logged_at).toISOString().slice(0, 10);
  return {
    trust: 'legacy_unverified', recordedXp: total,
    categories: categories.map(c => ({ category: c, xp: c === 'scripture_reading'
      ? unavailable('No approved Scripture Reading XP source is connected.')
      : category !== 'all' && category !== c ? unavailable('Outside the selected activity filter.')
      : present(rows.filter(row => row.practice_type === c).reduce((sum, row) => sum + row.xp_awarded, 0)) })),
    daily: grouped(day),
    weekly: grouped(row => { const date = new Date(day(row)); date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7); return date.toISOString().slice(0, 10); }),
    monthly: grouped(row => day(row).slice(0, 7)),
    rankings: grouped(row => row.firebase_uid).map(row => ({ firebaseUid: row.period, recordedXp: row.xp })).sort((a, b) => b.recordedXp - a.recordedXp || a.firebaseUid.localeCompare(b.firebaseUid)),
    rows: [...rows].sort((a, b) => Date.parse(b.logged_at) - Date.parse(a.logged_at) || a.id.localeCompare(b.id)).slice((page - 1) * 25, page * 25), total: rows.length, page,
  };
}
export function parseXpReport(value: unknown): XpReport {
  const data = value as XpReport;
  if (!data || !text(data.asOf) || !Number.isFinite(Date.parse(data.asOf)) || data.ledger?.available !== false || !text(data.ledger.reason) || !data.audit) throw new Error('Invalid XP response.');
  if (data.audit.available === false) { if (!text(data.audit.reason)) throw new Error('Invalid XP availability.'); return data; }
  const v = data.audit.value;
  if (data.audit.available !== true || !v || v.trust !== 'legacy_unverified' || !count(v.recordedXp) || !count(v.total) || !count(v.page) || v.page < 1 ||
    !Array.isArray(v.rows) || v.rows.length > 25 || !Array.isArray(v.categories) || v.categories.length !== 5 ||
    !v.categories.every((c, i) => c.category === categories[i] && c.xp && (c.xp.available === false ? text(c.xp.reason) : c.xp.available === true && count(c.xp.value))) ||
    ![v.daily, v.weekly, v.monthly].every(list => Array.isArray(list) && list.every(item => text(item.period) && count(item.xp))) ||
    !Array.isArray(v.rankings) || !v.rankings.every(r => text(r.firebaseUid) && count(r.recordedXp))) throw new Error('Incomplete XP audit response.');
  v.rows.forEach(validateLegacyXpRecord);
  return data;
}

export const readingEvents = ['sloka', 'chapter', 'milestone', 'streak'] as const;
export type ReadingEvent = typeof readingEvents[number];
export interface XpRuleProposal {
  category: Category; readingEvent: ReadingEvent; amount: number | null; maxAwards: number | null;
  repeatPolicy: 'never' | 'approval_required'; eligibility: string; effectiveDate: string;
}
export const readingEvidence: Record<ReadingEvent, string> = {
  sloka: 'Server-verified explicit completion of an eligible sloka belonging to the selected chapter and scripture.',
  chapter: 'Server-verified completion of the approved chapter scope; a position change or a chapter-open event is insufficient.',
  milestone: 'Server-verified reading milestone derived from accepted, unique reading units; milestone criteria require approval.',
  streak: 'Server-confirmed scripture streak in the customer’s persisted timezone; streak criteria require approval.',
};
export function validateRuleProposal(rule: XpRuleProposal): string[] {
  const errors: string[] = [];
  if (!categories.includes(rule.category) || !readingEvents.includes(rule.readingEvent)) errors.push('Choose a supported activity and reading event.');
  if (!count(rule.amount)) errors.push('Specify a non-negative integer XP amount for review.');
  if (rule.maxAwards !== null && (!count(rule.maxAwards) || rule.maxAwards < 1)) errors.push('Maximum awards must be a positive integer or left unspecified.');
  if (!['never', 'approval_required'].includes(rule.repeatPolicy)) errors.push('Choose a repeat policy.');
  if (!rule.eligibility.trim() || rule.eligibility.length > 2000) errors.push('Describe the server-verified eligibility condition (up to 2,000 characters).');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(rule.effectiveDate) || !Number.isFinite(Date.parse(rule.effectiveDate)) || new Date(rule.effectiveDate).toISOString().slice(0, 10) !== rule.effectiveDate) errors.push('Choose a valid proposed effective date.');
  return errors;
}
