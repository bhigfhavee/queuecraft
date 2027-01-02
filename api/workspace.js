import {rateLimit} from '../lib/rate-limit.js';
import {body,checkOrigin,handleError,HttpError,json,token,upstream,validId,validateTicket} from '../lib/core.js';
const base='/rest/v1/queue_tickets';
export default async function handler(req,res){
 try{checkOrigin(req);if(!['GET','POST','PATCH','DELETE'].includes(req.method))throw new HttpError(405,'Method not allowed.');const jwt=token(req);
 await rateLimit(req,req.method==='GET'?'read':'write',jwt);
 const id=new URL(req.url,'http://localhost').searchParams.get('id');
 if(req.method==='GET'){const rows=await upstream(base+'?select=id,title,description,priority,status,created_at,updated_at&order=updated_at.desc&limit=200',{jwt});return json(res,200,{tickets:rows});}
 if(req.method==='POST'){const data=validateTicket(await body(req));const rows=await upstream(base,{method:'POST',jwt,body:data,headers:{Prefer:'return=representation'}});return json(res,201,{ticket:rows[0]});}
 if(!validId(id))throw new HttpError(400,'A valid ticket ID is required.');
 if(req.method==='PATCH'){const data=validateTicket(await body(req));data.updated_at=new Date().toISOString();const rows=await upstream(base+'?id=eq.'+id,{method:'PATCH',jwt,body:data,headers:{Prefer:'return=representation'}});if(!rows?.length)throw new HttpError(404,'Ticket not found.');return json(res,200,{ticket:rows[0]});}
 if(req.method==='DELETE'){const rows=await upstream(base+'?id=eq.'+id,{method:'DELETE',jwt,headers:{Prefer:'return=representation'}});if(!rows?.length)throw new HttpError(404,'Ticket not found.');return json(res,200,{ok:true});}
 throw new HttpError(405,'Method not allowed.');
 }catch(e){return handleError(res,e);}
}
