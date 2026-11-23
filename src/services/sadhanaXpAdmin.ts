import { supabase } from './supabaseClient';
import { categories, referenceLevels } from './sadhanaManagementModel';

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type Row = Record<string, Json>;
export interface Page { rows: Row[]; total: number }
export interface ConfigurationHistory {
  control: { revision: number; awards_enabled: boolean };
  versions: { id: string; version: number; status: 'draft' | 'published'; effective_at: string; document: Row; reviewed?: boolean; reviewed_at?: string | null }[];
  audit: Row[];
}
export interface Filters { from: string; through: string; category: string; page: number }
const args = (q: Filters) => ({ p_from: q.from, p_through: q.through, p_category: q.category === 'all' ? null : q.category });
async function rpc<T>(name: string, parameters: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(name, parameters);
  if (error) {
    if (error.code === 'PGRST202' || error.code === '42883') throw new Error('Admin XP migration is pending deployment. This feature is unavailable.');
    if (error.code === '42501') throw new Error('Your active admin role does not authorize this action.');
    if (name === 'review_sadhana_xp_history' || name === 'approve_sadhana_xp_reconciliation') {
      throw new Error('Reconciliation request could not be completed. Refresh the review and check approval requirements.');
    }
    throw new Error(error.message || 'XP service unavailable.');
  }
  return data as T;
}
export function emptyXpAchievement(): Row {
  return { code: '', name: '', description: '', icon: '', active: false, requiredLevel: null, requiredXp: null, consistencyDays: null, averagePercent: null, category: null, activityRequirements: [], streakRequirements: [] };
}

/** JSONB object key order is not significant; array order and all values are. */
export function sameXpDocument(left: Json, right: Json): boolean {
  const canonical = (value: Json): string => {
    if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
    if (value !== null && typeof value === 'object') return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
    return JSON.stringify(value);
  };
  return canonical(left) === canonical(right);
}

export function emptyXpDraft(): Row {
  return { weights: { meditation: 35, japa: 35, mantra: 20, gratitude: 10 }, completionThreshold: 60,
    averageWindowDays: null, minimumXp: null,
    rules: Object.fromEntries(categories.map(c => [c, { active: false, amount: null, maxPerDay: null, dailyXpCap: null,
      minimumRatio: c === 'mantra' ? 0.8 : null, repeatPolicy: 'never', verifierVersion: null, description: '', effectiveStart: null, effectiveEnd: null }])),
    levels: referenceLevels.map(([name, requiredXp], i) => ({ level: i + 1, name, requiredXp, description: '', consistencyDays: null, averagePercent: null, multiplier: null, activityRequirements: [], streakRequirements: [] })),
    achievements: [] };
}
export const xpAdmin = {
  audit: (page: number) => rpc<Page>('admin_read_sadhana_xp_audit', { p_page: page }),
  overview: (q: Filters) => rpc<Row>('admin_sadhana_xp_overview', args(q)),
  customers: (search: string, page: number, level: number | null) => rpc<Page>('admin_sadhana_xp_customers', { p_search: search, p_page: page, p_level: level }),
  filteredCustomers: (search: string, page: number, level: number | null, q: Filters) => rpc<Page>('admin_filter_sadhana_xp_customers', { p_search: search, p_page: page, p_level: level, ...args(q) }),
  beginExport: (q: Filters, customer: string | null, search: string) => rpc<{ token: string; total: number }>('begin_sadhana_xp_export', { ...args(q), p_customer: customer, p_search: search }),
  exportPage: (token: string, after: string | null) => rpc<{ rows: Row[]; next: string | null }>('read_sadhana_xp_export', { p_token: token, p_after: after }),
  ledger: (q: Filters, customer: string | null = null) => rpc<Page>('admin_sadhana_xp_ledger', { ...args(q), p_customer: customer, p_page: q.page }),
  searchLedger: (q: Filters, customer: string | null, search: string) => rpc<Page>('search_sadhana_xp_ledger', { ...args(q), p_customer: customer, p_page: q.page, p_search: search }),
  customer: (uid: string, q: Filters) => rpc<Row>('admin_sadhana_xp_detail', { ...args(q), p_firebase_uid: uid, p_page: q.page }),
  configurations: () => rpc<ConfigurationHistory>('admin_read_sadhana_xp_configuration'),
  draft: (document: Row, effectiveAt: string) => rpc<string>('draft_sadhana_xp_configuration', { p_document: document, p_effective_at: effectiveAt }),
  validate: (document: Row) => rpc<{ valid: boolean; reason?: string }>('validate_sadhana_xp_configuration', { p_document: document }),
  preview: (document: Row, customer: string) => rpc<Row>('preview_sadhana_xp_eligibility', { p_document: document, p_customer: customer }),
  achievements: (code: string, page: number) => rpc<Page & { eligibilityChecks: Row[] }>('admin_sadhana_xp_achievements', { p_code: code, p_page: page }),
  publish: (id: string, revision: number) => rpc<number>('publish_sadhana_xp_configuration', { p_version: id, p_expected_revision: revision }),
  reviewConfiguration: (id: string) => rpc<string>('review_sadhana_xp_configuration', { p_version: id }),
  review: (id: string) => rpc<Row>('review_sadhana_xp_history', { p_customer: id }),
  approve: (id: string, report: Row, opening: number, level: number, reason: string) => rpc<string>('approve_sadhana_xp_reconciliation', {
    p_customer: id, p_expected_report: report, p_opening_xp: opening, p_highest_level: level, p_reference: reason,
  }),
  adjust: (id: string, delta: number, reason: string, key: string) => rpc<string>('adjust_sadhana_xp', { p_transaction: id, p_delta: delta, p_reason: reason, p_idempotency_key: key }),
  disable: (reason: string) => rpc<null>('set_sadhana_xp_enabled', { p_enabled: false, p_reason: reason }),
};

/** CSV cells are quoted and spreadsheet formula prefixes are neutralized. */
export function ledgerCsv(rows: Row[]): string {
  const columns = ['id','customer_id','category','kind','xp_amount','created_at','local_date','source_kind','source_id','configuration_version','idempotency_key','balance_before','balance_after','verification_status'];
  const cell = (value: Json | undefined) => '"' + String(value ?? '').replace(/^(\s*[=+@\-]|[\t\r])/, "'$&").replaceAll('"', '""') + '"';
  return [columns.map(cell).join(','), ...rows.map(row => columns.map(c => cell(row[c])).join(','))].join('\r\n');
}
