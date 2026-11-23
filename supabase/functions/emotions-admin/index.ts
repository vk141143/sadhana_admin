import { requireAdmin } from '../_shared/requireAdmin.ts';
import { AccessError } from '../_shared/adminPolicy.ts';
import { validateEmotion } from '../../../src/services/emotionValidation.ts';
const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response(null, { headers });
  if (request.method !== 'POST') return reply({ error: 'Method not allowed.' }, 405);
  try {
    let body;
    try { body = await request.json(); } catch { return reply({ error: 'Invalid JSON.' }, 400); }
    if (!body || !['list', 'save', 'activate', 'delete'].includes(body.action)) return reply({ error: 'Unsupported action.' }, 400);
    const { db } = await requireAdmin(request, body.action !== 'list');
    if (body.action === 'list') {
      const items = [];
      for (let offset = 0; ; offset += 1000) {
        const result = await db.from('emotions').select('*').order('sort_order').order('id').range(offset, offset + 999);
        if (result.error) throw result.error;
        items.push(...result.data);
        if (result.data.length < 1000) break;
      }
      return reply({ items });
    }
    if (typeof body.id !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(body.id)) return reply({ error: 'A valid emotion ID is required.' }, 400);
    if (body.action === 'delete') {
      const result = await db.from('emotions').delete().eq('id', body.id).select('id').maybeSingle();
      if (result.error) throw result.error;
      // An absent row is also a confirmed deletion, allowing safe retries.
      return reply({ deleted_id: body.id });
    }
    let result;
    if (body.action === 'activate') {
      if (typeof body.is_active !== 'boolean') return reply({ error: 'Invalid status.' }, 400);
      result = await db.from('emotions').update({ is_active: body.is_active }).eq('id', body.id).select('*').maybeSingle();
    } else {
      let payload;
      try { payload = validateEmotion(body.item); } catch (error) { return reply({ error: (error as Error).message }, 400); }
      // Stable browser-generated ID makes retry after an ambiguous network failure idempotent.
      result = await db.from('emotions').upsert({ ...payload, id: body.id }, { onConflict: 'id' }).select('*').single();
    }
    if (result.error) throw result.error;
    if (!result.data) return reply({ error: 'Emotion was not found.' }, 404);
    return reply({ item: result.data });
  } catch (error) {
    if (error instanceof AccessError) return reply({ error: error.message }, error.status);
    return reply({ error: 'Emotion service is unavailable. Retry without closing your draft.' }, 503);
  }
});
