import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const packageManifest=JSON.parse(await readFile('supabase/proposals/sadhana_xp_admin_package.json','utf8'));
const shared=JSON.parse(await readFile('tests/sadhanaXpSharedManifest.json','utf8'));
const results=[];
for(const [manifest,entries] of [['admin-package',packageManifest.files],['shared-admin-files',Object.entries(shared).map(([path,v])=>({path,...v}))]]) {
  for(const entry of entries) {
    const actual=createHash('sha256').update(await readFile(entry.path)).digest('hex');
    results.push({manifest,path:entry.path,expected:entry.sha256,actual,match:actual===entry.sha256});
  }
}
await writeFile('tests/sadhanaXpFinalChecksums.json',JSON.stringify({date:'2026-11-16',customerRepositoryInspected:false,results},null,2));
console.log(JSON.stringify({checked:results.length,matched:results.filter(x=>x.match).length,mismatches:results.filter(x=>!x.match)},null,2));
process.exitCode=results.some(x=>!x.match)?1:0;
