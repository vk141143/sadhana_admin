import test from 'node:test';
import assert from 'node:assert/strict';
import {streamLedgerCsv} from '../src/services/sadhanaXpExport';
test('CSV streams every snapshot page once with one header and neutralizes formulas',async()=>{
 const chunks:string[]=[];let requests=0;
 const count=await streamLedgerCsv(async after=>{requests++;return after===null?{rows:[{id:'a',source_id:'  =DANGEROUS()'}],next:'a'}:after==='a'?{rows:[{id:'b'}],next:'b'}:{rows:[],next:null};},async s=>{chunks.push(s);},2);
 assert.equal(count,2);assert.equal(requests,3);assert.equal(chunks.join('').split('"customer_id"').length,2);assert.ok(chunks.join('').includes("'  =DANGEROUS()"));
});
test('CSV rejects incomplete snapshots and nonadvancing cursors instead of success',async()=>{
 await assert.rejects(streamLedgerCsv(async()=>({rows:[],next:null}),async()=>{},1),/Incomplete export/);
 await assert.rejects(streamLedgerCsv(async()=>({rows:[{id:'a'}],next:null}),async()=>{},1),/cursor/);
});
