// rc6b (PLAN-MZ-FECHAMENTO-20261201 B-W): weekly Marizete renewal, with an injected clock (synthetic staging database only).
// Rule under test: every Thursday 00:00 America/Sao_Paulo each verified account's balance returns to 100, applied on the first
// access of the week; one ledger 'adjustment' per user and week; apps show a notice once per week and per app.
import {randomBytes,createHash,randomUUID} from 'node:crypto';
import {existsSync,renameSync} from 'node:fs';
import {createOTP} from '@better-auth/utils/otp';
import {base32} from '@better-auth/utils/base32';
process.env.MZ_RUNTIME_PROFILE='staging';
process.env.MZ_PUBLIC_ORIGIN='https://dev.marizverso.com';
process.env.MZ_RUTH_ORIGIN='https://dev-ruth.marizverso.com';
process.env.MZ_DOTA86_ORIGIN='https://dota86-dev.marizverso.com';
delete process.env.MZ_LOCAL_WEB_QA;
const {createAccountLab,ORIGIN,STAGING_DB,LOCAL_DB}=await import('./domain/account-lab.mjs');
const {createAdminLab}=await import('./domain/admin-lab.mjs');
const {createWalletLab}=await import('./domain/wallet-lab.mjs');
const {createWeeklyReset,weekOf}=await import('./domain/wallet-weekly-reset.mjs');
const checks=[];function ck(v,l){if(!v)throw Error('Assertion: '+l);checks.push(l)}
if(existsSync(STAGING_DB)||existsSync(LOCAL_DB))throw Error('Fresh synthetic candidate required');
const lab=await createAccountLab(),admin=createAdminLab(lab),base=ORIGIN+'/api/account-auth';
const req=(path,method='GET',body,cookie='')=>lab.handle(new Request(path.startsWith('http')?path:base+path,{method,headers:{origin:ORIGIN,...(cookie?{cookie}:{}),...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})}));
const jar=res=>res.headers.getSetCookie().map(x=>x.split(';',1)[0]).filter(x=>!x.endsWith('=')).join('; ');
let signups=0;
// The provider throttles sign-ups (3 per 10 s per origin); space them out instead of weakening the limit.
async function account(name,email){
 if(signups>0)await new Promise(r=>setTimeout(r,signups%3===0?11000:300));
 signups++;
 const password=randomBytes(8).toString('hex');
 ck((await req('/sign-up/email','POST',{name,email,password,acceptPrivacy:true})).ok,'signup '+name);
 const mail=lab.inbox.findLast(x=>x.recipient===email&&x.kind==='verification');
 ck([200,302,303].includes((await req(mail.url)).status),'verification '+name);
 const login=await req('/sign-in/email','POST',{email,password});ck(login.ok,'signin '+name);
 const cookie=jar(login),me=await(await req('/get-session','GET',undefined,cookie)).json();
 return {id:me.user.id,email,password,cookie};
}
const bal=id=>lab.db.prepare('SELECT balance FROM wallet_balances WHERE user_id=?').get(id)?.balance??0;
const resets=id=>lab.db.prepare("SELECT count(*) n FROM wallet_ledger WHERE user_id=? AND reference LIKE 'weekly-reset:%'").get(id).n;
const iso=(...a)=>Date.UTC(...a);
try{
 // --- week boundaries: Thursday 00:00 in Brasília (UTC-3), as a pure function ---
 ck(weekOf(iso(2026,11,10,2,59,59)).week==='2026-12-03','Wednesday 23:59:59 BRT is still the week of Thursday 2026-12-03');
 ck(weekOf(iso(2026,11,10,3,0,0)).week==='2026-12-10','Thursday 00:00:00 BRT starts the week of 2026-12-10');
 ck(weekOf(iso(2026,11,10,3,0,0)).next===iso(2026,11,17,3,0,0),'next renewal is exactly 7 days later');
 ck(weekOf(iso(2026,11,7,15,0,0)).week==='2026-12-03'&&weekOf(iso(2026,11,3,3,0,0)).week==='2026-12-03','Monday and Thursday-start map to the same week');

 const op=await account('Admin','admin-weekly@example.invalid'),a=await account('A','a-weekly@example.invalid'),b=await account('B','b-weekly@example.invalid'),c=await account('C','c-weekly@example.invalid'),d=await account('D','d-weekly@example.invalid');
 lab.db.prepare('INSERT INTO site_role_grants VALUES (?,?,?,?,?,NULL)').run('fixture-admin',op.id,'admin',null,Date.now());
 const enroll=await(await req('/two-factor/enable','POST',{password:op.password,method:'totp'},op.cookie)).json();
 const otp=createOTP(new TextDecoder().decode(base32.decode(new URL(enroll.totpURI).searchParams.get('secret'))));
 const mfa=await req('/two-factor/verify-totp','POST',{code:await otp.totp(),trustDevice:false},op.cookie);ck(mfa.ok,'admin MFA');op.cookie=jar(mfa);
 const H=x=>new Headers({cookie:x});
 await admin.grantCredits(H(op.cookie),a.email,30,randomUUID());
 await admin.grantCredits(H(op.cookie),b.email,250,randomUUID());
 await admin.grantCredits(H(op.cookie),c.email,100,randomUUID());
 ck(bal(a.id)===30&&bal(b.id)===250&&bal(c.id)===100&&bal(d.id)===0,'starting balances 30, 250, 100, none');

 let clock=iso(2026,11,7,15,0,0);                         // Monday 2026-12-07 12:00 BRT, week 2026-12-03
 const off=createWeeklyReset(lab,{enabled:false,now:()=>clock});
 ck(off.ensure(a.id)===null&&bal(a.id)===30&&off.notice(a.id,'site').pending===false&&off.notice(a.id,'site').enabled===false,'switch off => no renewal and no notice');
 const weekly=createWeeklyReset(lab,{enabled:true,amount:100,now:()=>clock});

 // --- renewal: below, above, equal, none ---
 let r=weekly.ensure(a.id);ck(r.applied&&r.previous===30&&r.balance===100&&bal(a.id)===100,'30 -> 100 (credits 70)');
 r=weekly.ensure(b.id);ck(r.applied&&r.previous===250&&bal(b.id)===100,'250 -> 100 (debits 150, D9: above 100 also returns)');
 r=weekly.ensure(c.id);ck(r.applied&&r.previous===100&&bal(c.id)===100&&resets(c.id)===0,'100 stays 100: week recorded, no ledger entry (delta<>0 rule)');
 const parallel=await Promise.all([1,2,3,4].map(()=>Promise.resolve().then(()=>weekly.ensure(d.id))));
 ck(parallel.filter(x=>x.applied).length===1&&parallel.every(x=>x.balance===100)&&resets(d.id)===1&&bal(d.id)===100,'account with no wallet starts with 100, even with concurrent first accesses (exactly one entry)');
 ck(weekly.ensure('not-a-user')===null,'unknown account never gets a wallet');
 const ref=lab.db.prepare("SELECT source,actor_id,reference,delta FROM wallet_ledger WHERE user_id=? AND reference LIKE 'weekly-reset:%'").get(a.id);
 ck(ref.source==='adjustment'&&ref.actor_id===null&&ref.reference==='weekly-reset:'+a.id+':2026-12-03'&&ref.delta===70,'ledger entry is an adjustment with the weekly reference');
 ck(lab.db.prepare("SELECT count(*) n FROM audit_events WHERE action='wallet.weekly_reset'").get().n===4,'each applied renewal audited');

 // --- idempotence and concurrency ---
 for(let i=0;i<5;i++)weekly.ensure(a.id);
 ck(resets(a.id)===1&&bal(a.id)===100,'repeated access never credits twice');
 // Spending after the renewal is kept inside the same week
 lab.db.prepare("INSERT INTO wallet_ledger VALUES (?,?,?,'purchase',?,?,?,NULL,NULL)").run(randomUUID(),a.id,-40,'test-spend:'+randomUUID(),a.id,clock);
 ck(weekly.ensure(a.id).applied===false&&bal(a.id)===60,'spending in the week is not refilled until Thursday');

 // --- notices: once per week and per app ---
 let n=weekly.notice(a.id,'site');
 ck(n.enabled&&n.pending&&n.week==='2026-12-03'&&n.balance===100&&n.previous_balance===30&&n.first_time===true&&n.amount===100,'first access: pending notice with first_time');
 ck(n.next_reset_at==='2026-12-10T03:00:00.000Z','next_reset_at is Thursday 00:00 BRT in UTC');
 ck(weekly.ack(a.id,'site','2026-12-10').ok===false,'ack for another week refused');
 ck(weekly.ack(a.id,'site','2026-12-03').ok===true&&weekly.notice(a.id,'site').pending===false,'ack hides the notice for that app');
 ck(weekly.ack(a.id,'site','2026-12-03').ok===true,'ack is idempotent');
 ck(weekly.notice(a.id,'ruth').pending&&weekly.notice(a.id,'dota86').pending,'other apps still show the notice once');
 weekly.ack(a.id,'ruth','2026-12-03');ck(weekly.notice(a.id,'ruth').pending===false&&weekly.notice(a.id,'dota86').pending,'each app is independent');
 ck(weekly.notice(b.id,'site').pending&&weekly.notice(c.id,'site').pending,'other accounts have their own notices');
 let threw=false;try{weekly.notice(a.id,'launcher')}catch{threw=true}ck(threw,'unknown app refused');

 // --- Thursday boundary ---
 clock=iso(2026,11,10,2,59,59);
 ck(weekly.ensure(a.id).applied===false&&bal(a.id)===60,'Wednesday 23:59:59 BRT: no renewal yet');
 clock=iso(2026,11,10,3,0,0);
 r=weekly.ensure(a.id);ck(r.applied&&r.previous===60&&r.balance===100&&bal(a.id)===100&&resets(a.id)===2,'Thursday 00:00 BRT: 60 -> 100, a new ledger reference');
 ck(lab.db.prepare("SELECT 1 FROM wallet_ledger WHERE reference=?").get('weekly-reset:'+a.id+':2026-12-10'),'reference carries the new week');
 r=weekly.ensure(c.id);ck(r.applied&&bal(c.id)===100&&resets(c.id)===0,'equal balance again records the week without a ledger entry');
 n=weekly.notice(a.id,'site');ck(n.pending&&n.week==='2026-12-10'&&n.first_time===false&&n.previous_balance===60,'new week: notice again, no longer first_time');
 ck(weekly.ack(a.id,'site','2026-12-03').ok===false,'last week cannot be acknowledged any more');
 // purchases are untouched: entitlements/purchases tables are not changed by a renewal
 ck(lab.db.prepare('SELECT count(*) n FROM entitlements WHERE user_id=?').get(a.id).n===0,'renewal never touches entitlements');

 // --- hooks: first balance access in the site wallet applies the renewal ---
 clock=iso(2026,11,17,15,0,0);                           // week 2026-12-17
 const {account:siteWallet}=createWalletLab(lab,{weekly});
 lab.db.prepare("INSERT INTO wallet_ledger VALUES (?,?,?,'support',?,?,?,NULL,NULL)").run(randomUUID(),b.id,15,'test-credit:'+randomUUID(),op.id,clock);
 ck(bal(b.id)===115,'precondition: B has 115 before the next week');
 const ov=await siteWallet.overview(H(b.cookie));ck(ov.ok&&ov.balance===100,'site wallet overview shows the renewed balance on first access');
 ck(weekly.notice(b.id,'site').pending,'the site notice is ready after the first access');

 // --- tokens identify the app (never the request) ---
 const op2=lab.walletClientOf;ck(typeof op2==='function'&&await op2('garbage')===null,'walletClientOf refuses garbage');

 // --- optional start week: nothing before it, normal renewal from it ---
 clock=iso(2026,11,22,15,0,0);                           // Tuesday 2026-12-22, week 2026-12-17
 const later=createWeeklyReset(lab,{enabled:true,now:()=>clock,from:'2026-12-24'});
 ck(later.ensure(d.id)===null&&later.notice(d.id,'site').pending===false&&later.ack(d.id,'site','2026-12-17').ok===false,'before the start week: no renewal, no notice');
 ck(later.notice(d.id,'site').starts_week==='2026-12-24','notice tells when the renewal starts');
 clock=iso(2026,11,24,3,0,0);                            // Thursday 2026-12-24 00:00 BRT
 ck(later.ensure(d.id).applied===true,'from the start week on, the renewal applies normally');
 for(const bad of ['2026-12-23','2026-12-24T00:00','24/12/2026','x'])ck((()=>{try{createWeeklyReset(lab,{enabled:true,from:bad});return false}catch{return true}})(),'start '+bad+' refused (must be a Thursday date)');

 // --- safety: real money is never reset ---
 clock=iso(2026,11,24,15,0,0);                           // week 2026-12-24
 lab.db.prepare("INSERT INTO payment_receipts VALUES (?,?,?,?,?,'BRL','confirmed',?)").run(randomUUID(),c.id,'real-psp','psp-ref-1',500,Date.now());
 ck(weekly.ensure(a.id)===null&&bal(a.id)===100&&resets(a.id)===2,'a confirmed non-synthetic payment stops the renewal at runtime');
 threw=false;try{createWeeklyReset(lab,{enabled:true,now:()=>clock})}catch{threw=true}ck(threw,'the Central refuses to start with the renewal on next to real payments');
 ck(createWeeklyReset(lab,{enabled:false,now:()=>clock}).ensure(a.id)===null,'off stays off');
 for(const bad of [0,-5,1.5,10001])ck((()=>{try{createWeeklyReset(lab,{enabled:false,amount:bad});return false}catch{return true}})(),'invalid amount '+bad+' refused');

 ck(lab.db.prepare('SELECT count(*) n FROM wallet_ledger l LEFT JOIN wallet_balances b ON b.user_id=l.user_id WHERE b.balance<0').get().n===0,'no negative balance');
 ck(lab.db.prepare('PRAGMA foreign_key_check').all().length===0,'database constraints');
 console.log(JSON.stringify({status:'PASS_WALLET_WEEKLY_RESET',count:checks.length,checks}));
}catch(e){console.error('FAIL_WEEKLY_RESET',JSON.stringify({last:checks.at(-1),message:e.message?.slice(0,300)}));process.exitCode=1}
finally{lab.close()}
renameSync(STAGING_DB,new URL('./data/weekly-reset-qa.sqlite',import.meta.url));
