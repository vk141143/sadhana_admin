import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

async function source(path: string) {
  return readFile(new URL(path, import.meta.url), 'utf8');
}

function policy(sql: string, name: string) {
  const start = sql.indexOf(`CREATE POLICY ${name}`);
  assert.notEqual(start, -1, `Missing ${name} policy`);
  const next = sql.indexOf('CREATE POLICY ', start + 1);
  return sql.slice(start, next === -1 ? undefined : next);
}

test('public Chant policies require published category and parent content', async () => {
  const sql = await source('../supabase/migrations/044_chant_publication_visibility.sql');
  const categories = policy(sql, 'published_categories');
  const chants = policy(sql, 'published_chants');

  assert.match(categories, /status = 'published'/);
  assert.match(chants, /status = 'published'/);
  assert.match(chants, /category\.id = chants\.category_id/);
  assert.match(chants, /category\.status = 'published'/);
  assert.doesNotMatch(chants, /category_id\s+IS\s+NULL/i);
});

test('published translations and media are hidden when either parent is archived', async () => {
  const sql = await source('../supabase/migrations/044_chant_publication_visibility.sql');
  for (const [name, table] of [
    ['published_translations', 'chant_translations'],
    ['published_media', 'chant_media'],
  ] as const) {
    const body = policy(sql, name);
    assert.match(body, /status = 'published'/);
    assert.match(body, new RegExp(`chant\\.id = ${table}\\.chant_id`));
    assert.match(body, /chant\.status = 'published'/);
    assert.match(body, /category\.id = chant\.category_id/);
    assert.match(body, /category\.status = 'published'/);
    assert.doesNotMatch(body, new RegExp(`FROM public\\.${table}`));
  }
});

test('Chanting Slokas uses the canonical editor while ordinary Scripture routing remains unchanged', async () => {
  const app = await source('../src/App.tsx');
  const content = await source('../src/views/ContentView.tsx');

  assert.match(app, /chantingSection === 'slokas'\) return <ContentView \/>/);
  assert.match(app, /case 'scriptures':\s*return <ScripturesView \/>/);
  assert.match(app, /case 'content':\s*return <ContentView \/>/);
  assert.match(content, /const LANGS = \['en', 'te', 'hi', 'kn', 'ml', 'ta'\]/);
});

test('Chant writes use the shared viewer-denying guard and Chant R2 references cannot be deleted', async () => {
  const endpoint = await source('../supabase/functions/chant-admin/index.ts');
  const policySource = await source('../supabase/functions/_shared/adminPolicy.ts');
  const upload = await source('../supabase/functions/r2-upload/index.ts');

  assert.match(endpoint, /requireAdmin\(request, body\.action !== 'list'\)/);
  assert.match(policySource, /write && !\['editor', 'super_admin'\]\.includes\(admin\.role\)/);
  assert.match(upload, /key\.startsWith\('chants\/'\).*Chant media objects are retained/s);
});

test('published Chant artwork references must be published default media', async () => {
  const endpoint = await source('../supabase/functions/chant-admin/index.ts');

  assert.match(endpoint, /chant\.status === 'published'[\s\S]*row\.media_type === 'artwork'[\s\S]*row\.is_default[\s\S]*row\.status === 'published'[\s\S]*row\.storage_key === coverKey[\s\S]*row\.public_url === coverUrl/);
});

test('archiving a Chant is allowed with published children because RLS hides them through the parent', async () => {
  const endpoint = await source('../supabase/functions/chant-admin/index.ts');

  assert.doesNotMatch(endpoint, /Change or remove published translations and media before unpublishing/);
  assert.match(endpoint, /chant\.status === 'archived'[\s\S]*existing\.data\?\.published_at/);
});
