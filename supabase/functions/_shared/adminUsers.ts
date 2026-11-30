import { AccessError } from './adminPolicy.ts';
import type { SupabaseUser } from '../../../src/types.ts';

type UserUpdate = Pick<
  SupabaseUser,
  'full_name' | 'email' | 'mobile' | 'day_streak' | 'books_read' | 'events_count' | 'chant_count'
>;
type UserRecipient = Pick<SupabaseUser, 'id' | 'full_name' | 'email' | 'avatar_url' | 'mobile'>;
type DbError = { code?: string } | null;
type Result<T> = { data: T | null; error: DbError };

export type AdminUsersRepository = {
  list(): Promise<Result<SupabaseUser[]>>;
  listRecipients(): Promise<Result<UserRecipient[]>>;
  update(id: string, values: UserUpdate): Promise<Result<SupabaseUser>>;
  delete(ids: string[]): Promise<Result<Array<{ id: string }>>>;
};

type Dependencies = {
  authorize(request: Request, write: boolean): Promise<AdminUsersRepository>;
  allowedOrigins: readonly string[];
};

function responseHeaders(request: Request, allowedOrigins: readonly string[]): Headers {
  const headers = new Headers({
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    'Vary': 'Origin',
    'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type, x-supabase-api-version',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  });
  const origin = request.headers.get('Origin');
  if (origin && allowedOrigins.includes(origin)) headers.set('Access-Control-Allow-Origin', origin);
  return headers;
}

const reply = (
  request: Request,
  allowedOrigins: readonly string[],
  body: unknown,
  status = 200,
) => new Response(JSON.stringify(body), { status, headers: responseHeaders(request, allowedOrigins) });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function parseUpdate(value: unknown): { id: string; values: UserUpdate } | null {
  if (!isRecord(value) || !isUuid(value.id) || !isRecord(value.values)) return null;
  const values = value.values;
  const allowed = new Set([
    'full_name', 'email', 'mobile', 'day_streak', 'books_read', 'events_count', 'chant_count',
  ]);
  if (Object.keys(values).length === 0 || Object.keys(values).some(key => !allowed.has(key))) return null;

  for (const key of ['full_name', 'email', 'mobile']) {
    if (key in values && typeof values[key] !== 'string') return null;
  }
  for (const key of ['day_streak', 'books_read', 'events_count', 'chant_count']) {
    if (key in values && (!Number.isInteger(values[key]) || (values[key] as number) < 0)) return null;
  }

  return { id: value.id, values: values as UserUpdate };
}

export function createAdminUsersHandler({ authorize, allowedOrigins }: Dependencies) {
  return async (request: Request): Promise<Response> => {
    if (request.method === 'OPTIONS') {
      const origin = request.headers.get('Origin');
      if (origin && !allowedOrigins.includes(origin)) {
        return reply(request, allowedOrigins, { error: 'Origin not allowed.' }, 403);
      }
      return new Response(null, { status: 204, headers: responseHeaders(request, allowedOrigins) });
    }
    if (request.method !== 'POST') {
      return reply(request, allowedOrigins, { error: 'Method not allowed.' }, 405);
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return reply(request, allowedOrigins, { error: 'A valid JSON request body is required.' }, 400);
    }

    if (!isRecord(body) || !['list', 'recipients', 'update', 'delete'].includes(String(body.action))) {
      return reply(request, allowedOrigins, { error: 'Choose a supported users operation.' }, 400);
    }
    const action = body.action;
    const update = action === 'update' ? parseUpdate(body) : null;
    const ids = action === 'delete' && Array.isArray(body.ids) &&
      body.ids.length > 0 && body.ids.every(isUuid) ? [...new Set(body.ids)] : null;
    if (action === 'update' && !update || action === 'delete' && !ids) {
      return reply(request, allowedOrigins, { error: 'The users operation contains invalid data.' }, 400);
    }

    try {
      const repository = await authorize(request, action === 'update' || action === 'delete');
      if (action === 'list' || action === 'recipients') {
        const result = action === 'list'
          ? await repository.list()
          : await repository.listRecipients();
        const { data, error } = result;
        if (error || !data) {
          return reply(request, allowedOrigins, { error: 'User records are temporarily unavailable.' }, 503);
        }
        return reply(request, allowedOrigins, { users: data });
      }
      if (action === 'update') {
        if (!update) {
          return reply(request, allowedOrigins, { error: 'The users operation contains invalid data.' }, 400);
        }
        const { data, error } = await repository.update(update.id, update.values);
        if (error) {
          return reply(request, allowedOrigins, { error: 'The user record could not be updated.' }, 503);
        }
        if (!data) return reply(request, allowedOrigins, { error: 'The user record was not found.' }, 404);
        return reply(request, allowedOrigins, { user: data });
      }

      if (!ids) return reply(request, allowedOrigins, { error: 'The users operation contains invalid data.' }, 400);
      const { data, error } = await repository.delete(ids);
      if (error || !data) {
        return reply(request, allowedOrigins, { error: 'The user records could not be deleted.' }, 503);
      }
      return reply(request, allowedOrigins, { deleted: data.length });
    } catch (error) {
      if (error instanceof AccessError) {
        return reply(request, allowedOrigins, { error: error.message }, error.status);
      }
      return reply(request, allowedOrigins, { error: 'User records are temporarily unavailable.' }, 503);
    }
  };
}
