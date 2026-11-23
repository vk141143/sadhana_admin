import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir} from 'node:fs/promises';
import {build} from 'esbuild';
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
const require=createRequire(new URL('../../../sanatana/package.json',import.meta.url));
const {JSDOM}=require('jsdom');
test('admin loads catalogue, filters server-side, opens edit route and previews audio',async()=>{
 const dom=new JSDOM('<div id="root"></div>',{url:'https://admin.example/#pravachanalu/discourses'});
 globalThis.window=dom.window;globalThis.document=dom.window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 dom.window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
 dom.window.HTMLDialogElement.prototype.close=function(){this.open=false;};
 const calls=[];
 const id=crypto.randomUUID(),category=crypto.randomUUID(),speaker=crypto.randomUUID();
 const item={id,title:'Dharma discourse',category_id:category,speaker_id:speaker,category:{name:'Dharma'},speaker:{name:'Teacher'},language:'Telugu',audio_url:'https://media.example/audio.mp3',audio_storage_key:'pravachanalu/a/b/audio.mp3',audio_filename:'audio.mp3',duration_seconds:60,episode_number:null,tags:[],status:'draft',is_featured:false,display_order:0,created_at:new Date().toISOString(),updated_at:new Date().toISOString()};
 globalThis.__pravachanaluApi=async(body)=>{calls.push(body);if(body.action==='options')return {categories:[{id:category,name:'Dharma',is_active:true}],speakers:[{id:speaker,name:'Teacher',is_active:true}],languages:['Telugu'],maxAudioBytes:33554432};if(body.action==='get')return {item};return {items:[item],count:1,stats:{total:1,drafts:1,published:0,bytes:1000,duration:60}};};
 await mkdir('.local-xp-test',{recursive:true});
 await build({entryPoints:['src/views/PravachanaluView.tsx'],outfile:'.local-xp-test/pravachanalu-ui.mjs',bundle:true,platform:'node',format:'esm',external:['react','lucide-react'],plugins:[{name:'mock-api',setup(b){b.onResolve({filter:/pravachanaluService$/},()=>({path:'mock',namespace:'mock'}));b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:'export const pravachanaluRequest=(body)=>globalThis.__pravachanaluApi(body);export const uploadPravachanaMedia=()=>{throw new Error("No live uploads in UI test")};',loader:'js'}));}}]});
 const {PravachanaluView}=await import('../.local-xp-test/pravachanalu-ui.mjs');
 const root=createRoot(document.getElementById('root'));const settle=async()=>act(async()=>{await new Promise(r=>setTimeout(r,350));});
 const click=async(label)=>act(async()=>{const button=[...document.querySelectorAll('button')].find(b=>b.textContent===label);assert.ok(button,label);button.click();});
 try{
 await act(async()=>root.render(React.createElement(PravachanaluView)));await settle();
 assert.match(document.body.textContent,/Dharma discourse/);assert.match(document.body.textContent,/Total Pravachanalu/);
 await click('+ Add Pravachanam');await settle();assert.match(document.body.textContent,/Add Pravachanam/);assert.ok(document.querySelector('input[aria-label="Upload audio"]'));
 await click('Cancel');await settle();
 await act(async()=>{const select=document.querySelector('select[aria-label="Category"]');select.value=category;select.dispatchEvent(new dom.window.Event('change',{bubbles:true}));});await settle();
 assert.equal(calls.filter(c=>c.action==='list').at(-1).category_id,category);
 await click('Preview');assert.equal(document.querySelector('dialog audio').getAttribute('src'),item.audio_url);
 await act(async()=>document.querySelector('button[aria-label="Close dialog"]').click());
 await click('Edit');await settle();
 assert.ok(window.location.hash.endsWith(`/edit/${id}`));assert.match(document.body.textContent,/Edit Pravachanam/);
 assert.equal([...document.querySelectorAll('input')].find(i=>i.value==='Dharma discourse')?.value,'Dharma discourse');
 await click('Save changes');await settle();assert.ok(calls.some(c=>c.action==='save'&&c.id===id));
 await click('Delete');assert.match(document.querySelector('dialog').textContent,/Delete this item/);
 await click('Confirm delete');await settle();assert.ok(calls.some(c=>c.action==='delete'&&c.id===id));
 await click('Categories');await settle();assert.ok(calls.some(c=>c.action==='list'&&c.entity==='categories'));
 }finally{await act(async()=>root.unmount());dom.window.close();delete globalThis.__pravachanaluApi;}
});
test('sidebar authorizes Pravachanalu, preserves its position and supports collapsed/mobile selection',async()=>{
 const dom=new JSDOM('<div id="root"></div>',{url:'https://admin.example/'});
 globalThis.window=dom.window;globalThis.document=dom.window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 let allowed=true;let authCallback;let selected;let closed=0;const permissions=[];
 globalThis.__sidebarSupabase={rpc:async(name,args)=>{permissions.push([name,args]);return {data:allowed,error:null};},auth:{onAuthStateChange:callback=>{authCallback=callback;return {data:{subscription:{unsubscribe(){}}}};}}};
 await mkdir('.local-xp-test',{recursive:true});
 await build({entryPoints:['src/components/Sidebar.tsx'],outfile:'.local-xp-test/pravachanalu-sidebar.mjs',bundle:true,platform:'node',format:'esm',external:['react','lucide-react'],plugins:[{name:'mock-permission',setup(b){b.onResolve({filter:/supabaseClient$/},()=>({path:'mock',namespace:'mock'}));b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:'export const supabase=globalThis.__sidebarSupabase;',loader:'js'}));}}]});
 const {Sidebar}=await import('../.local-xp-test/pravachanalu-sidebar.mjs');const root=createRoot(document.getElementById('root'));
 const render=async(tab='dashboard',mobile=false)=>act(async()=>root.render(React.createElement(Sidebar,{currentTab:tab,isOpenMobile:mobile,onSelectTab:t=>{selected=t;},onCloseMobile:()=>{closed++;}})));
 const item=()=>[...document.querySelectorAll('nav button')].find(b=>b.textContent==='Pravachanalu');
 try{
 await render();assert.ok(item());assert.equal(item().hidden,false);assert.ok(item().querySelector('svg'));
 assert.deepEqual(permissions[0],['pravachanalu_admin',{p_write:true}]);
 const labels=[...document.querySelectorAll('nav button')].map(b=>b.textContent);assert.equal(labels[labels.indexOf('Pravachanalu')-1],'menu_bookScriptures');
 await act(async()=>[...document.querySelectorAll('nav button')].find(b=>b.textContent.includes('Engagement')).click());
 assert.equal(item().hidden,false);assert.notEqual(item().style.display,'none');
 await act(async()=>item().click());assert.equal(selected,'pravachanalu');assert.equal(closed,1);
 await render('pravachanalu',true);assert.equal(item().getAttribute('aria-current'),'page');assert.match(item().className,/border-l-4/);assert.match(document.querySelector('aside').className,/(?:^|\s)translate-x-0(?:\s|$)/);
 await render('dashboard',false);assert.match(document.querySelector('aside').className,/-translate-x-full/);
 allowed=false;await act(async()=>{window.dispatchEvent(new dom.window.Event('focus'));});assert.equal(item(),undefined);
 allowed=true;await act(async()=>{window.dispatchEvent(new dom.window.Event('focus'));});assert.ok(item());
 allowed=false;await act(async()=>{authCallback('SIGNED_OUT');await new Promise(r=>setTimeout(r,10));});assert.equal(item(),undefined);
 }finally{await act(async()=>root.unmount());dom.window.close();delete globalThis.__sidebarSupabase;}
});
test('actual customer queries enforce publication, active parents, search and pagination',async()=>{
 const calls=[];const query=new Proxy({}, {get(_target,key){if(key==='then')return resolve=>resolve({data:[],error:null,count:0});return (...args)=>{calls.push([key,...args]);return query;};}});
 globalThis.__pravachanaluSupabase={from:(table)=>{calls.push(['from',table]);return query;}};
 await mkdir('.local-xp-test',{recursive:true});
 await build({entryPoints:['../../sanatana/src/services/pravachanaluService.ts'],outfile:'.local-xp-test/pravachanalu-customer.mjs',bundle:true,platform:'node',format:'esm',plugins:[{name:'mock-supabase',setup(b){b.onResolve({filter:/lib\/supabase$/},()=>({path:'mock',namespace:'mock'}));b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:'export const supabase=globalThis.__pravachanaluSupabase;',loader:'js'}));}}]});
 try {
 const {getPravachanalu,getPravachanaOptions}=await import('../.local-xp-test/pravachanalu-customer.mjs');
 await getPravachanalu({category:'category-id',speaker:'speaker-id',search:'Wisdom',page:2});
 for(const expected of [['eq','status','published'],['is','deleted_at',null],['eq','category.is_active',true],['eq','speaker.is_active',true],['eq','category_id','category-id'],['eq','speaker_id','speaker-id'],['ilike','title','%Wisdom%'],['range',24,35]])assert.ok(calls.some(call=>JSON.stringify(call)===JSON.stringify(expected)),JSON.stringify(expected));
 assert.ok(calls.some(call=>call[0]==='lte'&&call[1]==='published_at'));
 calls.length=0;await getPravachanaOptions();assert.equal(calls.filter(call=>call[0]==='eq'&&call[1]==='is_active'&&call[2]===true).length,2);
 } finally {delete globalThis.__pravachanaluSupabase;}
});
