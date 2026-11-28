// B-002: Ruth wallet protocol on the 2.0 Central, end to end with the official provider (synthetic QA database only).
import {createAccountLab,ORIGIN,QA_DB} from './domain/account-lab.mjs';
import {createAdminLab} from './domain/admin-lab.mjs';
import {createRuthWalletLab,RUTH_WALLET_PATH,intentFingerprint} from './domain/ruth-wallet-lab.mjs';
import {createOTP} from '@better-auth/utils/otp';
import {base32} from '@better-auth/utils/base32';
import {randomBytes,createHash,randomUUID} from 'node:crypto';
import {existsSync,rmSync,writeFileSync} from 'node:fs';
const checks=[];function ck(v,l){if(!v)throw Error('Assertion: '+l);checks.push(l)}
for(const f of [QA_DB,QA_DB+'-wal',QA_DB+'-shm'])if(existsSync(f))rmSync(f);
const lab=await createAccountLab({qa:true}),admin=createAdminLab(lab),wallet=createRuthWalletLab(lab);
const base=ORIGIN+'/api/account-auth';
const req=(path,method='GET',body,cookie='')=>lab.handle(new Request(path.startsWith('http')?path:base+path,{method,headers:{origin:ORIGIN,...(cookie?{cookie}:{}),...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})}));
const jar=res=>res.headers.getSetCookie().map(x=>x.split(';',1)[0]).filter(x=>!x.endsWith('=')).join('; ');
async function account(name,email){
 const password=randomBytes(8).toString('hex');
 ck((await req('/sign-up/email','POST',{name,email,password,acceptPrivacy:true})).ok,'signup '+name);
 const mail=lab.inbox.findLast(x=>x.recipient===email&&x.kind==='verification');
 ck([200,302,303].includes((await req(mail.url)).status),'verification '+name);
 const login=await req('/sign-in/email','POST',{email,password});ck(login.ok,'signin '+name);
 const cookie=jar(login),me=await(await req('/get-session','GET',undefined,cookie)).json();
 return {id:me.user.id,email,password,cookie};
}
const api=(path,{method='GET',auth,body}={})=>wallet.handle(new Request(ORIGIN+RUTH_WALLET_PATH+path,{method,headers:{...(auth?{authorization:auth}:{}),...(body!==undefined?{'content-type':'application/json'}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{})}),{delegated:lab.ruthWalletDelegated});
const read=async r=>({status:r.status,body:await r.json()});
try{
 const op=await account('Admin','admin-wallet@example.invalid'),p1=await account('Player','player-wallet@example.invalid'),p2=await account('Second','second-wallet@example.invalid');
 lab.db.prepare('INSERT INTO site_role_grants VALUES (?,?,?,?,?,NULL)').run('fixture-admin',op.id,'admin',null,Date.now());
 const enroll=await(await req('/two-factor/enable','POST',{password:op.password,method:'totp'},op.cookie)).json();
 const otp=createOTP(new TextDecoder().decode(base32.decode(new URL(enroll.totpURI).searchParams.get('secret'))));
 const mfa=await req('/two-factor/verify-totp','POST',{code:await otp.totp(),trustDevice:false},op.cookie);ck(mfa.ok,'admin MFA');op.cookie=jar(mfa);
 const H=c=>new Headers({cookie:c});

 // Provisioning: admin with MFA only, once.
 ck((await lab.provisionRuthWallet(H(p1.cookie))).ok===false,'non-admin cannot provision wallet');
 ck((await lab.ruthWalletStatus(H(op.cookie))).state==='not_started','wallet not provisioned yet');
 const prov=await lab.provisionRuthWallet(H(op.cookie));
 ck(prov.ok&&prov.clientId&&prov.clientSecret&&/^[A-Za-z0-9_-]{43}$/.test(prov.projectorSecret),'admin provisions wallet client and projector secret');
 ck(prov.resource===ORIGIN+RUTH_WALLET_PATH&&prov.issuer===base,'fixed wallet resource and issuer');
 ck((await lab.provisionRuthWallet(H(op.cookie))).status==='review_existing','provisioning is one-time');
 const stored=lab.db.prepare('SELECT projector_secret_hash h FROM ruth_wallet_provision').get();
 ck(stored.h===createHash('sha256').update(prov.projectorSecret).digest('hex'),'projector secret stored only as hash');

 // Credits (D2): admin only, idempotent, audited.
 const ref=randomUUID();
 ck((await admin.grantCredits(H(p1.cookie),p1.email,30,ref)).ok===false,'non-admin cannot credit');
 ck((await admin.grantCredits(H(op.cookie),p1.email,30,ref)).changed===true,'admin credits 30');
 ck((await admin.grantCredits(H(op.cookie),p1.email,30,ref)).changed===false,'credit retry is idempotent');
 ck((await admin.grantCredits(H(op.cookie),'nobody@example.invalid',5,randomUUID())).ok===false,'unknown account refused');
 ck((await admin.grantCredits(H(op.cookie),p1.email,1001,randomUUID())).ok===false,'credit bounded to 1000');
 ck(lab.db.prepare("SELECT count(*) n FROM audit_events WHERE action='wallet.admin.credit'").get().n===1,'credit audited once');

 // Official authorization code flow for the wallet resource.
 const scope='openid profile email wallet:read ruth:purchase',callback='https://ruth.marizverso.com/api/auth/federation/callback';
 async function token(user){
  const verifier=randomBytes(48).toString('base64url'),state=randomBytes(24).toString('base64url');
  const q=new URLSearchParams({client_id:prov.clientId,redirect_uri:callback,response_type:'code',scope,resource:prov.resource,code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256',state,nonce:randomBytes(16).toString('base64url')});
  const authz=await req('/oauth2/authorize?'+q,'GET',undefined,user.cookie);
  const consentURL=new URL(authz.headers.get('location'),ORIGIN);
  const consent=await(await req('/oauth2/consent','POST',{accept:true,oauth_query:consentURL.search.slice(1)},user.cookie)).json();
  const target=new URL(consent.url??consent.redirect_uri);
  const body=new URLSearchParams({grant_type:'authorization_code',code:target.searchParams.get('code'),redirect_uri:callback,code_verifier:verifier,resource:prov.resource});
  const res=await lab.handle(new Request(base+'/oauth2/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded',authorization:'Basic '+Buffer.from(prov.clientId+':'+prov.clientSecret).toString('base64')},body}));
  ck(res.ok,'official code exchange '+user.email);
  return (await res.json()).access_token;
 }
 const t1='Bearer '+await token(p1),t2='Bearer '+await token(p2);
 ck(await lab.ruthWalletDelegated(t1.slice(7),'wallet:read')===p1.id,'introspection resolves central subject');
 ck(await lab.ruthWalletDelegated('garbage','wallet:read')===null,'invalid token refused');

 let r=await read(await api('/snapshot',{auth:t1}));
 ck(r.status===200&&r.body.snapshot.accountId===p1.id&&r.body.snapshot.balance===30&&r.body.snapshot.currency==='Marizetes'&&Array.isArray(r.body.snapshot.receipts),'snapshot matches Ruth contract');
 ck((await api('/snapshot')).status===401,'snapshot requires bearer');
 ck((await api('/snapshot',{auth:'Ruth-Projector '+prov.projectorSecret})).status===401,'projector cannot read user wallet');

 const P='Ruth-Projector '+prov.projectorSecret,intent=(campaign,product,version,subject=p1.id,name='Campanha Teste')=>{const i={id:randomUUID(),campaign_id:campaign,subject,product,expected_version:version,name};return {intentId:i.id,campaignId:campaign,subject,product,expectedVersion:version,name,fingerprint:intentFingerprint(i),expiresAt:Date.now()+10*60_000}};
 const campaign=randomUUID(),i1=intent(campaign,'campaign',0);
 ck((await api('/intents',{method:'POST',auth:'Ruth-Projector '+'x'.repeat(43),body:i1})).status===401,'wrong projector secret refused');
 ck((await api('/intents',{method:'POST',auth:t1,body:i1})).status===401,'user token cannot register intents');
 ck((await api('/intents',{method:'POST',auth:P,body:{...i1,fingerprint:'0'.repeat(64)}})).status===409,'fingerprint mismatch refused');
 r=await read(await api('/intents',{method:'POST',auth:P,body:i1}));ck(r.status===200&&r.body.price===20,'campaign intent quoted at 20');
 ck((await read(await api('/intents',{method:'POST',auth:P,body:i1}))).status===200,'intent registration idempotent');

 const key=randomUUID();
 r=await read(await api('/purchases',{method:'POST',auth:t1,body:{intentId:i1.intentId,key}}));
 ck(r.status===202&&r.body.state==='pending_delivery'&&r.body.receipt.price===20&&r.body.snapshot.balance===10,'campaign purchase debits 20 (30 -> 10)');
 const purchase1=r.body.purchaseId;
 r=await read(await api('/purchases',{method:'POST',auth:t1,body:{intentId:i1.intentId,key}}));ck(r.body.purchaseId===purchase1&&r.body.snapshot.balance===10,'same key returns same purchase');
 r=await read(await api('/purchases',{method:'POST',auth:t1,body:{intentId:i1.intentId,key:randomUUID()}}));ck(r.body.purchaseId===purchase1&&r.body.snapshot.balance===10,'other key never double-debits');
 ck((await api('/purchases/'+purchase1,{auth:t2})).status===404,'other account cannot see purchase');

 r=await read(await api('/projections/lease',{method:'POST',auth:P,body:{}}));
 const ev=r.body.events.find(x=>x.purchaseId===purchase1);
 ck(ev&&ev.action==='apply'&&ev.seats===4&&ev.version===1&&ev.subject===p1.id,'projection lease delivers apply event');
 ck(Object.keys(ev).sort().join()==='action,campaignId,entitlementId,eventId,expectedVersion,fingerprint,intentId,name,product,purchaseId,seats,subject,version','event fields match Ruth EVENT_FIELDS');
 ck((await read(await api('/projections/lease',{method:'POST',auth:P,body:{}}))).body.events.length===0,'leased event not re-leased within lease');
 ck((await api('/projections/'+ev.eventId+'/ack',{method:'POST',auth:P,body:{purchaseId:purchase1,version:2,fingerprint:ev.fingerprint}})).status===409,'mismatched receipt refused');
 r=await read(await api('/projections/'+ev.eventId+'/ack',{method:'POST',auth:P,body:{purchaseId:purchase1,version:1,fingerprint:ev.fingerprint}}));ck(r.body.state==='delivered','delivery acknowledged');
 ck((await read(await api('/purchases/'+purchase1,{auth:t1}))).body.state==='delivered','purchase delivered');
 ck((await api('/purchases/'+purchase1+'/void',{method:'POST',auth:P,body:{}})).status===409,'delivered purchase cannot be voided');

 const i2=intent(campaign,'seat',1);
 ck((await read(await api('/intents',{method:'POST',auth:P,body:i2}))).body.price===5,'seat intent quoted at 5');
 r=await read(await api('/purchases',{method:'POST',auth:t1,body:{intentId:i2.intentId,key:randomUUID()}}));
 ck(r.body.snapshot.balance===5&&r.body.snapshot.campaigns[0].seats===5,'seat purchase (10 -> 5), five seats');
 const ev2=(await read(await api('/projections/lease',{method:'POST',auth:P,body:{}}))).body.events[0];
 ck((await read(await api('/projections/'+ev2.eventId+'/ack',{method:'POST',auth:P,body:{purchaseId:ev2.purchaseId,version:2,fingerprint:ev2.fingerprint}}))).body.state==='delivered','seat delivered');

 const i3=intent(campaign,'seat',2);await api('/intents',{method:'POST',auth:P,body:i3});
 r=await read(await api('/purchases',{method:'POST',auth:t1,body:{intentId:i3.intentId,key:randomUUID()}}));
 ck(r.body.snapshot.balance===0&&r.body.snapshot.campaigns[0].seats===6,'exact balance allowed (5 -> 0), six seats');
 const ev3=(await read(await api('/projections/lease',{method:'POST',auth:P,body:{}}))).body.events[0];
 await api('/projections/'+ev3.eventId+'/ack',{method:'POST',auth:P,body:{purchaseId:ev3.purchaseId,version:3,fingerprint:ev3.fingerprint}});
 const i5=intent(campaign,'seat',3);await api('/intents',{method:'POST',auth:P,body:i5});
 r=await read(await api('/purchases',{method:'POST',auth:t1,body:{intentId:i5.intentId,key:randomUUID()}}));
 ck(r.status===409&&r.body.code==='insufficient_balance','insufficient balance refused');
 ck((await read(await api('/snapshot',{auth:t1}))).body.snapshot.balance===0,'balance unchanged after refusal');

 // Technical compensation: void before delivery refunds exactly once.
 await admin.grantCredits(H(op.cookie),p2.email,20,randomUUID());
 const c2=randomUUID(),i4=intent(c2,'campaign',0,p2.id,'Outra');await api('/intents',{method:'POST',auth:P,body:i4});
 r=await read(await api('/purchases',{method:'POST',auth:t2,body:{intentId:i4.intentId,key:randomUUID()}}));const purchase4=r.body.purchaseId;
 ck(r.body.snapshot.balance===0,'second account debited 20');
 const vEv=(await read(await api('/purchases/'+purchase4+'/void',{method:'POST',auth:P,body:{}}))).body;
 ck(vEv.action==='void','void fence requested');
 const receipt={purchaseId:purchase4,version:1,fingerprint:vEv.fingerprint};
 ck((await read(await api('/purchases/'+purchase4+'/void-ack',{method:'POST',auth:P,body:receipt}))).body.state==='compensated','compensation applied');
 ck((await read(await api('/purchases/'+purchase4+'/void-ack',{method:'POST',auth:P,body:receipt}))).body.state==='compensated','compensation idempotent');
 ck((await read(await api('/snapshot',{auth:t2}))).body.snapshot.balance===20,'refund restores 20 exactly once');
 ck((await api('/projections/'+vEv.eventId+'/ack',{method:'POST',auth:P,body:receipt})).status===409,'compensated purchase cannot be delivered');

 const ledger=lab.db.prepare('SELECT count(*) n FROM wallet_ledger l LEFT JOIN wallet_balances b ON b.user_id=l.user_id WHERE b.balance<0').get().n;
 ck(ledger===0,'no negative balance');
 ck(lab.db.prepare('PRAGMA foreign_key_check').all().length===0,'database constraints');
 const out={status:'PASS_RUTH_WALLET_PROTOCOL',count:checks.length,checks,scope:'Synthetic QA database; official Better Auth provider in-process; Ruth HTTP contract exercised directly (no Django).'};
 writeFileSync(new URL('./RUTH-WALLET-RESULTADO.json',import.meta.url),JSON.stringify(out,null,2));console.log(JSON.stringify({status:out.status,count:out.count}));
}catch(e){console.error('FAIL_RUTH_WALLET',JSON.stringify({last:checks.at(-1),message:e.message?.slice(0,300)}));process.exitCode=1}
finally{lab.close()}
