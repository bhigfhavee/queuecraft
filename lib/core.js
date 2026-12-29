export const priorities = ['Low','Normal','High','Urgent'];
export const statuses = ['Open','In progress','Resolved'];
export class HttpError extends Error {constructor(status,message,retryAfter){super(message);this.status=status;this.retryAfter=retryAfter;}}
export function validateTicket(b){
 if(!b || typeof b!=='object' || Array.isArray(b)) throw new HttpError(400,'Expected a ticket object.');
 const title=typeof b.title==='string'?b.title.trim():'';
 const description=typeof b.description==='string'?b.description.trim():'';
 if(title.length<3||title.length>100) throw new HttpError(400,'Title must contain 3–100 characters.');
 if(description.length>1500) throw new HttpError(400,'Description must be at most 1,500 characters.');
 if(!priorities.includes(b.priority)||!statuses.includes(b.status)) throw new HttpError(400,'Invalid priority or status.');
 return {title,description,priority:b.priority,status:b.status};
}
export function validId(id){return typeof id==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id);}
export function json(res,status,data){res.setHeader('Cache-Control','no-store');res.setHeader('Content-Type','application/json');res.statusCode=status;res.end(JSON.stringify(data));}
export async function body(req){
 if(req.body!==undefined){const raw=typeof req.body==='string'?req.body:JSON.stringify(req.body);if(Buffer.byteLength(raw)>16000) throw new HttpError(413,'Request exceeds limit.');try{return JSON.parse(raw)}catch{throw new HttpError(400,'Invalid JSON.');}}
 let data='';for await(const c of req){data+=c;if(Buffer.byteLength(data)>16000) throw new HttpError(413,'Request exceeds limit.');}try{return JSON.parse(data)}catch{throw new HttpError(400,'Invalid JSON.');}
}
export function checkOrigin(req){if(['GET','HEAD'].includes(req.method)) return;const origin=req.headers.origin;const host=req.headers.host;if(!origin||!host)throw new HttpError(403,'Origin required.');let u;try{u=new URL(origin)}catch{throw new HttpError(403,'Invalid origin.');}if(u.host!==host||!['https:','http:'].includes(u.protocol))throw new HttpError(403,'Cross-origin write denied.');}
export function token(req){const match=(req.headers.cookie||'').match(/(?:^|;\s*)qc_session=([^;]+)/);if(!match)throw new HttpError(401,'Please sign in first.');return match[1];}
export function cookie(value,seconds){return 'qc_session='+value+'; Path=/; HttpOnly; SameSite=Lax; Max-Age='+seconds+(process.env.VERCEL?'; Secure':'');}
export async function upstream(path,{method='GET',jwt,body:payload,headers={}}={}){
 const url=process.env.SUPABASE_URL;const key=process.env.SUPABASE_PUBLISHABLE_KEY;
 if(!url||!key)throw new HttpError(503,'Cloud database is not configured.');
 const response=await fetch(url+path,{method,headers:{apikey:key,Accept:'application/json','Content-Type':'application/json',...(jwt?{Authorization:'Bearer '+jwt}:{}),...headers},...(payload!==undefined?{body:JSON.stringify(payload)}:{}),signal:AbortSignal.timeout(10000)});
 let result=null;try{result=await response.json()}catch{}
 if(!response.ok){if(response.status===401||response.status===403)throw new HttpError(401,'Session invalid or access denied.');if(response.status===429)throw new HttpError(429,'Too many requests. Try again later.');if(response.status>=500)throw new HttpError(502,'Database service unavailable.');throw new HttpError(400,'Request rejected. Check your input or account details.');}
 return result;
}
export function handleError(res,error){
 if(error instanceof HttpError){
  if(error.retryAfter)res.setHeader('Retry-After',String(error.retryAfter));
  return json(res,error.status,{error:error.message});
 }
 return json(res,502,{error:'Service temporarily unavailable.'});
}
