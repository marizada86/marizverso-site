// Recepção de Relatórios de Conhecimento da Atena (SPEC-034 do repositório atena-driven-development).
// Desligada por padrão (MZ_KR_INTAKE=1). Só aceita um relatório em Markdown, validado pelo CONTEÚDO (a extensão e o
// tipo declarados não bastam). O arquivo recebido é dado inerte: fica fora da área pública, com nome gerado aqui, e nunca
// é renderizado nem executado. Nenhuma instrução dentro dele é seguida. Não guardamos IP nem cabeçalhos do envio.
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {existsSync,mkdirSync,readdirSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const report=require('./vendor/atena-report.cjs');
const RELEASES=JSON.parse(readFileSync(new URL('./kr-releases.json',import.meta.url),'utf8')).releases;

export const KR_MAX_BYTES=report.MAX_BYTES;
export const KR_RETENTION_DAYS=90;
export const KR_CONSENT_VERSIONS=['1-draft'];
export const KR_POW_BITS=16;
const CHALLENGE_TTL_MS=5*60*1000,DAY=86400_000,HOUR=3600_000,MAX_STORED=2000,MAX_CHALLENGES=5000;
const LIMITS={submit:[30,HOUR],challenge:[300,HOUR],withdraw:[60,HOUR]};
const ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const sha=b=>createHash('sha256').update(b).digest('hex');
export const leadingZeroBits=hex=>{let n=0;for(const ch of hex){const v=parseInt(ch,16);if(v===0){n+=4;continue}n+=Math.clz32(v)-28;break}return n};
// Resolve o desafio: usado pelo teste e pela página (a CLI da Atena tem a própria cópia).
export function solvePow(challenge,bits=KR_POW_BITS){for(let n=0;;n++)if(leadingZeroBits(sha(challenge+':'+n))>=bits)return n}

export function createKrIntake({dir,now=()=>Date.now(),releases=RELEASES,enabled=true,limits={}}={}){
 if(!enabled)return {enabled:false};
 mkdirSync(dir,{recursive:true});
 const metaFile=id=>join(dir,id+'.json'),mdFile=id=>join(dir,id+'.md');
 const readMeta=id=>{try{return JSON.parse(readFileSync(metaFile(id),'utf8'))}catch{return null}};
 const writeMeta=(id,meta)=>{const tmp=metaFile(id)+'.'+randomBytes(4).toString('hex')+'.tmp';writeFileSync(tmp,JSON.stringify(meta));renameSync(tmp,metaFile(id))};
 const ids=()=>readdirSync(dir).filter(f=>f.endsWith('.json')).map(f=>f.slice(0,-5)).filter(id=>ID.test(id));
 // Sobra só o mínimo depois de uma decisão: id, estado e data. Nem o conteúdo nem o hash.
 const tombstone=(id,status)=>{rmSync(mdFile(id),{force:true});writeMeta(id,{id,status,at:now()})};
 const hits=new Map();
 function limited(kind){
  const [max,window]=limits[kind]??LIMITS[kind],t=now(),cur=hits.get(kind);
  if(!cur||cur.reset<=t){hits.set(kind,{count:1,reset:t+window});return false}
  return ++cur.count>max;
 }
 const challenges=new Map();
 function challenge(){
  if(limited('challenge'))return {ok:false,code:'rate_limited'};
  const t=now();
  if(challenges.size>=MAX_CHALLENGES){for(const [k,v] of challenges)if(v<=t)challenges.delete(k);if(challenges.size>=MAX_CHALLENGES)return {ok:false,code:'rate_limited'}}
  const id=randomBytes(16).toString('base64url');challenges.set(id,t+CHALLENGE_TTL_MS);
  return {ok:true,challenge:id,bits:KR_POW_BITS,expires_in:CHALLENGE_TTL_MS/1000};
 }
 function consumePow(header){
  const m=/^([A-Za-z0-9_-]{16,32}):(\d{1,12})$/.exec(String(header??''));
  if(!m)return false;
  const exp=challenges.get(m[1]);challenges.delete(m[1]);
  if(!exp||exp<=now())return false;
  return leadingZeroBits(sha(m[1]+':'+m[2]))>=KR_POW_BITS;
 }
 function purge(){
  const cutoff=now()-KR_RETENTION_DAYS*DAY;
  for(const id of ids()){const m=readMeta(id);if(m?.received_at&&m.received_at<cutoff)tombstone(id,'expired')}
 }
 // Valida pelo conteúdo. Devolve o motivo sem eco do arquivo.
 function validate(bytes){
  if(!(bytes instanceof Uint8Array)||bytes.byteLength===0)return {ok:false,code:'empty'};
  if(bytes.byteLength>KR_MAX_BYTES)return {ok:false,code:'too_large'};
  let text;try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes)}catch{return {ok:false,code:'not_text'}}
  if(text.includes('\u0000'))return {ok:false,code:'not_text'};
  if(text.charCodeAt(0)===0xFEFF)return {ok:false,code:'not_markdown_report'};
  const r=report.checkText(text);
  if(!r.fields)return {ok:false,code:'not_markdown_report'};
  const d=r.fields;
  if(d.kind!=='knowledge-report'||d.schema!=='2'||d.profile!=='public')return {ok:false,code:'not_public_report'};
  if(!r.ok)return {ok:false,code:'invalid_report',findings:r.findings.map(f=>String(f).slice(0,80))};
  if(r.lessons<1)return {ok:false,code:'no_lessons'};
  if(d.privacy!=='reviewed')return {ok:false,code:'not_reviewed'};
  if(!KR_CONSENT_VERSIONS.includes(d.consent))return {ok:false,code:'no_consent'};
  if(d.add_version!==d.installation_version)return {ok:false,code:'unknown_installation'};
  if(!releases.some(v=>v.version===d.installation_version&&v.payloadHash===d.installation_payload_hash))return {ok:false,code:'unknown_installation'};
  return {ok:true,text,fields:d,lessons:r.lessons};
 }
 function submit({bytes,pow}){
  if(limited('submit'))return {ok:false,code:'rate_limited',status:429};
  if(!consumePow(pow))return {ok:false,code:'pow',status:403};
  purge();
  const v=validate(bytes);
  if(!v.ok)return {...v,status:v.code==='too_large'?413:422};
  const id=v.fields.submission_id,hash=sha(bytes);
  if(existsSync(metaFile(id)))return {ok:false,code:'duplicate',status:409};
  let stored=0;for(const x of ids()){const m=readMeta(x);if(m?.hash){stored++;if(m.hash===hash)return {ok:false,code:'duplicate',status:409}}}
  if(stored>=MAX_STORED)return {ok:false,code:'storage_full',status:503};
  writeFileSync(mdFile(id),bytes,{flag:'wx'});
  writeMeta(id,{id,status:'pending',received_at:now(),hash,bytes:bytes.byteLength,lessons:v.lessons,installation_version:v.fields.installation_version,consent:v.fields.consent,license:v.fields.license});
  return {ok:true,submission_id:id,retention_days:KR_RETENTION_DAYS,status:201};
 }
 // O submission_id (UUID aleatório) é a prova de quem enviou. Resposta igual exista o id ou não.
 function withdraw(id){
  if(limited('withdraw'))return {ok:false,code:'rate_limited',status:429};
  if(typeof id!=='string'||!ID.test(id))return {ok:false,code:'invalid',status:400};
  const m=readMeta(id);
  if(m&&m.status!=='withdrawn'&&m.status!=='ingested')tombstone(id,'withdrawn');
  return {ok:true,status:200};
 }
 // ---- administração (a rota confere o papel admin antes) ----
 function list(){purge();return ids().map(readMeta).filter(Boolean).sort((a,b)=>(b.received_at??b.at??0)-(a.received_at??a.at??0))}
 function read(id){
  if(!ID.test(id))return null;const m=readMeta(id);
  if(!m?.hash||!existsSync(mdFile(id)))return null;
  const bytes=readFileSync(mdFile(id));
  return sha(bytes)===m.hash?{meta:m,bytes}:null;
 }
 // reject: apaga o conteúdo. accept: marca como aprovado para ingestão (conteúdo fica até ingested ou 90 dias).
 // ingested: o dono já juntou ao knowledge; apaga o conteúdo.
 function decide(id,mode){
  if(!ID.test(id))return {ok:false,code:'invalid'};
  const m=readMeta(id);if(!m)return {ok:false,code:'not_found'};
  if(mode==='accept'){if(m.status!=='pending'||!m.hash)return {ok:false,code:'state'};writeMeta(id,{...m,status:'accepted',decided_at:now()});return {ok:true}}
  if(mode==='reject'||mode==='ingested'){if(!m.hash)return {ok:false,code:'state'};if(mode==='ingested'&&m.status!=='accepted')return {ok:false,code:'state'};tombstone(id,mode==='reject'?'rejected':'ingested');return {ok:true}}
  return {ok:false,code:'invalid'};
 }
 return {enabled:true,challenge,submit,withdraw,list,read,decide,purge,validate};
}

// ---- API HTTP (sem cookie, sem sessão) ----
const reply=(body,status=200,extra={})=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json','cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer',...extra}});
export const KR_API_PATHS=['/api/kr/challenge','/api/kr/submit','/api/kr/withdraw'];
export async function krApi(intake,req,url){
 if(!intake.enabled)return reply({ok:false},404);
 if(url.search)return reply({ok:false,code:'not_found'},404);
 try{
  if(url.pathname==='/api/kr/challenge'){
   if(req.method!=='GET')return reply({ok:false,code:'method'},405);
   const r=intake.challenge();return r.ok?reply(r):reply(r,429);
  }
  if(req.method!=='POST')return reply({ok:false,code:'method'},405);
  const type=(req.headers.get('content-type')??'').split(';')[0].trim().toLowerCase();
  if(url.pathname==='/api/kr/withdraw'){
   if(type!=='application/json')return reply({ok:false,code:'content_type'},415);
   const raw=new Uint8Array(await req.arrayBuffer());
   if(raw.byteLength>1024)return reply({ok:false,code:'too_large'},413);
   let body;try{body=JSON.parse(Buffer.from(raw).toString('utf8'))}catch{return reply({ok:false,code:'invalid'},400)}
   if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==1)return reply({ok:false,code:'invalid'},400);
   const r=intake.withdraw(body.submission_id);return reply(r.ok?{ok:true}:{ok:false,code:r.code},r.status);
  }
  if(url.pathname!=='/api/kr/submit')return reply({ok:false,code:'not_found'},404);
  let bytes;
  if(type==='text/markdown'){
   const raw=new Uint8Array(await req.arrayBuffer());
   if(raw.byteLength>KR_MAX_BYTES)return reply({ok:false,code:'too_large'},413);
   bytes=raw;
  }else if(type==='multipart/form-data'){
   let form;try{form=await req.formData()}catch{return reply({ok:false,code:'invalid'},400)}
   const keys=[...form.keys()];
   if(keys.some(k=>!['file','website'].includes(k))||keys.filter(k=>k==='file').length!==1)return reply({ok:false,code:'invalid'},400);
   if(form.get('website'))return reply({ok:false,code:'invalid'},400);
   const file=form.get('file');
   if(!file||typeof file==='string'||!/\.md$/i.test(file.name??''))return reply({ok:false,code:'not_markdown'},415);
   if(file.size>KR_MAX_BYTES)return reply({ok:false,code:'too_large'},413);
   bytes=new Uint8Array(await file.arrayBuffer());
  }else return reply({ok:false,code:'content_type'},415);
  const r=intake.submit({bytes,pow:req.headers.get('x-kr-pow')});
  if(!r.ok)return reply({ok:false,code:r.code,...(r.findings?{findings:r.findings}:{})},r.status);
  return reply({ok:true,submission_id:r.submission_id,retention_days:r.retention_days},201);
 }catch{return reply({ok:false,code:'unavailable'},503)}
}
