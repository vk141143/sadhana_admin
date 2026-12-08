import { isUuid, isResource, validDays, readBody, listResource, saveResource, deleteResource, type MeditationSessionRow } from '../_shared/meditationAdminContent.ts';
import { requireAdmin } from '../_shared/requireAdmin.ts';
import { AccessError } from '../_shared/adminPolicy.ts';

const headers = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function reply(body: unknown, status = 200): Response { return new Response(JSON.stringify(body), { status, headers }); }
async function verifyMedia(request: Request, url: unknown, kind: 'image' | 'audio') {
  const base = Deno.env.get('R2_PUBLIC_URL')?.replace(/\/+$/, '');
  if (!base || typeof url !== 'string' || !url.startsWith(base + '/')) throw new Error('Select media uploaded through the secure R2 uploader.');
  const key = url.slice(base.length + 1);
  const response = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/sadhana-media`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: request.headers.get('Authorization') ?? '', apikey: request.headers.get('apikey') ?? '' },
    body: JSON.stringify({ action: 'complete', object_key: key }),
  });
  const verified = await response.json();
  if (!response.ok || verified.media_url !== url || verified.object_key !== key || verified.media_type !== kind) throw new Error('The uploaded media could not be verified.');
  return key;
}

async function getSessions(db: any, days: 7 | 30 | 90, includeUsers: boolean): Promise<MeditationSessionRow[]> {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const fields = 'id,firebase_uid,practice_id,stage_id,status,planned_duration_seconds,' +
    'elapsed_duration_seconds,completion_percentage,xp_awarded,sadhana_synced,started_at,completed_at';
  if (includeUsers) {
    const sessions = await db.from('user_meditation_sessions').select(fields)
      .gte('started_at', since).order('started_at', { ascending: false }).limit(100);
    if (sessions.error) throw sessions.error;
    return sessions.data ?? [];
  }

  const all: MeditationSessionRow[] = [];
  for (let offset = 0; ; offset += 1000) {
    const result = await db.from('user_meditation_sessions')
      .select('firebase_uid,status,elapsed_duration_seconds,xp_awarded,sadhana_synced,started_at')
      .gte('started_at', since).order('started_at', { ascending: true })
      .range(offset, offset + 999);
    if (result.error) throw result.error;
    const rows = result.data ?? [];
    all.push(...rows);
    if (rows.length < 1000) break;
  }
  return all;
}

async function analytics(db: any, days: 7 | 30 | 90) {
  const sessions = await getSessions(db, days, false);
  const completed = sessions.filter(session => session.status === 'completed');
  const elapsed = sessions.reduce((total, session) =>
    total + (typeof session.elapsed_duration_seconds === 'number' ? session.elapsed_duration_seconds : 0), 0);
  const completedElapsed = completed.reduce((total, session) =>
    total + (typeof session.elapsed_duration_seconds === 'number' ? session.elapsed_duration_seconds : 0), 0);
  return {
    days,
    active_users: new Set(sessions.map(session => session.firebase_uid)).size,
    started_sessions: sessions.length,
    completed_sessions: completed.length,
    completion_rate: sessions.length ? Math.round((completed.length / sessions.length) * 100) : 0,
    active_minutes: Math.round(elapsed / 60),
    average_completed_minutes: completed.length
      ? Math.round((completedElapsed / completed.length / 60) * 10) / 10
      : 0,
    xp_awarded: sessions.reduce((total, session) =>
      total + (typeof session.xp_awarded === 'number' ? session.xp_awarded : 0), 0),
    sadhana_synced_sessions: sessions.filter(session => session.sadhana_synced === true).length,
  };
}

async function tracking(db: any, days: 7 | 30 | 90) {
  const sessions = await getSessions(db, days, true);
  const userIds = [...new Set(sessions.map(session => session.firebase_uid))];
  const practiceIds = [...new Set(sessions.map(session => session.practice_id)
    .filter((id): id is string => typeof id === 'string'))];
  const stageIds = [...new Set(sessions.map(session => session.stage_id)
    .filter((id): id is string => typeof id === 'string'))];
  const [users, practices, stages] = await Promise.all([
    userIds.length ? db.from('users').select('firebase_uid,full_name,email').in('firebase_uid', userIds) : { data: [], error: null },
    practiceIds.length ? db.from('meditation_practices').select('id,name').in('id', practiceIds) : { data: [], error: null },
    stageIds.length ? db.from('meditation_stages').select('id,name').in('id', stageIds) : { data: [], error: null },
  ]);
  if (users.error) throw users.error;
  if (practices.error) throw practices.error;
  if (stages.error) throw stages.error;
  const userByUid = new Map<string, { full_name: string | null; email: string | null }>(
    (users.data ?? []).map((user: any) => [
      user.firebase_uid,
      { full_name: user.full_name, email: user.email },
    ]),
  );
  const practiceById = new Map<string, string>(
    (practices.data ?? []).map((practice: any) => [practice.id, practice.name]),
  );
  const stageById = new Map<string, string>(
    (stages.data ?? []).map((stage: any) => [stage.id, stage.name]),
  );
  return sessions.map(session => {
    const user = userByUid.get(session.firebase_uid);
    return {
      ...session,
      user_name: user?.full_name ?? 'Unknown user',
      user_email: user?.email ?? '',
      practice_name: session.practice_id
        ? practiceById.get(session.practice_id) ?? 'Unavailable practice'
        : 'Unavailable practice',
      stage_name: session.stage_id ? stageById.get(session.stage_id) ?? '' : '',
    };
  });
}

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response(null, { headers });
  if (request.method !== 'POST') return reply({ error: 'Method not allowed.' }, 405);

  const body = await readBody(request);
  if (!body || typeof body.action !== 'string') return reply({ error: 'A valid JSON action is required.' }, 400);
  const readActions = ['list', 'analytics', 'tracking', 'permissions'];
  const writeActions = ['save', 'delete', 'reorder'];
  if (!readActions.includes(body.action) && !writeActions.includes(body.action)) {
    return reply({ error: 'Unsupported Meditation administration action.' }, 400);
  }

  let adminContext;
  try {
    adminContext = await requireAdmin(request, writeActions.includes(body.action));
  } catch (error) {
    if (error instanceof AccessError) return reply({ error: error.message }, error.status);
    console.error('Meditation administrator verification failed.');
    return reply({ error: 'Administrator verification is unavailable.' }, 503);
  }

  try {
    if (body.action === 'permissions') return reply({ item: { can_write: ['editor', 'super_admin'].includes(adminContext.admin.role) } });
    if (body.action === 'reorder') {
      if (!isUuid(body.practice_id) || !Array.isArray(body.ids) || !body.ids.every(isUuid)) return reply({ error: 'Invalid phase order.' }, 400);
      const result = await adminContext.db.rpc('meditation_admin_reorder_phases', { p_practice_id: body.practice_id, p_ids: body.ids });
      if (result.error) return reply({ error: 'Phase order changed or is invalid. Reload and retry.' }, 409);
      return reply({ item: true });
    }
    if (body.action === 'list') {
      if (!isResource(body.resource)) return reply({ error: 'Unsupported Meditation content resource.' }, 400);
      const result = await listResource(adminContext.db, body.resource, body);
      return 'error' in result ? reply({ error: result.error }, result.status) : reply(result);
    }
    if (body.action === 'save') {
      if (!isResource(body.resource)) return reply({ error: 'Unsupported Meditation content resource.' }, 400);
      const result = await saveResource(adminContext.db, body.resource, body.item, request, verifyMedia);
      return 'error' in result ? reply({ error: result.error }, result.status) : reply(result);
    }
    if (body.action === 'delete') {
      const result = await deleteResource(adminContext.db, body.resource, body.id);
      return 'error' in result ? reply({ error: result.error }, result.status) : reply(result);
    }
    if (!validDays(body.days)) return reply({ error: 'Period must be 7, 30, or 90 days.' }, 400);
    if (body.action === 'analytics') return reply({ item: await analytics(adminContext.db, body.days) });
    return reply({ items: await tracking(adminContext.db, body.days) });
  } catch (error) {
    console.error('Meditation administration database operation failed.', error);
    return reply({ error: 'Meditation administration data is temporarily unavailable.' }, 503);
  }
});
