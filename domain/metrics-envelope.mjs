// Contrato metrics/v1 (porte de lib/metrics/envelope.ts do site antigo). Só agregados entram no banco da Central.
export const MAX_ENVELOPE_BYTES=64*1024;
const MAX_LEAVES=256,SMALL_CELL=5;
// Mapas de totais do dia: isentos da supressão 1–4 (contract.md §2.3).
const TOTAL_MAPS=new Set(['funnel','matches','chests_opened','wallet','vip_active']);
const FORBIDDEN=/^(e-?mail|nick(name)?|user(name)?|token|secret|password|ip|player_?id|account_?id|user_?id|name)$/i;
const isObj=v=>typeof v==='object'&&v!==null&&!Array.isArray(v);
const fail=code=>{throw Object.assign(Error(code),{code})};
function cleanMap(map,suppress){
 const out={},hidden=[];
 for(const [k,v] of Object.entries(map)){
  if(k==='_suppressed'){if(!Array.isArray(v)||!v.every(x=>typeof x==='string'&&x.length<=64))fail('invalid_metric');hidden.push(...v);continue;}
  if(FORBIDDEN.test(k)||k.length>64)fail('pii_key');
  if(v===null){out[k]=null;continue;}
  if(typeof v!=='number'||!Number.isFinite(v))fail('invalid_metric');
  if(suppress&&Number.isInteger(v)&&v>=1&&v<SMALL_CELL){out[k]=null;hidden.push(k);}else out[k]=v;
 }
 if(hidden.length)out._suppressed=[...new Set(hidden)].sort();
 return out;
}
export function validateEnvelope(input){
 if(!isObj(input))fail('invalid');
 if(Buffer.byteLength(JSON.stringify(input))>MAX_ENVELOPE_BYTES)fail('too_large');
 if(input.schema_version!==1)fail('unsupported_version');
 if(input.game_id!=='dota86')fail('unknown_game');
 if(!['dev','staging','prod'].includes(input.env))fail('invalid_env');
 const day=input.period?.day;
 if(typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day)||Number.isNaN(Date.parse(day)))fail('invalid_day');
 if(typeof input.generated_at!=='string'||Number.isNaN(Date.parse(input.generated_at)))fail('invalid_generated_at');
 for(const k of ['build_id','data_epoch'])if(input[k]!==undefined&&(typeof input[k]!=='string'||input[k].length>64))fail('invalid_'+k);
 if(input.partial!==undefined&&typeof input.partial!=='boolean')fail('invalid_partial');
 if(!isObj(input.metrics))fail('invalid_metrics');
 let leaves=0;const metrics={};
 for(const [key,value] of Object.entries(input.metrics)){
  if(FORBIDDEN.test(key)||key.length>64||!/^[A-Za-z0-9_]+$/.test(key))fail('pii_key');
  if(value===null||(typeof value==='number'&&Number.isFinite(value))){metrics[key]=value;leaves++;}
  else if(isObj(value)){
   if(Object.values(value).some(isObj))fail('too_deep');
   metrics[key]=cleanMap(value,!TOTAL_MAPS.has(key));leaves+=Object.keys(metrics[key]).length;
  }else fail('invalid_metric');
 }
 if(leaves>MAX_LEAVES)fail('too_many_metrics');
 return {schema_version:1,game_id:'dota86',env:input.env,period:{day},
  ...(input.build_id?{build_id:input.build_id}:{}),...(input.data_epoch?{data_epoch:input.data_epoch}:{}),
  ...(input.partial?{partial:true}:{}),generated_at:input.generated_at,metrics};
}
