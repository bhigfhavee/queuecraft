import assert from 'node:assert/strict';
import {test, beforeEach, afterEach} from 'node:test';
import auth from '../api/auth.js';
import workspace from '../api/workspace.js';

const originalFetch=globalThis.fetch;
const originalURL=process.env.SUPABASE_URL;
const originalKey=process.env.SUPABASE_PUBLISHABLE_KEY;
const id='9efb2ec5-cd3c-45ac-847b-b41d266aa701';
let calls;
beforeEach(()=>{
 process.env.SUPABASE_URL='https://example.invalid';
 process.env.SUPABASE_PUBLISHABLE_KEY='mock-key';
 calls=[];
 globalThis.fetch=async(url,options)=>{
   calls.push({url,options});
   return {ok:true,json:async()=>[{id,title:'Demo ticket'}]};
 };
});
afterEach(()=>{
 globalThis.fetch=originalFetch;
 if(originalURL===undefined)delete process.env.SUPABASE_URL;else process.env.SUPABASE_URL=originalURL;
 if(originalKey===undefined)delete process.env.SUPABASE_PUBLISHABLE_KEY;else process.env.SUPABASE_PUBLISHABLE_KEY=originalKey;
});
async function invoke(handler, method, body, {url='/api/workspace',session=true,origin='https://demo.example'}={}){
 const headers={host:'demo.example',origin,...(session?{cookie:'qc_session=test-jwt'}:{})};
 const req={method,url,headers,body};
 const response={headers:{},setHeader(name,value){this.headers[name]=value;},end(data){this.body=JSON.parse(data);}};
 await handler(req,response);
 return response;
}
const ticket={title:'Demo ticket',description:'Sample',priority:'High',status:'Open'};
test('anonymous private reads are rejected without upstream access',async()=>{
 assert.equal((await invoke(workspace,'GET',undefined,{session:false})).statusCode,401);
 assert.equal(calls.length,0);
});
test('valid ticket creation only forwards whitelisted fields using user token',async()=>{
 const r=await invoke(workspace,'POST',{...ticket,owner_id:'fake-owner'});
 assert.equal(r.statusCode,201);
 assert.deepEqual(JSON.parse(calls[0].options.body),ticket);
 assert.equal(calls[0].options.headers.Authorization,'Bearer test-jwt');
});
test('foreign-origin write is denied without upstream access',async()=>{
 assert.equal((await invoke(workspace,'POST',ticket,{origin:'https://foreign.example'})).statusCode,403);
 assert.equal(calls.length,0);
});
test('invalid update IDs cannot reach upstream query',async()=>{
 assert.equal((await invoke(workspace,'PATCH',ticket,{url:'/api/workspace?id=invalid'})).statusCode,400);
 assert.equal(calls.length,0);
});
test('missing update row returns 404 rather than false success',async()=>{
 globalThis.fetch=async()=>({ok:true,json:async()=>[]});
 assert.equal((await invoke(workspace,'PATCH',ticket,{url:'/api/workspace?id='+id})).statusCode,404);
});
test('unsupported workspace method is rejected before reaching database',async()=>{
 assert.equal((await invoke(workspace,'PUT',ticket)).statusCode,405);
 assert.equal(calls.length,0);
});
test('malformed auth payload returns 400',async()=>{
 assert.equal((await invoke(auth,'POST',null)).statusCode,400);
 assert.equal(calls.length,0);
});
test('login sets HttpOnly session cookie without returning token',async()=>{
 globalThis.fetch=async()=>({ok:true,json:async()=>({access_token:'mock-session',expires_in:3600,user:{email:'demo@example.invalid'}})});
 const r=await invoke(auth,'POST',{action:'login',email:'demo@example.invalid',password:'mock-password'},{url:'/api/auth',session:false});
 assert.equal(r.statusCode,200);
 assert.equal(r.body.email,'demo@example.invalid');
 assert.equal(r.body.access_token,undefined);
 assert.match(r.headers['Set-Cookie'],/HttpOnly/);
});
