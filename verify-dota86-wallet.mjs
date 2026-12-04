// rc6b (PLAN-MZ-FECHAMENTO-20261201 B-D1): Dota86 wallet protocol on the 2.0 Central, end to end with the official provider
// (synthetic QA database only). Exercises the contract the Dota86 client uses (api/game/wallet.py): intent, confirmation,
// outbox lease, ack, technical void; three products (rc6e: 5/15/30, no 12-month); the DOTA86_WALLET_ENABLED switch; service vs delegated credentials.
process.env.MZ_RUNTIME_PROFILE='staging';
process.env.MZ_PUBLIC_ORIGIN='https://dev.marizverso.com';
process.env.MZ_RUTH_ORIGIN='https://dev-ruth.marizverso.com';
process.env.MZ_DOTA86_ORIGIN='https://dota86-dev.marizverso.com';
delete process.env.MZ_LOCAL_WEB_QA;
const {createAccountLab,ORIGIN,STAGING_DB,LOCAL_DB}=await import('./domain/account-lab.mjs');
const {createAdminLab}=await import('./domain/admin-lab.mjs');
const {createDota86WalletLab,DOTA86_WALLET_PATH,intentFingerprint,PRICES}=await import('./domain/dota86-wallet-lab.mjs');
const {createWalletLab}=await import('./domain/wallet-lab.mjs');
const {ledgerLabel}=await import('./domain/ledger-label.mjs');
import {createOTP} from '@better-auth/utils/otp';
import {base32} from '@better-auth/utils/base32';
import {randomBytes,createHash,randomUUID} from 'node:crypto';
import {existsSync,renameSync} from 'node:fs';
const checks=[];function ck(v,l){if(!v)throw Error('Assertion: '+l);checks.push(l)}
if(existsSync(STAGING_DB)||existsSync(LOCAL_DB))throw Error('Fresh synthetic candidate required');
const lab=await createAccountLab(),admin=createAdminLab(lab);
const off=createDota86WalletLab(lab,{enabled:false}),wallet=createDota86WalletLab(lab,{enabled:true});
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
const call=(lb,path,{method='GET',auth,body}={})=>lb.handle(new Request(ORIGIN+DOTA86_WALLET_PATH+path,{method,headers:{...(auth?{authorization:auth}:{}),...(body!==undefined?{'content-type':'application/json'}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{})}),{delegated:lab.dota86WalletDelegated});
const api=(path,o)=>call(wallet,path,o);
const read=async r=>({status:r.status,body:await r.json()});
try{
 const op=await account('Admin','admin-d86wallet@example.invalid'),p1=await account('Player','player-d86wallet@example.invalid'),p2=await account('Second','second-d86wallet@example.invalid');
 lab.db.prepare('INSERT INTO site_role_grants VALUES (?,?,?,?,?,NULL)').run('fixture-admin',op.id,'admin',null,Date.now());
 const enroll=await(await req('/two-factor/enable','POST',{password:op.password,method:'totp'},op.cookie)).json();
 const otp=createOTP(new TextDecoder().decode(base32.decode(new URL(enroll.totpURI).searchParams.get('secret'))));
 const mfa=await req('/two-factor/verify-totp','POST',{code:await otp.totp(),trustDevice:false},op.cookie);ck(mfa.ok,'admin MFA');op.cookie=jar(mfa);
 const H=c=>new Headers({cookie:c});

 // Provisioning: client first (rc6a), then the wallet (introspection client + projector secret); admin with MFA only, once.
 ck((await lab.provisionDota86Wallet(H(op.cookie))).status==='client_required','wallet provisioning needs the Dota86 client first');
 const client=await lab.provisionDota86(H(op.cookie));ck(client.ok&&client.clientId&&client.clientSecret,'admin provisions the Dota86 client');
 ck((await lab.provisionDota86Wallet(H(p1.cookie))).ok===false,'non-admin cannot provision wallet');
 ck((await lab.dota86WalletStatus(H(op.cookie))).state==='not_started','wallet not provisioned yet');
 const prov=await lab.provisionDota86Wallet(H(op.cookie));
 ck(prov.ok&&/^[A-Za-z0-9_-]{43}$/.test(prov.projectorSecret)&&!('clientSecret' in prov),'admin provisions projector secret (no new login client)');
 ck(prov.resource===ORIGIN+DOTA86_WALLET_PATH&&prov.issuer===base,'fixed wallet resource and issuer');
 ck((await lab.provisionDota86Wallet(H(op.cookie))).status==='review_existing','provisioning is one-time');
 ck(lab.db.prepare('SELECT projector_secret_hash h FROM dota86_wallet_provision').get().h===createHash('sha256').update(prov.projectorSecret).digest('hex'),'projector secret stored only as hash');

 // Credits (D2): admin only, audited.
 await admin.grantCredits(H(op.cookie),p1.email,200,randomUUID());
 await admin.grantCredits(H(op.cookie),p2.email,20,randomUUID());

 // Official authorization code flow for the Dota86 wallet resource (what the Dota86 requests).
 const scope='openid profile email wallet:read dota86:purchase',callback='https://dota86-dev.marizverso.com/api/auth/federation/callback';
 async function token(user){
  const verifier=randomBytes(48).toString('base64url'),state=randomBytes(24).toString('base64url');
  const q=new URLSearchParams({client_id:client.clientId,redirect_uri:callback,response_type:'code',scope,resource:client.resource,code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256',state,nonce:randomBytes(16).toString('base64url')});
  const authz=await req('/oauth2/authorize?'+q,'GET',undefined,user.cookie);
  const consentURL=new URL(authz.headers.get('location'),ORIGIN);
  const consent=await(await req('/oauth2/consent','POST',{accept:true,oauth_query:consentURL.search.slice(1)},user.cookie)).json();
  const target=new URL(consent.url??consent.redirect_uri);
  const body=new URLSearchParams({grant_type:'authorization_code',code:target.searchParams.get('code'),redirect_uri:callback,code_verifier:verifier,resource:client.resource});
  const res=await lab.handle(new Request(base+'/oauth2/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded',authorization:'Basic '+Buffer.from(client.clientId+':'+client.clientSecret).toString('base64')},body}));
  ck(res.ok,'official code exchange '+user.email);
  return (await res.json()).access_token;
 }
 const t1='Bearer '+await token(p1),t2='Bearer '+await token(p2);
 ck(await lab.dota86WalletDelegated(t1.slice(7),'wallet:read')===p1.id&&await lab.dota86WalletDelegated(t1.slice(7),'dota86:purchase')===p1.id,'introspection resolves central subject for both scopes');
 ck(await lab.dota86WalletDelegated('garbage','wallet:read')===null,'invalid token refused');
 ck(await lab.ruthWalletDelegated(t1.slice(7),'wallet:read')===null,'a Dota86 token is not accepted as a Ruth token');

 // Switch off (D3): every route answers wallet_unavailable, even with valid credentials.
 let r=await read(await call(off,'/snapshot',{auth:t1}));ck(r.status===503&&r.body.code==='wallet_unavailable','DOTA86_WALLET_ENABLED off => wallet_unavailable');

 r=await read(await api('/snapshot',{auth:t1}));
 ck(r.status===200&&r.body.snapshot.accountId===p1.id&&r.body.snapshot.balance===200&&r.body.snapshot.currency==='Marizetes'&&Array.isArray(r.body.snapshot.receipts),'snapshot matches Dota86 contract');
 ck((await api('/snapshot')).status===401,'snapshot requires bearer');
 ck((await api('/snapshot',{auth:'Dota86-Projector '+prov.projectorSecret})).status===401,'projector cannot read user wallet');
 ck((await api('/snapshot',{auth:'Ruth-Projector '+prov.projectorSecret})).status===401,'Ruth credential prefix refused');

 const P='Dota86-Projector '+prov.projectorSecret;
 const mk=(product,subject=p1.id)=>{const i={id:randomUUID(),subject,product,quantity:1};return {intentId:i.id,subject,product,quantity:1,fingerprint:intentFingerprint(i),expiresAt:Date.now()+10*60_000}};
 const buy=async(user,i)=>read(await api('/purchases',{method:'POST',auth:user,body:{intentId:i.intentId,key:randomUUID()}}));
 const deliver=async(purchaseId)=>{
  const evs=(await read(await api('/projections/lease',{method:'POST',auth:P,body:{}}))).body.events,ev=evs.find(x=>x.purchaseId===purchaseId);
  ck(ev&&ev.action==='apply','lease delivers the apply event');
  const ack=await read(await api('/projections/'+ev.eventId+'/ack',{method:'POST',auth:P,body:{purchaseId:ev.purchaseId,quantity:1,fingerprint:ev.fingerprint}}));
  ck(ack.body.state==='delivered','delivery acknowledged');return ev;
 };
 const i0=mk('dota86_vip');
 ck((await api('/intents',{method:'POST',auth:'Dota86-Projector '+'x'.repeat(43),body:i0})).status===401,'wrong projector secret refused');
 ck((await api('/intents',{method:'POST',auth:t1,body:i0})).status===401,'user token cannot register intents');
 ck((await api('/intents',{method:'POST',auth:P,body:{...i0,fingerprint:'0'.repeat(64)}})).status===409,'fingerprint mismatch refused');
 ck((await api('/intents',{method:'POST',auth:P,body:{...mk('dota86_vip'),quantity:2}})).status>=400,'quantity other than 1 refused');
 ck((await api('/intents',{method:'POST',auth:P,body:{...mk('dota86_vip_99m')}})).status===409,'unknown product refused');
 ck((await api('/intents',{method:'POST',auth:P,body:{...i0,extra:1}})).status===400,'unknown field refused');

 // Three products, quoted and debited at the Marizverso prices (PLAN-DOTA86-023: 5 a month, 15 for 3 months, 30 for 6, no discount).
 ck(PRICES.dota86_vip===5&&PRICES.dota86_vip_3m===15&&PRICES.dota86_vip_6m===30,'price table 5/15/30');
 const perkIds=Object.keys(PRICES).filter(p=>p.startsWith('dota86_perk_'));
 ck(perkIds.length===19&&Object.keys(PRICES).length===22&&perkIds.every(p=>PRICES[p]===1&&p.length<=30),'19 perks at 1 Marizete, nothing else for sale');
 ck((await api('/intents',{method:'POST',auth:P,body:{...mk('dota86_perk_nada')}})).status===409,'unknown perk refused');
 ck(!Object.hasOwn(PRICES,'dota86_vip_12m'),'no 12-month product');
 ck((await api('/intents',{method:'POST',auth:P,body:{...mk('dota86_vip_12m')}})).status===409,'12-month product refused');
 r=await read(await api('/intents',{method:'POST',auth:P,body:i0}));ck(r.status===200&&r.body.price===5&&r.body.currency==='Marizetes','vip intent quoted at 5');
 ck((await read(await api('/intents',{method:'POST',auth:P,body:i0}))).status===200,'intent registration idempotent');

 const key=randomUUID();
 r=await read(await api('/purchases',{method:'POST',auth:t1,body:{intentId:i0.intentId,key}}));
 ck(r.status===202&&r.body.state==='pending_delivery'&&r.body.receipt.price===5&&r.body.snapshot.balance===195&&r.body.snapshot.accountId===p1.id,'vip purchase debits 5 (200 -> 195)');
 const pur0=r.body.purchaseId;
 r=await read(await api('/purchases',{method:'POST',auth:t1,body:{intentId:i0.intentId,key}}));ck(r.body.purchaseId===pur0&&r.body.snapshot.balance===195,'same key returns same purchase');
 r=await read(await api('/purchases',{method:'POST',auth:t1,body:{intentId:i0.intentId,key:randomUUID()}}));ck(r.body.purchaseId===pur0&&r.body.snapshot.balance===195,'other key never double-debits');
 ck((await api('/purchases/'+pur0,{auth:t2})).status===404,'other account cannot see purchase');
 // One delivery in flight per account.
 const iPending=mk('dota86_vip_3m');await api('/intents',{method:'POST',auth:P,body:iPending});
 r=await read(await buy(t1,iPending).then(x=>({json:async()=>x.body,status:x.status})));ck(r.status===409&&r.body.code==='purchase_pending','second purchase waits for the first delivery');
 const ev0=await deliver(pur0);
 ck(Object.keys(ev0).sort().join()==='action,eventId,fingerprint,intentId,product,purchaseId,quantity,subject','event fields match Dota86 EVENT_FIELDS');
 ck((await read(await api('/projections/lease',{method:'POST',auth:P,body:{}}))).body.events.length===0,'leased/acknowledged event not re-delivered');
 ck((await api('/projections/'+ev0.eventId+'/ack',{method:'POST',auth:P,body:{purchaseId:ev0.purchaseId,quantity:2,fingerprint:ev0.fingerprint}})).status===409,'mismatched receipt refused');
 ck((await api('/purchases/'+pur0+'/void',{method:'POST',auth:P,body:{}})).status===409,'delivered purchase cannot be voided');

 // 3 and 6 months, then the same product again (repeatable): 195 - 15 - 30 = 150.
 let balance=195;
 for(const [product,price] of [['dota86_vip_3m',15],['dota86_vip_6m',30]]){
  const i=product==='dota86_vip_3m'?iPending:mk(product);if(product!=='dota86_vip_3m')await api('/intents',{method:'POST',auth:P,body:i});
  const q=await read(await api('/intents',{method:'POST',auth:P,body:i}));ck(q.body.price===price,product+' quoted at '+price);
  const b=await buy(t1,i);balance-=price;ck(b.body.receipt.price===price&&b.body.snapshot.balance===balance,product+' debits '+price);
  await deliver(b.body.purchaseId);
 }
 ck(balance===150,'three products total 50');
 const iAgain=mk('dota86_vip');await api('/intents',{method:'POST',auth:P,body:iAgain});
 const again=await buy(t1,iAgain);ck(again.body.snapshot.balance===145,'same product can be bought again (150 -> 145)');await deliver(again.body.purchaseId);
 // The second account has 20: the 6-month package (30) is out of reach.
 const iShort=mk('dota86_vip_6m',p2.id);await api('/intents',{method:'POST',auth:P,body:iShort});
 r=await buy(t2,iShort);ck(r.status===409&&r.body.code==='insufficient_balance','insufficient balance refused');
 ck((await read(await api('/snapshot',{auth:t2}))).body.snapshot.balance===20,'balance unchanged after refusal');

 // Technical compensation: void before delivery refunds exactly once.
 const i4=mk('dota86_vip',p2.id);await api('/intents',{method:'POST',auth:P,body:i4});
 r=await buy(t2,i4);const pur4=r.body.purchaseId;ck(r.body.snapshot.balance===15&&r.body.receipt.price===5,'second account debited 5 (20 -> 15)');
 const vEv=(await read(await api('/purchases/'+pur4+'/void',{method:'POST',auth:P,body:{}}))).body;
 ck(vEv.action==='void','void fence requested');
 const receipt={purchaseId:pur4,quantity:1,fingerprint:vEv.fingerprint};
 ck((await read(await api('/purchases/'+pur4+'/void-ack',{method:'POST',auth:P,body:receipt}))).body.state==='compensated','compensation applied');
 ck((await read(await api('/purchases/'+pur4+'/void-ack',{method:'POST',auth:P,body:receipt}))).body.state==='compensated','compensation idempotent');
 ck((await read(await api('/snapshot',{auth:t2}))).body.snapshot.balance===20,'refund restores 20 exactly once');
 ck((await api('/projections/'+vEv.eventId+'/ack',{method:'POST',auth:P,body:receipt})).status===409,'compensated purchase cannot be delivered');

 // Melhoria por 1 Marizete (PLAN-DOTA86-038): compra, entrega e estorno com os mesmos passos da assinatura.
 const perk=mk('dota86_perk_open_all',p2.id);
 r=await read(await api('/intents',{method:'POST',auth:P,body:perk}));ck(r.status===200&&r.body.price===1,'perk intent quoted at 1');
 r=await buy(t2,perk);ck(r.status===202&&r.body.receipt.price===1&&r.body.snapshot.balance===19,'perk purchase debits 1 (20 -> 19)');
 await deliver(r.body.purchaseId);
 const slot=mk('dota86_perk_deck_slots',p2.id);await api('/intents',{method:'POST',auth:P,body:slot});
 r=await buy(t2,slot);const purSlot=r.body.purchaseId;
 const sv=(await read(await api('/purchases/'+purSlot+'/void',{method:'POST',auth:P,body:{}}))).body;
 await api('/purchases/'+purSlot+'/void-ack',{method:'POST',auth:P,body:{purchaseId:purSlot,quantity:1,fingerprint:sv.fingerprint}});
 ck((await read(await api('/snapshot',{auth:t2}))).body.snapshot.balance===19,'perk refund restores the Marizete');

 // Extrato legível (B-005): compra e estorno pelo nome, com a duração; o resto como está.
 const sheet=createWalletLab(lab).account,pt=(a)=>a;
 const labels=async u=>(await sheet.overview(H(u.cookie))).history.map(x=>ledgerLabel(x,pt));
 const l1=await labels(p1),l2=await labels(p2);
 ck(['Dotinha+ · 30 dias','Dotinha+ · 90 dias','Dotinha+ · 180 dias'].every(x=>l1.includes(x))&&!l1.some(x=>x.startsWith('dota86-')),'statement names the three Dotinha+ products');
 ck(l2.includes('Dotinha+ · 30 dias')&&l2.includes('Estorno Dotinha+ · 30 dias'),'statement names purchase and refund');
 ck(l2.includes('Dotinha86 · Mãos extras')&&l2.includes('Estorno Dotinha86 · Novo deck')&&l2.includes('Dotinha86 · Novo deck'),'statement names the perks and their refund');
 ck(l1.length===lab.db.prepare('SELECT count(*) n FROM wallet_ledger WHERE user_id=?').get(p1.id).n,'statement keeps one line per entry');

 ck(lab.db.prepare('SELECT count(*) n FROM wallet_ledger l LEFT JOIN wallet_balances b ON b.user_id=l.user_id WHERE b.balance<0').get().n===0,'no negative balance');
 // Migração 0021 sobre um banco que já tem compra (produção tem): nada se perde e o CHECK novo vale.
 {const D=(await import('better-sqlite3')).default,{readFileSync}=await import('node:fs'),sql=f=>readFileSync(new URL('./domain/'+f,import.meta.url),'utf8'),m=new D(':memory:');
  m.pragma('foreign_keys=ON');m.exec('CREATE TABLE site_users(id TEXT PRIMARY KEY);CREATE TABLE wallet_ledger(id TEXT PRIMARY KEY)');m.exec(sql('0009_dota86_wallet.sql'));
  const h='a'.repeat(64);m.exec("INSERT INTO site_users VALUES ('u');INSERT INTO wallet_ledger VALUES ('d')");
  m.prepare("INSERT INTO dota86_purchase_intents VALUES ('i','u','dota86_vip',1,?,1,1)").run(h);
  m.prepare("INSERT INTO dota86_wallet_purchases VALUES ('p','i','u','dota86_vip',1,?,'d','delivered',1,1)").run(h);
  m.transaction(()=>m.exec(sql('0014_dota86_perks.sql'))).immediate();
  const add=(id,product)=>{try{m.prepare('INSERT INTO dota86_purchase_intents VALUES (?,?,?,1,?,1,1)').run(id,'u',product,h);return true}catch{return false}};
  ck(m.prepare('SELECT count(*) n FROM dota86_purchase_intents').get().n===1&&m.prepare('SELECT count(*) n FROM dota86_wallet_purchases').get().n===1&&m.prepare('PRAGMA foreign_key_check').all().length===0,'migration keeps existing purchases');
  ck(add('j','dota86_perk_sure')&&!add('k','outra_coisa'),'migrated table accepts perks and nothing foreign');
  let orphan=false;try{m.exec("DELETE FROM dota86_purchase_intents WHERE id='i'")}catch{orphan=true}ck(orphan,'purchases still reference the intents');m.close();}
 ck(lab.db.prepare('PRAGMA foreign_key_check').all().length===0,'database constraints');
 console.log(JSON.stringify({status:'PASS_DOTA86_WALLET_PROTOCOL',count:checks.length,checks}));
}catch(e){console.error('FAIL_DOTA86_WALLET',JSON.stringify({last:checks.at(-1),message:e.message?.slice(0,300)}));process.exitCode=1}
finally{lab.close()}
renameSync(STAGING_DB,new URL('./data/dota86-wallet-qa.sqlite',import.meta.url));
