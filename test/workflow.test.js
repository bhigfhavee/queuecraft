import assert from 'node:assert/strict';
import test from 'node:test';
import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import auth from '../api/auth.js';
import workspace from '../api/workspace.js';
import {mockServices} from '../test-support/http.js';

test('real HTTP handlers complete authenticated CRUD and isolate two synthetic accounts with mocked services', async () => {
 const clientFetch=globalThis.fetch;
 const services=mockServices();
 const active=new Map(), tickets=new Map();
 services.supabase=async (url, options)=>{
  const u=new URL(url), method=options.method, token=options.headers.Authorization?.slice(7);
  if(u.pathname==='/auth/v1/token'){
   const {email}=JSON.parse(options.body);
   const session=randomUUID();active.set(session,email);
   return Response.json({access_token:session,expires_in:3600,user:{email}});
  }
  const owner=active.get(token);
  if(!owner)return Response.json({}, {status:401});
  if(u.pathname==='/auth/v1/user')return Response.json({email:owner});
  if(u.pathname==='/auth/v1/logout'){active.delete(token);return new Response(null,{status:204})}
  assert.equal(u.pathname,'/rest/v1/queue_tickets');
  const id=u.searchParams.get('id')?.slice(3);
  if(method==='GET')return Response.json([...tickets.values()].filter(t=>t.owner===owner));
  if(method==='POST'){
   const newTicket={...JSON.parse(options.body),id:randomUUID(),owner};tickets.set(newTicket.id,newTicket);
   return Response.json([newTicket]);
  }
  const ticket=tickets.get(id);
  if(!ticket||ticket.owner!==owner)return Response.json([]);
  if(method==='PATCH'){const updated={...ticket,...JSON.parse(options.body)};tickets.set(id,updated);return Response.json([updated])}
  if(method==='DELETE'){tickets.delete(id);return Response.json([ticket])}
  throw new Error('Unexpected mock request');
 };
 const server=createServer((req,res)=>req.url.startsWith('/api/auth')?auth(req,res):workspace(req,res));
 try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  const call=async(path,method='GET',data,cookie)=>{
   const response=await clientFetch(origin+path,{method,headers:{Origin:origin,'Content-Type':'application/json','x-vercel-forwarded-for':'192.0.2.1',...(cookie?{Cookie:cookie}:{})},...(data?{body:JSON.stringify(data)}:{})});
   return {status:response.status,body:await response.json(),cookie:response.headers.get('set-cookie')};
  };
  const login=async email=>{
   const r=await call('/api/auth','POST',{action:'login',email,password:'synthetic-password'});
   assert.equal(r.status,200);assert.match(r.cookie,/HttpOnly/);assert.match(r.cookie,/Secure/);assert.equal(r.body.access_token,undefined);
   return r.cookie.split(';')[0];
  };
  const a=await login('alpha@example.invalid'), b=await login('beta@example.invalid');
  assert.equal((await call('/api/auth','GET',undefined,a)).body.email,'alpha@example.invalid');
  const data={title:'Synthetic ticket',description:'No real data',priority:'Normal',status:'Open'};
  const created=await call('/api/workspace','POST',data,a);assert.equal(created.status,201);
  const id=created.body.ticket.id, path='/api/workspace?id='+id;
  assert.equal((await call('/api/workspace','GET',undefined,a)).body.tickets.length,1);
  assert.deepEqual((await call('/api/workspace','GET',undefined,b)).body.tickets,[]);
  assert.equal((await call(path,'PATCH',{...data,title:'Forbidden edit'},b)).status,404);
  assert.equal((await call(path,'DELETE',undefined,b)).status,404);
  assert.equal((await call(path,'PATCH',{...data,status:'Resolved'},a)).body.ticket.status,'Resolved');
  assert.equal((await call(path,'DELETE',undefined,a)).status,200);
  assert.deepEqual((await call('/api/workspace','GET',undefined,a)).body.tickets,[]);
  const logout=await call('/api/auth','POST',{action:'logout'},a);assert.equal(logout.status,200);assert.match(logout.cookie,/Max-Age=0/);
  assert.equal((await call('/api/auth','GET',undefined,a)).status,401);
  assert.equal((await call('/api/workspace','GET',undefined,a)).status,401);
 } finally {server.closeAllConnections(); await new Promise(resolve=>server.close(resolve));services.restore()}
});

test('expired private session clears stale UI, preserves guest data and never retries a cloud mutation locally',async()=>{
 const source=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
 const nodes={}, store=new Map(), calls=[];
 const guest={id:randomUUID(),title:'Local guest',description:'',priority:'Normal',status:'Open',updated_at:new Date().toISOString()};
 const privateRow={...guest,id:randomUUID(),title:'Private synthetic ticket'};
 store.set('queuecraft-demo-v1',JSON.stringify([guest]));
 function element(){return {value:'',children:[],elements:{title:{},description:{},priority:{},status:{}},append(...items){this.children.push(...items)},replaceChildren(){this.children=[]},reset(){},close(){this.open=false},showModal(){this.open=true}}}
 await runInNewContext(source,{crypto,confirm:()=>true,document:{getElementById:id=>nodes[id]??=element(),querySelectorAll:()=>[],createElement:element},localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)},FormData:class{constructor(data){return Object.entries(data)}},fetch:async(path,options)=>{
  calls.push([path,options.method]);
  if(path==='/api/auth')return Response.json({email:'test@example.invalid'});
  if(options.method==='GET')return Response.json({tickets:[privateRow]});
  return Response.json({error:'Session invalid'},{status:401});
 }});
 assert.equal(nodes.identity.textContent,'test@example.invalid');
 nodes.list.children[0].onclick();
 await nodes.ticketForm.onsubmit({target:{title:'Changed private',description:'',priority:'Normal',status:'Open'},submitter:{},preventDefault(){}});
 assert.equal(nodes.identity.textContent,'Guest workspace');
 assert.equal(nodes.authDialog.open,true);
 assert.match(nodes.authError.textContent,/expired/i);
 assert.equal(JSON.parse(store.get('queuecraft-demo-v1'))[0].title,'Local guest');
 assert.equal(nodes.list.children[0].children[0].children[0].textContent,'Local guest');
 assert.equal(calls.filter(x=>x[1]==='PATCH').length,1);
});
