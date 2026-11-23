import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { S3Client, PutObjectCommand, DeleteObjectCommand, HeadObjectCommand } from 'npm:@aws-sdk/client-s3@3.1101.0';
import { isUuid, mediaSignature, slugify, validateDiscourse, validateMedia } from './pravachanaluModel.ts';

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
const reply = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers });
const tables = { discourses: 'pravachanas', categories: 'pravachana_categories', speakers: 'pravachana_speakers' } as const;
const maxAudio = Math.min(32 * 1048576, Math.max(1048576, Number(Deno.env.get('PRAVACHANALU_MAX_AUDIO_BYTES')) || 32 * 1048576));
const bucket = () => Deno.env.get('R2_BUCKET')!;
const r2 = () => new S3Client({ region: 'auto', endpoint: `https://${Deno.env.get('R2_ACCOUNT_ID')}.r2.cloudflarestorage.com`, credentials: { accessKeyId: Deno.env.get('R2_ACCESS_KEY_ID')!, secretAccessKey: Deno.env.get('R2_SECRET_ACCESS_KEY')! } });
function checked<T extends { error: any; data: any }>(result: T): T['data'] {
  if (result.error) throw new Error(result.error.code === '23503' ? 'This item is still referenced. Reassign its discourses first.' : result.error.message);
  return result.data;
}
async function boundedBody(request: Request, limit: number) {
  if (Number(request.headers.get('content-length')) > limit) throw new Error('Upload exceeds configured limit.');
  const reader = request.body?.getReader(); if (!reader) throw new Error('A file is required.');
  const parts: Uint8Array[] = []; let size = 0;
  try { while (true) { const { done, value } = await reader.read(); if (done) break; size += value.length;
    if (size > limit) { await reader.cancel(); throw new Error('Upload exceeds configured limit.'); } parts.push(value); }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size); let offset = 0; for (const part of parts) { bytes.set(part, offset); offset += part.length; } return bytes;
}
async function cleanup(db: any) {
  // Lease transition races safely with save_pravachanam's row locks. Never accept a client key.
  checked(await db.from('pravachana_uploads').update({ state: 'cleanup' }).in('state', ['pending','uploading','ready']).lt('expires_at', new Date().toISOString()));
  const rows = checked(await db.from('pravachana_uploads').select('*').eq('state','cleanup').limit(50));
  let failed = 0;
  for (const row of rows) {
    try {
      if (!/^pravachanalu\/[a-z0-9/-]+\/[0-9a-f-]+\.(mp3|wav|m4a|aac|ogg|jpg|jpeg|png|webp)$/.test(row.storage_key)) throw new Error('Unexpected storage prefix.');
      await r2().send(new DeleteObjectCommand({ Bucket: bucket(), Key: row.storage_key }), { abortSignal: AbortSignal.timeout(30000) });
      checked(await db.from('pravachana_uploads').delete().eq('id',row.id).eq('state','cleanup'));
    } catch { failed++; await db.from('pravachana_uploads').update({ cleanup_error: 'R2 cleanup failed; retry cleanup.' }).eq('id',row.id); }
  }
  return failed ? `${failed} media cleanup operation(s) failed. Use Retry media cleanup.` : null;
}
async function safeCleanup(db: any) {
  try { return await cleanup(db); }
  catch { return 'The database change succeeded, but media cleanup is unavailable. Use Retry media cleanup.'; }
}

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response(null,{headers});
  if (request.method !== 'POST') return reply({error:'Method not allowed.'},405);
  try {
    const authorization = request.headers.get('Authorization') || '';
    const client = createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_ANON_KEY')!,{global:{headers:{Authorization:authorization}},auth:{persistSession:false}});
    const {data:{user},error} = await client.auth.getUser();
    if (error || !user) return reply({error:'Sign in as an administrator.'},401);
    const uploadId = new URL(request.url).searchParams.get('upload');
    const body = uploadId ? {action:'upload',id:uploadId} : JSON.parse(new TextDecoder().decode(await boundedBody(request,262144)));
    const write = !['list','get','options'].includes(body.action);
    const permission = await client.rpc('pravachanalu_admin',{p_write:write});
    if (permission.error || permission.data !== true) return reply({error:'An active linked administrator account is required. Editing requires editor or super_admin.'},403);
    const db = createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}});
    if (body.action === 'options') {
      const [categories,speakers,languages] = await Promise.all([
        db.from('pravachana_categories').select('*').order('display_order').order('name'),
        db.from('pravachana_speakers').select('*').order('name'), db.from('pravachana_languages').select('name').order('name')]);
      return reply({categories:checked(categories),speakers:checked(speakers),languages:(checked(languages)||[]).map((l:any)=>l.name),maxAudioBytes:maxAudio});
    }
    if (body.action === 'cleanup') return reply({warning:await safeCleanup(db)});
    if (body.action === 'init-upload') {
      const extension = validateMedia(body.filename,body.contentType,body.size,body.kind,maxAudio);
      if (!isUuid(body.id)) throw new Error('Invalid upload identity.');
      let folder = 'images';
      if (body.kind === 'audio') {
        const c = checked(await db.from('pravachana_categories').select('slug').eq('id',body.category_id).single());
        const s = checked(await db.from('pravachana_speakers').select('slug').eq('id',body.speaker_id).single());
        if (!c || !s) throw new Error('Choose an existing category and speaker.');
        folder = `${c.slug}/${s.slug}`;
      }
      const base = Deno.env.get('R2_PUBLIC_URL')?.replace(/\/$/,''); if (!base || !base.startsWith('https://')) throw new Error('Configure the HTTPS R2 public domain before uploading.');
      const key = `pravachanalu/${folder}/${body.id}.${extension}`;
      const existing = checked(await db.from('pravachana_uploads').select('*').eq('id',body.id).maybeSingle());
      if (existing) {
        if (existing.owner_id !== user.id || existing.filename !== body.filename || existing.size_bytes !== body.size || existing.content_type !== body.contentType) throw new Error('Upload identity already in use.');
        return reply({upload:existing});
      }
      const upload = checked(await db.from('pravachana_uploads').insert({id:body.id,owner_id:user.id,kind:body.kind,staging_key:key,storage_key:key,url:`${base}/${key}`,filename:String(body.filename).slice(0,250),size_bytes:body.size,content_type:body.contentType}).select('*').single());
      return reply({upload});
    }
    if (body.action === 'upload') {
      if (!isUuid(body.id)) throw new Error('Invalid upload identity.');
      const upload = checked(await db.from('pravachana_uploads').update({state:'uploading'}).eq('id',body.id).eq('owner_id',user.id).eq('state','pending').gt('expires_at',new Date().toISOString()).select('*').maybeSingle());
      if (!upload) throw new Error('Upload already processed or expired. Select the file again.');
      try {
        const bytes = await boundedBody(request,upload.kind==='audio'?maxAudio:10485760);
        const ext = validateMedia(upload.filename,upload.content_type,bytes.length,upload.kind,maxAudio);
        if (bytes.length!==upload.size_bytes || request.headers.get('content-type')!==upload.content_type || !mediaSignature(bytes,ext)) throw new Error('File contents do not match the declared size or format.');
        await r2().send(new PutObjectCommand({Bucket:bucket(),Key:upload.storage_key,Body:bytes,ContentType:upload.content_type,IfNoneMatch:'*'}),{abortSignal:AbortSignal.timeout(90000)});
        const stored = await r2().send(new HeadObjectCommand({Bucket:bucket(),Key:upload.storage_key}),{abortSignal:AbortSignal.timeout(15000)});
        if(stored.ContentLength!==upload.size_bytes || stored.ContentType!==upload.content_type) throw new Error('Stored media verification failed.');
        const ready=checked(await db.from('pravachana_uploads').update({state:'ready'}).eq('id',upload.id).eq('state','uploading').select('*').single());
        return reply({upload:ready});
      } catch (e) { await db.from('pravachana_uploads').update({state:'cleanup'}).eq('id',upload.id).eq('state','uploading'); await cleanup(db); throw e; }
    }
    const entity = body.entity as keyof typeof tables;
    if (!Object.hasOwn(tables,entity)) throw new Error('Invalid catalogue section.');
    const table = tables[entity];
    if (body.action === 'list') {
      const page = Math.max(0,Math.min(100000,Number(body.page)||0)); const size = [10,25,50,100].includes(body.size)?body.size:25;
      let query = db.from(table).select(entity==='discourses'?'*,category:pravachana_categories(name),speaker:pravachana_speakers(name)':'*',{count:'exact'});
      if (entity==='discourses') {
        query=query.is('deleted_at',null);
        for(const field of ['category_id','speaker_id','language','status']) if(body[field]) query=query.eq(field,body[field]);
      }
      if(body.search) query=query.ilike(entity==='discourses'?'title':'name',`%${String(body.search).slice(0,200).replace(/[%_\\]/g,'\\$&')}%`);
      const result=await query.order('created_at',{ascending:body.oldest===true}).order('id').range(page*size,page*size+size-1);
      return reply({items:checked(result),count:result.count,stats:entity==='discourses'?checked(await db.rpc('pravachanalu_stats')):null});
    }
    if(!isUuid(body.id)) throw new Error('Valid record ID required.');
    if(body.action==='get') return reply({item:checked(await db.from(table).select('*').eq('id',body.id).single())});
    if(body.action==='delete') {
      if(entity==='discourses') checked(await db.from(table).update({deleted_at:new Date().toISOString(),status:'draft',updated_by:user.id}).eq('id',body.id).eq('updated_at',body.expected).is('deleted_at',null).select('id').single());
      else checked(await db.from(table).delete().eq('id',body.id).eq('updated_at',body.expected).select('id').single());
      return reply({ok:true,warning:await safeCleanup(db)});
    }
    if(body.action==='save' && entity==='discourses') {
      const item=validateDiscourse(body.item);
      const saved=checked(await db.rpc('save_pravachanam',{p_id:body.id,p_actor:user.id,p_data:item,p_expected:body.expected||null,p_audio:body.audioUpload||null,p_image:body.imageUpload||null}));
      return reply({item:saved,warning:await safeCleanup(db)});
    }
    if(body.action==='save') {
      const input=body.item; const name=String(input.name||'').trim();
      if(!name || name.length>200 || String(input.description||'').length>30000 || String(input.biography||'').length>30000 || typeof input.is_active!=='boolean') throw new Error('Provide a name, valid active status and descriptions under 30,000 characters.');
      const payload:any={name,slug:slugify(name),description:String(input.description||''),is_active:input.is_active};
      if(entity==='categories') { payload.display_order=Number(input.display_order)||0; if(!Number.isSafeInteger(payload.display_order)||payload.display_order<0) throw new Error('Invalid display order.'); }
      else {payload.biography=String(input.biography||'');payload.primary_language=String(input.primary_language||'Telugu').slice(0,80);}
      // Catalogue images are attached transactionally by the dedicated RPC too.
      const saved=checked(await db.rpc('save_pravachana_catalogue',{p_entity:entity,p_id:body.id,p_actor:user.id,p_data:payload,p_expected:body.expected||null,p_image:body.imageUpload||null}));
      return reply({item:saved,warning:await safeCleanup(db)});
    }
    return reply({error:'Unsupported action.'},400);
  } catch(error) { console.error('Pravachanalu operation failed:',error instanceof Error?error.message:'unknown'); return reply({error:error instanceof Error?error.message:'Pravachanalu service unavailable.'},400); }
});
