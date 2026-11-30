import { AccessError } from './adminPolicy.ts';
import type { FcmNotification, FcmSendResult } from './fcm.ts';

const DESTINATIONS = new Set(['home', 'library', 'music', 'festivals', 'sadhana', 'explore']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type Device = { token: string; user_id: string };
export type NotificationHistory = {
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
export type HistoryInsert = {
  idempotency_key: string;
  title: string;
  body: string;
  target_type: 'all' | 'individual';
  target_user_ids: string[];
  image_url: string | null;
  destination: string | null;
  status: 'sending';
  accepted_count: 0;
  failure_count: 0;
};
export type HistoryUpdate = Pick<NotificationHistory, 'status' | 'accepted_count' | 'failure_count' | 'sent_at'>;
type Result<T> = { data: T | null; error: { code?: string } | null };

export type MobileNotificationsRepository = {
  listDevices(userIds: string[] | null): Promise<Result<Device[]>>;
  deactivateTokens(tokens: string[]): Promise<{ error: { code?: string } | null }>;
  createHistory(value: HistoryInsert): Promise<Result<NotificationHistory>>;
  findHistoryByIdempotencyKey(key: string): Promise<Result<NotificationHistory>>;
  updateHistory(id: string, value: HistoryUpdate): Promise<{ error: { code?: string } | null }>;
  listHistory(limit: number): Promise<Result<NotificationHistory[]>>;
};

type Dependencies = {
  allowedOrigins: readonly string[];
  authorize(request: Request, write: boolean): Promise<MobileNotificationsRepository>;
  prepare?(): void;
  send(token: string, message: FcmNotification): Promise<FcmSendResult>;
  now?: () => string;
};

function headers(request: Request, allowedOrigins: readonly string[]): Headers {
  const result = new Headers({
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    Vary: 'Origin',
    'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type, x-supabase-api-version',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  });
  const origin = request.headers.get('Origin');
  if (origin && allowedOrigins.includes(origin)) result.set('Access-Control-Allow-Origin', origin);
  return result;
}

function reply(request: Request, allowedOrigins: readonly string[], body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: headers(request, allowedOrigins) });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseSendRequest(value: unknown, testOnly: boolean) {
  if (!isRecord(value) ||
      typeof value.title !== 'string' || !value.title.trim() || value.title.length > 200 ||
      typeof value.body !== 'string' || !value.body.trim() || value.body.length > 2000 ||
      !['all', 'selected'].includes(String(value.audience)) ||
      !Array.isArray(value.userIds) ||
      value.userIds.length > 500) return null;

  const ids = value.userIds.filter((id): id is string => typeof id === 'string');
  if (ids.length !== value.userIds.length || ids.some(id => !UUID.test(id))) return null;
  const userIds = [...new Set(ids)];
  if (value.audience === 'selected' && userIds.length === 0) return null;
  if (value.audience === 'all' && userIds.length > 0) return null;
  if (testOnly && (value.audience !== 'selected' || userIds.length !== 1)) return null;
  if (!testOnly &&
      (typeof value.idempotencyKey !== 'string' || !UUID.test(value.idempotencyKey))) return null;

  let imageUrl: string | null = null;
  if (value.imageUrl !== undefined && value.imageUrl !== null && value.imageUrl !== '') {
    if (typeof value.imageUrl !== 'string' || value.imageUrl.length > 2048) return null;
    try {
      const url = new URL(value.imageUrl);
      if (url.protocol !== 'https:') return null;
      imageUrl = url.toString();
    } catch {
      return null;
    }
  }
  if (value.destination !== undefined && value.destination !== null && value.destination !== '') {
    if (typeof value.destination !== 'string' || !DESTINATIONS.has(value.destination)) return null;
  }

  return {
    title: value.title.trim(),
    body: value.body.trim(),
    targetType: value.audience === 'all' ? 'all' as const : 'individual' as const,
    userIds,
    imageUrl,
    destination: typeof value.destination === 'string' ? value.destination : null,
    idempotencyKey: typeof value.idempotencyKey === 'string' ? value.idempotencyKey : '',
  };
}

async function sendToDevices(
  repository: MobileNotificationsRepository,
  send: Dependencies['send'],
  devices: Device[],
  message: FcmNotification,
) {
  const invalidTokens: string[] = [];
  const failures = new Map<string, number>();
  let accepted = 0;
  let next = 0;

  const worker = async () => {
    while (true) {
      const index = next++;
      if (index >= devices.length) return;
      let result: FcmSendResult;
      try {
        result = await send(devices[index].token, message);
      } catch {
        result = { accepted: false, permanentlyInvalid: false, error: 'Temporary FCM service error.' };
      }
      if (result.accepted === true) {
        accepted += 1;
      } else {
        failures.set(result.error, (failures.get(result.error) ?? 0) + 1);
        if (result.permanentlyInvalid) invalidTokens.push(devices[index].token);
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(10, devices.length) }, () => worker()));
  if (invalidTokens.length) {
    const { error } = await repository.deactivateTokens(invalidTokens);
    if (error) failures.set('Invalid FCM tokens could not be deactivated.', invalidTokens.length);
  }
  return {
    accepted,
    failed: devices.length - accepted,
    status: accepted === devices.length ? 'accepted' as const : accepted > 0 ? 'partial' as const : 'failed' as const,
    failures: [...failures.entries()].map(([error, count]) => ({ error, count })),
  };
}

export function createMobileNotificationsHandler(dependencies: Dependencies) {
  return async (request: Request): Promise<Response> => {
    if (request.method === 'OPTIONS') {
      const origin = request.headers.get('Origin');
      if (origin && !dependencies.allowedOrigins.includes(origin)) {
        return reply(request, dependencies.allowedOrigins, { error: 'Origin not allowed.' }, 403);
      }
      return new Response(null, { status: 204, headers: headers(request, dependencies.allowedOrigins) });
    }
    if (request.method !== 'POST') return reply(request, dependencies.allowedOrigins, { error: 'Method not allowed.' }, 405);

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return reply(request, dependencies.allowedOrigins, { error: 'A valid JSON request body is required.' }, 400);
    }
    if (!isRecord(body) || !['history', 'send', 'test'].includes(String(body.action))) {
      return reply(request, dependencies.allowedOrigins, { error: 'Choose a supported notification operation.' }, 400);
    }

    const action = body.action;
    const testOnly = action === 'test';
    const parsed = action === 'send' || testOnly ? parseSendRequest(body, testOnly) : null;
    if ((action === 'send' || testOnly) && !parsed) {
      return reply(request, dependencies.allowedOrigins, {
        error: 'The notification content or audience is invalid.',
      }, 400);
    }

    try {
      const repository = await dependencies.authorize(request, action !== 'history');
      if (action === 'history') {
        const result = await repository.listHistory(50);
        if (result.error || !result.data) return reply(request, dependencies.allowedOrigins, { error: 'Notification history is temporarily unavailable.' }, 503);
        return reply(request, dependencies.allowedOrigins, { notifications: result.data });
      }
      if (!parsed) return reply(request, dependencies.allowedOrigins, { error: 'The notification content or audience is invalid.' }, 400);
      // Device rows have no logout-aware owner state, so personal delivery must fail closed.
      if (parsed.targetType === 'individual') {
        return reply(request, dependencies.allowedOrigins, {
          error: 'Individual notifications are disabled until device ownership can be verified after sign-out.',
        }, 409);
      }
      try {
        dependencies.prepare?.();
      } catch {
        return reply(request, dependencies.allowedOrigins, {
          error: 'Firebase service-account credentials are invalid or unavailable.',
        }, 503);
      }

      if (!testOnly) {
        const existing = await repository.findHistoryByIdempotencyKey(parsed.idempotencyKey);
        if (existing.error) {
          return reply(request, dependencies.allowedOrigins, { error: 'Notification history is temporarily unavailable.' }, 503);
        }
        if (existing.data) {
          if (existing.data.status === 'sending') {
            return reply(request, dependencies.allowedOrigins, { error: 'This notification is already being sent.' }, 409);
          }
          return reply(request, dependencies.allowedOrigins, { duplicate: true, notification: existing.data });
        }
      }

      const deviceResult = await repository.listDevices(parsed.targetType === 'all' ? null : parsed.userIds);
      if (deviceResult.error || !deviceResult.data) {
        return reply(request, dependencies.allowedOrigins, { error: 'Registered notification devices are temporarily unavailable.' }, 503);
      }
      if (deviceResult.data.length === 0) {
        return reply(request, dependencies.allowedOrigins, { error: 'No active Android devices are registered for this audience.' }, 409);
      }

      let history: NotificationHistory | null = null;
      if (!testOnly) {
        const created = await repository.createHistory({
          idempotency_key: parsed.idempotencyKey,
          title: parsed.title,
          body: parsed.body,
          target_type: parsed.targetType,
          target_user_ids: parsed.userIds,
          image_url: parsed.imageUrl,
          destination: parsed.destination,
          status: 'sending',
          accepted_count: 0,
          failure_count: 0,
        });
        if (created.error || !created.data) {
          if (created.error?.code === '23505') {
            const existing = await repository.findHistoryByIdempotencyKey(parsed.idempotencyKey);
            if (existing.data) {
              if (existing.data.status === 'sending') {
                return reply(request, dependencies.allowedOrigins, { error: 'This notification is already being sent.' }, 409);
              }
              return reply(request, dependencies.allowedOrigins, { duplicate: true, notification: existing.data });
            }
          }
          return reply(request, dependencies.allowedOrigins, { error: 'Notification history could not be created.' }, 503);
        }
        history = created.data;
      }

      const result = await sendToDevices(repository, dependencies.send, deviceResult.data, {
        title: parsed.title,
        body: parsed.body,
        ...(parsed.imageUrl ? { imageUrl: parsed.imageUrl } : {}),
        ...(parsed.destination ? { destination: parsed.destination } : {}),
      });

      if (history) {
        const update = await repository.updateHistory(history.id, {
          status: result.status,
          accepted_count: result.accepted,
          failure_count: result.failed,
          sent_at: (dependencies.now ?? (() => new Date().toISOString()))(),
        });
        if (update.error) {
          return reply(request, dependencies.allowedOrigins, {
            error: 'FCM processing finished, but notification history could not be updated.',
            notificationId: history.id,
            acceptedCount: result.accepted,
            failureCount: result.failed,
          }, 503);
        }
      }

      return reply(request, dependencies.allowedOrigins, {
        notificationId: history?.id ?? null,
        status: result.status,
        acceptedCount: result.accepted,
        failureCount: result.failed,
        failures: result.failures,
        deliveryConfirmed: false,
      });
    } catch (error) {
      if (error instanceof AccessError) {
        return reply(request, dependencies.allowedOrigins, { error: error.message }, error.status);
      }
      return reply(request, dependencies.allowedOrigins, { error: 'Notification service is temporarily unavailable.' }, 503);
    }
  };
}
