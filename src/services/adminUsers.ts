import { supabase } from './supabaseClient';
import type { SupabaseUser } from '../types';

type UserUpdate = Pick<
  SupabaseUser,
  'full_name' | 'email' | 'mobile' | 'day_streak' | 'books_read' | 'events_count' | 'chant_count'
>;
export type AdminUserRecipient = Pick<
  SupabaseUser,
  'id' | 'full_name' | 'email' | 'avatar_url' | 'mobile'
>;

async function invokeAdminUsers<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('admin-users', { body });
  if (error) throw new Error(error.message);
  if (!data) throw new Error('The users service returned an empty response.');
  return data as T;
}

export async function listAdminUsers(): Promise<SupabaseUser[]> {
  const result = await invokeAdminUsers<{ users: SupabaseUser[] }>({ action: 'list' });
  if (!Array.isArray(result.users)) throw new Error('The users service returned an invalid response.');
  return result.users;
}

export async function listAdminUserRecipients(): Promise<AdminUserRecipient[]> {
  const result = await invokeAdminUsers<{ users: AdminUserRecipient[] }>({ action: 'recipients' });
  if (!Array.isArray(result.users)) throw new Error('The users service returned an invalid response.');
  return result.users;
}

export async function updateAdminUser(id: string, values: UserUpdate): Promise<void> {
  await invokeAdminUsers<{ user: SupabaseUser }>({ action: 'update', id, values });
}

export async function deleteAdminUsers(ids: string[]): Promise<void> {
  await invokeAdminUsers<{ deleted: number }>({ action: 'delete', ids });
}
