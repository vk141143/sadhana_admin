export const categories = ['meditation', 'japa', 'mantra', 'gratitude', 'scripture_reading'] as const;
export type Category = typeof categories[number];
export type Submission = { category: Category; sourceId: string; idempotencyKey: string };
export type Principal = { uid: string; projectId: string };
export type Evidence = {
  uid: string; sourceId: string; practiceId: string; category: Category;
  sourceKind: 'meditation_session' | 'chant_session' | 'sadhana_session';
  method: 'duration' | 'repetitions' | 'listening' | 'entries';
  measured: number; target: number; verifierVersion: string;
};
export type ReportQuery = { from: string; through: string; category?: Category; page: number };
export type XpReport = {
  available: boolean; customerId?: string; reason?: string; lifetimeXp?: number;
  currentLevel?: number; highestEarnedLevel?: number; todayXp?: number; weekXp?: number; monthXp?: number;
  progress?: { currentLevel: number; consistencyDays: number; averageCompletionPercent: number; timezone: string };
  activityXp?: unknown[]; transactions?: unknown[]; achievements?: unknown[]; daily?: unknown[];
  streaks?: { category: Category | 'daily_sadhana'; timezone: string; currentStreak: number; longestStreak: number; lastSuccessfulDate: string | null; missedDaysInRange: number; history: unknown[] }[];
  levelHistory?: { recorded_at: string; achieved_level: number }[];
};
export class XpError extends Error {
  constructor(public code: string, public status = 400) { super(code); }
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function parseSubmission(raw: unknown): Submission {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new XpError('INVALID_REQUEST');
  const v = raw as Record<string, unknown>;
  if (Object.keys(v).some(k => !['category', 'sourceId', 'idempotencyKey'].includes(k)) ||
      !categories.includes(v.category as Category) || typeof v.sourceId !== 'string' || !uuid.test(v.sourceId) ||
      typeof v.idempotencyKey !== 'string' || !uuid.test(v.idempotencyKey)) throw new XpError('INVALID_REQUEST');
  return v as Submission;
}
export function parseReportQuery(raw: Record<string, unknown>): ReportQuery {
  const day = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) &&
    Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
  const page = raw.page === undefined ? 1 : Number(raw.page);
  if (Object.keys(raw).some(k => !['from','through','category','page'].includes(k)) || !day(raw.from) || !day(raw.through) ||
    raw.from > raw.through || Date.parse(raw.through) - Date.parse(raw.from) > 366 * 86400000 ||
    !Number.isInteger(page) || page < 1 || page > 10000 || (raw.category !== undefined && !categories.includes(raw.category as Category))) throw new XpError('INVALID_REPORT_FILTERS');
  return { from: raw.from, through: raw.through, page, category: raw.category as Category | undefined };
}
