/** Live API verification. Creates a dedicated disabled-after-test admin and inactive retained fixture. */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { supabase, supabaseUrl, supabaseAnonKey } from '../src/services/supabaseClient';
import { fetchEmotions, saveEmotion, setEmotionActive } from '../src/services/emotionService';
import { emotionTextFields, validateEmotion } from '../src/services/emotionValidation';
import { uploadToR2 } from '../src/services/r2Client';
const secrets: string[] = [];
const checks: string[] = [];
const safe = (value: unknown) => secrets.reduce((s, key) => s.replaceAll(key, '[REDACTED]'), String(value));
const ok = (result: any) => { if (result.error) throw new Error(safe(result.error.message)); return result.data; };
const project = readFileSync('supabase/.temp/project-ref', 'utf8').trim();
assert.equal(new URL(supabaseUrl).hostname, `${project}.supabase.co`);
const cli = join(process.env.APPDATA!, 'npm/node_modules/supabase/dist/supabase.js');
let raw: string;
try {
  raw = execFileSync(process.execPath, [cli, 'projects', 'api-keys', '--project-ref', project, '--output', 'json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000 });
} catch { throw new Error('CLI credential lookup failed; credential output suppressed.'); }
function objects(value: any): any[] {
  if (!value || typeof value !== 'object') return [];
  return [value, ...Object.values(value).flatMap(objects)];
}
const serviceEntry = objects(JSON.parse(raw)).find(entry => entry.name === 'service_role' && typeof entry.api_key === 'string');
if (!serviceEntry) throw new Error('No service credential available through the authenticated CLI.');
const serviceKey = serviceEntry.api_key;
secrets.push(serviceKey);
raw = '';
const service = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const customer = createClient(supabaseUrl, supabaseAnonKey, { auth: { persistSession: false, autoRefreshToken: false } });

const id = randomUUID();
const email = `emotion-verification-${Date.now()}@example.com`;
let authId: string | undefined;
let created = false;
const before = ok(await service.from('emotions').select('*').order('id'));
try {
  const password = randomBytes(32).toString('base64url') + 'Aa1!'; secrets.push(password);
  authId = ok(await service.auth.admin.createUser({ email, password, email_confirm: true })).user.id;
  ok(await service.from('admin_users').update({ role: 'editor', is_active: true }).eq('email', email).select('id').single());
  const session = ok(await supabase.auth.signInWithPassword({ email, password })).session;
  secrets.push(session.access_token, session.refresh_token);
  assert.equal((await fetchEmotions()).length, before.length); checks.push('Editor lists existing records');
  const draft = validateEmotion({ ...Object.fromEntries(emotionTextFields.map(f => [f, f.endsWith('_image_url') ? '' : `Verification ${f}`])), name: 'Integration verification (inactive fixture)', is_active: false, sort_order: 2147483647, how_to_overcome: Array.from({length: 6}, (_, i) => ({ title: `Step ${i}`, sub: `Detail ${i}` })) });
  await saveEmotion(id, draft); created = true;
  await saveEmotion(id, draft);
  assert.equal((await fetchEmotions()).filter(e => e.id === id).length, 1); checks.push('Create and idempotent retry');
  const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
  const folders = ['cards','banners','outside','gita','means','examples','mantras'];
  const fields = emotionTextFields.filter(f => f.endsWith('_image_url'));
  for (let i = 0; i < fields.length; i++) {
    const file = new File([bytes], 'verification.png', {type: 'image/png'});
    draft[fields[i]] = await uploadToR2(file, 'emotions/' + folders[i]);
    assert.equal(await uploadToR2(file, 'emotions/' + folders[i]), draft[fields[i]]);
    const response = await fetch(draft[fields[i]]!); assert.equal(response.status, 200);
  }
  await saveEmotion(id, draft);
  const restored = (await fetchEmotions()).find(e => e.id === id)!;
  for (const field of emotionTextFields) assert.equal(restored[field], draft[field]);
  assert.deepEqual(restored.how_to_overcome, draft.how_to_overcome); checks.push('All seven R2 uploads, public retrieval, URL persistence and text/JSON round trip');
  const previous = draft.card_image_url;
  draft.card_image_url = await uploadToR2(new File([Buffer.concat([bytes, Buffer.from('replacement')])], 'replacement.png', {type:'image/png'}), 'emotions/cards');
  assert.notEqual(draft.card_image_url, previous);
  draft.how_to_overcome = draft.how_to_overcome.reverse().slice(1);
  await saveEmotion(id, draft);
  const replaced = (await fetchEmotions()).find(e => e.id === id)!;
  assert.deepEqual(replaced.how_to_overcome, draft.how_to_overcome);
  for (const field of fields) assert.equal(replaced[field], draft[field]);
  assert.equal((await fetch(previous!)).status, 200); checks.push('Image replacement preserves unrelated URLs and old R2 object; steps reorder/remove');
  const publicRows = async () => ok(await customer.from('emotions').select('*').eq('id', id));
  assert.equal((await publicRows()).length, 0);
  await setEmotionActive(id, true); assert.equal((await publicRows()).length, 1);
  await setEmotionActive(id, false); assert.equal((await publicRows()).length, 0); checks.push('Customer active visibility and inactive exclusion');
  const rejected = await customer.from('emotions').insert({ id: randomUUID(), name: 'Unauthorized fixture', is_active: false });
  assert.ok(rejected.error); checks.push('Anonymous database insert denied');
  const denied = await customer.functions.invoke('emotions-admin', {body:{action:'list'}}); assert.ok(denied.error); checks.push('Anonymous Edge Function denied');
  for (const role of ['viewer', 'super_admin']) {
    ok(await service.from('admin_users').update({role}).eq('email', email));
    if (role === 'viewer') { await fetchEmotions(); await assert.rejects(setEmotionActive(id, true)); await assert.rejects(uploadToR2(new File([bytes], 'a.png', {type:'image/png'}), 'emotions/cards')); }
    else await setEmotionActive(id, false);
    checks.push(`${role} authorization`);
  }
  ok(await service.from('admin_users').update({is_active:false}).eq('email', email));
  await assert.rejects(fetchEmotions()); checks.push('Inactive administrator denied');
  const after = ok(await service.from('emotions').select('*').neq('id', id).order('id'));
  assert.deepEqual(after, before); checks.push('Existing emotion records unchanged');
} catch (error) { console.error(safe(error instanceof Error ? error.message : error)); process.exitCode = 1; }
finally {
  if (created) ok(await service.from('emotions').update({is_active:false}).eq('id',id));
  if (authId) {
    ok(await service.from('admin_users').update({is_active:false}).eq('email',email));
    ok(await service.auth.admin.updateUserById(authId, {ban_duration:'876000h', password: randomBytes(48).toString('base64url')}));
    await supabase.auth.signOut({scope:'local'});
  }
  const result = { passed: !process.exitCode, checks, fixture_id: created ? id : null, fixture_state:'inactive; R2 objects retained', account_state:'disabled', mode:'live API, not browser automation' };
  writeFileSync('tests/emotionsLiveResults.json',JSON.stringify(result,null,2));
  console.log(JSON.stringify(result));
}
