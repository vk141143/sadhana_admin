/** Live API verification. Creates a dedicated disabled-after-test admin and inactive retained fixture. */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { supabase, supabaseUrl, supabaseAnonKey } from '../src/services/supabaseClient';
import { sadhanaPracticeService as practices } from '../src/services/sadhanaPracticeService';
import { sadhanaMediaService } from '../src/services/sadhanaMediaService';
import { emptyForm, formFromPractice, inputFromForm, updateFromForm, switchPracticeCategory } from '../src/views/cms/SadhanaPracticesView';
import { parsePracticeCreate, parsePracticeUpdate } from '../src/services/sadhanaPracticeValidation';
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
const deployedFunctionList = JSON.parse(execFileSync(process.execPath, [cli, 'functions', 'list', '--project-ref', project, '--output', 'json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000 })) as Array<{ slug: string }>;
const deployedFunctions = Array.isArray(deployedFunctionList) ? deployedFunctionList : (deployedFunctionList as any).functions ?? [];
const missingFunctions = ['sadhana-practices', 'sadhana-media'].filter(slug => !deployedFunctions.some((entry: { slug: string }) => entry.slug === slug));
if (missingFunctions.length > 0) {
  throw new Error(`Required Edge Functions are missing from project ${project}: ${missingFunctions.join(', ')}. Deploy them before running live verification.`);
}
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

const email = `sadhana-all-categories-${Date.now()}@example.com`;
const ids: string[] = [];
let authId: string | undefined;
let uploadCount = 0;
const before = ok(await service.from('sadhana_practices').select('*').order('id'));
class LiveXHR {
  headers: Record<string,string> = {}; upload: any = {}; status=0;
  url=''; method=''; onload?:()=>void; onerror?:()=>void;
  open(method:string,url:string) { this.method=method; this.url=url; }
  setRequestHeader(name:string,value:string){this.headers[name]=value;}
  send(file:File){uploadCount++;fetch(this.url,{method:this.method,headers:this.headers,body:file}).then(r=>{this.status=r.status;this.onload?.();}).catch(()=>this.onerror?.());}
}
(globalThis as any).XMLHttpRequest=LiveXHR;
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64');
function wav(seed:number){
  const out=Buffer.alloc(44+1600);out.write('RIFF');out.writeUInt32LE(out.length-8,4);out.write('WAVEfmt ',8);out.writeUInt32LE(16,16);
  out.writeUInt16LE(1,20);out.writeUInt16LE(1,22);out.writeUInt32LE(8000,24);out.writeUInt32LE(16000,28);out.writeUInt16LE(2,32);out.writeUInt16LE(16,34);out.write('data',36);out.writeUInt32LE(1600,40);
  for(let i=0;i<800;i++)out.writeInt16LE(Math.round(500*Math.sin(i/seed)),44+i*2);return out;
}
try {
  const password=randomBytes(32).toString('base64url')+'Aa1!';secrets.push(password);
  authId=ok(await service.auth.admin.createUser({email,password,email_confirm:true})).user.id;
  ok(await service.from('admin_users').update({role:'editor',is_active:true}).eq('email',email).select('id').single());
  const session=ok(await supabase.auth.signInWithPassword({email,password})).session;secrets.push(session.access_token,session.refresh_token);
  assert.equal((await practices.list()).length,before.length);checks.push('Editor authenticated; existing practices listed');
  const reference=ok(await service.from('slokas').select('id,chapter_id,verse_number').eq('status','Published').limit(1))[0];
  assert.ok(reference,'A published verse is required for the reading fixture');
  const chapter=ok(await service.from('chapters').select('*').eq('id',reference.chapter_id).eq('status','Published').single());
  const scripture=ok(await service.from('scriptures').select('*').eq('id',chapter.scripture_id).eq('status','Published').single());
  for(const category of ['meditation','japa','mantra','gratitude','scripture_reading'] as const){
    const form=switchPracticeCategory(emptyForm(),category);
    form.name=`Verification ${category} ${Date.now()}`;form.slug=`verify-${category.replace('_','-')}-${Date.now()}`;
    form.subtitle='All-category integration verification';form.description='Test definition; will be archived';form.instructions='Complete manually after practicing';form.duration_minutes='5';form.display_order='999999';form.difficulty='beginner';form.time_of_day='morning';form.is_featured=true;form.benefits=['Focus','Calm'];form.tags=['verification'];form.completion_rule='manual';
    form.med_style='guided';form.med_is_guided=true;form.med_breathing='Breathe gently';form.med_begin_instructions='Sit comfortably';form.med_end_instructions='Open your eyes';
    form.japa_mantra_name='Verification mantra';form.japa_mantra='?';form.japa_transliteration='Om';form.japa_meaning='Sacred syllable';form.japa_count_preset='21';form.japa_counter_enabled=true;form.japa_mala_counter=true;
    form.mantra_name='Peace';form.mantra_text='? ???????';form.mantra_transliteration='Om Shanti';form.mantra_meaning='Peace';
    form.grat_prompts=['What brought you peace?','Who helped you?'];form.grat_allow_reflection=true;
    form.scripture_id=scripture.id;form.scripture_name=scripture.name;form.scripture_chapter_id=chapter.id;form.scripture_chapter_number=String(chapter.chapter_number);form.scripture_start_verse=String(reference.verse_number);form.scripture_end_verse=String(reference.verse_number);
    form.practice_mode=category==='meditation'?'guided_audio':category==='gratitude'?'reflection':category==='scripture_reading'?'scripture_reading':'repetition';
    form.target_type=category==='gratitude'?'entries':category==='scripture_reading'?'verses':category==='meditation'?'duration':'repetitions';
    form.target_count=category==='meditation'?'5':category==='gratitude'?'2':category==='scripture_reading'?'1':'21';form.target_unit=form.target_type==='duration'?'minutes':form.target_type;
    for(const language of ['en','te','hi','kn','ta','ml'] as const)form.localized_content[language]={meaning:`Verified ${language} explanation`,instructions:`Verified ${language} instructions`};
    const files=[new File([png], 'cover.png',{type:'image/png'}),new File([wav(8)],'guided.wav',{type:'audio/wav'}),new File([wav(11)],'ambient.wav',{type:'audio/wav'})];
    const slots=['cover','guided_audio','ambient_audio'] as const;
    for(let i=0;i<slots.length;i++){
      const result=await sadhanaMediaService.upload(files[i],i===0?'image':'audio',()=>{});form[slots[i]].url=result.media_url;
      const response=await fetch(result.media_url);assert.equal(response.status,200);assert.equal((await response.arrayBuffer()).byteLength,files[i].size);
    }
    const count=uploadCount;await sadhanaMediaService.upload(files[0],'image',()=>{});assert.equal(uploadCount,count);
    const expected=parsePracticeCreate(inputFromForm(form));const row=await practices.create(expected);ids.push(row.id);assert.equal(row.is_active,false);
    const restored=await practices.get(row.id);
    for(const [key,value] of Object.entries(expected))assert.deepEqual((restored as any)[key],value,category+': '+key);
    const edited=formFromPractice(restored);edited.subtitle='Single field changed';const patch=updateFromForm(edited,restored);assert.deepEqual(patch,{subtitle:'Single field changed'});
    const updated=await practices.update(row.id,parsePracticeUpdate(patch));assert.deepEqual(updated.category_config,restored.category_config);assert.equal(updated.cover_image_url,restored.cover_image_url);
    const visible=async()=>ok(await customer.from('sadhana_practices').select('id').eq('id',row.id));
    assert.equal((await visible()).length,0);await practices.update(row.id,{is_active:true});assert.equal((await visible()).length,1);await practices.update(row.id,{is_active:false});assert.equal((await visible()).length,0);
    await practices.archive(row.id);assert.equal((await visible()).length,0);await assert.rejects(practices.update(row.id,{is_active:true}));
    checks.push(`${category}: all fields/translations/media persisted and restored; sparse edit; active/inactive/archive verified`);
  }
  ok(await service.from('admin_users').update({role:'viewer'}).eq('email',email));await practices.list();await assert.rejects(practices.create({name:'Rejected',category:'meditation'}));await assert.rejects(sadhanaMediaService.upload(new File([png],'x.png',{type:'image/png'}),'image',()=>{}));checks.push('Viewer can read but cannot write or upload');
  assert.ok((await customer.functions.invoke('sadhana-practices',{method:'GET'})).error);assert.ok((await customer.from('sadhana_practices').insert({name:'Rejected',slug:'rejected-verification',category:'meditation'})).error);checks.push('Anonymous API and direct database writes denied');
  const after=ok(await service.from('sadhana_practices').select('*').order('id')).filter((r:any)=>!ids.includes(r.id));assert.deepEqual(after,before);checks.push('Original practice records unchanged');
} catch(error){console.error(safe(error instanceof Error?error.message:error));process.exitCode=1;}
finally{
  for(const id of ids)ok(await service.from('sadhana_practices').update({is_active:false,archived_at:new Date().toISOString()}).eq('id',id));
  if(authId){ok(await service.from('admin_users').update({is_active:false}).eq('email',email));ok(await service.auth.admin.updateUserById(authId,{ban_duration:'876000h',password:randomBytes(48).toString('base64url')}));await supabase.auth.signOut({scope:'local'});}
  const report={passed:!process.exitCode,checks,fixture_ids:ids,fixture_state:'archived/inactive; R2 retained',account_state:'disabled',upload_puts:uploadCount,mode:'real API and R2; fetch adapter for browser XHR, not browser automation'};
  writeFileSync('tests/sadhanaAllCategoriesLiveResults.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}
