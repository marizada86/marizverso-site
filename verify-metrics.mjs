// PLAN-MZ-PENDENCIAS B-006b: painel de métricas (coletor A, contrato metrics/v1, faixas antigas e do MMR, guarda de admin).
// Banco sintético; o Dota86 é simulado por uma função fetch.
process.env.MZ_RUNTIME_PROFILE='staging';
process.env.MZ_PUBLIC_ORIGIN='https://dev.marizverso.com';
process.env.MZ_RUTH_ORIGIN='https://dev-ruth.marizverso.com';
process.env.MZ_DOTA86_ORIGIN='https://dota86-dev.marizverso.com';
delete process.env.MZ_LOCAL_WEB_QA;delete process.env.MZ_METRICS_FILE;
const {createAccountLab,ORIGIN,STAGING_DB,LOCAL_DB}=await import('./domain/account-lab.mjs');
const {createMetricsLab,brtDay}=await import('./domain/metrics-lab.mjs');
const {validateEnvelope}=await import('./domain/metrics-envelope.mjs');
const {metricsBody,ranking,segments}=await import('./domain/metrics-view.mjs');
import {createOTP} from '@better-auth/utils/otp';
import {base32} from '@better-auth/utils/base32';
import {randomBytes} from 'node:crypto';
import {existsSync,renameSync} from 'node:fs';
const checks=[];function ck(v,l){if(!v)throw Error('Assertion: '+l);checks.push(l)}
if(existsSync(STAGING_DB)||existsSync(LOCAL_DB))throw Error('Fresh synthetic candidate required');
const lab=await createAccountLab();
const NOW=Date.parse('2026-12-10T15:00:00Z'),TOKEN=randomBytes(32).toString('base64url');
const envelope=(day,extra={},over={})=>({schema_version:1,game_id:'dota86',env:'dev',period:{day,tz:'America/Sao_Paulo'},data_epoch:'2026-12-01T19:12:42Z',
 generated_at:new Date(NOW).toISOString(),...(day===brtDay(NOW)?{partial:true}:{}),
 metrics:{dau:12,matches:{pve:41,pvp:2},funnel:{first_pve_win:3},rating_buckets:{lt900:2,'1000_1099':9},new_thing:{a:7},sessions:null,...extra},...over});
const pt=a=>a,body=(snaps,metric)=>metricsBody({snaps,L:pt,configured:true,metric,refreshForm:'<form></form>',now:NOW});
try{
 // contrato
 const old=validateEnvelope(envelope('2026-12-09'));
 ck(old.metrics.rating_buckets.lt900===null&&old.metrics.rating_buckets._suppressed.includes('lt900'),'small rating cell suppressed');
 ck(old.metrics.matches.pvp===2&&old.metrics.funnel.first_pve_win===3,'daily totals are not suppressed');
 const mmr=validateEnvelope(envelope('2026-12-09',{rating_buckets:null,mmr_buckets:{calibrating:20,arauto:3,guardiao:0,_suppressed:['imortal'],imortal:null}}));
 ck(mmr.metrics.rating_buckets===null&&mmr.metrics.mmr_buckets.arauto===null&&mmr.metrics.mmr_buckets.guardiao===0,'future MMR envelope accepted and suppressed');
 for(const [over,code] of [[{schema_version:2},'unsupported_version'],[{game_id:'x'},'unknown_game']]){let got;try{validateEnvelope(envelope('2026-12-09',{},over))}catch(e){got=e.code}ck(got===code,code)}
 for(const bad of [{email:1},{x:{user_id:1}},{x:'texto'},{x:{y:{z:1}}}]){let refused=false;try{validateEnvelope(envelope('2026-12-09',bad))}catch{refused=true}ck(refused,'refused '+JSON.stringify(bad))}
 // tela
 ck(ranking(old).scale==='elo'&&ranking(mmr).scale==='mmr','ranking scale follows the envelope');
 ck(body([old]).includes('Faixas da pontuação')&&!body([old]).includes('Faixas do MMR'),'old bands shown');
 ck(body([mmr]).includes('Faixas do MMR')&&body([mmr]).includes('Calibrando')&&body([mmr]).includes('oculto (poucos casos)'),'MMR bands shown');
 ck(body([]).includes('Sem dados ainda'),'empty state');
 ck(!body([old],'"><script>').includes('<script>'),'metric parameter is not reflected');
 const a=validateEnvelope(envelope('2026-12-07')),b=validateEnvelope(envelope('2026-12-08')),c=validateEnvelope(envelope('2026-12-09',{},{data_epoch:'2026-12-09T00:00:00Z'}));
 ck(segments([a,b,c],'dau').length===2,'line breaks when data is reset');
 ck(segments([a,c],'dau').length===2,'line breaks on a missing day');

 // cartões do B-002
 const partial=validateEnvelope(envelope(brtDay(NOW),{players_24h:3})),closedDay=validateEnvelope(envelope('2026-12-09',{players_24h:null}));
 const cards=body([closedDay,partial]);
 ck(partial.metrics.players_24h===3&&cards.includes('últimas 24 h')&&/<dd>3 <span class="muted">medido em 10\/12 12:00/.test(cards),'24 h card reads the newest snapshot, with its time');
 ck(!cards.includes('use Atualizar agora'),'fresh value has no warning');
 ck(metricsBody({snaps:[partial],L:pt,configured:true,refreshForm:'',now:NOW+2*3600_000}).includes('use Atualizar agora'),'old value warns');
 ck(body([old]).includes('últimas 24 h')&&body([old]).includes('sem medição'),'game without the key shows not measured');
 ck(metricsBody({snaps:[],L:pt,configured:true,refreshForm:'',now:NOW,discord:{linked:2,total:10}}).includes('<dd>2 de 10 '),'Discord card shown even without game data');
 // coletor
 let mode='ok',calls=[],clock=NOW;
 const fetchImpl=async(url,options)=>{
  calls.push({url:String(url),options});
  if(mode==='redirect')return new Response(null,{status:302,headers:{location:'https://evil.example/'}});
  if(mode==='unauthorized')return new Response('',{status:401});
  if(mode==='network')throw new TypeError('fetch failed');
  if(mode==='big')return new Response('x'.repeat(70*1024));
  const day=url.searchParams.get('day');
  return new Response(JSON.stringify(envelope(mode==='wrongday'?'2026-01-01':day)));
 };
 const none=createMetricsLab(lab,{config:null,fetchImpl});
 ck(!none.configured&&(await none.refresh()).code==='not_configured'&&calls.length===0,'without configuration nothing is queried');
 const metrics=createMetricsLab(lab,{config:{base:'https://dota86-dev.marizverso.com',token:TOKEN},fetchImpl,now:()=>clock});
 let r=await metrics.refresh();
 ck(r.ok&&r.saved===31&&metrics.list().length===31,'first refresh backfills 30 days and today');
 ck(calls.every(x=>x.options.redirect==='manual'&&x.options.headers.authorization==='Bearer '+TOKEN&&!x.url.includes(TOKEN)&&x.url.startsWith('https://dota86-dev.marizverso.com/api/internal/metrics/v1?')),'bearer only in the header, no redirects');
 ck((await metrics.refresh()).code==='wait','cooldown between refreshes');
 clock+=61_000;calls=[];r=await metrics.refresh();
 ck(r.ok&&calls.length===8,'later refresh asks D-7 to today');
 for(const [m,code] of [['redirect','redirect'],['unauthorized','unauthorized'],['network','network'],['big','too_large'],['wrongday','day_mismatch']]){
  mode=m;clock+=61_000;r=await metrics.refresh();
  ck(!r.ok&&r.code===code&&metrics.list().length===31,code+' reported and stored data kept');
 }
 ck(!JSON.stringify(lab.db.prepare('SELECT * FROM metrics_collector_runs').all()).includes(TOKEN)&&!JSON.stringify(lab.db.prepare('SELECT * FROM metrics_snapshots').all()).includes(TOKEN),'token never stored');

 // rotas do site
 const {handle}=await import('./site.mjs');
 const base=ORIGIN+'/api/account-auth';
 const req=(path,method='GET',data,cookie='')=>lab.handle(new Request(path.startsWith('http')?path:base+path,{method,headers:{origin:ORIGIN,...(cookie?{cookie}:{}),...(data?{'content-type':'application/json'}:{})},...(data?{body:JSON.stringify(data)}:{})}));
 const jar=res=>res.headers.getSetCookie().map(x=>x.split(';',1)[0]).filter(x=>!x.endsWith('=')).join('; ');
 async function account(name,email){
  const password=randomBytes(8).toString('hex');
  ck((await req('/sign-up/email','POST',{name,email,password,acceptPrivacy:true})).ok,'signup '+name);
  await req(lab.inbox.findLast(x=>x.recipient===email&&x.kind==='verification').url);
  const login=await req('/sign-in/email','POST',{email,password}),cookie=jar(login),me=await(await req('/get-session','GET',undefined,cookie)).json();
  return {id:me.user.id,password,cookie};
 }
 const op=await account('Admin','admin-metrics@example.invalid'),player=await account('Player','player-metrics@example.invalid');
 lab.db.prepare('INSERT INTO site_role_grants VALUES (?,?,?,?,?,NULL)').run('fixture-admin',op.id,'admin',null,Date.now());
 const visit=(path,cookie='',method='GET')=>handle(new Request(ORIGIN+path,{method,headers:{origin:ORIGIN,...(cookie?{cookie}:{}),...(method==='POST'?{'content-type':'application/x-www-form-urlencoded'}:{})},...(method==='POST'?{body:''}:{})}));
 ck((await visit('/conta/metricas')).status===403,'anonymous refused');
 ck((await visit('/conta/metricas',player.cookie)).status===403,'player refused');
 ck((await visit('/conta/metricas',op.cookie)).status===403,'admin without MFA refused');
 ck((await visit('/actions/metrics-refresh',player.cookie,'POST')).status===403,'player cannot refresh');
 const enroll=await(await req('/two-factor/enable','POST',{password:op.password,method:'totp'},op.cookie)).json();
 const otp=createOTP(new TextDecoder().decode(base32.decode(new URL(enroll.totpURI).searchParams.get('secret'))));
 op.cookie=jar(await req('/two-factor/verify-totp','POST',{code:await otp.totp(),trustDevice:false},op.cookie));
 const page=await visit('/conta/metricas',op.cookie),text=await page.text();
 ck(page.status===200&&text.includes('ambiente de teste'),'admin with MFA sees the panel');
 ck(text.includes('não configurada')&&!text.includes('/actions/metrics-refresh'),'unconfigured server shows no refresh button');
 ck(text.includes('<dd>0 de 2 '),'no link yet: 0 of the verified accounts');
 lab.db.prepare('INSERT INTO discord_links VALUES (?,?,?,?,?)').run(player.id,'123456789012345678','Fixture',Date.now(),null);
 ck(createMetricsLab(lab,{config:null}).discord().linked===0,'unconfirmed link does not count');
 lab.db.prepare('UPDATE discord_links SET role_granted_at=?').run(Date.now());
 const linked=await(await visit('/conta/metricas',op.cookie)).text();
 ck(linked.includes('<dd>1 de 2 ')&&!linked.includes('123456789012345678')&&!linked.includes('Fixture'),'confirmed link counted, no identity shown');
 ck((await visit('/en/conta/metricas',op.cookie)).status===200,'English page');
 ck((await visit('/actions/metrics-refresh',op.cookie,'POST')).headers.get('location')==='/conta/metricas?r=falha','refresh without configuration fails quietly');
 console.log(JSON.stringify({result:'PASS',checks:checks.length}));
}catch(error){console.error(JSON.stringify({result:'FAIL',after:checks.at(-1),error:error.message}));process.exitCode=1}
finally{
 try{lab.close()}catch{}
 try{if(existsSync(STAGING_DB))renameSync(STAGING_DB,STAGING_DB+'.metrics-'+Date.now())}catch{}
 setTimeout(()=>process.exit(process.exitCode??0),200);
}
