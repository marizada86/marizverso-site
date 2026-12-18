import {pathToFileURL} from 'node:url';
import {join} from 'node:path';
import {ORIGIN,EXPECTED_HOST} from './runtime-config.mjs';
export {ORIGIN,EXPECTED_HOST};
export async function site(){return import(/* webpackIgnore: true */ pathToFileURL(join(process.cwd(),'site.mjs')).href)}
export async function bridge(req){
 if(req.headers.get('host')!==EXPECTED_HOST)return new Response(null,{status:400});
 const u=new URL(req.url),body=req.method==='POST'?await req.arrayBuffer():null;
 // O envio de relatório (multipart) precisa de folga sobre os 64 KiB do arquivo; o limite do arquivo é conferido na recepção.
 if(body&&body.byteLength>(u.pathname==='/api/kr/submit'?98304:65536))return new Response(null,{status:413});
 const normalized=new Request(ORIGIN+u.pathname+u.search,{method:req.method,headers:req.headers,...(body?{body}:{})});
 return (await site()).handle(normalized);
}
