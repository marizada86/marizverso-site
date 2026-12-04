// Coletor A do painel de métricas: a Central consulta o jogo quando um admin pede. Somente leitura no jogo.
// Sem MZ_METRICS_FILE (JSON {"token": "..."}) a página abre, mostra o que já foi guardado e não consulta nada.
import { readFileSync } from 'node:fs';
import { DEPLOYED, DOTA86_ORIGIN } from '../runtime-config.mjs';
import { MAX_ENVELOPE_BYTES, validateEnvelope } from './metrics-envelope.mjs';

export const METRICS_ENV='dev';          // o único ambiente do Dota86 que existe hoje
const DAY_MS=86400_000,COOLDOWN_MS=60_000,KEEP_DAYS=400;
export const brtDay=(ms)=>new Date(ms-3*3600_000).toISOString().slice(0,10);

export function metricsConfigFromEnv(){
 const file=process.env.MZ_METRICS_FILE;
 if(!file)return null;
 if(!DEPLOYED||!DOTA86_ORIGIN)throw Error('MZ_METRICS_FILE requires a deployed profile with the Dota86 origin');
 const token=JSON.parse(readFileSync(file,'utf8')).token;
 if(typeof token!=='string'||token.length<32)throw Error('Invalid metrics token file');
 return {base:DOTA86_ORIGIN,token};
}

async function boundedJson(response){
 const reader=response.body?.getReader();if(!reader)throw Error('empty');
 const chunks=[];let total=0;
 try{for(;;){const {value,done}=await reader.read();if(done)break;total+=value.byteLength;if(total>MAX_ENVELOPE_BYTES)throw Error('too_large');chunks.push(value);}}
 finally{await reader.cancel().catch(()=>{});}
 try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw Error('invalid_json');}
}

export function createMetricsLab(lab,{config=metricsConfigFromEnv(),fetchImpl=fetch,now=()=>Date.now(),timeoutMs=10_000}={}){
 const db=lab.db;
 let busy=false,last=0;
 function save(e){
  db.prepare(`INSERT INTO metrics_snapshots(game_id,env,day,data_epoch,partial,generated_at,received_at,payload) VALUES(?,?,?,?,?,?,?,?)
   ON CONFLICT(game_id,env,day) DO UPDATE SET data_epoch=excluded.data_epoch,partial=excluded.partial,generated_at=excluded.generated_at,received_at=excluded.received_at,payload=excluded.payload`)
   .run(e.game_id,e.env,e.period.day,e.data_epoch??null,e.partial?1:0,Date.parse(e.generated_at),now(),JSON.stringify(e));
 }
 async function pullDay(day){
  const url=new URL('/api/internal/metrics/v1',config.base);url.searchParams.set('day',day);url.searchParams.set('env',METRICS_ENV);
  try{
   const response=await fetchImpl(url,{redirect:'manual',headers:{authorization:'Bearer '+config.token,accept:'application/json'},signal:AbortSignal.timeout(timeoutMs)});
   if(response.status>=300&&response.status<400)return 'redirect';
   if(response.status===401||response.status===403)return 'unauthorized';
   if(response.status===503)return 'disabled';
   if(response.status!==200)return 'http_'+response.status;
   const e=validateEnvelope(await boundedJson(response));
   if(e.env!==METRICS_ENV)return 'env_mismatch';
   if(e.period.day!==day)return 'day_mismatch';
   save(e);return null;
  }catch(error){
   if(error?.name==='TimeoutError'||error?.name==='AbortError')return 'timeout';
   return /^[a-z_]{3,40}$/.test(error?.message??'')?error.message:'network';
  }
 }
 // Do dia mais antigo que falta (mínimo 7, máximo 30 dias atrás) até hoje. Falha nunca apaga o que já está guardado.
 async function refresh(){
  if(!config)return {ok:false,code:'not_configured'};
  if(busy||now()-last<COOLDOWN_MS)return {ok:false,code:'wait'};
  busy=true;last=now();
  try{
   const today=brtDay(now()),newest=db.prepare("SELECT max(day) d FROM metrics_snapshots WHERE game_id='dota86' AND env=? AND partial=0").get(METRICS_ENV).d;
   const back=newest?Math.min(30,Math.max(7,Math.round((Date.parse(today)-Date.parse(newest))/DAY_MS))):30;
   let saved=0,code=null;
   for(let i=back;i>=0;i--){
    const day=brtDay(now()-i*DAY_MS),started=now(),problem=await pullDay(day);
    db.prepare('INSERT INTO metrics_collector_runs(game_id,env,day,started_at,ok,code) VALUES(?,?,?,?,?,?)').run('dota86',METRICS_ENV,day,started,problem?0:1,problem);
    if(problem){code=problem;if(['unauthorized','disabled','network','timeout','redirect'].includes(problem))break;}else saved++;
   }
   const cutoff=brtDay(now()-KEEP_DAYS*DAY_MS);
   db.prepare('DELETE FROM metrics_snapshots WHERE day<?').run(cutoff);db.prepare('DELETE FROM metrics_collector_runs WHERE day<?').run(cutoff);
   return code?{ok:false,code,saved}:{ok:true,saved};
  }finally{busy=false;}
 }
 const list=(days=30)=>db.prepare("SELECT payload FROM metrics_snapshots WHERE game_id='dota86' AND env=? AND day>=? ORDER BY day")
  .all(METRICS_ENV,brtDay(now()-days*DAY_MS)).map(r=>JSON.parse(r.payload));
 // Counts only: no name or Discord id leaves the table. Linked means the role was confirmed.
 const discord=()=>db.prepare("SELECT count(l.user_id) AS linked,count(*) AS total FROM site_users u LEFT JOIN discord_links l ON l.user_id=u.id AND l.role_granted_at IS NOT NULL WHERE u.status='active' AND u.email_verified_at IS NOT NULL").get();
 return {configured:!!config,refresh,list,now,discord};
}
