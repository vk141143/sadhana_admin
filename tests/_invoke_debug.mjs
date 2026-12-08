import { createClient } from '@supabase/supabase-js';

let capturedBody;
let capturedHeaders;

// Monkey-patch global fetch
globalThis.fetch = async (url, opts) => {
  capturedBody = opts.body;
  capturedHeaders = opts.headers;
  return new Response(JSON.stringify({}), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
};

const sb = createClient('https://example.supabase.co', 'anon-key');
await sb.functions.invoke('sadhana-media', {
  body: {
    action: 'sign',
    media_type: 'image',
    content_type: 'image/webp',
    size: 12345,
    library: 'albums',
    record_id: '54dc88a1-41f7-4f25-b5d9-0bfdbca0a201',
    asset: 'cover',
  },
});

console.log('Body type:', typeof capturedBody);
console.log('Body value:', capturedBody);
console.log('Parsed keys:', Object.keys(JSON.parse(capturedBody)));
console.log('Headers:', capturedHeaders);
