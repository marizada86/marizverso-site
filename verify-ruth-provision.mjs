import {randomBytes,createHash} from 'node:crypto';
import {existsSync,renameSync,writeFileSync} from 'node:fs';
import {createOTP} from '@better-auth/utils/otp';
import {base32} from '@better-auth/utils/base32';
import {jwtVerify,createLocalJWKSet} from 'jose';
process.env.MZ_RUNTIME_PROFILE='staging';
process.env.MZ_PUBLIC_ORIGIN='https://dev.marizverso.com';
process.env.MZ_RUTH_ORIGIN='https://dev-ruth.marizverso.com';
delete process.env.MZ_LOCAL_WEB_QA;
const {createAccountLab,ORIGIN,STAGING_DB,LOCAL_DB}=await import('./domain/account-lab.mjs');
const checks=[];function ck(v,l){if(!v)throw Error('Assertion '+l);checks.push(l)}
if(existsSync(STAGING_DB)||existsSync(LOCAL_DB))throw Error('Fresh synthetic candidate required');
const lab=await createAccountLab(),base=ORIGIN+'/api/account-auth';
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
try{
 const admin=await account('Synthetic Admin','ruth-provision-admin@example.invalid');
 // Synthetic fixture role only; this is not a bootstrap method for real staff.
 lab.db.prepare('INSERT INTO site_role_grants VALUES (?,?,?,?,?,NULL)').run('fixture-admin',admin.id,'admin',null,Date.now());
 const enroll=await req('/two-factor/enable','POST',{password:admin.password,method:'totp'},admin.cookie);ck(enroll.ok,'official MFA enrollment');
 const setup=await enroll.json(),key=new TextDecoder().decode(base32.decode(new URL(setup.totpURI).searchParams.get('secret'))),otp=createOTP(key);
 const mfa=await req('/two-factor/verify-totp','POST',{code:await otp.totp(),trustDevice:false},admin.cookie);ck(mfa.ok,'official MFA confirmation');
 admin.cookie=jar(mfa);const a=await(await req('/get-session','GET',undefined,admin.cookie)).json();ck(a.user.mfaVerified,'MFA assurance');
 const provision=await lab.provisionRuthIdentity({cookie:admin.cookie});
 ck(provision.ok&&provision.status==='completed'&&typeof provision.clientSecret==='string','official fixed Ruth client/resource provision');
 ck(provision.resource===ORIGIN+'/api/internal/ruth-identity/v1','dedicated identity audience');
 ck(lab.db.prepare("SELECT 1 FROM audit_events WHERE actor_id=? AND action='ruth.identity.provision'").get(admin.id),'ordinary admin audit');
 const player=await account('Synthetic Player','ruth-provision-player@example.invalid');
 const callback='https://dev-ruth.marizverso.com/api/auth/federation/callback',verifier=randomBytes(48).toString('base64url'),state=randomBytes(24).toString('base64url'),nonce=randomBytes(24).toString('base64url');
 const query=new URLSearchParams({client_id:provision.clientId,redirect_uri:callback,response_type:'code',scope:'openid profile email',resource:provision.resource,code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256',state,nonce});
 const authz=await req('/oauth2/authorize?'+query,'GET',undefined,player.cookie);ck([302,303].includes(authz.status),'official authorization redirect');
 const consentURL=new URL(authz.headers.get('location'),ORIGIN);ck(consentURL.pathname==='/conta/autorizar-oidc','explicit consent');
 const consent=await req('/oauth2/consent','POST',{accept:true,oauth_query:consentURL.search.slice(1)},player.cookie);ck(consent.ok,'ordinary consent approval');
 const decision=await consent.json(),target=new URL(decision.url??decision.redirect_uri);
 ck(target.origin+target.pathname===callback&&target.searchParams.get('state')===state&&!!target.searchParams.get('code'),'exact approved callback, not contacted');
 const basic='Basic '+Buffer.from(provision.clientId+':'+provision.clientSecret).toString('base64');
 const token=await lab.handle(new Request(base+'/oauth2/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded',authorization:basic},body:new URLSearchParams({grant_type:'authorization_code',code:target.searchParams.get('code'),redirect_uri:callback,code_verifier:verifier,resource:provision.resource})}));
 ck(token.ok,'official code exchange');
 const tokens=await token.json(),keys=await(await req('/jwks')).json();
 const validated=await jwtVerify(tokens.id_token,createLocalJWKSet(keys),{issuer:base,audience:provision.clientId,algorithms:['RS256']});
 ck(validated.payload.sub===player.id&&validated.payload.nonce===nonce,'official signed ID token same central subject');
 const info=await lab.handle(new Request(base+'/oauth2/userinfo',{headers:{authorization:'Bearer '+tokens.access_token}}));ck(info.ok&&(await info.json()).sub===player.id,'official userinfo same subject');
 const inspect=await lab.handle(new Request(base+'/oauth2/introspect',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded',authorization:basic},body:new URLSearchParams({token:tokens.access_token,token_type_hint:'access_token'})}));
 ck(inspect.ok,'official introspection');
 const proof=await inspect.json(),aud=Array.isArray(proof.aud)?proof.aud:[proof.aud];
 ck(proof.active===true&&proof.sub===player.id&&aud.includes(provision.resource)&&Number.isInteger(proof.identity_revision)&&proof.identity_revision>=0&&typeof proof.exp==='number'&&proof.exp>Date.now()/1000,'Ruth identity-only introspection contract');
 ck(new Set(proof.scope.split(' ')).size===3&&['openid','profile','email'].every(s=>proof.scope.split(' ').includes(s)),'least privilege identity scopes');
 // JWT access tokens are self-contained; official provider does not support individual RFC7009 revocation.
 ck((await req('/sign-out','POST',{},player.cookie)).ok,'ordinary central sign-out');
 // Standard relying-party lifecycle observation: the official introspection endpoint reports the ended session.
 const afterLogout=await lab.handle(new Request(base+'/oauth2/introspect',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded',authorization:basic},body:new URLSearchParams({token:tokens.access_token,token_type_hint:'access_token'})}));
 ck(afterLogout.ok&&(await afterLogout.json()).active===false,'official introspection marks centrally ended session inactive');
 ck(lab.db.prepare('PRAGMA foreign_key_check').all().length===0,'database integrity');
} catch(e){console.error('FAIL',JSON.stringify({last:checks.at(-1),name:e.name,assertion:e.message?.startsWith('Assertion ')?e.message:undefined}));process.exitCode=1}
finally{lab.close()}
renameSync(STAGING_DB,new URL('./data/ruth-provision-qa.sqlite',import.meta.url));
if(!process.exitCode){writeFileSync(new URL('./RUTH-PROVISION-RESULTADO.json',import.meta.url),JSON.stringify({status:'PASS_OFFICIAL_STAGING_PROVISION_IN_PROCESS',count:checks.length,checks,network:false,realCallback:false,individualJwtRevocation:'UNSUPPORTED_BY_OFFICIAL_PROVIDER',ruthLogoutRuntime:false},null,2));console.log('PASS',checks.length)}
