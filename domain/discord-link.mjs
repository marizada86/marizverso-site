// Vínculo conta Marizverso <-> Discord do Dotinha86 (SPEC-DISCORD-DOTINHA-20261203). Sem bot ligado: só chamadas REST.
// Nada aqui escreve em log: token do bot, segredo OAuth, códigos e IDs do Discord não saem do processo.
import {createHash,randomBytes,randomUUID} from 'node:crypto';

const API='https://discord.com/api/v10';
const AUTHORIZE_URL='https://discord.com/oauth2/authorize';
const TOKEN_URL='https://discord.com/api/oauth2/token';
export const DISCORD_ROLE='Membro';
export const DISCORD_CALLBACK_PATH='/api/auth/discord/callback';
const FLOW_TTL_MS=10*60*1000;
const TIMEOUT_MS=8000;
// Discord: Unknown Member / Unknown User. Outro 404 (servidor ou cargo errado) é falha, não "fora do servidor".
const ABSENT_CODES=new Set([10007,10013]);
const LIMITS={start:[10,10*60*1000],link:[10,10*60*1000],unlink:[10,10*60*1000],check:[20,60*1000]};
const sha=value=>createHash('sha256').update(value).digest('base64url');

// {client_id, client_secret, bot_token, guild_id, invite_url|null}
export function parseDiscord(raw){
 const d=typeof raw==='string'?JSON.parse(raw):raw;
 const id=v=>typeof v==='string'&&/^\d{17,20}$/.test(v);
 const secret=v=>typeof v==='string'&&/^[A-Za-z0-9._-]{16,200}$/.test(v);
 if(!d||!id(d.client_id)||!secret(d.client_secret)||!secret(d.bot_token)||!id(d.guild_id))throw Error('Discord: invalid configuration file');
 const invite=d.invite_url??null;
 if(invite!==null&&!(typeof invite==='string'&&/^https:\/\/(discord\.gg|discord\.com\/invite)\/[A-Za-z0-9-]{2,64}$/.test(invite)))throw Error('Discord: invalid invite URL');
 return Object.freeze({clientId:d.client_id,clientSecret:d.client_secret,botToken:d.bot_token,guildId:d.guild_id,inviteUrl:invite});
}

export function createDiscordLink(lab,{config=null,origin,fetchImpl,now=()=>Date.now()}={}){
 if(!config)return {enabled:false,inviteUrl:null};
 const db=lab.db,redirectUri=origin+DISCORD_CALLBACK_PATH;
 const http=(url,options={})=>(fetchImpl??fetch)(url,{...options,redirect:'error',signal:AbortSignal.timeout(TIMEOUT_MS)});
 const verified=id=>!!db.prepare("SELECT 1 FROM site_users WHERE id=? AND status='active' AND email_verified_at IS NOT NULL").get(id);
 const rowOf=id=>db.prepare('SELECT user_id,discord_id,discord_name,role_granted_at FROM discord_links WHERE user_id=?').get(id);
 const audit=(userId,action,result)=>db.prepare('INSERT INTO audit_events VALUES (?,?,?,?,?,?,?,?)').run(randomUUID(),userId,action,'account',userId,now(),randomUUID(),result);
 const hits=new Map();
 function limited(kind,userId){
  const [max,window]=LIMITS[kind],t=now(),key=kind+':'+userId,current=hits.get(key);
  if(hits.size>5000)for(const [k,v] of hits)if(v.reset<=t)hits.delete(k);
  if(!current||current.reset<=t){hits.set(key,{count:1,reset:t+window});return false}
  return ++current.count>max;
 }
 // Uma operação por conta de cada vez: desvincular não pode cruzar com a reentrega do cargo.
 const queues=new Map();
 function exclusive(userId,work){
  const result=(queues.get(userId)??Promise.resolve()).then(work);
  const tail=result.catch(()=>{});
  queues.set(userId,tail);
  void tail.then(()=>{if(queues.get(userId)===tail)queues.delete(userId)});
  return result;
 }

 // --- REST do bot ---
 const bot=(method,path)=>http(API+path,{method,headers:{authorization:'Bot '+config.botToken,'user-agent':'DiscordBot (https://marizverso.com, 1.0)'}});
 async function absent(response){
  if(response.status!==404)return false;
  const body=await response.json().catch(()=>null);
  return ABSENT_CODES.has(body?.code);
 }
 let cachedRole=null;
 async function roleId(){
  if(cachedRole)return cachedRole;
  const response=await bot('GET','/guilds/'+config.guildId+'/roles');
  if(!response.ok)throw Error('Discord roles unavailable');
  const found=(await response.json()).filter(role=>role?.name===DISCORD_ROLE);
  if(found.length!==1||typeof found[0].id!=='string'||!/^\d{17,20}$/.test(found[0].id))throw Error('Discord role not found');
  return cachedRole=found[0].id;
 }
 async function member(discordId){
  const response=await bot('GET','/guilds/'+config.guildId+'/members/'+discordId);
  if(await absent(response))return null;
  if(!response.ok)throw Error('Discord member unavailable');
  const data=await response.json();
  if(!Array.isArray(data?.roles))throw Error('Discord member invalid');
  return data;
 }
 // 'ok' | 'absent'; qualquer outra resposta é falha.
 async function changeRole(method,discordId){
  const response=await bot(method,'/guilds/'+config.guildId+'/members/'+discordId+'/roles/'+await roleId());
  if(response.ok)return 'ok';
  if(await absent(response))return 'absent';
  cachedRole=null;
  throw Error('Discord role change failed');
 }

 // Confere um vínculo gravado e entrega o cargo se faltar. 'linked' só com tudo confirmado nesta chamada.
 async function ensure(row){
  const mark=at=>db.prepare('UPDATE discord_links SET role_granted_at=? WHERE user_id=? AND discord_id=?').run(at,row.user_id,row.discord_id);
  const found=await member(row.discord_id);
  if(!found){mark(null);return 'outside'}
  // Só pending === false vale: ausente ou true não entrega (dar o cargo antes pula a triagem de regras).
  if(found.pending!==false)return 'rules';
  if(!found.roles.includes(await roleId())&&await changeRole('PUT',row.discord_id)==='absent'){mark(null);return 'outside'}
  if(row.role_granted_at===null){mark(now());audit(row.user_id,'discord.link','accepted')}
  return 'linked';
 }

 // --- OAuth (identify, PKCE S256) ---
 async function discordUser(code,verifier){
  const token=await http(TOKEN_URL,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:config.clientId,client_secret:config.clientSecret,grant_type:'authorization_code',code,redirect_uri:redirectUri,code_verifier:verifier})});
  if(!token.ok)throw Error('Discord code refused');
  const access=(await token.json())?.access_token;
  if(typeof access!=='string'||!access)throw Error('Discord token missing');
  const response=await http(API+'/users/@me',{headers:{authorization:'Bearer '+access}});
  if(!response.ok)throw Error('Discord user unavailable');
  const user=await response.json();
  if(typeof user?.id!=='string'||!/^\d{17,20}$/.test(user.id))throw Error('Discord user invalid');
  const name=String(user.global_name||user.username||'').replace(/[\u0000-\u001f\u007f]/g,'').trim();
  return {id:user.id,name:Array.from(name||'Discord').slice(0,40).join('')};
 }

 function start({userId,sessionId,lang}){
  if(!sessionId||!verified(userId))return {ok:false,code:'unverified'};
  if(limited('start',userId))return {ok:false,code:'too_many'};
  const state=randomBytes(32).toString('base64url'),verifier=randomBytes(48).toString('base64url');
  db.transaction(()=>{
   db.prepare('DELETE FROM discord_oauth_flows WHERE expires_at<=? OR session_id=?').run(now(),sessionId);
   db.prepare('INSERT INTO discord_oauth_flows VALUES (?,?,?,?,?,?)').run(sha(state),sessionId,userId,verifier,lang==='en'?'en':'pt',now()+FLOW_TTL_MS);
  })();
  const url=new URL(AUTHORIZE_URL);
  for(const [k,v] of Object.entries({client_id:config.clientId,redirect_uri:redirectUri,response_type:'code',scope:'identify',state,code_challenge:sha(verifier),code_challenge_method:'S256',prompt:'consent'}))url.searchParams.set(k,v);
  return {ok:true,url:url.href};
 }

 // Retorna {result, lang}. result vira a mensagem da página; "linked" é reconferido por status().
 async function callback({userId,sessionId,state,code,error}){
  const flow=typeof state==='string'&&state.length<=128&&sessionId
   ?db.prepare('DELETE FROM discord_oauth_flows WHERE state_hash=? AND session_id=? AND user_id=? RETURNING verifier,lang,expires_at').get(sha(state),sessionId,userId):null;
  if(!flow||flow.expires_at<=now())return {result:'expired',lang:'pt'};
  const done=result=>({result,lang:flow.lang});
  if(error)return done('cancelled');
  if(!verified(userId))return done('unverified');
  if(typeof code!=='string'||!code||code.length>512)return done('failed');
  if(limited('link',userId))return done('too_many');
  return exclusive(userId,async()=>{
   try{
    const user=await discordUser(code,flow.verifier);
    const mine=rowOf(userId),refuse=result=>{audit(userId,'discord.link','denied');return done(result)};
    if(mine&&mine.discord_id!==user.id)return refuse('other_discord');
    if(!mine&&db.prepare('SELECT 1 FROM discord_links WHERE discord_id=?').get(user.id))return refuse('in_use');
    if(!mine){
     // Fora do servidor ou sem aceitar as regras: nada é gravado.
     const found=await member(user.id);
     if(!found)return done('outside');
     if(found.pending!==false)return done('rules');
     await roleId();
     // A reserva vem antes do cargo; o UNIQUE decide corridas entre contas.
     const inserted=db.prepare('INSERT INTO discord_links VALUES (?,?,?,?,NULL) ON CONFLICT DO NOTHING').run(userId,user.id,user.name,now());
     if(!inserted.changes)return refuse('in_use');
    }
    const state=await ensure(rowOf(userId));
    if(state==='outside'&&!mine)db.prepare('DELETE FROM discord_links WHERE user_id=?').run(userId);
    return done(state);
   }catch{return done('failed')}
  });
 }

 async function status(userId){
  if(!verified(userId))return {state:'unverified'};
  return exclusive(userId,async()=>{
   const row=rowOf(userId);
   if(!row)return {state:'unlinked'};
   if(limited('check',userId))return {state:'too_many',name:row.discord_name};
   try{return {state:await ensure(row),name:row.discord_name}}
   catch{return {state:'failed',name:row.discord_name}}
  });
 }

 // Tira o cargo e só então apaga o vínculo. Se o Discord falhar, o vínculo fica para nova tentativa.
 async function unlink(userId){
  if(limited('unlink',userId))return {result:'too_many'};
  return exclusive(userId,async()=>{
   const row=rowOf(userId);
   if(!row)return {result:'unlinked'};
   try{await changeRole('DELETE',row.discord_id)}catch{return {result:'unlink_failed'}}
   db.transaction(()=>{db.prepare('DELETE FROM discord_links WHERE user_id=?').run(userId);audit(userId,'discord.unlink','accepted')})();
   return {result:'unlinked'};
  });
 }

 return {enabled:true,inviteUrl:config.inviteUrl,start,callback,status,unlink};
}
