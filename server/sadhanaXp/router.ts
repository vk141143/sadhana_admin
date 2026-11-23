import express from 'express';
import { createClient } from '@supabase/supabase-js';
import { createFirebaseVerifier } from './auth';
import { createSourceAdapter, createSupabaseSourceStore } from './adapters';
import { createXpRepository } from './repository';
import { createXpService } from './service';
import { XpError, parseReportQuery } from './contracts';

/** Mountable Express router; disabled by default. No dependency on browser code. */
export function createSadhanaXpRouter(env: NodeJS.ProcessEnv = process.env) {
  const router = express.Router();
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (env.SADHANA_XP_API_ENABLED !== 'true') { res.status(503).json({ code: 'XP_INTEGRATION_NOT_ENABLED' }); return; }
    next();
  });
  router.use(express.json({ limit: '8kb' }));
  const settings = () => {
    const url = env.SUPABASE_URL, key = env.SUPABASE_SERVICE_ROLE_KEY, anon = env.SUPABASE_ANON_KEY;
    if (!url || !key || !anon || !url.startsWith('https://')) throw new XpError('XP_SERVER_NOT_CONFIGURED', 503);
    return { url, key, anon };
  };
  const service = () => {
    const { url, key } = settings();
    const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    return createXpService({ verify: createFirebaseVerifier(env.FIREBASE_PROJECT_ID), source: createSourceAdapter(createSupabaseSourceStore(db)), repository: createXpRepository(db) });
  };
  const route = (handler: (req: express.Request) => Promise<unknown>): express.RequestHandler => async (req, res) => {
    try { res.json(await handler(req)); }
    catch (e) { res.status(e instanceof XpError ? e.status : 503).json({ code: e instanceof XpError ? e.code : 'XP_SERVICE_UNAVAILABLE' }); }
  };
  router.post('/v1/completions', route(req => service().submit(req.headers.authorization, req.body)));
  router.get('/v1/report', route(req => service().report(req.headers.authorization, parseReportQuery(req.query))));
  const adminRpc = async (req: express.Request, name: string, args: Record<string, unknown>) => {
    const token = req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1];
    if (!token) throw new XpError('ADMIN_AUTH_REQUIRED', 401);
    const { url, anon } = settings();
    // Forward real Supabase admin JWT: SQL auth.uid()/admin_actor enforces active roles.
    // Never use the service role to impersonate an administrator.
    const db = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { Authorization: `Bearer ${token}` } } });
    if ((await db.auth.getUser(token)).error) throw new XpError('ADMIN_AUTH_INVALID', 401);
    const { data, error } = await db.rpc(name, args);
    if (error) throw new XpError(error.code === '42501' ? 'ADMIN_FORBIDDEN' : 'XP_DATABASE_UNAVAILABLE', error.code === '42501' ? 403 : 503);
    return data;
  };
  router.get('/v1/admin/customers/:uid', route(req => {
    const q = parseReportQuery(req.query);
    if (!req.params.uid || req.params.uid.length > 128) throw new XpError('INVALID_CUSTOMER');
    return adminRpc(req, 'admin_read_customer_sadhana_xp', { p_firebase_uid: req.params.uid, p_from: q.from, p_through: q.through, p_category: q.category ?? null, p_page: q.page });
  }));
  router.get('/v1/admin/analytics', route(req => {
    const q = parseReportQuery(req.query);
    return adminRpc(req, 'admin_sadhana_xp_analytics', { p_from: q.from, p_through: q.through, p_category: q.category ?? null, p_firebase_uid: null });
  }));
  router.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => { res.status(400).json({ code: 'INVALID_REQUEST' }); });
  return router;
}
