// B-003: staff roles require two-step verification (synthetic QA database only).
import {createAccountLab,ORIGIN,QA_DB} from './domain/account-lab.mjs';
import {createAdminLab} from './domain/admin-lab.mjs';
import {createOTP} from '@better-auth/utils/otp';
import {base32} from '@better-auth/utils/base32';
import {randomBytes} from 'node:crypto';
import {existsSync,rmSync,mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
const checks=[];function ck(v,l){if(!v)throw Error('Assertion: '+l);checks.push(l)}
mkdirSync(dirname(QA_DB),{recursive:true});
for(const f of [QA_DB,QA_DB+'-wal',QA_DB+'-shm'])if(existsSync(f))rmSync(f);
const lab=await createAccountLab({qa:true}),admin=createAdminLab(lab);
const base=ORIGIN+'/api/account-auth';
const req=(path,method='GET',body,cookie='')=>lab.handle(new Request(path.startsWith('http')?path:base+path,{method,headers:{origin:ORIGIN,...(cookie?{cookie}:{}),...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})}));
const jar=res=>res.headers.getSetCookie().map(x=>x.split(';',1)[0]).filter(x=>!x.endsWith('=')).join('; ');
const H=c=>new Headers({cookie:c});
async function account(name,email){
 const password=randomBytes(8).toString('hex');
 ck((await req('/sign-up/email','POST',{name,email,password,acceptPrivacy:true})).ok,'signup '+name);
 const mail=lab.inbox.findLast(x=>x.recipient===email&&x.kind==='verification');
 ck([200,302,303].includes((await req(mail.url)).status),'verification '+name);
 const login=await req('/sign-in/email','POST',{email,password});ck(login.ok,'signin '+name);
 const cookie=jar(login),me=await(await req('/get-session','GET',undefined,cookie)).json();
 return {id:me.user.id,email,password,cookie};
}
async function enrollMfa(u){
 const enroll=await(await req('/two-factor/enable','POST',{password:u.password,method:'totp'},u.cookie)).json();
 const otp=createOTP(new TextDecoder().decode(base32.decode(new URL(enroll.totpURI).searchParams.get('secret'))));
 const mfa=await req('/two-factor/verify-totp','POST',{code:await otp.totp(),trustDevice:false},u.cookie);ck(mfa.ok,'MFA '+u.email);u.cookie=jar(mfa);u.otp=otp;
}
try{
 const op=await account('Admin','admin-staff@example.invalid'),cand=await account('Candidate','candidate-staff@example.invalid'),legacy=await account('Legacy','legacy-staff@example.invalid');
 lab.db.prepare('INSERT INTO site_role_grants VALUES (?,?,?,?,?,NULL)').run('fixture-admin',op.id,'admin',null,Date.now());
 await enrollMfa(op);

 // Grant: refused while the target has no MFA enrolled, accepted after enrollment.
 const refused=await admin.setTeamRole(H(op.cookie),cand.id,'playtest_reviewer','grant');
 ck(refused.ok===false&&/duas etapas/.test(refused.message),'grant refused to account without MFA');
 ck(!lab.db.prepare("SELECT 1 FROM site_role_grants WHERE user_id=?").get(cand.id),'no role row written when refused');
 ck(!lab.db.prepare("SELECT 1 FROM audit_events WHERE subject_id=? AND action LIKE 'role.grant.%'").get(cand.id),'refusal does not audit a grant');
 await enrollMfa(cand);
 const granted=await admin.setTeamRole(H(op.cookie),cand.id,'playtest_reviewer','grant');
 ck(granted.ok&&granted.changed,'grant accepted after MFA enrollment');
 ck(lab.db.prepare("SELECT 1 FROM audit_events WHERE subject_id=? AND action='role.grant.playtest_reviewer'").get(cand.id),'grant audited');
 ck(admin.staffMfaPending(cand.id)===false,'enrolled staff has no pending MFA notice');
 ck((await admin.reviewQueue(H(cand.cookie))).ok===false,'playtest_reviewer role alone cannot list Playtest applications (admin only)');
 ck((await admin.decide(H(cand.cookie),'no-such-application','approved','requirements_met')).ok===false,'playtest_reviewer role alone cannot decide applications');
 ck((await admin.reviewQueue(H(op.cookie))).ok,'admin with MFA session reaches the application queue');

 // Staff session without MFA verification cannot act.
 const fresh=await req('/sign-in/email','POST',{email:cand.email,password:cand.password});
 const freshBody=await fresh.clone().json().catch(()=>({}));
 ck(freshBody?.twoFactorRequired===true,'staff sign-in asks for TOTP');
 ck((await admin.reviewQueue(H(jar(fresh)))).ok===false,'new staff login without TOTP cannot reach review queue');

 // Revocation does not require MFA on the target.
 ck((await admin.setTeamRole(H(op.cookie),cand.id,'playtest_reviewer','revoke')).changed,'revoke works');

 // Pre-existing role without MFA (legacy/fixture): flagged and blocked.
 lab.db.prepare('INSERT INTO site_role_grants VALUES (?,?,?,?,?,NULL)').run('fixture-legacy',legacy.id,'playtest_reviewer',null,Date.now());
 ck(admin.staffMfaPending(legacy.id)===true,'legacy staff without MFA is flagged');
 ck((await admin.reviewQueue(H(legacy.cookie))).ok===false,'legacy staff without MFA cannot reach review queue');
 ck(admin.staffMfaPending(op.id)===false,'MFA admin not flagged');

 // Non-admin cannot grant even to an MFA account.
 ck((await admin.setTeamRole(H(legacy.cookie),cand.id,'staff','grant')).ok===false,'non-admin cannot grant');
 ck(lab.inbox.every(x=>x.recipient.endsWith('@example.invalid')),'only synthetic recipients');
 console.log(JSON.stringify({result:'PASS',checks:checks.length}));
}catch(error){console.error(JSON.stringify({result:'FAIL',after:checks.at(-1),error:error.message}));process.exitCode=1}
