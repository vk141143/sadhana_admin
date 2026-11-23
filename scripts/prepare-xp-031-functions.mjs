// Development helper: append reviewed replacements without editing 025–029.
import { readFileSync, appendFileSync } from 'node:fs';
const source = readFileSync('supabase/migrations/026_sadhana_xp_operations.sql','utf8');
const target = 'supabase/migrations/031_sadhana_xp_acceptance.sql';
if (readFileSync(target,'utf8').includes('-- REPLACEMENTS GENERATED')) throw Error('Already prepared');
function fn(name) {
  const start = source.indexOf('create function '+name+'(');
  if(start<0) throw Error(name);
  return source.slice(start,source.indexOf('end $$;',start)+7).replace('create function','create or replace function');
}
let progress=fn('sadhana_xp.progress').replace('and (l->>\'averagePercent\')::numeric<=avg_percent;', "and (l->>'averagePercent')::numeric<=avg_percent and sadhana_xp.meets_activity_requirements(p_customer,l,p_today);");
let award=fn('public.award_sadhana_xp').replace("effective_at<=now() order by effective_at", "effective_at<=(select recorded_at from sadhana_xp.completions where evidence_id=e.id) and published_at<=(select recorded_at from sadhana_xp.completions where evidence_id=e.id) order by effective_at");
const old="and (item->>'averagePercent')::numeric<=(projection->>'averageCompletionPercent')::numeric then";
const extended="and (item->>'averagePercent')::numeric<=(projection->>'averageCompletionPercent')::numeric and sadhana_xp.meets_activity_requirements(c,item,today) then";
award=award.replace(old,extended);
const refresh=fn('sadhana_xp.refresh_progress').replace(old,extended);
const base=readFileSync('supabase/migrations/029_sadhana_xp_admin.sql','utf8');
const begin=base.indexOf('create function public.preview_sadhana_xp_eligibility(');
let preview=base.slice(begin,base.indexOf('end $$;',begin)+7).replace('create function','create or replace function');
preview=preview.replace('perform sadhana_xp.validate_config(p_document);','perform sadhana_xp.validate_config(p_document); perform sadhana_xp.validate_extended_rules(p_document);');
preview=preview.replace("(a->>'averagePercent')::numeric<=(projection->>'averageCompletionPercent')::numeric,", "(a->>'averagePercent')::numeric<=(projection->>'averageCompletionPercent')::numeric and sadhana_xp.meets_activity_requirements(p_customer,a,(now() at time zone tz)::date),");
appendFileSync(target,'\n-- REPLACEMENTS GENERATED from preserved 026/029; review as ordinary migration SQL.\n'+[progress,award,refresh,preview].join('\n')+`
revoke all on all functions in schema sadhana_xp from public,anon,authenticated,service_role;
revoke execute on function public.award_sadhana_xp(text,uuid,uuid) from public,anon,authenticated,service_role;
commit;
`);
