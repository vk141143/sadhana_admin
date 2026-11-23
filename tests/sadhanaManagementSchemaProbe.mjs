// Read-only metadata probe: never fetches customer rows or uses privileged credentials.
import { readFileSync } from 'node:fs';
const client = readFileSync(new URL('../src/services/supabaseClient.ts', import.meta.url), 'utf8');
const url = /supabaseUrl = '([^']+)'/.exec(client)?.[1];
const key = /supabaseAnonKey = '([^']+)'/.exec(client)?.[1];
if (!url || !key) throw new Error('Public client configuration not found.');
const tables = {
  sadhana_progress: 'id,firebase_uid,current_xp,level_number,level_name,current_streak,longest_streak,last_completed_date,today_date,today_meditation_done,today_japa_done,today_mantra_done,today_gratitude_done,completion_percentage,updated_at',
  user_meditation_sessions: 'id,firebase_uid,status,started_at,completed_at,xp_awarded,sadhana_synced',
  sadhana_practice_log: 'id,firebase_uid,practice_type,xp_awarded,logged_at,meditation_session_id',
  customer_sadhana_practice_sessions: 'id,firebase_uid,category,status,started_at,completed_at',
  chant_sessions: 'id,user_id,status,started_at,completed_at',
  chant_identities: 'id,firebase_uid',
  users: 'firebase_uid,full_name,email',
};
for (const [table, columns] of Object.entries(tables)) {
  const response = await fetch(`${url}/rest/v1/${table}?select=${columns}&limit=0`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15000),
  });
  const data = await response.json();
  console.log(JSON.stringify({ table, status: response.status, ...(response.ok ? { columnsAccepted: true } : { code: data.code, message: data.message }) }));
}
