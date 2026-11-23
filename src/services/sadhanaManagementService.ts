import { supabase } from './supabaseClient';
import type { Query, Summary, CustomerPage, CustomerDetail } from './sadhanaManagementModel';
import { validateResponse } from './sadhanaManagementModel';
import { parseXpReport, type XpReport } from './sadhanaXpModel';

async function request<T>(action: string, query: Query, uid?: string): Promise<T> {
  const { data, error } = await supabase.functions.invoke('sadhana-management', { body: { action, query, uid } });
  if (error) {
    const response = error.context;
    if (response instanceof Response) {
      if (response.status === 401 || response.status === 403) throw new Error('Administrator access denied. Sign in with an active approved account.');
      if (response.status === 404) throw new Error('The Sadhana management service is not deployed. See the deployment report.');
      try { const body = await response.json(); if (typeof body.error === 'string') throw new Error(body.error); }
      catch (issue) { if (issue instanceof Error && !(issue instanceof SyntaxError)) throw issue; }
    }
    throw new Error('Sadhana data could not be loaded. Check your connection and retry.');
  }
  if (action === 'xp') parseXpReport(data);
  else validateResponse(action, data);
  return data as T;
}
export const sadhanaManagementService = {
  xp: (q: Query, uid?: string) => request<XpReport>('xp', q, uid),
  summary: (q: Query) => request<Summary>('summary', q),
  customers: (q: Query) => request<CustomerPage>('customers', q),
  customer: (q: Query, uid: string) => request<CustomerDetail>('customer', q, uid),
};
