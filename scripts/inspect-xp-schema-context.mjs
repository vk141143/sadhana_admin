// Read-only context inspection. Never executes attached SQL or connects to a database.
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
if(!process.argv[2])throw Error('Provide the context-only schema file path');
const bytes=await readFile(process.argv[2]),sql=bytes.toString('utf8');
const tables=[...sql.matchAll(/CREATE TABLE public\.(\w+)/g)].map(m=>m[1]);
const dependencies=['users','admin_users','sadhana_practices','scriptures','chapters','slokas','chant_identities','chant_sessions','user_meditation_sessions','sadhana_progress','sadhana_practice_log','customer_sadhana_practice_sessions'];
const result={contextOnly:true,executed:false,sha256:createHash('sha256').update(bytes).digest('hex'),tables,
 dependencies:dependencies.map(table=>({table,present:tables.includes(table)})),
 missingEvidence:['migration ledger','RLS policies','function definitions','table/column/function ACLs','trusted source provenance','configured XP amounts/caps','authenticated browser sessions'],
 identityNotes:['public.users.id is not auth.users.id','Legacy Sadhana user_id references auth.users','chant_sessions.user_id references chant_identities','Use exact verified Firebase UID; no customer email matching']};
await writeFile('tests/sadhanaXpSchemaContext.json',JSON.stringify(result,null,2));
console.log(JSON.stringify({tables:tables.length,missingDependencies:result.dependencies.filter(d=>!d.present),sha256:result.sha256},null,2));
