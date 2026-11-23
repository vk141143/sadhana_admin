import type { SupabaseClient } from '@supabase/supabase-js';
import { XpError, type Category, type Evidence, type Submission } from './contracts';

export type SourceRow = Record<string, unknown> & { id: string; firebase_uid: string; status: string; completed_at: string | null };
export interface SourceStore {
  owned(category: Category, sourceId: string, uid: string): Promise<SourceRow | null>;
  practice(id: string, category: Category): Promise<boolean>;
}
export type AdapterApproval = {
  verifierVersion: string; catalogAuditReference: string; identityAuditReference: string;
  reconciliationReference: string; cutover: string; practiceMappings: Readonly<Record<string, string>>;
};
export type Approvals = Partial<Record<Exclude<Category, 'scripture_reading'>, AdapterApproval>>;
// Deliberately empty. No environment flag can approve an unsupported adapter.
export const deploymentApprovals: Approvals = Object.freeze({});
export const adapterBlockers = {
  meditation: 'Live meditation_session_action is absent; authoritative elapsed measurement and catalogue mapping are unverified.',
  japa: 'Server counter exists, but identity write policies, catalogue mapping and historical reward exclusion need approval.',
  mantra: 'No deployed server-owned listening evidence; general session progress is client writable.',
  gratitude: 'No deployed server validation of saved entries; client submitted_entries is not trusted evidence.',
  scripture_reading: 'Trusted reading-completion attestation does not exist.',
} as const;

export function createSourceAdapter(store: SourceStore, approvals: Approvals = deploymentApprovals) {
  return async (uid: string, request: Submission): Promise<Evidence> => {
    if (request.category === 'scripture_reading') throw new XpError('READING_VERIFIER_UNAVAILABLE', 503);
    // Read ownership before using measurements. An approval is server deployment input, never request JSON.
    const row = await store.owned(request.category, request.sourceId, uid);
    if (!row || row.firebase_uid !== uid || row.id !== request.sourceId) throw new XpError('SOURCE_NOT_FOUND', 404);
    const approval = approvals[request.category];
    if (!approval || !approval.verifierVersion || !approval.catalogAuditReference || !approval.identityAuditReference || !approval.reconciliationReference) throw new XpError('SOURCE_VERIFIER_UNAPPROVED', 503);
    // These stores cannot attest listening or gratitude until a new durable verifier is implemented.
    if (request.category === 'mantra' || request.category === 'gratitude') throw new XpError('SOURCE_EVIDENCE_UNAVAILABLE', 503);
    const cutoff = Date.parse(approval.cutover), completed = Date.parse(row.completed_at ?? '');
    if (!Number.isFinite(cutoff) || !Number.isFinite(completed) || completed <= cutoff || row.status !== 'completed') throw new XpError('SOURCE_INCOMPLETE', 409);
    const catalogueId = request.category === 'japa' ? row.chant_id : row.practice_id;
    const practiceId = typeof catalogueId === 'string' ? approval.practiceMappings[catalogueId] : undefined;
    if (!practiceId || !await store.practice(practiceId, request.category)) throw new XpError('PRACTICE_MAPPING_UNAPPROVED', 503);
    if (request.category === 'meditation' && (row.xp_awarded !== 0 || row.sadhana_synced !== false)) throw new XpError('LEGACY_REWARD_UNRECONCILED', 409);
    const measured = request.category === 'japa' ? row.current_count : row.elapsed_duration_seconds;
    const target = request.category === 'japa' ? row.target_count : row.planned_duration_seconds;
    if (typeof measured !== 'number' || typeof target !== 'number' || !Number.isSafeInteger(measured) || !Number.isSafeInteger(target) || target <= 0 || measured < target) throw new XpError('SOURCE_INCOMPLETE', 409);
    return { uid, sourceId: row.id, practiceId, category: request.category,
      sourceKind: request.category === 'japa' ? 'chant_session' : 'meditation_session',
      method: request.category === 'japa' ? 'repetitions' : 'duration', measured, target, verifierVersion: approval.verifierVersion };
  };
}

export function createSupabaseSourceStore(db: SupabaseClient): SourceStore {
  const checked = <T>(result: { data: T; error: unknown }) => { if (result.error) throw new XpError('SOURCE_STORE_UNAVAILABLE', 503); return result.data; };
  return {
    async owned(category, sourceId, uid) {
      // Exact Firebase UID; never infer customer identity using an email address.
      const customer = checked(await db.from('users').select('id').eq('firebase_uid', uid).maybeSingle());
      if (!customer) return null;
      if (category === 'japa') {
        const identity = checked(await db.from('chant_identities').select('id').eq('firebase_uid', uid).maybeSingle());
        if (!identity) return null;
        const row = checked(await db.from('chant_sessions').select('id,user_id,chant_id,status,completed_at,current_count,target_count,version').eq('id', sourceId).eq('user_id', identity.id).maybeSingle());
        return row ? { ...row, firebase_uid: uid } as SourceRow : null;
      }
      if (category === 'meditation') return checked(await db.from('user_meditation_sessions').select('id,firebase_uid,practice_id,status,completed_at,planned_duration_seconds,elapsed_duration_seconds,xp_awarded,sadhana_synced').eq('id', sourceId).eq('firebase_uid', uid).maybeSingle()) as SourceRow | null;
      // The live general-session table is absent. Do not fetch private reflection text or manufacture evidence.
      throw new XpError('SOURCE_EVIDENCE_UNAVAILABLE', 503);
    },
    async practice(id, category) { return !!checked(await db.from('sadhana_practices').select('id').eq('id', id).eq('category', category).eq('is_active', true).is('archived_at', null).maybeSingle()); },
  };
}
