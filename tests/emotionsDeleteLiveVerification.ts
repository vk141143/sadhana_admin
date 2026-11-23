/** Live API verification. Creates a dedicated disabled-after-test admin and inactive retained fixture. */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { supabase, supabaseUrl, supabaseAnonKey } from '../src/services/supabaseClient';
import { fetchEmotions, saveEmotion, deleteEmotion } from '../src/services/emotionService';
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
const email = `emotion-delete-test-${Date.now()}@example.com`;
let authId: string | undefined;
let created = false;
const before = ok(await service.from('emotions').select('*').order('id'));
try {
  const password = randomBytes(32).toString('base64url') + 'Aa1!'; secrets.push(password);
  authId = ok(await service.auth.admin.createUser({ email, password, email_confirm: true })).user.id;
  ok(await service.from('admin_users').update({role:'editor',is_active:true}).eq('email',email).select('id').single());
  const session = ok(await supabase.auth.signInWithPassword({email,password})).session;
  secrets.push(session.access_token,session.refresh_token);
  const draft = validateEmotion({...Object.fromEntries(emotionTextFields.map(f=>[f,f === 'name' ? 'Temporary deletion verification' : ''])),is_active:false,sort_order:0,how_to_overcome:[]});
  await saveEmotion(id,draft); created=true;
  ok(await service.from('admin_users').update({role:'viewer'}).eq('email',email));
  await assert.rejects(deleteEmotion(id));
  assert.ok((await fetchEmotions()).some(e=>e.id===id)); checks.push('Viewer deletion denied; record retained');
  const denied=await customer.functions.invoke('emotions-admin',{body:{action:'delete',id}}); assert.ok(denied.error); checks.push('Anonymous deletion denied');
  ok(await service.from('admin_users').update({role:'editor'}).eq('email',email));
  await deleteEmotion(id); created=false;
  assert.ok(!(await fetchEmotions()).some(e=>e.id===id));
  await deleteEmotion(id); checks.push('Editor deletion and retry confirmed');
  await saveEmotion(id,draft); created=true;
  ok(await service.from('admin_users').update({role:'super_admin'}).eq('email',email));
  await deleteEmotion(id); created=false; checks.push('Super administrator deletion confirmed');
  assert.deepEqual(ok(await service.from('emotions').select('*').order('id')),before); checks.push('All preexisting records unchanged');
} catch(error) { console.error(safe(error instanceof Error ? error.message : error)); process.exitCode=1; }
finally {
  if(created) ok(await service.from('emotions').delete().eq('id',id));
  if(authId) {
    ok(await service.from('admin_users').update({is_active:false}).eq('email',email));
    ok(await service.auth.admin.updateUserById(authId,{ban_duration:'876000h',password:randomBytes(48).toString('base64url')}));
    await supabase.auth.signOut({scope:'local'});
  }
  const result={passed:!process.exitCode,checks,fixture_id:id,fixture_state:'deleted',account_state:'disabled',mode:'live API; no production records deleted'};
  writeFileSync('tests/emotionsDeleteLiveResults.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}
