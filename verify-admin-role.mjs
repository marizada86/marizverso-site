// PLAN-MZ-ADMIN-PAINEL B-001: grant and removal of the admin role (synthetic staging database).
process.env.MZ_RUNTIME_PROFILE='staging';
process.env.MZ_PUBLIC_ORIGIN='https://dev.marizverso.com';
process.env.MZ_RUTH_ORIGIN='https://dev-ruth.marizverso.com';
process.env.MZ_DOTA86_ORIGIN='https://dota86-dev.marizverso.com';
delete process.env.MZ_LOCAL_WEB_QA;
const {createAccountLab,ORIGIN,STAGING_DB,LOCAL_DB}=await import('./domain/account-lab.mjs');
const {createAdminLab}=await import('./domain/admin-lab.mjs');
import {createOTP} from '@better-auth/utils/otp';
import {base32} from '@better-auth/utils/base32';
import {randomBytes} from 'node:crypto';
import {existsSync,renameSync} from 'node:fs';
const checks=[];function ck(v,l){if(!v)throw Error('Assertion: '+l);checks.push(l)}
if(existsSync(STAGING_DB)||existsSync(LOCAL_DB))throw Error('Fresh synthetic candidate required');
const lab=await createAccountLab(),admin=createAdminLab(lab);
const base=ORIGIN+'/api/account-auth';
const req=(path,method='GET',body,cookie='')=>lab.handle(new Request(path.startsWith('http')?path:base+path,{method,headers:{origin:ORIGIN,...(cookie?{cookie}:{}),...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})}));
const jar=res=>res.headers.getSetCookie().map(x=>x.split(';',1)[0]).filter(x=>!x.endsWith('=')).join('; ');
const H=c=>new Headers({cookie:c});
async function account(name,email){
 const password=randomBytes(8).toString('hex');
 ck((await req('/sign-up/email','POST',{name,email,password,acceptPrivacy:true})).ok,'signup '+name);
 await req(lab.inbox.findLast(x=>x.recipient===email&&x.kind==='verification').url);
 const login=await req('/sign-in/email','POST',{email,password}),cookie=jar(login),me=await(await req('/get-session','GET',undefined,cookie)).json();
 return {id:me.user.id,email,password,cookie};
}
async function enrollMfa(u){
 const enroll=await(await req('/two-factor/enable','POST',{password:u.password,method:'totp'},u.cookie)).json();
 const otp=createOTP(new TextDecoder().decode(base32.decode(new URL(enroll.totpURI).searchParams.get('secret'))));
 const mfa=await req('/two-factor/verify-totp','POST',{code:await otp.totp(),trustDevice:false},u.cookie);ck(mfa.ok,'MFA '+u.email);u.cookie=jar(mfa);
}
const isAdmin=u=>!!lab.db.prepare("SELECT 1 FROM active_role_grants WHERE user_id=? AND role='admin'").get(u.id);
const set=(by,u,mode,confirm=u.email)=>admin.setAdmin(H(by.cookie),u.email,confirm,mode);
try{
 const op=await account('Owner','owner-admin@example.invalid'),second=await account('Second','second-admin@example.invalid'),third=await account('Third','third-admin@example.invalid');
 lab.db.prepare('INSERT INTO site_role_grants VALUES (?,?,?,?,?,NULL)').run('fixture-admin',op.id,'admin',null,Date.now());
 ck((await set(op,second,'grant')).code==='denied','admin without MFA session refused');
 await enrollMfa(op);
 ck((await set(op,second,'grant')).code==='mfa'&&!isAdmin(second),'target without two-step refused');
 await enrollMfa(second);await enrollMfa(third);
 ck((await set(op,second,'grant','other@example.invalid')).code==='confirm','mismatched confirmation refused');
 ck((await set(op,{email:'nobody@example.invalid'},'grant')).code==='account','unknown account refused');
 ck((await set(op,op,'revoke')).code==='self','no self-change');
 ck((await set(second,third,'grant')).code==='denied','non-admin refused');
 ck((await admin.admins(H(third.cookie))).ok===false,'non-admin cannot list admins');
 ck((await admin.setTeamRole(H(op.cookie),second.id,'admin','grant')).ok===false,'team-role path still refuses admin');
 const before=lab.inbox.length;
 let r=await set(op,second,'grant',' Second-Admin@Example.invalid ');
 ck(r.ok&&r.changed&&isAdmin(second),'grant accepted');
 const mails=lab.inbox.slice(before).filter(x=>x.kind==='admin-changed').map(x=>x.recipient).sort();
 ck(JSON.stringify(mails)===JSON.stringify([op.email,second.email].sort()),'admins and target e-mailed');
 ck(lab.db.prepare("SELECT 1 FROM audit_events WHERE subject_id=? AND action='role.grant.admin' AND actor_id=?").get(second.id,op.id),'grant audited');
 ck((await set(op,second,'grant')).changed===false,'repeated grant changes nothing');
 const list=await admin.admins(H(op.cookie));
 ck(list.rows.length===2&&list.rows.find(a=>a.email===op.email).founder&&!list.rows.find(a=>a.email===second.email).founder,'initial admin marked');
 ck((await set(second,op,'revoke')).code==='founder'&&isAdmin(op),'initial admin cannot be removed');
 ck((await set(second,third,'grant')).changed,'a granted admin can grant');
 lab.db.prepare('UPDATE local_mfa_sessions SET verified_at=? WHERE user_id=?').run(Date.now()-11*60_000,op.id);
 ck((await set(op,third,'revoke')).code==='stale'&&isAdmin(third),'two-step sign-in older than 10 minutes refused');
 const beforeRevoke=lab.inbox.length;
 ck((await set(second,third,'revoke')).changed&&!isAdmin(third),'removal works');
 ck(lab.inbox.slice(beforeRevoke).some(x=>x.recipient===third.email),'removed account e-mailed');
 ck((await admin.admins(H(third.cookie))).ok===false,'removal takes effect on the next request');
 ck(lab.db.prepare("SELECT 1 FROM audit_events WHERE subject_id=? AND action='role.revoke.admin'").get(third.id),'removal audited');

 // site routes
 const {handle}=await import('./site.mjs');
 const visit=(path,cookie,data)=>handle(new Request(ORIGIN+path,{method:data?'POST':'GET',headers:{origin:ORIGIN,cookie,...(data?{'content-type':'application/x-www-form-urlencoded'}:{})},...(data?{body:new URLSearchParams(data).toString()}:{})}));
 const page=await(await visit('/conta/equipe-papeis',second.cookie)).text();
 ck(page.includes('Tornar administrador')&&page.includes('Admin inicial')&&page.includes('creditar Marizetes'),'admin section shown');
 ck((await(await visit('/en/conta/equipe-papeis',second.cookie)).text()).includes('Make administrator'),'English section');
 const posted=await visit('/actions/team-admin',second.cookie,{email:third.email,confirm_email:third.email,mode:'grant'});
 ck(posted.headers.get('location')==='/conta/equipe-papeis?ok=admin_granted'&&isAdmin(third),'grant through the form');
 const refused=await visit('/actions/team-admin','',{email:third.email,confirm_email:third.email,mode:'revoke'});
 ck(refused.headers.get('location')==='/conta/equipe-papeis?err=denied'&&isAdmin(third),'form refused for anonymous');
 console.log(JSON.stringify({result:'PASS',checks:checks.length}));
}catch(error){console.error(JSON.stringify({result:'FAIL',after:checks.at(-1),error:error.message}));process.exitCode=1}
finally{
 try{lab.close()}catch{}
 try{if(existsSync(STAGING_DB))renameSync(STAGING_DB,STAGING_DB+'.admin-'+Date.now())}catch{}
 setTimeout(()=>process.exit(process.exitCode??0),200);
}
