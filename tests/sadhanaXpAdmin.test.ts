import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { emptyXpDraft, emptyXpAchievement, sameXpDocument, ledgerCsv } from '../src/services/sadhanaXpAdmin';
import { SadhanaXpAdminView } from '../src/views/SadhanaXpAdminView';
import { SadhanaXpConfigurationEditor } from '../src/views/SadhanaXpConfigurationEditor';
import { SadhanaXpReconciliationSummary } from '../src/views/SadhanaXpReconciliationSummary';
import { xpAdmin } from '../src/services/sadhanaXpAdmin';
import { AdminSessionBoundary } from '../src/components/AdminSessionBoundary';
import { Sidebar } from '../src/components/Sidebar';
import { supabase } from '../src/services/supabaseClient';

test('unapproved XP and consistency values are null; five sources remain inactive', () => {
  const draft = emptyXpDraft();
  assert.equal(draft.minimumXp, null);
  const rules = draft.rules as Record<string, Record<string, unknown>>;
  assert.equal(Object.keys(rules).length, 5);
  assert.ok(Object.values(rules).every(r => r.active === false && r.amount === null));
  assert.equal(rules.mantra.minimumRatio, 0.8);
  const levels = draft.levels as Record<string, unknown>[];
  assert.equal(levels.length, 10);
  assert.ok(levels.every(l => l.consistencyDays === null && l.averagePercent === null));
  assert.ok(levels.every(l => Array.isArray(l.activityRequirements) && l.activityRequirements.length === 0));
  assert.ok(levels.every(l => Array.isArray(l.streakRequirements) && l.streakRequirements.length === 0));
  const achievements = draft.achievements as Record<string, unknown>[];
  assert.ok(achievements.every(a => Array.isArray(a.activityRequirements) && Array.isArray(a.streakRequirements)));
  assert.deepEqual(draft.weights, { meditation: 35, japa: 35, mantra: 20, gratitude: 10 });
});

test('reconciliation summary renders only safe counts and labels, never arbitrary fields or unknown reason text', () => {
  const html=renderToStaticMarkup(React.createElement(SadhanaXpReconciliationSummary,{value:{
    status:'ready_for_approval',proposedOpeningBalance:25,evidenceCount:2,includedCount:1,excludedCount:1,
    reviewedAt:'2026-11-16T00:00:00Z',expiresAt:'2026-11-16T01:00:00Z',reviewId:'PRIVATE_TOKEN',
    evidence:[{provenance_reference:'PRIVATE_PROVENANCE',source_id:'PRIVATE_SOURCE'}],
    exclusionReasons:[{reason:'PRIVATE_UNKNOWN_REASON',count:1}],private_report:{content:'PRIVATE_CONTENT'},
  }}));
  assert.ok(html.includes('Ready for approval'));assert.ok(html.includes('25'));
  assert.ok(html.includes('Verification required'));assert.ok(!html.includes('PRIVATE_'));
});

test('reconciliation service never surfaces raw database error message, detail or hint',async()=>{
  const original=supabase.rpc;
  try {
    supabase.rpc=(async()=>({data:null,error:{code:'22023',message:'PRIVATE_PROVENANCE',details:'PRIVATE_CONTENT',hint:'PRIVATE_SOURCE'}})) as never;
    for(const operation of [()=>xpAdmin.review('customer'),()=>xpAdmin.approve('customer',{},25,1,'reviewed approval')]) {
      await assert.rejects(operation,e=>e instanceof Error && !e.message.includes('PRIVATE_') && e.message.includes('Refresh the review'));
    }
  } finally {supabase.rpc=original;}
});

test('ledger export neutralizes spreadsheet formulas and escapes quotes/newlines', () => {
  const csv = ledgerCsv([{ id: '=HYPERLINK("bad")', customer_id: 'a\nb', xp_amount: -5 }]);
  assert.ok(csv.includes('"\'=HYPERLINK(""bad"")"'));
  assert.ok(csv.includes('"a\nb"'));
  assert.ok(csv.includes('"\'-5"'));
});

test('Admin screens render guarded loading states without fabricated records or enabled mutations', () => {
  for (const section of ['overview','customers','streaks','configuration','levels','achievements','xp'] as const) {
    const html = renderToStaticMarkup(React.createElement(SadhanaXpAdminView, { section }));
    assert.ok(html.includes('Awards remain disabled'));
    assert.ok(!html.includes('Publish draft'));
    assert.ok(!html.includes('Approve reconciliation'));
    assert.ok(!html.includes('Sample Customer'));
  }
});

test('configuration form preserves ten levels, five categories and blank decision inputs', () => {
  const html = renderToStaticMarkup(React.createElement(SadhanaXpConfigurationEditor, {
    value: JSON.stringify(emptyXpDraft()), onChange: () => {}, disabled: true,
  }));
  assert.ok(html.includes('Temple Entrance'));
  assert.ok(html.includes('Eternal Seeker'));
  assert.ok(html.includes('Scripture is excluded'));
  assert.ok(html.includes('fieldset disabled'));
  assert.ok(html.includes('Unconfigured'));
  assert.ok(html.includes('Verified streak requirements'));
  assert.ok(html.includes('Verified activity requirements'));
  assert.ok(html.includes('Effective start (ISO 8601 with timezone)'));
  assert.ok(html.includes('No additional requirements explicitly selected'));
});

test('achievement form exposes classification and verified conditions without inventing values',()=>{
 const draft=emptyXpDraft();draft.achievements=[{code:'',name:'',category:null,active:false,activityRequirements:[],streakRequirements:[]}];
 const html=renderToStaticMarkup(React.createElement(SadhanaXpConfigurationEditor,{value:JSON.stringify(draft),onChange:()=>{},disabled:false}));
 assert.ok(html.includes('Achievement category (classification)'));assert.ok(html.includes('Add streak'));
 assert.deepEqual((draft.achievements as Record<string,unknown>[])[0].activityRequirements,[]);
});

test('configuration review service sends only the selected immutable version identifier',async()=>{
 const original=supabase.rpc;const calls:unknown[]=[];
 try{supabase.rpc=(async(name:string,args:unknown)=>{calls.push({name,args});return {data:'review-id',error:null};}) as never;
 assert.equal(await xpAdmin.reviewConfiguration('version-id'),'review-id');
 assert.deepEqual(calls,[{name:'review_sadhana_xp_configuration',args:{p_version:'version-id'}}]);
 }finally{supabase.rpc=original;}
});


test('achievement defaults are independent empty arrays and document matching respects JSONB semantics', () => {
 const first=emptyXpAchievement(),second=emptyXpAchievement();
 assert.deepEqual(first.activityRequirements,[]);assert.deepEqual(first.streakRequirements,[]);
 (first.activityRequirements as unknown[]).push({category:'japa',count:2,windowDays:3});
 assert.deepEqual(second.activityRequirements,[]);
 assert.equal(sameXpDocument({a:1,b:{x:2,y:3}},{b:{y:3,x:2},a:1}),true);
 assert.equal(sameXpDocument({a:[1,2]},{a:[2,1]}),false);
 assert.equal(sameXpDocument({a:[]},{a:null}),false);
 assert.equal(sameXpDocument({a:1},{a:2}),false);
});


test('XP navigation uses the existing sidebar and session boundary fails closed before verification', () => {
 const sidebar=renderToStaticMarkup(React.createElement(Sidebar,{currentTab:'sadhana-management-xp',onSelectTab:()=>{}}));
 assert.match(sidebar,/aria-current="page"/);assert.match(sidebar,/>Sadhana XP</);
 const guarded=renderToStaticMarkup(React.createElement(AdminSessionBoundary,{onExpired:()=>{},children:React.createElement(SadhanaXpAdminView)}));
 assert.match(guarded,/Verifying administrator access/);
 assert.doesNotMatch(guarded,/Sadhana XP Administration|Configuration form|Publish/);
});

test('audit service uses the authorized summary RPC with bounded server pagination',async()=>{
 const original=supabase.rpc;const calls:unknown[]=[];
 try{supabase.rpc=(async(name:string,args:unknown)=>{calls.push({name,args});return {data:{rows:[],total:0},error:null};}) as never;
 assert.deepEqual(await xpAdmin.audit(2),{rows:[],total:0});
 assert.deepEqual(calls,[{name:'admin_read_sadhana_xp_audit',args:{p_page:2}}]);
 }finally{supabase.rpc=original;}
});
