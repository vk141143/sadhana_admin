// Fixed loopback endpoint: this runner never accepts production URLs.
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
const require=createRequire(import.meta.url);
const {Client}=require('pg');
export async function openNativeDatabase(){
 const options={host:'127.0.0.1',port:55439,user:'xp_test_owner',database:'postgres',connectionTimeoutMillis:5000};
 const control=new Client(options);await control.connect();
 const name='xp_disposable_'+randomUUID().replaceAll('-','');
 await control.query('create database '+name);
 const db=new Client({...options,database:name});await db.connect();
 console.info('Native PostgreSQL fixture', {database:name,version:(await db.query('select version() version')).rows[0].version});

 return {
  query:(sql,params)=>db.query(sql,params?.map(v=>Array.isArray(v)?JSON.stringify(v):v)),exec:sql=>db.query(sql),
  async race(calls,blocker){
   const clients=await Promise.all(calls.map(async()=>{const c=new Client({...options,database:name});await c.connect();return c;}));
   const pids=await Promise.all(clients.map(async c=>(await c.query('select pg_backend_pid() pid')).rows[0].pid));
   if(new Set(pids).size!==calls.length)throw Error('Independent connections required');
   await db.query('begin');await db.query(blocker);
   const pending=Promise.allSettled(clients.map(async(c,i)=>{
    try {await c.query('begin');await c.query("set local statement_timeout='10s'");
     if(!calls[i].owner) await c.query('set local role '+(calls[i].admin?'authenticated':'service_role'));
     if(calls[i].admin)await c.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:calls[i].admin})]);
     const result=await c.query(calls[i].sql,calls[i].params?.map(v=>Array.isArray(v)?JSON.stringify(v):v));await c.query('commit');return result;
    }catch(e){await c.query('rollback');throw e;}
   }));
   try{
    const deadline=Date.now()+5000;let waiting=0;
    while(Date.now()<deadline){
     waiting=Number((await db.query("select count(*) from pg_stat_activity where pid=any($1::int[]) and wait_event_type='Lock'",[pids])).rows[0].count);
     if(waiting===calls.length)break;
     await new Promise(r=>setTimeout(r,20));
    }
    if(waiting!==calls.length)throw Error('Could not observe overlapping lock waits');
    console.info('Observed independent concurrent connections', {pids,lockWaiters:waiting});
    await db.query('commit');return await pending;
   }finally{await db.query('rollback');await pending;for(const c of clients)await c.end();}
  },
  async close(){await db.end();if(!/^xp_disposable_[a-f0-9]{32}$/.test(name))throw Error('Unsafe cleanup');await control.query('drop database '+name);await control.end();}
 };
}
