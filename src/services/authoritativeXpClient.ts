import type { Submission, ReportQuery, XpReport } from '../../server/sadhanaXp/contracts';

/** Shared transport for both apps. No XP amounts, dates or levels are calculated here. */
export function createAuthoritativeXpClient(baseUrl: string, token: () => Promise<string>, send: typeof fetch = fetch) {
  const base = baseUrl.replace(/\/$/, '');
  const request = async <T>(path: string, body?: unknown): Promise<T> => {
    const authorization = await token();
    if (!authorization) throw new Error('Sign-in required.');
    const response = await send(base + path, { method: body ? 'POST' : 'GET', credentials: 'omit', cache: 'no-store',
      headers: { Authorization: `Bearer ${authorization}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}) });
    if (!response.ok) throw new Error(`XP request unavailable (${response.status}).`);
    return response.json() as Promise<T>;
  };
  const query = (q: ReportQuery) => new URLSearchParams({ from: q.from, through: q.through, page: String(q.page), ...(q.category ? { category: q.category } : {}) }).toString();
  return {
    // Caller persists this key for the event and reuses it after timeouts; never create it during retry.
    complete: (submission: Submission) => request<{ completion: 'confirmed'; evidenceId: string; award: Record<string, unknown> }>('/v1/completions', submission),
    customerReport: (q: ReportQuery) => request<XpReport>('/v1/report?' + query(q)),
    adminCustomerReport: (uid: string, q: ReportQuery) => request<XpReport>('/v1/admin/customers/' + encodeURIComponent(uid) + '?' + query(q)),
    adminAnalytics: (q: ReportQuery) => request<Record<string, unknown>>('/v1/admin/analytics?' + query(q)),
  };
}
