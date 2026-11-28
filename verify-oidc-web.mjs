import {createAccountLab,ORIGIN,QA_DB,LOCAL_DB} from './domain/account-lab.mjs';
import {createOTP} from '@better-auth/utils/otp';
import {base32} from '@better-auth/utils/base32';
import {jwtVerify,createLocalJWKSet} from 'jose';
import {randomBytes,createHash} from 'node:crypto';
import {existsSync,renameSync,writeFileSync} from 'node:fs';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=dirname(fileURLToPath(import.meta.url)),issuer=ORIGIN+'/api/account-auth',callback='https://ruth-account-only-qa.invalid/api/auth/federation/callback',checks=[];
const ck=(v,l)=>{if(!v)throw Error('Assertion: '+l);checks.push(l)};
if(existsSync(QA_DB)||existsSync(LOCAL_DB))throw Error('Require fresh synthetic DBs');
const lab=await createAccountLab({qa:true});
const direct=(path,method='GET',body,cookie='')=>lab.handle(new Request(path.startsWith('http:')?path:issuer+path,{method,headers:{origin:ORIGIN,...(cookie?{cookie}:{}),...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})}));
const jar=res=>res.headers.getSetCookie().map(x=>x.split(';',1)[0]).filter(x=>!x.endsWith('=')).join('; ');
async function account(name,email){
 const password=randomBytes(8).toString('hex');
 ck((await direct('/sign-up/email','POST',{name,email,password,acceptPrivacy:true})).ok,'ordinary signup '+name);
 const m=lab.inbox.findLast(x=>x.recipient===email&&x.kind==='verification');
 ck([200,302,303].includes((await direct(m.url)).status),'ordinary verification '+name);
 const login=await direct('/sign-in/email','POST',{email,password});ck(login.ok,'ordinary login '+name);
 const cookie=jar(login),data=await(await direct('/get-session','GET',undefined,cookie)).json();
 return {email,password,cookie,id:data.user.id};
}
let server,passed=false,client,player;
try{
 const operator=await account('QA operator','oidc-operator@example.invalid');
 const enrollment=await direct('/two-factor/enable','POST',{password:operator.password,method:'totp'},operator.cookie);ck(enrollment.ok,'operator official MFA setup');
 const setup=await enrollment.json(),secret=new TextDecoder().decode(base32.decode(new URL(setup.totpURI).searchParams.get('secret')));
 const verified=await direct('/two-factor/verify-totp','POST',{code:await createOTP(secret).totp(),trustDevice:false},operator.cookie);ck(verified.ok,'operator official MFA verified');
 operator.cookie=jar(verified);
 client=await lab.fixtureFramework.api.adminCreateOAuthClient({headers:new Headers({cookie:operator.cookie}),body:{client_name:'Ruth — QA de identidade',application_type:'web',redirect_uris:[callback],scope:'openid profile email',grant_types:['authorization_code'],response_types:['code'],token_endpoint_auth_method:'client_secret_basic',require_pkce:true,skip_consent:false}});
 ck(!!client.client_id&&!!client.client_secret,'official synthetic client registered');
 player=await account('QA player','oidc-player@example.invalid');
 ck((await direct('/sign-out','POST',{},player.cookie)).ok,'player signed out before web flow');
 lab.close();renameSync(QA_DB,LOCAL_DB);
 server=spawn('cmd.exe',['/d','/c','ABRIR-LOCAL.cmd'],{cwd:root,windowsHide:true,stdio:['ignore','pipe','pipe']});
 await Promise.race([new Promise((res,rej)=>{let status='';server.stdout.on('data',x=>{status+=x;if(status.includes('Ready in'))res()});server.once('exit',()=>rej(Error('server exit')));server.once('error',rej)}),new Promise((_,rej)=>setTimeout(()=>rej(Error('server timeout')),15000).unref())]);
 let cookie='';
 const request=(path,form)=>fetch(path.startsWith('http')?path:ORIGIN+path,{redirect:'manual',headers:{origin:ORIGIN,accept:'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',...(cookie?{cookie}:{}),...(form?{'content-type':'application/x-www-form-urlencoded'}:{})},...(form?{method:'POST',body:new URLSearchParams(form)}:{})});
 function authRequest(){const verifier=randomBytes(48).toString('base64url'),state=randomBytes(24).toString('base64url'),nonce=randomBytes(24).toString('base64url');return {verifier,state,nonce,path:issuer+'/oauth2/authorize?'+new URLSearchParams({client_id:client.client_id,redirect_uri:callback,response_type:'code',scope:'openid profile email',code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256',state,nonce})}}
 async function officialTarget(response){if([302,303].includes(response.status))return response.headers.get('location');if(response.ok){const x=await response.json();if(x.redirect===true&&typeof x.url==='string')return x.url}return null}
 const first=authRequest(),start=await request(first.path),firstTarget=await officialTarget(start);ck(!!firstTarget,'provider official authorization continuation');
 const loginURL=new URL(firstTarget,ORIGIN);ck(loginURL.origin===ORIGIN&&loginURL.pathname==='/conta/entrar-oidc','official signed central login URL');
 const screen=await(await request(loginURL.href)).text();ck(screen.includes('Entrar com Marizverso')&&screen.includes('Ruth — QA de identidade')&&screen.includes('name="oauth_query"'),'central single-account login form');
 const login=await request('/actions/oidc-signin',{email:player.email,password:player.password,oauth_query:loginURL.search.slice(1)});
 ck(login.status===303,'ordinary central password via OIDC form');cookie=jar(login);
 const consentURL=new URL(login.headers.get('location'),ORIGIN);ck(consentURL.origin===ORIGIN&&consentURL.pathname==='/conta/autorizar-oidc','official consent continuation');
 const consentPage=await(await request(consentURL.href)).text();ck(consentPage.includes('Autorizar aplicativo')&&consentPage.includes('name="oauth_query"'),'consent form');
 const approval=await request('/actions/oidc-consent',{oauth_query:consentURL.search.slice(1),decision:'accept'});ck(approval.status===303,'explicit consent in central form');
 const target=new URL(approval.headers.get('location'));ck(target.origin+target.pathname===callback&&target.searchParams.get('state')===first.state&&!!target.searchParams.get('code'),'approved registered callback not followed');
 const token=await fetch(issuer+'/oauth2/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded',authorization:'Basic '+Buffer.from(client.client_id+':'+client.client_secret).toString('base64')},body:new URLSearchParams({grant_type:'authorization_code',code:target.searchParams.get('code'),redirect_uri:callback,code_verifier:first.verifier})});if(!token.ok){const err=await token.clone().json().catch(()=>null);console.log(JSON.stringify({status:token.status,error:typeof err?.error==='string'&&/^[a-z_]+$/.test(err.error)?err.error:undefined,keys:err?Object.keys(err):[]}));}ck(token.ok,'official code exchange over local HTTP');
 const tokens=await token.json(),keys=await(await request('/api/account-auth/jwks')).json();
 const claims=await jwtVerify(tokens.id_token,createLocalJWKSet(keys),{issuer,audience:client.client_id,algorithms:['RS256']});ck(claims.payload.sub===player.id&&claims.payload.nonce===first.nonce,'verified same central issuer and subject');
 const session=await request('/api/account-auth/get-session');ck((await session.json()).user.id===player.id,'central session remains valid');
 const repeat=authRequest(),again=await request(repeat.path),nextTarget=await officialTarget(again),next=new URL(nextTarget,ORIGIN);
 ck(!!nextTarget&&next.origin+next.pathname===callback&&next.searchParams.get('state')===repeat.state&&!!next.searchParams.get('code'),'valid session and existing consent return without new password');
 const result={status:'PASS_CENTRAL_OIDC_WEB_HTTP_FIXTURE',count:checks.length,checks,scope:'Official provider, actual central login and consent forms, callback reserved HTTPS never contacted; no Django RP or external call.'};
 writeFileSync(join(root,'OIDC-WEB-RESULTADO.json'),JSON.stringify(result,null,2));passed=true;console.log(JSON.stringify(result));
}catch(e){console.error('FAIL_OIDC_WEB',JSON.stringify({last:checks.at(-1),name:e.name,assertion:e.message?.startsWith('Assertion:')?e.message:undefined}));process.exitCode=1}
finally{
 if(lab.db.open)lab.close();if(server?.pid&&server.exitCode===null){spawnSync('taskkill',['/PID',String(server.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});if(server.exitCode===null)await once(server,'exit')}
 if(existsSync(LOCAL_DB)){const to=join(root,'data',passed?'oidc-web-qa.sqlite':'oidc-web-qa-failed.sqlite');if(!existsSync(to))renameSync(LOCAL_DB,to)}
}
