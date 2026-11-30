import { AccessError } from './adminPolicy.ts';

export type CustomerIdentity = { userId: string; firebaseUid: string | null };
type Dependencies = {
  allowedOrigins: readonly string[];
  identify(request: Request): Promise<CustomerIdentity | null>;
  save(identity: CustomerIdentity, token: string): Promise<{ error: { code?: string } | null }>;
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

export function createRegisterDeviceTokenHandler(dependencies: Dependencies) {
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
    if (typeof body !== 'object' || body === null || Array.isArray(body) ||
        !('token' in body) || typeof body.token !== 'string' ||
        body.token.length < 50 || body.token.length > 4096 || /\s/.test(body.token)) {
      return reply(request, dependencies.allowedOrigins, { error: 'A valid device registration token is required.' }, 400);
    }

    try {
      const identity = await dependencies.identify(request);
      if (!identity) throw new AccessError(401, 'A valid customer session is required.');
      const { error } = await dependencies.save(identity, body.token);
      if (error) return reply(request, dependencies.allowedOrigins, { error: 'The device could not be registered.' }, 503);
      return reply(request, dependencies.allowedOrigins, { registered: true });
    } catch (error) {
      if (error instanceof AccessError) {
        return reply(request, dependencies.allowedOrigins, { error: error.message }, error.status);
      }
      return reply(request, dependencies.allowedOrigins, { error: 'Device registration is temporarily unavailable.' }, 503);
    }
  };
}
