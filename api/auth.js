import {rateLimit} from '../lib/rate-limit.js';
import {body,checkOrigin,cookie,handleError,HttpError,json,token,upstream} from '../lib/core.js';
export default async function handler(req,res){
 try{checkOrigin(req);
  if(req.method==='GET'){
   const jwt=token(req);
   await rateLimit(req,'session',jwt);
   const u=await upstream('/auth/v1/user',{jwt});
   return json(res,200,{email:u.email});
  }
  if(req.method!=='POST')throw new HttpError(405,'Method not allowed.');
  const b=await body(req);
  if(!b || typeof b!=='object' || Array.isArray(b))throw new HttpError(400,'Expected an authentication request object.');
  if(b.action==='logout'){
   // Always clear this browser's cookie, even if remote revocation is unavailable.
   try{
    const jwt=token(req);
    await rateLimit(req,'logout',jwt);
    await upstream('/auth/v1/logout',{method:'POST',jwt});
   }catch{}
   res.setHeader('Set-Cookie',cookie('',0));
   return json(res,200,{ok:true});
  }
  if(!['signup','login'].includes(b.action)||typeof b.email!=='string'||b.email.length>254||!b.email.includes('@')||typeof b.password!=='string'||b.password.length<8||b.password.length>128)throw new HttpError(400,'Use a valid email and a password of 8–128 characters.');
  await rateLimit(req,b.action,b.email.trim().toLowerCase());
  const path=b.action==='signup'?'/auth/v1/signup':'/auth/v1/token?grant_type=password';
  const data=await upstream(path,{method:'POST',body:{email:b.email.trim(),password:b.password}});
  if(!data?.access_token)return json(res,200,{confirmationRequired:true});
  res.setHeader('Set-Cookie',cookie(data.access_token,Math.min(data.expires_in||3600,3600)));return json(res,200,{email:data.user?.email||b.email});
 }catch(e){return handleError(res,e);}
}
