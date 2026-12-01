// rc6a (PLAN-MZ-FECHAMENTO-20261201 B-D1): cliente de login do Dota86 no perfil implantado, em processo, sem rede.
// Confere o contrato que o Dota86 exige (api/game/federation.py check_proof): audiência no recurso da carteira do
// Dota86, os 5 escopos, identity_revision inteiro, exp futuro, introspecção pelo próprio cliente; e o claim
// marizverso_playtester (false sem aprovação, true com aprovação vigente, só para o Dota86).
import {randomBytes,createHash} from 'node:crypto';
import {existsSync,renameSync} from 'node:fs';
import {createOTP} from '@better-auth/utils/otp';
import {base32} from '@better-auth/utils/base32';
import {jwtVerify,createLocalJWKSet} from 'jose';
process.env.MZ_RUNTIME_PROFILE='staging';
process.env.MZ_PUBLIC_ORIGIN='https://dev.marizverso.com';
process.env.MZ_RUTH_ORIGIN='https://dev-ruth.marizverso.com';
process.env.MZ_DOTA86_ORIGIN='https://dota86-dev.marizverso.com';
delete process.env.MZ_LOCAL_WEB_QA;
const {createAccountLab,ORIGIN,STAGING_DB,LOCAL_DB}=await import('./domain/account-lab.mjs');
const checks=[];function ck(v,l){if(!v)throw Error('Assertion '+l);checks.push(l)}
if(existsSync(STAGING_DB)||existsSync(LOCAL_DB))throw Error('Fresh synthetic candidate required');
const lab=await createAccountLab(),base=ORIGIN+'/api/account-auth';
const SCOPES='openid profile email wallet:read dota86:purchase';
const req=(path,method='GET',body,cookie='')=>lab.handle(new Request(path.startsWith('https:')?path:base+path,{method,headers:{origin:ORIGIN,...(cookie?{cookie}:{}),...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})}));
const jar=res=>res.headers.getSetCookie().map(x=>x.split(';',1)[0]).filter(x=>!x.endsWith('=')).join('; ');
async function account(name,email){
 const password=randomBytes(12).toString('hex');
 ck((await req('/sign-up/email','POST',{name,email,password,acceptPrivacy:true})).ok,'ordinary signup '+name);
 const mail=lab.inbox.findLast(x=>x.recipient===email&&x.kind==='verification');
 ck(mail&&[200,302,303].includes((await req(mail.url)).status),'ordinary verification '+name);
 const login=await req('/sign-in/email','POST',{email,password});ck(login.ok,'ordinary sign-in '+name);
 let cookie=jar(login),me=await(await req('/get-session','GET',undefined,cookie)).json();ck(me.user.emailVerified,'verified central identity '+name);
 return {id:me.user.id,password,email,cookie};
}
// Fluxo do Dota86: authorize com resource da carteira, consentimento, troca do código, introspecção com o próprio cliente.
async function login(p,player,label){
 const callback='https://dota86-dev.marizverso.com/api/auth/federation/callback',verifier=randomBytes(48).toString('base64url'),state=randomBytes(24).toString('base64url'),nonce=randomBytes(24).toString('base64url');
 const query=new URLSearchParams({client_id:p.clientId,redirect_uri:callback,response_type:'code',scope:SCOPES,resource:p.resource,code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256',state,nonce});
 const authz=await req('/oauth2/authorize?'+query,'GET',undefined,player.cookie);ck([302,303].includes(authz.status),'authorization redirect '+label);
 let target=new URL(authz.headers.get('location'),ORIGIN);
 if(target.pathname==='/conta/autorizar-oidc'){
  const consent=await req('/oauth2/consent','POST',{accept:true,oauth_query:target.search.slice(1)},player.cookie);ck(consent.ok,'consent '+label);
  const decision=await consent.json();target=new URL(decision.url??decision.redirect_uri);
 }
 ck(target.origin+target.pathname===callback&&target.searchParams.get('state')===state&&!!target.searchParams.get('code'),'exact dota86-dev callback '+label);
 const basic='Basic '+Buffer.from(p.clientId+':'+p.clientSecret).toString('base64');
 const token=await lab.handle(new Request(base+'/oauth2/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded',authorization:basic},body:new URLSearchParams({grant_type:'authorization_code',code:target.searchParams.get('code'),redirect_uri:callback,code_verifier:verifier,resource:p.resource})}));
 ck(token.ok,'code exchange '+label);
 const tokens=await token.json(),keys=await(await req('/jwks')).json();
 const id=await jwtVerify(tokens.id_token,createLocalJWKSet(keys),{issuer:base,audience:p.clientId,algorithms:['RS256']});
 ck(id.payload.sub===player.id&&id.payload.nonce===nonce,'signed ID token '+label);
 const info=await(await lab.handle(new Request(base+'/oauth2/userinfo',{headers:{authorization:'Bearer '+tokens.access_token}}))).json();
 const inspect=await lab.handle(new Request(base+'/oauth2/introspect',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded',authorization:basic},body:new URLSearchParams({token:tokens.access_token,token_type_hint:'access_token'})}));
 ck(inspect.ok,'introspection by the Dota86 client itself '+label);
 const proof=await inspect.json(),aud=Array.isArray(proof.aud)?proof.aud:[proof.aud];
 // Mesmas condições de api/game/federation.py check_proof
 ck(proof.active===true&&proof.client_id===p.clientId&&aud.includes(p.resource)&&SCOPES.split(' ').every(s=>(proof.scope??'').split(' ').includes(s))&&typeof proof.sub==='string'&&proof.sub===player.id&&Number.isInteger(proof.identity_revision)&&proof.identity_revision>=0&&typeof proof.exp==='number'&&proof.exp>Date.now()/1000,'Dota86 check_proof contract '+label);
 return {info,proof};
}
try{
 const admin=await account('Synthetic Admin','dota86-admin@example.invalid');
 lab.db.prepare('INSERT INTO site_role_grants VALUES (?,?,?,?,?,NULL)').run('fixture-admin',admin.id,'admin',null,Date.now());
 const enroll=await req('/two-factor/enable','POST',{password:admin.password,method:'totp'},admin.cookie);ck(enroll.ok,'official MFA enrollment');
 const setup=await enroll.json(),key=new TextDecoder().decode(base32.decode(new URL(setup.totpURI).searchParams.get('secret'))),otp=createOTP(key);
 const mfa=await req('/two-factor/verify-totp','POST',{code:await otp.totp(),trustDevice:false},admin.cookie);ck(mfa.ok,'official MFA confirmation');
 admin.cookie=jar(mfa);
 const player=await account('Synthetic Player','dota86-player@example.invalid');
 ck(!(await lab.provisionDota86({cookie:player.cookie})).ok,'non-admin cannot provision');
 ck((await lab.dota86Status({cookie:admin.cookie})).state==='not_started','status before provision');
 const p=await lab.provisionDota86({cookie:admin.cookie});
 ck(p.ok&&p.status==='completed'&&typeof p.clientSecret==='string'&&p.clientSecret.length>=32,'one-time Dota86 client provision');
 ck(p.resource===ORIGIN+'/api/internal/dota86-wallet/v1'&&p.issuer===base&&p.redirect==='https://dota86-dev.marizverso.com/api/auth/federation/callback','resource, issuer and callback');
 ck((await lab.provisionDota86({cookie:admin.cookie})).status==='review_existing','second provision refused');
 ck(lab.db.prepare("SELECT 1 FROM audit_events WHERE actor_id=? AND action='dota86.provision'").get(admin.id),'admin audit');
 // Sem aprovação de playtester: qualquer conta entra (decisão do dono), claim false
 const a=await login(p,player,'ordinary account');
 ck(a.proof.marizverso_playtester===false&&a.info.marizverso_playtester===false,'no approval => marizverso_playtester false');
 // Com aprovação vigente (DEC-001): claim true no próximo token
 lab.db.prepare("INSERT INTO playtest_applications VALUES ('fixture-app',?,'approved','fixture-notice-v1',?,?,?,?)").run(player.id,Date.now(),Date.now(),admin.id,Date.now());
 const b=await login(p,player,'approved playtester');
 ck(b.proof.marizverso_playtester===true&&b.info.marizverso_playtester===true,'approval => marizverso_playtester true');
 lab.db.prepare("UPDATE playtest_applications SET status='revoked',updated_at=? WHERE id='fixture-app'").run(Date.now());
 const c=await login(p,player,'revoked playtester');
 ck(c.proof.marizverso_playtester===false,'revoked => false on next token');
 // Origem de retorno exata: outra URL é recusada
 const bad=new URLSearchParams({client_id:p.clientId,redirect_uri:'https://dota86.marizverso.com/api/auth/federation/callback',response_type:'code',scope:SCOPES,resource:p.resource,code_challenge:createHash('sha256').update('x'.repeat(48)).digest('base64url'),code_challenge_method:'S256',state:'s'});
 const r=await req('/oauth2/authorize?'+bad,'GET',undefined,player.cookie);
 ck(r.status>=400||!(r.headers.get('location')??'').startsWith('https://dota86.marizverso.com'),'unregistered callback refused');
 ck(lab.db.prepare('PRAGMA foreign_key_check').all().length===0,'database integrity');
} catch(e){console.error('FAIL',JSON.stringify({last:checks.at(-1),name:e.name,message:e.message?.slice(0,200)}));process.exitCode=1}
finally{lab.close()}
renameSync(STAGING_DB,new URL('./data/dota86-identity-qa.sqlite',import.meta.url));
if(!process.exitCode)console.log(JSON.stringify({status:'PASS_DOTA86_IDENTITY',count:checks.length,checks}));
