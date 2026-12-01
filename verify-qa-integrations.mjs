// B-003: real mail (Resend) allowlist and Google sign-in, offline. Google's token endpoint is simulated; no network, no real credentials.
import {createAccountLab,ORIGIN,QA_DB} from './domain/account-lab.mjs';
import {parseRealMail,parseGoogle} from './domain/qa-integrations.mjs';
import {randomBytes,createHash} from 'node:crypto';
import {createOTP} from '@better-auth/utils/otp';
import {base32} from '@better-auth/utils/base32';
import {existsSync,rmSync,mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
const checks=[];function ck(v,l){if(!v)throw Error('Assertion: '+l);checks.push(l)}
const throws=(f,l)=>{try{f()}catch{checks.push(l);return}throw Error('Assertion: '+l)};
mkdirSync(dirname(QA_DB),{recursive:true});
for(const f of [QA_DB,QA_DB+'-wal',QA_DB+'-shm'])if(existsSync(f))rmSync(f);
const OPERATOR='operator@marizverso-qa.test',GUSER='google-player@marizverso-qa.test',OUTSIDER='outsider@marizverso-qa.test';
// Config parsing (formats only; synthetic values).
const key='re_Synthetic'+randomBytes(12).toString('hex');
const realMail=parseRealMail({resend_api_key:key,from:'Marizverso QA <noreply@marizverso-qa.test>',recipients:[OPERATOR,GUSER.toUpperCase()]});
ck(realMail.recipients.includes(GUSER),'recipients normalized to lowercase');
throws(()=>parseRealMail({resend_api_key:'nope',from:'a@b.test',recipients:[OPERATOR]}),'bad Resend key format refused');
throws(()=>parseRealMail({resend_api_key:key,from:'noreply@example.invalid',recipients:[OPERATOR]}),'fixture sender refused');
throws(()=>parseRealMail({resend_api_key:key,from:'a@b.test',recipients:[]}),'empty allowlist refused');
throws(()=>parseRealMail({resend_api_key:key,from:'a@b.test',recipients:['x@example.invalid']}),'fixture recipient refused in real allowlist');
throws(()=>parseRealMail({resend_api_key:key,from:'a@b.test',recipients:['a@b.test','c@d.test','e@f.test','g@h.test','i@j.test','k@l.test']}),'allowlist capped at 5');
const google=parseGoogle({web:{client_id:'123456789-synthetic.apps.googleusercontent.com',client_secret:'GOCSPX-synthetic-'+randomBytes(6).toString('hex')}});
throws(()=>parseGoogle({web:{client_id:'evil.example.com',client_secret:'x'.repeat(20)}}),'non-Google client id refused');
const sent=[];
const lab=await createAccountLab({qa:true,integrations:{realMail,google,transport:{sendMail:async m=>{sent.push(m)}}}});
ck(lab.googleEnabled&&lab.realMailEnabled,'integrations active in fixture');
const base=ORIGIN+'/api/account-auth';
const req=(path,method='GET',body,cookie='')=>lab.handle(new Request(path.startsWith('http')?path:base+path,{method,redirect:'manual',headers:{origin:ORIGIN,...(cookie?{cookie}:{}),...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})}));
const jar=(res,prev='')=>{const m=new Map(prev.split('; ').filter(Boolean).map(x=>[x.split('=')[0],x]));for(const c of res.headers.getSetCookie()){const kv=c.split(';',1)[0];const k=kv.split('=')[0];if(kv.endsWith('='))m.delete(k);else m.set(k,kv)}return [...m.values()].join('; ')};
const realFetch=globalThis.fetch;
try{
 // Real mail: only allowlisted addresses, through the transport; fixtures still use the local inbox.
 const pw=randomBytes(8).toString('hex');
 ck((await req('/sign-up/email','POST',{name:'Operator',email:OPERATOR,password:pw,acceptPrivacy:true})).ok,'allowlisted signup accepted');
 const m=sent.at(-1);
 ck(m&&m.to===OPERATOR&&m.from===realMail.from&&/confirme seu e-mail/.test(m.subject),'verification sent through real transport');
 const link=m.text.match(/https?:\/\/\S+/)?.[0];
 ck(link&&new URL(link).origin===ORIGIN,'real mail link points to the Central origin');
 ck(!JSON.stringify(m).includes(key),'API key never in message');
 ck(!lab.inbox.some(x=>x.recipient===OPERATOR),'real recipient not copied to local inbox');
 ck([200,302,303].includes((await req(link)).status),'real link verifies account');
 ck((await req('/sign-up/email','POST',{name:'Out',email:OUTSIDER,password:pw,acceptPrivacy:true})).status===400,'non-allowlisted real address refused');
 ck(!sent.some(x=>x.to===OUTSIDER),'nothing sent to non-allowlisted address');
 ck((await req('/sign-up/email','POST',{name:'Fix',email:'fixture-int@example.invalid',password:pw,acceptPrivacy:true})).ok&&lab.inbox.some(x=>x.recipient==='fixture-int@example.invalid'),'fixture still uses local inbox');
 const n=sent.length;
 ck((await req('/request-password-reset','POST',{email:OPERATOR,redirectTo:'https://evil.test/x'})).ok,'recovery accepted');
 ck(sent.length===n+1&&new URL(sent.at(-1).text.match(/https?:\/\/\S+/)[0]).origin===ORIGIN,'recovery link stays on Central despite hostile redirect');

 // Google: privacy acceptance, official URL, fixed callback.
 ck((await req('/sign-in/social','POST',{provider:'google'})).status===400,'Google requires privacy acceptance');
 ck((await req('/sign-in/social','POST',{provider:'github',acceptPrivacy:true})).status===400,'only Google provider');
 ck((await req('/sign-in/social','POST',{provider:'google',acceptPrivacy:true,oauth_query:'client_id=forjado&sig=x&exp=1'})).status===400,'Google OIDC: forged oauth_query refused');
 let idClaims=null;
 globalThis.fetch=async(url,init)=>{
  const u=String(url instanceof Request?url.url:url);
  if(u.startsWith('https://oauth2.googleapis.com/token')){
   const b64=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
   return new Response(JSON.stringify({access_token:'synthetic-access',expires_in:3600,token_type:'Bearer',scope:'openid email profile',id_token:b64({alg:'none',typ:'JWT'})+'.'+b64(idClaims)+'.'}),{status:200,headers:{'content-type':'application/json'}});
  }
  if(/^https:\/\/([a-z0-9.]+\.)?(googleapis\.com|google\.com)/.test(u))throw Error('unexpected Google call');
  return realFetch(url,init);
 };
 async function googleLogin(claims,oauthQuery){
  const now=Math.floor(Date.now()/1000);
  idClaims={iss:'https://accounts.google.com',aud:google.clientId,sub:claims.sub,email:claims.email,email_verified:true,name:claims.name,iat:now,exp:now+600};
  const start=await req('/sign-in/social','POST',{provider:'google',acceptPrivacy:true,...(oauthQuery?{oauth_query:oauthQuery}:{})});ck(start.ok,'social start '+claims.sub);
  const body=await start.json(),auth=new URL(body.url);
  ck(auth.origin==='https://accounts.google.com'&&auth.searchParams.get('client_id')===google.clientId&&auth.searchParams.get('redirect_uri')===base+'/callback/google','official Google authorize URL with fixed callback '+claims.sub);
  const cookie=jar(start);
  const cb=await req('/callback/google?code=synthetic-code&state='+encodeURIComponent(auth.searchParams.get('state')),'GET',undefined,cookie);
  return {cb,cookie:jar(cb,cookie),location:cb.headers.get('location')??''};
 }
 const g=await googleLogin({sub:'g-1001',email:GUSER,name:'Google Player'});
 ck([302,303].includes(g.cb.status)&&g.location.startsWith(ORIGIN+'/conta')&&!g.location.includes('err='),'allowlisted Google user signs in');
 // Google a partir da tela de login de um aplicativo (OIDC): o navegador volta ao /oauth2/authorize com a query assinada.
 {
  const opLogin=await req('/sign-in/email','POST',{email:OPERATOR,password:pw});ck(opLogin.ok,'operator password login');
  let opCookie=jar(opLogin);
  const enr=await req('/two-factor/enable','POST',{password:pw,method:'totp'},opCookie);ck(enr.ok,'operator MFA setup');
  const secret=new TextDecoder().decode(base32.decode(new URL((await enr.json()).totpURI).searchParams.get('secret')));
  const ver=await req('/two-factor/verify-totp','POST',{code:await createOTP(secret).totp(),trustDevice:false},opCookie);ck(ver.ok,'operator MFA verified');opCookie=jar(ver,opCookie);
  const cb2='https://dota86-qa.invalid/api/auth/federation/callback';
  const cli=await lab.fixtureFramework.api.adminCreateOAuthClient({headers:new Headers({cookie:opCookie}),body:{client_name:'Dota86 QA',application_type:'web',redirect_uris:[cb2],scope:'openid profile email',grant_types:['authorization_code'],response_types:['code'],token_endpoint_auth_method:'client_secret_basic',require_pkce:true,skip_consent:false}});
  const ver2=randomBytes(48).toString('base64url');
  const authz=base+'/oauth2/authorize?'+new URLSearchParams({client_id:cli.client_id,redirect_uri:cb2,response_type:'code',scope:'openid profile email',code_challenge:createHash('sha256').update(ver2).digest('base64url'),code_challenge_method:'S256',state:'st-1',nonce:'nn-1'});
  const first=await req(authz);
  const loc=first.headers.get('location')??(await first.clone().json().catch(()=>({}))).url;
  const loginUrl=new URL(loc,ORIGIN);ck(loginUrl.pathname==='/conta/entrar-oidc','OIDC login URL for the app');
  const query=loginUrl.search.slice(1);
  const gg=await googleLogin({sub:'g-1001',email:GUSER,name:'Google Player'},query);
  ck([302,303].includes(gg.cb.status)&&gg.location.startsWith(base+'/oauth2/authorize?')&&gg.location.includes('sig='),'Google callback returns to the signed authorize URL');
  const cont=await req(gg.location,'GET',undefined,gg.cookie);
  const cloc=new URL(cont.headers.get('location')??(await cont.clone().json().catch(()=>({}))).url??'/',ORIGIN);
  ck(cloc.pathname==='/conta/autorizar-oidc'||(cloc.origin+cloc.pathname===cb2&&cloc.searchParams.has('code')),'authorize continues to consent/callback with the Google session');
 }
 const me=await(await req('/get-session','GET',undefined,g.cookie)).json();
 ck(me?.user?.email===GUSER&&me.user.emailVerified===true&&me.user.mfaVerified===false,'Google session: verified email, no MFA assurance');
 ck(lab.db.prepare("SELECT 1 FROM site_users WHERE id=? AND status='active' AND email_verified_at IS NOT NULL").get(me.user.id),'Google user projected as verified central identity');
 const outsider=await googleLogin({sub:'g-2002',email:OUTSIDER,name:'Outsider'});
 ck(!lab.db.prepare('SELECT 1 FROM auth_users WHERE email=?').get(OUTSIDER)&&!(await(await req('/get-session','GET',undefined,outsider.cookie)).json())?.user,'non-allowlisted Google account not created');
 const linked=await googleLogin({sub:'g-3003',email:OPERATOR,name:'Operator via Google'});
 ck(!(await(await req('/get-session','GET',undefined,linked.cookie)).json())?.user,'password account is not implicitly linked to Google');
 lab.db.prepare('UPDATE auth_users SET twoFactorEnabled=1 WHERE id=?').run(me.user.id);
 const staffish=await googleLogin({sub:'g-1001',email:GUSER,name:'Google Player'});
 ck(!(await(await req('/get-session','GET',undefined,staffish.cookie)).json())?.user,'account with MFA cannot open a session through Google');
 console.log(JSON.stringify({result:'PASS',checks:checks.length}));
}catch(error){console.error(JSON.stringify({result:'FAIL',after:checks.at(-1),error:error.message}));process.exitCode=1}
finally{globalThis.fetch=realFetch}
