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
 // F2b: conta só com Google (sem senha) ativa o autenticador sem senha, com login recente; quem tem senha continua digitando.
 const gmail='google-only@example.invalid',gpass=randomBytes(8).toString('hex');
 ck((await req('/sign-up/email','POST',{name:'Gonly',email:gmail,password:gpass,acceptPrivacy:true})).ok,'signup google-only');
 const gmail1=lab.inbox.findLast(x=>x.recipient===gmail&&x.kind==='verification');
 ck([200,302,303].includes((await req(gmail1.url)).status),'verification google-only');
 const gl=await req('/sign-in/email','POST',{email:gmail,password:gpass});ck(gl.ok,'signin google-only');
 const gcookie=jar(gl);
 let gme=(await(await req('/get-session','GET',undefined,gcookie)).json()).user;
 const gid=gme.id;
 ck(gme.hasPassword===true,'account with password reports hasPassword=true');
 ck((await req('/two-factor/enable','POST',{method:'totp'},gcookie)).status!==200,'account WITH password cannot enable 2FA without the password');
 // vira conta só-Google: tira a senha, mantém a sessão
 lab.db.prepare("UPDATE auth_accounts SET password=NULL WHERE userId=? AND providerId='credential'").run(gid);
 gme=(await(await req('/get-session','GET',undefined,gcookie)).json()).user;
 ck(gme.hasPassword===false,'account without password reports hasPassword=false');
 // sessão antiga (>10 min): recusa e pede novo login
 const sidG=lab.db.prepare('SELECT id FROM auth_sessions WHERE userId=?').get(gid).id;
 lab.db.prepare('UPDATE auth_sessions SET createdAt=? WHERE id=?').run(Date.now()-11*60*1000,sidG);
 const stale=await req('/two-factor/enable','POST',{method:'totp'},gcookie);
 ck(stale.status===401&&(await stale.json()).code==='reauth_required','passwordless enable refused with an old session');
 ck(!lab.db.prepare('SELECT 1 FROM auth_two_factor WHERE userId=?').get(gid),'nothing enabled after the refusal');
 // sessão recente: ativa sem senha, confirma o primeiro código e recebe o aviso
 lab.db.prepare('UPDATE auth_sessions SET createdAt=? WHERE id=?').run(Date.now()-60*1000,sidG);
 const ge=await req('/two-factor/enable','POST',{method:'totp'},gcookie);
 ck(ge.ok,'passwordless enable accepted with a recent session');
 const gset=await ge.json();ck(typeof gset.totpURI==='string'&&gset.backupCodes.length>0,'authenticator key and backup codes returned');
 const gotp=createOTP(new TextDecoder().decode(base32.decode(new URL(gset.totpURI).searchParams.get('secret'))));
 await new Promise(r=>setTimeout(r,11000)); // limitador do Better Auth em /two-factor/*: 3 chamadas por 10 s
 const gv=await req('/two-factor/verify-totp','POST',{code:await gotp.totp(),trustDevice:false},gcookie);
 ck(gv.ok,'first authenticator code confirms the enrollment');
 ck(lab.inbox.some(x=>x.recipient===gmail&&x.kind==='mfa-enabled'),'notice e-mail sent when 2FA is turned on');
 const gafter=(await(await req('/get-session','GET',undefined,jar(gv)||gcookie)).json()).user;
 ck(gafter?.twoFactorEnabled===true&&gafter.mfaVerified===true,'enrolled session is assured');
 // criar senha por e-mail (opcional): o link de recuperação cria a credencial
 const rp=await req('/request-password-reset','POST',{email:gmail});ck(rp.ok,'password creation e-mail requested');
 const rmail=lab.inbox.findLast(x=>x.recipient===gmail&&x.kind==='reset');
 const rtoken=new URL(rmail.url).pathname.split('/').pop();
 const newPass=randomBytes(8).toString('hex');
 ck((await req('/reset-password','POST',{token:rtoken,newPassword:newPass})).ok,'password created through the e-mail link');
 ck(lab.db.prepare("SELECT 1 FROM auth_accounts WHERE userId=? AND providerId='credential' AND COALESCE(password,'')<>''").get(gid),'credential account now has a password');
 const relog=await req('/sign-in/email','POST',{email:gmail,password:newPass});
 ck(relog.ok&&(await relog.clone().json()).twoFactorRequired===true,'new password works and still asks for the authenticator');
 // allowPasswordless não pode abrir rotas do plugin que o laboratório não expõe (desativar, regenerar códigos, ler a chave).
 for(const route of ['/two-factor/disable','/two-factor/generate-backup-codes','/two-factor/get-totp-uri','/two-factor/view-backup-codes']){
  const r=await req(route,'POST',{},jar(relog)||gcookie);ck(r.status===404,'route not exposed: '+route+' ('+r.status+')');
 }
 console.log(JSON.stringify({result:'PASS',checks:checks.length}));
}catch(error){console.error(JSON.stringify({result:'FAIL',after:checks.at(-1),error:error.message}));process.exitCode=1}
