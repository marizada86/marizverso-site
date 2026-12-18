// SPEC-DISCORD-DOTINHA-20261203: vínculo conta <-> Discord com um Discord SIMULADO (nenhuma chamada sai da máquina),
// banco sintético de staging. Exige data/ sem os bancos local/staging.
import {createHash,randomBytes} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {existsSync,mkdirSync,mkdtempSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const GUILD='1577995172740988938',CLIENT='111111111111111111',ROLE='222222222222222222';
const CONFIG={client_id:CLIENT,client_secret:'fake-client-secret-0123456789',bot_token:'fake.bot-token.0123456789abcdef',guild_id:GUILD,invite_url:'https://discord.gg/fakeInvite'};
const temp=mkdtempSync(join(tmpdir(),'mz-discord-')),configFile=join(temp,'discord.json');
writeFileSync(configFile,JSON.stringify(CONFIG));
const staging={MZ_RUNTIME_PROFILE:'staging',MZ_PUBLIC_ORIGIN:'https://dev.marizverso.com',MZ_RUTH_ORIGIN:'https://dev-ruth.marizverso.com'};
Object.assign(process.env,staging,{MZ_DISCORD_FILE:configFile});
delete process.env.MZ_LOCAL_WEB_QA;delete process.env.MZ_DOTA86_ORIGIN;

// Tudo o que o processo escrever durante os testes é conferido no fim (sem segredo, e-mail ou ID).
let written='';
for(const stream of [process.stdout,process.stderr]){const write=stream.write.bind(stream);stream.write=(chunk,...rest)=>{written+=String(chunk);return write(chunk,...rest)}}

const checks=[];function ck(v,l){if(!v)throw Error('Assertion: '+l);checks.push(l)}
mkdirSync(new URL('./data',import.meta.url),{recursive:true});
const {createAccountLab,ORIGIN,STAGING_DB,LOCAL_DB}=await import('./domain/account-lab.mjs');
if(existsSync(STAGING_DB)||existsSync(LOCAL_DB))throw Error('Fresh synthetic candidate required');
const {createDiscordLink,parseDiscord,DISCORD_CALLBACK_PATH}=await import('./domain/discord-link.mjs');

// ---------- Discord simulado ----------
const fake={members:new Map(),users:new Map(),challenges:new Map(),calls:[],fail:null,delay:0};
const reply=(status,body)=>new Response(status===204?null:JSON.stringify(body??{}),{status,headers:{'content-type':'application/json'}});
async function discordFetch(input,options={}){
 const url=new URL(input),method=options.method??'GET',path=url.pathname.replace('/api/v10','').replace(/^\/api/,'');
 if(url.origin!=='https://discord.com')throw Error('unexpected host '+url.origin);
 fake.calls.push(method+' '+path);
 if(fake.delay)await new Promise(r=>setTimeout(r,fake.delay));
 const failure=fake.fail?.(method,path);
 if(failure==='network')throw Error('network down');
 if(failure)return reply(failure.status,failure.body);
 if(path==='/oauth2/token'){
  const body=new URLSearchParams(options.body),code=body.get('code');
  const ok=body.get('client_id')===CONFIG.client_id&&body.get('client_secret')===CONFIG.client_secret&&body.get('redirect_uri')===ORIGIN+DISCORD_CALLBACK_PATH&&createHash('sha256').update(body.get('code_verifier')??'').digest('base64url')===fake.challenges.get(code);
  return ok?reply(200,{access_token:'access-'+code}):reply(400,{});
 }
 if(path==='/users/@me'){const user=fake.users.get(String(options.headers.authorization).replace('Bearer access-',''));return user?reply(200,user):reply(401,{})}
 if(options.headers.authorization!=='Bot '+CONFIG.bot_token)return reply(401,{});
 if(path==='/guilds/'+GUILD+'/roles')return reply(200,[{id:'333333333333333333',name:'Playtester'},{id:ROLE,name:'Membro'}]);
 const found=path.match(new RegExp('^/guilds/'+GUILD+'/members/(\\d+)(/roles/(\\d+))?$'));
 if(!found)return reply(404,{code:10004});
 const member=fake.members.get(found[1]);
 if(!member)return reply(404,{code:10007});
 if(!found[2])return reply(200,member);
 if(found[3]!==ROLE)return reply(404,{code:10011});
 if(method==='PUT')member.roles=[...new Set([...member.roles,ROLE])];else member.roles=member.roles.filter(x=>x!==ROLE);
 return reply(204);
}
// Sem valor padrão: join_(id,undefined) precisa mesmo omitir o campo pending.
const join_=(id,pending,roles=[])=>fake.members.set(id,{roles,...(pending===undefined?{}:{pending})});
const hasRole=id=>!!fake.members.get(id)?.roles.includes(ROLE);
const puts=()=>fake.calls.filter(x=>x.startsWith('PUT')).length;

// ---------- contas ----------
const lab=await createAccountLab(),base=ORIGIN+'/api/account-auth';
const req=(path,method='GET',body,cookie='')=>lab.handle(new Request(path.startsWith('http')?path:base+path,{method,headers:{origin:ORIGIN,...(cookie?{cookie}:{}),...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})}));
const jar=res=>res.headers.getSetCookie().map(x=>x.split(';',1)[0]).filter(x=>!x.endsWith('=')).join('; ');
const emails=[];let signups=0;
async function account(name){
 // O provedor limita cadastros (3 por ~10 s): espaçar em vez de afrouxar o limite.
 if(signups>0)await new Promise(r=>setTimeout(r,signups%3===0?11000:300));
 signups++;
 const email=name+'-discord@example.invalid',password=randomBytes(8).toString('hex');emails.push(email);
 ck((await req('/sign-up/email','POST',{name,email,password,acceptPrivacy:true})).ok,'signup '+name);
 const mail=lab.inbox.findLast(x=>x.recipient===email&&x.kind==='verification');
 ck([200,302,303].includes((await req(mail.url)).status),'verification '+name);
 const login=await req('/sign-in/email','POST',{email,password});ck(login.ok,'signin '+name);
 const cookie=jar(login),headers=new Headers({cookie});
 const me=await(await req('/get-session','GET',undefined,cookie)).json();
 return {id:me.user.id,cookie,sessionId:await lab.sessionRef(headers)};
}
const row=id=>lab.db.prepare('SELECT * FROM discord_links WHERE user_id=?').get(id);
const audits=(id,action)=>lab.db.prepare('SELECT count(*) n FROM audit_events WHERE actor_id=? AND action=?').get(id,action).n;

let clock=Date.now();
// Cada bloco usa uma instância nova para não herdar os limites de tentativas.
const fresh=()=>createDiscordLink(lab,{config:lab.discordConfig,origin:ORIGIN,fetchImpl:discordFetch,now:()=>clock});
// Faz start + volta do OAuth como o navegador faria.
let codes=0;
function authorize(link,user,discordId,{lang='pt'}={}){
 const started=link.start({userId:user.id,sessionId:user.sessionId,lang});
 ck(started.ok,'start accepted');
 const url=new URL(started.url),code='code-'+(++codes);
 fake.challenges.set(code,url.searchParams.get('code_challenge'));
 fake.users.set(code,{id:discordId,username:'user'+codes,global_name:'Nome '+discordId.slice(0,2)});
 return {url,state:url.searchParams.get('state'),code};
}
const finish=(link,user,flow,extra={})=>link.callback({userId:user.id,sessionId:user.sessionId,state:flow.state,code:flow.code,error:null,...extra});
const connect=async(link,user,discordId)=>(await finish(link,user,authorize(link,user,discordId))).result;

const D1='401111111111111111',D2='402222222222222222',D3='403333333333333333';
try{
 // --- configuração ---
 ck(parseDiscord(CONFIG).guildId===GUILD&&parseDiscord({...CONFIG,invite_url:null}).inviteUrl===null,'configuration parses, invite optional');
 for(const bad of [{...CONFIG,guild_id:'x'},{...CONFIG,bot_token:'short'},{...CONFIG,client_secret:undefined},{...CONFIG,invite_url:'https://evil.example/x'}]){
  let threw=false;try{parseDiscord(bad)}catch{threw=true}ck(threw,'invalid configuration refused');
 }
 ck(createDiscordLink(lab,{origin:ORIGIN}).enabled===false,'no configuration means disabled');
 ck(!!lab.discordConfig,'staging profile reads MZ_DISCORD_FILE');

 const a=await account('ana'),b=await account('bia'),c=await account('caio');
 let link=fresh();

 // --- OAuth ---
 ck((await link.status(a.id)).state==='unlinked','new account is unlinked');
 let flow=authorize(link,a,D1);
 ck(flow.url.origin+flow.url.pathname==='https://discord.com/oauth2/authorize','authorize endpoint');
 ck(flow.url.searchParams.get('scope')==='identify'&&flow.url.searchParams.get('code_challenge_method')==='S256','identify only, PKCE S256');
 ck(flow.url.searchParams.get('redirect_uri')===ORIGIN+'/api/auth/discord/callback'&&flow.url.searchParams.get('client_id')===CLIENT,'registered redirect');
 ck(!lab.db.prepare('SELECT 1 FROM discord_oauth_flows WHERE state_hash=?').get(flow.state),'state stored only as hash');
 ck((await finish(link,a,flow,{state:'wrong'})).result==='expired','wrong state refused');
 ck((await finish(link,b,flow)).result==='expired','state is bound to the session that opened it');
 ck((await finish(link,a,flow,{error:'access_denied',code:null})).result==='cancelled','cancelled authorization');
 ck((await finish(link,a,flow)).result==='expired','state is single use');
 flow=authorize(link,a,D1);clock+=11*60*1000;
 ck((await finish(link,a,flow)).result==='expired','state expires after 10 minutes');
 ck(!fake.calls.length,'nothing reached Discord yet');

 // --- A1: só conta confirmada, no servidor e com pending === false ---
 link=fresh();
 ck(await connect(link,a,D1)==='outside'&&!row(a.id),'not in the server: nothing stored');
 join_(D1,true);
 ck(await connect(link,a,D1)==='rules'&&!row(a.id)&&!hasRole(D1),'pending true: no role, nothing stored');
 join_(D1,undefined);
 ck(await connect(link,a,D1)==='rules'&&!row(a.id)&&!hasRole(D1),'pending absent: no role, nothing stored');
 join_(D1,null);
 ck(await connect(link,a,D1)==='rules'&&!row(a.id),'pending null: no role');
 ck(puts()===0,'no role grant before the rules are accepted');
 lab.db.prepare("UPDATE site_users SET status='disabled' WHERE id=?").run(a.id);
 ck(link.start({userId:a.id,sessionId:a.sessionId}).ok===false&&(await link.status(a.id)).state==='unverified','unavailable account cannot link');
 lab.db.prepare("UPDATE site_users SET status='active',email_verified_at=NULL WHERE id=?").run(a.id);
 ck((await link.status(a.id)).state==='unverified','unconfirmed email cannot link');
 lab.db.prepare('UPDATE site_users SET email_verified_at=? WHERE id=?').run(Date.now(),a.id);

 link=fresh();join_(D1,false);
 ck(await connect(link,a,D1)==='linked'&&hasRole(D1),'eligible account is linked and gets Membro');
 ck(row(a.id).discord_id===D1&&row(a.id).discord_name==='Nome 40'&&row(a.id).role_granted_at!==null,'only id and name stored');
 ck(audits(a.id,'discord.link')===1,'link audited once');
 let before=puts();
 ck((await link.status(a.id)).state==='linked'&&puts()===before,'reopening with the role does not grant again');
 ck(audits(a.id,'discord.link')===1,'reopening adds no audit');

 // --- A2: um para um nos dois sentidos ---
 join_(D2,false);
 ck(await connect(link,a,D2)==='other_discord'&&row(a.id).discord_id===D1&&!hasRole(D2),'same account, second Discord refused');
 ck(await connect(link,b,D1)==='in_use'&&!row(b.id),'same Discord, second account refused');
 ck(puts()===before,'refusals grant nothing');
 ck(await connect(link,a,D1)==='linked','authorizing the same Discord again is harmless');
 let unique=false;try{lab.db.prepare('INSERT INTO discord_links VALUES (?,?,?,?,NULL)').run(b.id,D1,'x',1)}catch{unique=true}
 ck(unique,'database enforces one account per Discord');

 // --- corrida: duas contas, o mesmo Discord ---
 join_(D3,false);fake.delay=20;
 const raced=await Promise.all([connect(fresh(),b,D3),connect(fresh(),c,D3)]);
 fake.delay=0;
 ck(raced.filter(x=>x==='linked').length===1&&raced.filter(x=>x==='in_use').length===1,'race: exactly one account wins');
 const winner=row(b.id)?b:c;
 ck((await fresh().unlink(winner.id)).result==='unlinked'&&!hasRole(D3),'race cleanup');

 // --- R8: saiu e voltou ---
 link=fresh();
 fake.members.delete(D1);
 ck((await link.status(a.id)).state==='outside'&&row(a.id).role_granted_at===null,'left the server: not shown as linked');
 join_(D1,true);before=puts();
 ck((await link.status(a.id)).state==='rules'&&puts()===before,'rejoined, rules pending: no role');
 join_(D1,false);
 ck((await link.status(a.id)).state==='linked'&&hasRole(D1),'rejoined and accepted: role comes back');

 // --- A5: falhas do Discord ---
 const failures={
  'rate limit':()=>({status:429,body:{retry_after:1}}),
  'unavailable':()=>({status:503}),
  'network':()=>'network',
  'unknown guild':(m,p)=>p.startsWith('/guilds/')?{status:404,body:{code:10004}}:null,
  'bot forbidden':(m,p)=>p.startsWith('/guilds/')?{status:403,body:{code:50013}}:null,
 };
 for(const [name,fail] of Object.entries(failures)){
  link=fresh();fake.fail=fail;
  ck((await link.status(a.id)).state==='failed',name+': linked account is not shown as linked');
  ck((await link.unlink(a.id)).result==='unlink_failed'&&row(a.id),name+': unlink keeps the link');
  ck(await connect(link,b,D2)==='failed'&&!row(b.id),name+': no new link');
  fake.fail=null;
 }
 link=fresh();const linkedBefore=audits(b.id,'discord.link');fake.fail=m=>m==='PUT'?{status:403,body:{code:50013}}:null;
 ck(await connect(link,b,D2)==='failed'&&!hasRole(D2),'grant refused: failure reported');
 ck(row(b.id)&&row(b.id).role_granted_at===null&&audits(b.id,'discord.link')===linkedBefore,'grant refused: reserved but not linked');
 ck((await link.status(b.id)).state==='failed','grant still refused: not shown as linked');
 fake.fail=null;
 ck((await link.status(b.id)).state==='linked'&&hasRole(D2),'retry on reopening grants the role');
 ck((await link.unlink(b.id)).result==='unlinked','cleanup');
 fake.fail=m=>m==='PUT'?{status:404,body:{code:10007}}:null;
 ck(await connect(link,b,D2)==='outside'&&!row(b.id),'left between check and grant: nothing stored');
 fake.fail=null;

 // --- A3: desvincular ---
 link=fresh();
 ck((await link.unlink(a.id)).result==='unlinked'&&!row(a.id)&&!hasRole(D1),'unlink removes role and data');
 ck(audits(a.id,'discord.unlink')===1,'unlink audited');
 ck(await connect(link,b,D1)==='linked','freed Discord can be linked elsewhere');
 fake.members.delete(D1);
 ck((await link.unlink(b.id)).result==='unlinked'&&!row(b.id),'unlink works after leaving the server');
 join_(D1,false);ck(await connect(link,a,D1)==='linked','link again');
 fake.delay=10;
 await Promise.all([link.status(a.id),link.unlink(a.id),link.status(a.id)]);
 fake.delay=0;
 ck(!row(a.id)&&!hasRole(D1),'unlink does not race with the role being given back');

 // --- limites ---
 link=fresh();
 for(let i=0;i<10;i++)ck(link.start({userId:a.id,sessionId:a.sessionId}).ok,'start within limit');
 ck(link.start({userId:a.id,sessionId:a.sessionId}).code==='too_many','start is rate limited');
 ck(lab.db.prepare('SELECT count(*) n FROM discord_oauth_flows WHERE session_id=?').get(a.sessionId).n===1,'one open flow per session');
 ck(await connect(link,c,D3)==='linked','another account is not affected');
 for(let i=0;i<25;i++)await link.status(c.id);
 before=fake.calls.length;
 ck((await link.status(c.id)).state==='too_many'&&fake.calls.length===before,'page checks are rate limited without calling Discord');

 // --- exclusão da conta ---
 lab.db.prepare('DELETE FROM auth_users WHERE id=?').run(c.id);
 ck(!row(c.id),'deleting the account deletes the link');
 ck(!lab.db.prepare('SELECT 1 FROM audit_events WHERE subject_id IN (?,?,?)').get(D1,D2,D3),'audit holds no Discord id');

 // ---------- rotas do site ----------
 globalThis.fetch=discordFetch;
 const {handle}=await import('./site.mjs');
 const d=await account('davi'),D4='404444444444444444';join_(D4,true);
 const visit=async(path,{cookie=d.cookie,method='GET',origin=ORIGIN,viewOnly=false}={})=>handle(new Request(ORIGIN+path,{method,headers:{...(cookie?{cookie}:{}),...(method==='POST'?{origin,'content-type':'application/x-www-form-urlencoded'}:{})},...(method==='POST'?{body:''}:{})}),{viewOnly});
 const text=async(path,options)=>(await visit(path,options)).text();

 let page=await text('/discord/dotinha',{cookie:''});
 ck(page.includes('href="/conta?tab=login"')&&page.includes('href="/conta?tab=register"')&&!page.includes('/actions/discord-link'),'anonymous: sign in or create account');
 ck(page.includes('Guardamos só o ID e o nome')&&page.includes('href="/privacidade"'),'purpose notice on the page');
 let response=await visit('/discord/dotinha');page=await response.text();
 ck(response.status===200&&page.includes('action="/actions/discord-link"'),'signed in: authorize button');
 ck(response.headers.get('content-security-policy').includes('https://discord.com'),'form-action allows the Discord redirect');
 const view=await visit('/discord/dotinha',{viewOnly:true});
 ck(view.title==='Discord do Dotinha86'&&view.body.includes('/actions/discord-link'),'view used by the Next page');

 ck((await visit('/actions/discord-link',{method:'POST',origin:'https://evil.example'})).status===400,'link refuses a foreign origin');
 ck((await visit('/actions/discord-unlink',{method:'POST',origin:'https://evil.example'})).status===400,'unlink refuses a foreign origin');
 ck((await visit('/actions/discord-link',{method:'POST',cookie:''})).headers.get('location')==='/discord/dotinha','link needs a session');
 async function browser(suffix=''){
  const go=await visit('/actions/discord-link'+suffix,{method:'POST'});
  const url=new URL(go.headers.get('location'));ck(go.status===303&&url.host==='discord.com','redirects to Discord');
  const code='route-'+(++codes);fake.challenges.set(code,url.searchParams.get('code_challenge'));fake.users.set(code,{id:D4,username:'davi<script>'});
  return '/api/auth/discord/callback?code='+code+'&state='+url.searchParams.get('state');
 }
 let back=await visit(await browser());
 ck(back.status===303&&back.headers.get('location')==='/discord/dotinha?r=rules'&&back.headers.get('referrer-policy')==='no-referrer','callback: rules pending');
 page=await text('/discord/dotinha?r=rules');ck(page.includes('Falta aceitar as regras')&&!page.includes('Vinculado.'),'page: rules');
 fake.members.delete(D4);
 back=await visit(await browser());page=await text(back.headers.get('location'));
 ck(page.includes('href="https://discord.gg/fakeInvite"')&&page.includes('ainda não está no servidor'),'page: outside, with invite');
 join_(D4,false);
 const path=await browser();
 ck((await visit(path,{cookie:''})).headers.get('location')==='/discord/dotinha?r=expired','callback without the session is refused');
 back=await visit(path);ck(back.headers.get('location')==='/discord/dotinha?r=linked','callback links');
 page=await text('/discord/dotinha?r=linked');
 ck(page.includes('Vinculado.')&&page.includes('action="/actions/discord-unlink"')&&hasRole(D4),'page: linked');
 ck(page.includes('davi&lt;script&gt;')&&!page.includes('davi<script>'),'Discord name is escaped');
 fake.fail=()=>({status:503});
 page=await text('/discord/dotinha?r=linked');
 ck(page.includes('Não conseguimos falar com o Discord')&&!page.includes('Vinculado.')&&!page.includes('Você tem o cargo'),'page: Discord down never says linked');
 response=await visit('/actions/discord-unlink',{method:'POST'});
 ck(response.headers.get('location')==='/discord/dotinha?r=unlink_failed','unlink failure reported');
 fake.fail=null;
 response=await visit('/actions/discord-unlink?lang=en',{method:'POST'});
 ck(response.headers.get('location')==='/en/discord/dotinha?r=unlinked'&&!hasRole(D4),'unlink route removes the role');
 page=await text('/en/discord/dotinha?r=unlinked');
 ck(page.includes('Link removed')&&page.includes('/actions/discord-link?lang=en'),'English page');
 back=await visit(await browser('?lang=en'));ck(back.headers.get('location')==='/en/discord/dotinha?r=linked','callback keeps the language');
 ck((await visit('/api/auth/discord/callback',{method:'POST'})).status===404,'callback is GET only');
 const privacy=await text('/privacidade',{cookie:''});ck(privacy.includes('Versão 1.3')&&privacy.includes('Discord (opcional)'),'privacy page covers Discord');

 // ---------- A7: sem configuração ----------
 const off=execFileSync(process.execPath,['--input-type=module','-e',`
  const {handle}=await import('./site.mjs'),{FORM_ACTION}=await import('./form-action.mjs'),o='https://dev.marizverso.com';
  const s=async(p,m='GET')=>(await handle(new Request(o+p,{method:m,headers:{origin:o,'content-type':'application/x-www-form-urlencoded'},...(m==='POST'?{body:''}:{})}))).status;
  console.log(JSON.stringify([await s('/discord/dotinha'),await s('/api/auth/discord/callback?code=a&state=b'),await s('/actions/discord-link','POST'),await s('/actions/discord-unlink','POST'),FORM_ACTION]));
 `],{cwd:new URL('.',import.meta.url),env:{PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,...staging},encoding:'utf8'});
 const [pageStatus,callbackStatus,linkStatus,unlinkStatus,formAction]=JSON.parse(off.trim());
 ck([pageStatus,callbackStatus,linkStatus,unlinkStatus].every(x=>x===404),'without configuration every Discord route is 404');
 ck(!formAction.includes('discord'),'without configuration the CSP is unchanged');

 // --- A6: nada sensível na saída ---
 const secrets=[CONFIG.bot_token,CONFIG.client_secret,D1,D2,D3,D4,'access-',...emails];
 ck(secrets.every(x=>!written.includes(x)),'no secret, email or Discord id written to output');

 console.log(JSON.stringify({result:'PASS',checks:checks.length}));
}catch(error){console.error(JSON.stringify({result:'FAIL',after:checks.at(-1),error:error.message}));process.exitCode=1}
finally{
 try{lab.close()}catch{}
 rmSync(configFile,{force:true});
 // site.mjs mantém a própria conexão aberta: se o Windows não deixar renomear, o banco sintético fica em data/.
 try{if(existsSync(STAGING_DB))renameSync(STAGING_DB,STAGING_DB+'.discord-'+Date.now())}catch{}
 setTimeout(()=>process.exit(process.exitCode??0),200);
}
