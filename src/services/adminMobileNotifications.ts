import { supabase } from './supabaseClient';

export type MobileNotificationHistory = {
  id: string;
  title: string;
  body: string;
  target_type: 'all' | 'individual';
  target_user_ids: string[];
  image_url: string | null;
  destination: string | null;
  status: 'sending' | 'accepted' | 'partial' | 'failed';
  accepted_count: number;
  failure_count: number;
  sent_at: string | null;
  created_at: string;
};

export type MobileNotificationPayload = {
  title: string;
  body: string;
  imageUrl: string | null;
  destination: string | null;
  audience: 'all' | 'selected';
  userIds: string[];
  idempotencyKey?: string;
};

export type MobileNotificationSendResult = {
  notificationId: string | null;
  status: 'accepted' | 'partial' | 'failed';
  acceptedCount: number;
  failureCount: number;
  failures: Array<{ error: string; count: number }>;
  deliveryConfirmed: false;
};

async function invoke<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('admin-mobile-notifications', { body });
  if (error) throw new Error(error.message);
  if (!data || typeof data !== 'object') throw new Error('The mobile notifications service returned an empty response.');
  if ('error' in data && typeof data.error === 'string') throw new Error(data.error);
  return data as T;
}

export async function listMobileNotificationHistory(): Promise<MobileNotificationHistory[]> {
  const result = await invoke<{ notifications: MobileNotificationHistory[] }>({ action: 'history' });
  if (!Array.isArray(result.notifications)) throw new Error('The mobile notifications service returned invalid history.');
  return result.notifications;
}

export function sendMobileNotification(
  payload: MobileNotificationPayload,
): Promise<MobileNotificationSendResult> {
  if (!payload.idempotencyKey) throw new Error('A notification request ID is required.');
  return invoke<MobileNotificationSendResult>({ action: 'send', ...payload });
}

export function sendTestMobileNotification(
  payload: Omit<MobileNotificationPayload, 'idempotencyKey'>,
): Promise<MobileNotificationSendResult> {
  return invoke<MobileNotificationSendResult>({ action: 'test', ...payload });
}
