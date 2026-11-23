import React from 'react';
import type { Row } from '../services/sadhanaXpAdmin';

const reasons: Record<string, string> = {
  identity_unverified: 'Identity verification required', client_writable: 'Trusted source verification required',
  timestamp_uncertain: 'Timestamp verification required', previously_rewarded: 'Previously rewarded',
  overlapping_evidence: 'Overlapping evidence', verification_required: 'Verification required',
};
const count = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : 'Unavailable';
const date = (v: unknown) => typeof v === 'string' && Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : 'Unavailable';

/** Explicit rendering contract: never stringify arbitrary reconciliation material. */
export function SadhanaXpReconciliationSummary({ value }: { value: Row }) {
  return <div className="space-y-2">
    <p>Status: {value.status === 'ready_for_approval' ? 'Ready for approval' : 'Evidence required'}</p>
    <p>Proposed opening XP: {value.proposedOpeningBalance === null ? 'Not approved by evidence' : count(value.proposedOpeningBalance)}</p>
    <p>Evidence: {count(value.evidenceCount)}; included: {count(value.includedCount)}; excluded: {count(value.excludedCount)}</p>
    <p>Reviewed: {date(value.reviewedAt)}; expires: {date(value.expiresAt)}</p>
    <ul>{Array.isArray(value.exclusionReasons) && value.exclusionReasons.map((item, i) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
      return <li key={i}>{reasons[String(item.reason)] ?? reasons.verification_required}: {count(item.count)}</li>;
    })}</ul>
  </div>;
}
