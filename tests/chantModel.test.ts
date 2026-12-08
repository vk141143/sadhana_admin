import test from 'node:test';
import assert from 'node:assert/strict';
import {
  emptyCategory,
  emptyChant,
  emptyTranslation,
  applyCurrentChantArtwork,
  validateChant,
  validateChantCategory,
  validateChantTranslation,
  validateChantUpload,
} from '../src/services/chantModel';

const chantId = '20d8d71b-0b41-4f5c-b04d-7061a68b7b91';

test('draft Chant content can be saved before publication requirements are complete', () => {
  const chant = { ...emptyChant(chantId), title: 'Test Chant', slug: 'test-chant' };
  assert.doesNotThrow(() => validateChant(chant));
});

test('published Chant content requires a category, original text, source, and rights status', () => {
  const chant = { ...emptyChant(chantId), title: 'Test Chant', slug: 'test-chant', status: 'published' as const };
  assert.throws(() => validateChant(chant), /Publishing requires a category/);
  assert.doesNotThrow(() => validateChant({
    ...chant,
    category_id: '14ea6640-86cb-4bce-b02b-f111406b2118',
    original_text: 'ॐ',
    source_title: 'Source',
    copyright_status: 'Traditional',
  }));
});

test('category slugs are stable lowercase URL-safe identifiers', () => {
  const category = { ...emptyCategory(), name: 'Vishnu', slug: 'vishnu' };
  assert.doesNotThrow(() => validateChantCategory(category));
  assert.throws(() => validateChantCategory({ ...category, slug: 'Vishnu Chants' }), /stable lowercase slug/);
});

test('published translations require a meaning', () => {
  const translation = { ...emptyTranslation(chantId, 'en'), status: 'published' as const };
  assert.throws(() => validateChantTranslation(translation), /requires its meaning/);
  assert.doesNotThrow(() => validateChantTranslation({ ...translation, meaning: 'A devotional meaning.' }));
});

test('selected artwork drives the Chant cover without removing prior artwork references', () => {
  const chant = { ...emptyChant(chantId), title: 'Test Chant', slug: 'test-chant' };
  const existing = {
    id: 'existing-artwork',
    chant_id: chantId,
    media_type: 'artwork' as const,
    language_code: null,
    title: 'Old cover',
    storage_provider: 'cloudflare_r2',
    storage_key: `chants/${chantId}/artwork/old.png`,
    public_url: 'https://r2.example/old.png',
    duration_seconds: null,
    mime_type: 'image/png',
    file_size_bytes: 10,
    is_default: false,
    status: 'published' as const,
    display_order: 0,
  };
  const selected = {
    ...existing,
    id: 'selected-artwork',
    title: 'New cover',
    storage_key: `chants/${chantId}/artwork/new.png`,
    public_url: 'https://r2.example/new.png',
    is_default: true,
    display_order: 1,
  };
  const references = [existing, selected];

  const updated = applyCurrentChantArtwork(chant, references);

  assert.equal(updated.cover_image_url, selected.public_url);
  assert.equal(updated.cover_image_r2_key, selected.storage_key);
  assert.equal(references.length, 2);
  assert.equal(references[0], existing);
});

test('Chant R2 uploads require a matching media path, MIME type, extension, and schema size limit', () => {
  const key = `chants/${chantId}/audio/46af03cf-6a1e-4e8c-a139-90f2a31b22a8.mp3`;
  assert.doesNotThrow(() => validateChantUpload(key, 'audio/mpeg', 1024));
  assert.throws(() => validateChantUpload(key, 'image/jpeg', 1024), /Audio must be/);
  assert.throws(() => validateChantUpload(key.replace('.mp3', '.jpg'), 'audio/mpeg', 1024), /extension does not match/);
  assert.throws(() => validateChantUpload(key, 'audio/mpeg', 26_214_401), /25 MB/);
  assert.throws(() => validateChantUpload(key.replace('/audio/', '/../audio/'), 'audio/mpeg', 1024), /storage path/);
});
