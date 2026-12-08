import { validateEmotionImage } from '../../../src/services/emotionValidation.ts';
import { festivalUploadIdentity, validateFestivalMedia } from '../../../src/services/festivalMediaValidation.ts';
import { S3Client, DeleteObjectCommand, PutObjectCommand } from 'npm:@aws-sdk/client-s3@3.1101.0';
import { requireAdmin } from '../_shared/requireAdmin.ts';
import { AccessError } from '../_shared/adminPolicy.ts';
import { validateChantUpload } from '../../../src/services/chantModel.ts';
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-r2-key, x-file-name', 'Access-Control-Allow-Methods': 'POST, DELETE, OPTIONS' };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const safeKey = (key: string) => /^[a-zA-Z0-9][a-zA-Z0-9/_.-]+$/.test(key) && !key.includes('..');
Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (!['POST', 'DELETE'].includes(request.method)) return reply({ error: 'Method not allowed.' }, 405);
  try {
    const { db, user } = await requireAdmin(request, true);
    const r2 = new S3Client({ region: 'auto', endpoint: `https://${Deno.env.get('R2_ACCOUNT_ID')}.r2.cloudflarestorage.com`, credentials: { accessKeyId: Deno.env.get('R2_ACCESS_KEY_ID')!, secretAccessKey: Deno.env.get('R2_SECRET_ACCESS_KEY')! } });
    const bucket = Deno.env.get('R2_BUCKET')!;
    if (request.method === 'DELETE') { const { key } = await request.json(); if (typeof key === 'string' && key.startsWith('pravachanalu/')) return reply({ error: 'Use the authorized Pravachanalu media workflow.' }, 403); if (!safeKey(key)) return reply({ error: 'Invalid key.' }, 400); if (key.startsWith('images/banners/emotions/')) return reply({ error: 'Emotion images are retained; replace the reference instead.' }, 400); if (key.startsWith('festivals/')) return reply({ error: 'Festival files are retained; remove the media reference instead.' }, 400); if (key.startsWith('chants/')) return reply({ error: 'Chant media objects are retained; remove or replace the database reference instead.' }, 400); await r2.send(new DeleteObjectCommand({ Bucket: bucket, Key: key })); return reply({ ok: true }); }
    const key = request.headers.get('x-r2-key') || '';
    if (typeof key === 'string' && key.startsWith('pravachanalu/')) return reply({ error: 'Use the authorized Pravachanalu media workflow.' }, 403); if (!safeKey(key)) return reply({ error: 'Invalid key.' }, 400);
    const contentType = request.headers.get('content-type') || 'application/octet-stream';
    const isChantMedia = key.startsWith('chants/');
    const declaredSize = Number(request.headers.get('content-length'));
    if (isChantMedia) {
      try { validateChantUpload(key, contentType, declaredSize > 0 ? declaredSize : 1); }
      catch (error) { return reply({ error: error instanceof Error ? error.message : 'Invalid Chant media file.' }, 400); }
      if (declaredSize > 26214400) return reply({ error: 'Chant media file must not exceed 25 MB.' }, 413);
      const chantId = key.split('/')[1];
      const { data, error } = await db.from('chants').select('id').eq('id', chantId).maybeSingle();
      if (error || !data) return reply({ error: 'Save the Chant draft before uploading media.' }, 400);
    }
    let festivalFolder: string | undefined;
    if (key.startsWith('festivals/')) {
      try {
        const { identity, folder } = festivalUploadIdentity(key);
        festivalFolder = folder;
        const isId = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(identity);
        const { data, error } = await db.from('festivals').select('id').eq(isId ? 'id' : 'slug', identity).maybeSingle();
        if (error || !data) return reply({ error: 'Save the festival draft before uploading.' }, 400);
        const size = Number(request.headers.get('content-length'));
        if (size) validateFestivalMedia(contentType, size, folder);
      } catch (error) { return reply({ error: error instanceof Error ? error.message : 'Invalid festival file.' }, 400); }
    }
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (isChantMedia) {
      try { validateChantUpload(key, contentType, bytes.byteLength); }
      catch (error) { return reply({ error: error instanceof Error ? error.message : 'Invalid Chant media file.' }, 400); }
    }
    if (key.startsWith('images/banners/emotions/')) {
      try { validateEmotionImage(contentType, bytes.byteLength); }
      catch (error) { return reply({ error: (error as Error).message }, 400); }
    }
    if (festivalFolder) {
      try {
        validateFestivalMedia(contentType, bytes.byteLength, festivalFolder);
        if (contentType === 'application/json') JSON.parse(new TextDecoder().decode(bytes));
      } catch (error) { return reply({ error: error instanceof Error ? error.message : 'Invalid festival file.' }, 400); }
    }
    await r2.send(new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: bytes,
      ...(festivalFolder ? { IfNoneMatch: '*' } : {}),
      ContentType: contentType,
      ...(contentType === 'application/json' ? { CacheControl: 'public, max-age=0, must-revalidate' } : {}),
    }));
    const base = Deno.env.get('R2_PUBLIC_URL');
    if (!base) return reply({ error: 'R2_PUBLIC_URL is not configured; uploaded files cannot be displayed publicly.' }, 500);
    return reply({ key, url: `${base.replace(/\/$/, '')}/${key}` });
  } catch (error) { if (error instanceof AccessError) return reply({ error: error.message }, error.status); return reply({ error: 'Secure R2 upload failed.' }, 500); }
});
