import test from 'node:test';
import assert from 'node:assert/strict';
import { emotionTextFields, validateEmotion, parseEmotionSteps, validateEmotionImage, filterEmotions } from '../src/services/emotionValidation';
import { supabase } from '../src/services/supabaseClient';
import { fetchEmotions, saveEmotion, setEmotionActive, deleteEmotion } from '../src/services/emotionService';
import { uploadToR2 } from '../src/services/r2Client';

const draft = () => validateEmotion({ ...Object.fromEntries(emotionTextFields.map(f => [f, f.endsWith('_image_url') ? `https://example.com/${f}.png` : `संस्कृत ${f}`])), is_active: false, sort_order: 7, how_to_overcome: Array.from({ length: 6 }, (_, i) => ({ title: `Step ${i}`, sub: `Description ${i}` })) });
test('search matches name/tagline and sorting does not mutate fetched records', () => {
  const rows = [{ ...draft(), id: 'b', name: 'Peace', tagline: 'Calm', sort_order: 1, created_at: '2026-11-08' }, { ...draft(), id: 'a', name: 'Anger', tagline: null, sort_order: 2, created_at: '2026-11-07' }];
  assert.deepEqual(filterEmotions(rows, 'CALM', 'name').map(e => e.id), ['b']);
  assert.deepEqual(filterEmotions(rows, 'anger', 'name').map(e => e.id), ['a']);
  assert.deepEqual(filterEmotions(rows, '', 'name').map(e => e.id), ['a', 'b']);
  for (const sort of ['order', 'created']) assert.deepEqual(filterEmotions(rows, '', sort).map(e => e.id), ['b', 'a']);
  assert.equal(rows[0].id, 'b');
});
test('all text, image and step values round trip without truncation; metadata cannot be injected', () => {
  const input = draft();
  assert.deepEqual(validateEmotion({ ...input, id: 'bad', created_at: 'bad', role: 'super_admin' }), input);
  assert.deepEqual(parseEmotionSteps(JSON.stringify(input.how_to_overcome)), input.how_to_overcome);
  assert.deepEqual(parseEmotionSteps([]), []);
  assert.throws(() => parseEmotionSteps('{broken'));
  assert.throws(() => parseEmotionSteps([{ heading: 'unsupported' }]));
  const edited = validateEmotion({ ...input, name: 'Edited', how_to_overcome: [...input.how_to_overcome].reverse().slice(1) });
  for (const f of emotionTextFields.filter(f => f.endsWith('_image_url'))) assert.equal(edited[f], input[f]);
  assert.equal(edited.how_to_overcome.length, 5);
});
test('reject invalid fields and image files; preserve nullable optional text', () => {
  for (const change of [{ name: ' ' }, { sort_order: -1 }, { sort_order: 0.5 }, { is_active: 'true' }, { card_image_url: 'javascript:alert(1)' }]) assert.throws(() => validateEmotion({ ...draft(), ...change }));
  assert.equal(validateEmotion({ ...draft(), tagline: null }).tagline, null);
  for (const type of ['image/jpeg', 'image/png', 'image/webp']) validateEmotionImage(type, 10 * 1024 * 1024);
  for (const [type, size] of [['image/svg+xml', 10], ['text/html', 10], ['image/png', 0], ['image/png', 10485761]] as const) assert.throws(() => validateEmotionImage(type, size));
});
test('service confirms list/save/status, rejects failures, and uploads every image using existing endpoint', async () => {
  const original = Object.getOwnPropertyDescriptor(supabase, 'functions');
  let failure = false;
  const calls: any[] = [];
  const item = { ...draft(), id: '0b1cf450-39cd-4e25-9f0f-b678364bf4a6', created_at: '2026-11-08' };
  Object.defineProperty(supabase, 'functions', { configurable: true, value: { invoke: (async (name: string, options: any) => {
    calls.push({ name, ...options });
    if (failure) return { data: null, error: new Error('offline') };
    if (name === 'r2-upload') return { data: { url: `https://r2.example/${options.headers['x-r2-key']}` }, error: null };
    const body = options.body;
    if (body.action === 'delete') return { data: { deleted_id: body.id }, error: null };
    return { data: body.action === 'list' ? { items: [item] } : { item: { ...item, ...(body.item ?? { is_active: body.is_active }) } }, error: null };
  }) as any } });
  try {
    assert.equal((await fetchEmotions()).length, 1);
    assert.deepEqual(await saveEmotion(item.id, item), item);
    assert.equal((await setEmotionActive(item.id, true)).is_active, true);
    await deleteEmotion(item.id);
    assert.deepEqual(calls.at(-1).body, { action: 'delete', id: item.id });
    for (const folder of ['cards', 'banners', 'outside', 'gita', 'means', 'examples', 'mantras']) {
      const file = new File(['same image bytes'], 'image.png', { type: 'image/png' });
      const first = await uploadToR2(file, `emotions/${folder}`);
      assert.equal(await uploadToR2(file, `emotions/${folder}`), first, 'retry keeps the same object key');
      assert.ok(first.includes(`/emotions/${folder}/`));
    }
    assert.ok(calls.every(c => ['emotions-admin', 'r2-upload'].includes(c.name)));
    failure = true;
    await assert.rejects(saveEmotion(item.id, item));
    await assert.rejects(fetchEmotions());
    await assert.rejects(setEmotionActive(item.id, false));
    await assert.rejects(deleteEmotion(item.id));
    await assert.rejects(uploadToR2(new File(['x'], 'image.png', { type: 'image/png' }), 'emotions/cards'));
  } finally { if (original) Object.defineProperty(supabase, 'functions', original); else delete (supabase as any).functions; }
});
test('delete never reports success without confirmation for the requested ID', async () => {
  const original = Object.getOwnPropertyDescriptor(supabase, 'functions');
  Object.defineProperty(supabase, 'functions', { configurable: true, value: { invoke: async () => ({ data: { deleted_id: 'another-id' }, error: null }) } });
  try { await assert.rejects(deleteEmotion('requested-id'), /Deletion was not confirmed/); }
  finally { if (original) Object.defineProperty(supabase, 'functions', original); else delete (supabase as any).functions; }
});
