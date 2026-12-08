import { requireAdmin } from '../_shared/requireAdmin.ts';
import { createFcmSender, readFirebaseCredentials } from '../_shared/fcm.ts';
import {
  createMobileNotificationsHandler,
  type MobileNotificationsRepository,
  type NotificationHistory,
} from '../_shared/mobileNotifications.ts';

const historyFields =
  'id,title,body,target_type,target_user_ids,image_url,destination,status,accepted_count,failure_count,sent_at,created_at';
const configuredOrigins =
  Deno.env.get('ADMIN_MOBILE_NOTIFICATIONS_ALLOWED_ORIGINS') ??
  Deno.env.get('ADMIN_USERS_ALLOWED_ORIGINS') ??
  '';
const allowedOrigins = [
  'http://localhost:3000',
  'http://localhost:3001',
  ...configuredOrigins.split(',').map(origin => origin.trim()).filter(Boolean),
];

let sender: ReturnType<typeof createFcmSender> | undefined;
const handler = createMobileNotificationsHandler({
  allowedOrigins,
  prepare() {
    sender ??= createFcmSender(
      readFirebaseCredentials(name => Deno.env.get(name)),
    );
  },
  async authorize(request, write): Promise<MobileNotificationsRepository> {
    const { db } = await requireAdmin(request, write);
    return {
      async listDevices(userIds) {
        let query = db.from('user_device_tokens').select('token,user_id').eq('is_active', true);
        if (userIds) query = query.in('user_id', userIds);
        return await query as {
          data: Array<{ token: string; user_id: string }> | null;
          error: { code?: string } | null;
        };
      },
      async deactivateTokens(tokens) {
        return await db.from('user_device_tokens')
          .update({ is_active: false, updated_at: new Date().toISOString() })
          .in('token', tokens) as { error: { code?: string } | null };
      },
      async createHistory(value) {
        return await db.from('notifications').insert(value).select(historyFields).single() as {
          data: NotificationHistory | null;
          error: { code?: string } | null;
        };
      },
      async findHistoryByIdempotencyKey(key) {
        return await db.from('notifications').select(historyFields)
          .eq('idempotency_key', key).maybeSingle() as {
            data: NotificationHistory | null;
            error: { code?: string } | null;
          };
      },
      async updateHistory(id, value) {
        return await db.from('notifications').update(value).eq('id', id) as {
          error: { code?: string } | null;
        };
      },
      async listHistory(limit) {
        return await db.from('notifications').select(historyFields)
          .not('status', 'is', null).order('created_at', { ascending: false }).limit(limit) as {
            data: NotificationHistory[] | null;
            error: { code?: string } | null;
          };
      },
    };
  },
  async send(token, message) {
    if (!sender) throw new Error('FCM sender was not initialized.');
    return await sender(token, message);
  },
});

Deno.serve(handler);
