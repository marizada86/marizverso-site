import {createAccountLab,ORIGIN,QA_DB} from './domain/account-lab.mjs';
import {createAdminLab} from './domain/admin-lab.mjs';
import {createPlaytestLab} from './domain/playtest-lab.mjs';
import {createOTP} from '@better-auth/utils/otp';
import {base32} from '@better-auth/utils/base32';
import {randomBytes,createHash} from 'node:crypto';
import {existsSync,writeFileSync} from 'node:fs';
import {jwtVerify,createLocalJWKSet} from 'jose';
const checks=[];function ck(v,l){if(!v)throw Error('Assertion: '+l);checks.push(l)}
if(existsSync(QA_DB))throw Error('Prior identity QA exists');
const lab=await createAccountLab({qa:true}),admin=createAdminLab(lab),program=createPlaytestLab(lab);
const base=ORIGIN+'/api/account-auth';
const req=(path,method='GET',body,cookie='')=>lab.handle(new Request(path.startsWith('http:')?path:base+path,{method,headers:{origin:ORIGIN,...(cookie?{cookie}:{}),...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})}));
const jar=(res)=>res.headers.getSetCookie().map(x=>x.split(';',1)[0]).filter(x=>!x.endsWith('=')).join('; ');
async function account(name,email){
 const password=randomBytes(8).toString('hex');
 ck((await req('/sign-up/email','POST',{name,email,password,acceptPrivacy:true})).ok,'ordinary signup '+name);
 const mail=lab.inbox.findLast(x=>x.recipient===email&&x.kind==='verification');
 ck([200,302,303].includes((await req(mail.url)).status),'ordinary verification '+name);
 const login=await req('/sign-in/email','POST',{email,password});ck(login.ok,'ordinary signin '+name);
 const cookie=jar(login),me=await(await req('/get-session','GET',undefined,cookie)).json();ck(me.user.emailVerified,'ordinary identity '+name);
 return {id:me.user.id,email,password,cookie};
}
try{
 const reviewer=await account('Reviewer','reviewer-10b@example.invalid'),player=await account('Player','player-10b@example.invalid');
 lab.db.prepare('INSERT INTO site_role_grants VALUES (?,?,?,?,?,NULL)').run('fixture-reviewer',reviewer.id,'playtest_reviewer',null,Date.now());
 const enroll=await req('/two-factor/enable','POST',{password:reviewer.password,method:'totp'},reviewer.cookie);
 ck(enroll.ok,'official TOTP enrollment');const setup=await enroll.json();ck(typeof setup.totpURI==='string'&&setup.backupCodes.length>0,'official authenticator URI and backup codes');
 const key=new TextDecoder().decode(base32.decode(new URL(setup.totpURI).searchParams.get('secret'))),otp=createOTP(key);
 const confirmed=await req('/two-factor/verify-totp','POST',{code:await otp.totp(),trustDevice:false},reviewer.cookie);
 ck(confirmed.ok,'official enrollment verification');reviewer.cookie=jar(confirmed);
 let me=await(await req('/get-session','GET',undefined,reviewer.cookie)).json();ck(me.user.twoFactorEnabled&&me.user.mfaVerified,'official confirmed session assurance');
 ck((await req('/sign-out','POST',{},reviewer.cookie)).ok,'ordinary signout');
 const again=await req('/sign-in/email','POST',{email:reviewer.email,password:reviewer.password});const challenge=await again.json();
 ck(again.ok&&challenge.twoFactorRequired===true,'official MFA challenge on ordinary login');
 const second=await req('/two-factor/verify-totp','POST',{code:await otp.totp(),trustDevice:false},jar(again));
 ck(second.ok,'official MFA challenge verification');reviewer.cookie=jar(second);
 me=await(await req('/get-session','GET',undefined,reviewer.cookie)).json();ck(me.user.id===reviewer.id&&me.user.mfaVerified,'same central identity with MFA session');
 const application=await program.apply({cookie:player.cookie},true);ck(application.ok,'ordinary Playtest application');
 const queue=await admin.reviewQueue({cookie:reviewer.cookie});ck(queue.ok&&queue.rows.length===1,'MFA staff queue');
 ck((await admin.decide({cookie:reviewer.cookie},application.applicationId,'approved','requirements_met')).ok,'MFA staff review');
 ck((await program.status({cookie:player.cookie})).status==='approved','same central applicant approved');
 const discovery=await req('/.well-known/openid-configuration');ck(discovery.ok,'official OIDC discovery');
 const metadata=await discovery.json();ck(metadata.issuer===base&&metadata.authorization_endpoint?.startsWith(base)&&metadata.token_endpoint?.startsWith(base)&&metadata.jwks_uri?.startsWith(base),'fixed issuer and endpoints');
 ck(metadata.id_token_signing_alg_values_supported.includes('RS256'),'RS256 metadata');
 const jwks=await req('/jwks');ck(jwks.ok&&Array.isArray((await jwks.json()).keys),'official public JWKS');

 // Positive protocol fixture only. The registered reserved HTTPS callback is never contacted.
 const callback='https://ruth-identity-qa.invalid/callback';
 const client=await lab.fixtureFramework.api.adminCreateOAuthClient({headers:new Headers({cookie:reviewer.cookie}),body:{client_name:'Ruth identity QA',application_type:'web',redirect_uris:[callback],scope:'openid profile email',grant_types:['authorization_code'],response_types:['code'],token_endpoint_auth_method:'client_secret_basic',require_pkce:true,skip_consent:false}});
 ck(typeof client.client_id==='string'&&typeof client.client_secret==='string','official confidential fixture client registration');
 const verifier=randomBytes(48).toString('base64url'),state=randomBytes(24).toString('base64url'),nonce=randomBytes(24).toString('base64url');
 const query=new URLSearchParams({client_id:client.client_id,redirect_uri:callback,response_type:'code',scope:'openid profile email',code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256',state,nonce});
 const authz=await req('/oauth2/authorize?'+query,'GET',undefined,player.cookie);
 ck([302,303].includes(authz.status),'official authorization redirect');
 const consentURL=new URL(authz.headers.get('location'),ORIGIN);ck(consentURL.pathname==='/conta/autorizar-oidc','official consent route');
 const consent=await req('/oauth2/consent','POST',{accept:true,oauth_query:consentURL.search.slice(1)},player.cookie);
 ck(consent.ok,'official positive consent');
 const decision=await consent.json(),target=new URL(decision.url??decision.redirect_uri);
 ck(target.origin+target.pathname===callback&&target.searchParams.get('state')===state&&!!target.searchParams.get('code'),'authorized callback and state');
 const body=new URLSearchParams({grant_type:'authorization_code',code:target.searchParams.get('code'),redirect_uri:callback,code_verifier:verifier});
 const token=await lab.handle(new Request(base+'/oauth2/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded',authorization:'Basic '+Buffer.from(client.client_id+':'+client.client_secret).toString('base64')},body}));
 ck(token.ok,'official authorization code exchange');
 const tokens=await token.json(),keys=await(await req('/jwks')).json();
 const validated=await jwtVerify(tokens.id_token,createLocalJWKSet(keys),{issuer:metadata.issuer,audience:client.client_id,algorithms:['RS256']});
 ck(validated.payload.sub===player.id&&validated.payload.nonce===nonce,'verified issuer subject equals central identity and nonce');
 const info=await lab.handle(new Request(base+'/oauth2/userinfo',{headers:{authorization:'Bearer '+tokens.access_token}}));
 ck(info.ok&&(await info.json()).sub===player.id,'official userinfo same central subject');
 ck(lab.db.prepare('PRAGMA foreign_key_check').all().length===0,'database constraints');
 const result={status:'PASS_OFFICIAL_LOCAL_IDENTITY_PRIMITIVES',count:checks.length,checks,scope:'Synthetic ordinary MFA and official provider metadata. Official registered fixture client consent, code, JWT and userinfo. No real Google, native Launcher or Django/Authlib end-to-end.'};
 writeFileSync(new URL('./IDENTIDADE-RESULTADO.json',import.meta.url),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}catch(e){console.error('FAIL_IDENTITY',JSON.stringify({last:checks.at(-1),name:e.name,status:typeof e.status==='string'?e.status:undefined,code:typeof e.body?.code==='string'?e.body.code:undefined,assertion:e.message?.startsWith('Assertion:')?e.message:undefined}));process.exitCode=1}
finally{lab.close()}
