// PLAN-LOGIN-GOOGLE F2: sessão social de conta com MFA fica pendente até o TOTP (banco de QA sintético).
// Uma sessão do Google não pode ser criada sem o Google; o estado equivalente é "sessão válida sem linha em
// local_mfa_sessions", obtido aqui apagando a marca de uma sessão recém-verificada.
import {createAccountLab,ORIGIN,QA_DB} from './domain/account-lab.mjs';
import {createOTP} from '@better-auth/utils/otp';
import {base32} from '@better-auth/utils/base32';
import {randomBytes} from 'node:crypto';
import {existsSync,rmSync,mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
const checks=[];function ck(v,l){if(!v)throw Error('Assertion: '+l);checks.push(l)}
mkdirSync(dirname(QA_DB),{recursive:true});
for(const f of [QA_DB,QA_DB+'-wal',QA_DB+'-shm'])if(existsSync(f))rmSync(f);
const lab=await createAccountLab({qa:true});
const base=ORIGIN+'/api/account-auth';
const req=(path,method='GET',body,cookie='')=>lab.handle(new Request(path.startsWith('http')?path:base+path,{method,headers:{origin:ORIGIN,...(cookie?{cookie}:{}),...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})}));
const jar=res=>res.headers.getSetCookie().map(x=>x.split(';',1)[0]).filter(x=>!x.endsWith('=')).join('; ');
try{
 const email='social-mfa@example.invalid',password=randomBytes(8).toString('hex');
 ck((await req('/sign-up/email','POST',{name:'Social',email,password,acceptPrivacy:true})).ok,'signup');
 const mail=lab.inbox.findLast(x=>x.recipient===email&&x.kind==='verification');
 ck([200,302,303].includes((await req(mail.url)).status),'verification');
 let login=await req('/sign-in/email','POST',{email,password});ck(login.ok,'signin');
 let cookie=jar(login);
 const enroll=await(await req('/two-factor/enable','POST',{password,method:'totp'},cookie)).json();
 const otp=createOTP(new TextDecoder().decode(base32.decode(new URL(enroll.totpURI).searchParams.get('secret'))));
 const first=await req('/two-factor/verify-totp','POST',{code:await otp.totp(),trustDevice:false},cookie);ck(first.ok,'enrollment verified');cookie=jar(first);
 let me=await(await req('/get-session','GET',undefined,cookie)).json();
 ck(me?.user?.twoFactorEnabled&&me.user.mfaVerified,'baseline: password+TOTP session is assured');
 const sid=lab.db.prepare('SELECT session_id FROM local_mfa_sessions WHERE user_id=?').get(me.user.id).session_id;

 // Estado de uma sessão social: válida, mas sem verificação de segundo fator.
 // Sessão antiga (sem marca de pendente, sem MFA verificado) continua usável: só login social fica pendente.
 lab.db.prepare('DELETE FROM local_mfa_sessions WHERE session_id=?').run(sid);
 me=await(await req('/get-session','GET',undefined,cookie)).json();
 ck(me?.user?.twoFactorEnabled===true&&me.user.mfaVerified===false,'non-social session without MFA mark is not made pending');
 ck((await req('/update-user','POST',{name:'Social'},cookie)).ok,'non-social session keeps working');
 lab.db.prepare('INSERT INTO local_mfa_pending VALUES (?,?,?)').run(sid,me.user.id,Date.now());
 me=await(await req('/get-session','GET',undefined,cookie)).json();
 ck(me===null||me.user===null||me.user===undefined,'pending session is anonymous in get-session');
 const blocked=await req('/update-user','POST',{name:'Intruso'},cookie);
 ck(blocked.status===401,'pending session cannot update the profile');
 ck((await blocked.json()).code==='mfa_required','pending block names mfa_required');
 ck(lab.db.prepare('SELECT name FROM auth_users WHERE email=?').get(email).name==='Social','profile unchanged while pending');
 const authorize=await req('/oauth2/authorize?client_id=x&sig=y','GET',undefined,cookie);
 ck(authorize.status===303&&(authorize.headers.get('location')??'').includes('/conta/mfa-desafio'),'pending session is sent to the challenge at authorize');
 ck((await req('/two-factor/enable','POST',{password,method:'totp'},cookie)).status===401,'pending session cannot re-enroll');
 ck((await req('/request-password-reset','POST',{email},cookie)).status!==401,'pending browser can still start a password reset');
 ck((await req('/send-verification-email','POST',{email},cookie)).status!==401,'pending browser can still resend verification');

 // Código errado não promove a sessão.
 const bad=await req('/two-factor/verify-totp','POST',{code:'000000',trustDevice:false},cookie);
 ck(!bad.ok,'wrong TOTP is refused');
 ck(!lab.db.prepare('SELECT 1 FROM local_mfa_sessions WHERE session_id=?').get(sid),'wrong TOTP leaves the session pending');

 // Código certo promove a MESMA sessão.
 const good=await req('/two-factor/verify-totp','POST',{code:await otp.totp(),trustDevice:false},cookie);
 ck(good.ok,'right TOTP accepted on the existing session');
 ck(lab.db.prepare('SELECT 1 FROM local_mfa_sessions WHERE session_id=?').get(sid),'existing session now carries MFA assurance');
 const after=jar(good)||cookie;
 me=await(await req('/get-session','GET',undefined,after)).json();
 ck(me?.user?.mfaVerified===true,'session is assured after the challenge');
 ck((await req('/update-user','POST',{name:'Social Ok'},after)).ok,'assured session can use the account again');

 // Sem sessão nenhuma, verify-totp continua sem efeito (não vira atalho de login).
 const anon=await req('/two-factor/verify-totp','POST',{code:await otp.totp(),trustDevice:false});
 ck(!anon.ok,'verify-totp without any session or challenge cookie is refused');
 console.log(JSON.stringify({result:'PASS',checks:checks.length}));
}catch(error){console.error(JSON.stringify({result:'FAIL',after:checks.at(-1),error:error.message}));process.exitCode=1}
