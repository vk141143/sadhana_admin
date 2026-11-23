import type { SupabaseClient } from '@supabase/supabase-js';
import type { XpRepository } from './service';
import { XpError } from './contracts';
export function createXpRepository(db: Pick<SupabaseClient, 'rpc'>): XpRepository {
  const rpc = async (name: string, args: Record<string, unknown>) => {
    const { data, error } = await db.rpc(name, args);
    if (error) throw new XpError('XP_DATABASE_UNAVAILABLE', 503);
    return data;
  };
  return {
    attest: e => rpc('attest_sadhana_xp_source', { p_firebase_uid: e.uid, p_source_kind: e.sourceKind, p_source_id: e.sourceId,
      p_practice_id: e.practiceId, p_category: e.category, p_method: e.method, p_measured: e.measured, p_target: e.target,
      p_reading_units: [], p_verifier_version: e.verifierVersion }),
    complete: (uid, evidenceId) => rpc('record_sadhana_completion', { p_firebase_uid: uid, p_evidence_id: evidenceId }),
    award: (uid, evidenceId, key) => rpc('award_sadhana_xp', { p_firebase_uid: uid, p_evidence_id: evidenceId, p_idempotency_key: key }),
    report: (uid, q) => rpc('read_customer_sadhana_xp', { p_verified_firebase_uid: uid, p_from: q.from, p_through: q.through, p_category: q.category ?? null, p_page: q.page }),
  };
}
