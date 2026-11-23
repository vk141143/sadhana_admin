import test from 'node:test';
import assert from 'node:assert/strict';
import {mediaSignature,validateMedia,validateDiscourse} from '../src/services/pravachanaluModel';
test('media validation rejects mismatched extensions, oversized files and disguised data',()=>{
  assert.equal(validateMedia('talk.mp3','audio/mpeg',400,'audio',1000),'mp3');
  assert.throws(()=>validateMedia('talk.exe','audio/mpeg',400,'audio',1000));
  assert.throws(()=>validateMedia('talk.mp3','audio/wav',400,'audio',1000));
  assert.throws(()=>validateMedia('talk.mp3','audio/mpeg',1001,'audio',1000));
  assert.throws(()=>validateMedia('talk.mp3','audio/mpeg',0,'audio',1000));
  assert.equal(mediaSignature(new TextEncoder().encode('<script>bad</script>'),'mp3'),false);
  assert.equal(mediaSignature(new TextEncoder().encode('ID3audio'),'mp3'),true);
  assert.equal(mediaSignature(new TextEncoder().encode('RIFFxxxxWAVE'),'wav'),true);
  assert.equal(mediaSignature(new TextEncoder().encode('RIFFxxxxWEBP'),'wav'),false);
});
test('discourse validation rejects invalid references, numbers, status and tags',()=>{
  const item={title:'Talk',category_id:crypto.randomUUID(),speaker_id:crypto.randomUUID(),language:'Telugu',duration_seconds:60,episode_number:null,tags:[],is_featured:false,display_order:0,status:'draft'};
  assert.equal(validateDiscourse(item).published_at,null);
  for(const patch of [{title:''},{category_id:'bad'},{duration_seconds:-1},{duration_seconds:1.5},{status:'hidden'},{tags:['x'.repeat(81)]},{is_featured:'true'},{published_at:'bad'}]) assert.throws(()=>validateDiscourse({...item,...patch}));
  assert.ok(validateDiscourse({...item,status:'published'}).published_at);
  assert.equal(Object.hasOwn(validateDiscourse({...item,audio_storage_key:'arbitrary'}),'audio_storage_key'),false);
});
