import assert from 'node:assert/strict';
import {test} from 'node:test';
import {execFile, execFileSync} from 'node:child_process';
import {promisify} from 'node:util';
import {createServer} from 'node:http';
import {randomUUID, randomBytes} from 'node:crypto';
import auth from '../api/auth.js';
import workspace from '../api/workspace.js';

test('isolated Supabase Auth, PostgreSQL REST and Redis exercise real authenticated CRUD', {skip: process.env.TEST_LOCAL_STACK !== '1', timeout: 90000}, async () => {
 const snapshot = process.env, originalFetch = globalThis.fetch;
 // Read only a freshly started local Supabase CLI stack; do not accept remote
 // connection variables and never print its keys or synthetic credentials.
 const lines = execFileSync('supabase',['status','-o','env'],{encoding:'utf8',timeout:10000}).split('\n');
 const values = Object.fromEntries(lines.map(l => /^([A-Z_]+)="([^"]*)"$/.exec(l.trim())).filter(Boolean).map(m=>[m[1],m[2]]));
 const endpoint = new URL(values.API_URL);
 assert.equal(endpoint.protocol,'http:');
 assert.ok(['127.0.0.1','localhost'].includes(endpoint.hostname));
 assert.equal(endpoint.port,'54321');
 assert.ok(values.ANON_KEY && values.SERVICE_ROLE_KEY);
 const origin=endpoint.origin, users=[], keys=new Set(), run=promisify(execFile);
 const redis=async(...args)=>(await run('redis-cli',['-h','127.0.0.1','-p','6379','--raw',...args.map(String)],{timeout:4000})).stdout.trim();
 process.env={...snapshot, SUPABASE_URL:origin, SUPABASE_PUBLISHABLE_KEY:values.ANON_KEY, UPSTASH_REDIS_REST_URL:'https://redis.invalid',UPSTASH_REDIS_REST_TOKEN:'local-only',RATE_LIMIT_SECRET:randomBytes(32).toString('hex')};
 delete process.env.VERCEL;
 globalThis.fetch=async (url,options)=>{
   if (url==='https://redis.invalid') {
     const command=JSON.parse(options.body);
     for(const k of command.slice(3,5))keys.add(k);
     const result=await redis(...command);
     return /^\d+$/.test(result)?Response.json({result:Number(result)}):Response.json({error:'local redis failed'});
   }
   assert.equal(new URL(url).origin,origin,'unexpected non-local upstream');
   return originalFetch(url,options);
 };
 const server=createServer((req,res)=>req.url.startsWith('/api/auth')?auth(req,res):workspace(req,res));
 async function admin(method,path,body) {
   const r=await originalFetch(origin+'/auth/v1/admin/users'+path,{method,headers:{apikey:values.SERVICE_ROLE_KEY,Authorization:'Bearer '+values.SERVICE_ROLE_KEY,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
   assert.ok(r.ok,'isolated admin operation failed: '+r.status);
   return r.json();
 }
 try {
   await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
   const base='http://127.0.0.1:'+server.address().port;
   async function call(path,method='GET',body,cookie) {
     const r=await originalFetch(base+path,{method,headers:{Origin:base,'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},...(body?{body:JSON.stringify(body)}:{})});
     return {status:r.status,body:await r.json(),cookie:r.headers.get('set-cookie')};
   }
   async function login(){
     const email=randomUUID()+'@example.test', password=randomBytes(24).toString('hex');
     const user=await admin('POST','',{email,password,email_confirm:true}); users.push(user.id);
     const r=await call('/api/auth','POST',{action:'login',email,password});
     assert.equal(r.status,200);
     assert.ok(r.cookie?.startsWith('qc_session='));
     assert.match(r.cookie,/HttpOnly/);
     assert.equal(r.body.access_token,undefined);
     return r.cookie.split(';')[0];
   }
   const a=await login(),b=await login();
   const ticket={title:'Synthetic isolated ticket',description:'No real data',priority:'Normal',status:'Open'};
   assert.equal((await call('/api/auth','GET',null,a)).status,200);
   const created=await call('/api/workspace','POST',ticket,a);
   assert.equal(created.status,201);
   const path='/api/workspace?id='+created.body.ticket.id;
   assert.equal((await call('/api/workspace','GET',null,a)).body.tickets.length,1);
   assert.deepEqual((await call('/api/workspace','GET',null,b)).body.tickets,[]);
   assert.equal((await call(path,'PATCH',ticket,b)).status,404);
   assert.equal((await call(path,'DELETE',null,b)).status,404);
   assert.equal((await call(path,'PATCH',{...ticket,status:'Resolved'},a)).body.ticket.status,'Resolved');
   assert.equal((await call(path,'DELETE',null,a)).status,200);
   assert.deepEqual((await call('/api/workspace','GET',null,a)).body.tickets,[]);
   assert.equal((await call('/api/auth','POST',{action:'logout'},a)).status,200);
 } finally {
   server.closeAllConnections(); await new Promise(resolve=>server.close(resolve));
   try { for(const id of users) await admin('DELETE','/'+id); if(keys.size)await redis('DEL',...keys); }
   finally {globalThis.fetch=originalFetch; process.env=snapshot;}
 }
});
