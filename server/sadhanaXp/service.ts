import { XpError, parseSubmission, type Evidence, type Principal, type ReportQuery, type XpReport } from './contracts';
export interface XpRepository {
  attest(evidence: Evidence): Promise<string>;
  complete(uid: string, evidenceId: string): Promise<void>;
  award(uid: string, evidenceId: string, key: string): Promise<Record<string, unknown>>;
  report(uid: string, query: ReportQuery): Promise<XpReport>;
}
export function createXpService(deps: {
  verify(authorization: string | undefined): Promise<Principal>;
  source(uid: string, request: ReturnType<typeof parseSubmission>): Promise<Evidence>;
  repository: XpRepository;
}) {
  return {
    async submit(authorization: string | undefined, raw: unknown) {
      const principal = await deps.verify(authorization), request = parseSubmission(raw);
      const evidence = await deps.source(principal.uid, request);
      if (evidence.uid !== principal.uid || evidence.sourceId !== request.sourceId || evidence.category !== request.category) throw new XpError('SOURCE_NOT_FOUND', 404);
      const evidenceId = await deps.repository.attest(evidence);
      // Separate committed RPCs. No outer transaction can roll completion back with a failed award.
      await deps.repository.complete(principal.uid, evidenceId);
      try {
        const award = await deps.repository.award(principal.uid, evidenceId, request.idempotencyKey);
        return { completion: 'confirmed', evidenceId, award };
      } catch {
        // A lost response may mean the award committed. Retry with the SAME key; never invent a result.
        return { completion: 'confirmed', evidenceId, award: { status: 'pending', code: 'RETRY_SAME_REQUEST' } };
      }
    },
    async report(authorization: string | undefined, query: ReportQuery) {
      const principal = await deps.verify(authorization);
      return deps.repository.report(principal.uid, query);
    },
  };
}
