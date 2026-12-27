import http from 'node:http';
import {readFile} from 'node:fs/promises';
import auth from './api/auth.js';
import workspace from './api/workspace.js';
const root=new URL('./public/',import.meta.url);
const assets={'/':['index.html','text/html'],'/app.js':['app.js','text/javascript'],'/style.css':['style.css','text/css']};
http.createServer(async(req,res)=>{
 const path=new URL(req.url,'http://localhost').pathname;
 if(path==='/api/auth')return auth(req,res);
 if(path==='/api/workspace')return workspace(req,res);
 const entry=assets[path];if(!entry){res.statusCode=404;return res.end('Not found');}
 res.setHeader('Content-Type',entry[1]);res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");res.end(await readFile(new URL(entry[0],root)));
}).listen(process.env.PORT||3000,'127.0.0.1',()=>console.log('Queuecraft local server ready'));
