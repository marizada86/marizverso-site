// Conversão de Marizetes em Diamantes (PLAN-DOTA86-073), de ponta a ponta com o provedor oficial e banco sintético:
// chave desligada por padrão, cotação por quantidade, recibo e evento com a origem, repetição sem novo débito, estorno
// à origem, renovação semanal, separação entre saldo pago e não pago, extrato, encerramento das vendas antigas
// (SPEC-DOTA86-ENCERRAR-ANTIGAS-20261208) e migração.
process.env.MZ_RUNTIME_PROFILE='staging';
process.env.MZ_PUBLIC_ORIGIN='https://dev.marizverso.com';
process.env.MZ_RUTH_ORIGIN='https://dev-ruth.marizverso.com';
process.env.MZ_DOTA86_ORIGIN='https://dota86-dev.marizverso.com';
delete process.env.MZ_LOCAL_WEB_QA;
delete process.env.MZ_DOTA86_DIAMONDS;
delete process.env.MZ_DOTA86_LEGACY_CLOSED;
const {createAccountLab,ORIGIN,STAGING_DB,LOCAL_DB}=await import('./domain/account-lab.mjs');
const {createAdminLab}=await import('./domain/admin-lab.mjs');
const {createDota86WalletLab,DOTA86_WALLET_PATH,DIAMOND_PRODUCT,MAX_CONVERSION,intentFingerprint,PRICES}=await import('./domain/dota86-wallet-lab.mjs');
const {createWeeklyReset}=await import('./domain/wallet-weekly-reset.mjs');
const {createWalletLab}=await import('./domain/wallet-lab.mjs');
const {originBalances}=await import('./domain/wallet-origin.mjs');
const {ledgerLabel}=await import('./domain/ledger-label.mjs');
const {DOTA86_DIAMONDS_ENABLED,DOTA86_LEGACY_CLOSED}=await import('./runtime-config.mjs');
import {createOTP} from '@better-auth/utils/otp';
import {execFileSync} from 'node:child_process';
import {base32} from '@better-auth/utils/base32';
import {randomBytes,createHash,randomUUID} from 'node:crypto';
import {existsSync,readFileSync,renameSync} from 'node:fs';
const checks=[];function ck(v,l){if(!v)throw Error('Assertion: '+l);checks.push(l)}
if(existsSync(STAGING_DB)||existsSync(LOCAL_DB))throw Error('Fresh synthetic candidate required');
const lab=await createAccountLab(),admin=createAdminLab(lab);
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
const read=async r=>({status:r.status,body:await r.json()});
const keys=o=>Object.keys(o).sort().join();
try{
 const op=await account('Admin','admin-diamonds@example.invalid'),p1=await account('Player','player-diamonds@example.invalid'),p2=await account('Payer','payer-diamonds@example.invalid');
 lab.db.prepare('INSERT INTO site_role_grants VALUES (?,?,?,?,?,NULL)').run('fixture-admin',op.id,'admin',null,Date.now());
 const enroll=await(await req('/two-factor/enable','POST',{password:op.password,method:'totp'},op.cookie)).json();
 const otp=createOTP(new TextDecoder().decode(base32.decode(new URL(enroll.totpURI).searchParams.get('secret'))));
 const mfa=await req('/two-factor/verify-totp','POST',{code:await otp.totp(),trustDevice:false},op.cookie);ck(mfa.ok,'admin MFA');op.cookie=jar(mfa);
 const H=c=>new Headers({cookie:c});
 const client=await lab.provisionDota86(H(op.cookie)),prov=await lab.provisionDota86Wallet(H(op.cookie));
 ck(client.ok&&prov.ok,'client and wallet provisioned');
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
  return 'Bearer '+(await res.json()).access_token;
 }
 const t1=await token(p1),t2=await token(p2),P='Dota86-Projector '+prov.projectorSecret;

 // One "environment" = the same wallet with a switch position and a funding.
 let clock=Date.parse('2026-12-10T12:00:00Z');
 const weekly=createWeeklyReset(lab,{enabled:true,amount:100,now:()=>clock,from:'2026-12-03'});
 function environment(options){
  const wallet=createDota86WalletLab(lab,{enabled:true,...options});
  const api=async(path,{method='GET',auth,body}={})=>read(await wallet.handle(new Request(ORIGIN+DOTA86_WALLET_PATH+path,{method,headers:{...(auth?{authorization:auth}:{}),...(body!==undefined?{'content-type':'application/json'}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{})}),{delegated:lab.dota86WalletDelegated}));
  return {
   api,
   quote:i=>api('/intents',{method:'POST',auth:P,body:i}),
   confirm:(auth,i,key=randomUUID())=>api('/purchases',{method:'POST',auth,body:{intentId:i.intentId,key}}),
   snapshot:async auth=>(await api('/snapshot',{auth})).body.snapshot,
   async deliver(purchaseId){
    const ev=(await api('/projections/lease',{method:'POST',auth:P,body:{}})).body.events.find(x=>x.purchaseId===purchaseId);
    ck(ev&&ev.action==='apply','lease delivers the apply event');
    const ack=await api('/projections/'+ev.eventId+'/ack',{method:'POST',auth:P,body:{purchaseId,quantity:ev.quantity,fingerprint:ev.fingerprint}});
    ck(ack.body.state==='delivered','delivery acknowledged');return ev;
   },
   async cancel(purchaseId){
    const ev=(await api('/purchases/'+purchaseId+'/void',{method:'POST',auth:P,body:{}})).body;
    const done=await api('/purchases/'+purchaseId+'/void-ack',{method:'POST',auth:P,body:{purchaseId,quantity:ev.quantity,fingerprint:ev.fingerprint}});
    ck(done.body.state==='compensated','technical void compensated');return ev;
   },
  };
 }
 const make=(subject,quantity,product=DIAMOND_PRODUCT)=>{const i={id:randomUUID(),subject,product,quantity};return {intentId:i.id,subject,product,quantity,fingerprint:intentFingerprint(i),expiresAt:Date.now()+10*60_000}};
 const origins=id=>{const o=originBalances(lab.db,id);return o.free+'/'+o.paid};

 // 1. Off by default: nothing changes for the Dota86 that is live today.
 ck(DOTA86_DIAMONDS_ENABLED===false,'MZ_DOTA86_DIAMONDS unset means off');
 const off=environment({weekly}),dev=environment({weekly,diamonds:true});
 let r=await off.quote(make(p1.id,7));ck(r.status===409&&r.body.code==='invalid_product','switch off: conversion quote refused');
 let s=await off.snapshot(t1);ck(keys(s)==='accountId,balance,currency,receipts,revision'&&s.balance===100,'switch off: snapshot unchanged');
 ck(!Object.hasOwn(PRICES,DIAMOND_PRODUCT)&&Object.keys(PRICES).length===22,'conversion is not in the price table');

 // 2. Quote by quantity.
 for(const bad of [0,-1,MAX_CONVERSION+1,1.5,'3',null])ck((await dev.quote(make(p1.id,bad))).status===400,'quantity refused: '+JSON.stringify(bad));
 ck((await dev.quote(make(p1.id,2,'dota86_vip'))).status===400,'other products still sell one at a time');
 const first=make(p1.id,7);
 r=await dev.quote(first);
 ck(r.status===200&&keys(r.body)==='currency,expiresAt,funding,intentId,price'&&r.body.price===7&&r.body.currency==='Marizetes'&&r.body.funding==='sandbox'&&r.body.expiresAt===first.expiresAt,'quote: price equals quantity, with funding');
 ck((await dev.quote(first)).body.price===7,'quote is idempotent');
 const changed={...first,quantity:8,fingerprint:intentFingerprint({id:first.intentId,subject:p1.id,product:DIAMOND_PRODUCT,quantity:8})};
 r=await dev.quote(changed);ck(r.status===409&&r.body.code==='intent_conflict','same intent cannot change its quantity');
 ck((await dev.quote(make(p1.id,MAX_CONVERSION))).status===200,'largest quantity quoted');

 // 3. Confirm, repeat, deliver.
 s=await dev.snapshot(t1);ck(s.balance===100&&s.convertible===100,'snapshot says how much can be converted');
 const key=randomUUID();
 r=await dev.confirm(t1,first,key);
 ck(r.status===202&&r.body.state==='pending_delivery'&&keys(r.body.receipt)==='currency,funding,id,price'&&r.body.receipt.price===7&&r.body.receipt.funding==='sandbox','receipt carries price and funding');
 ck(r.body.snapshot.balance===93&&r.body.snapshot.convertible===93,'debit of exactly the quantity');
 const bought=r.body.purchaseId;
 ck((await dev.confirm(t1,first,key)).body.purchaseId===bought,'same key returns same purchase');
 r=await dev.confirm(t1,first);ck(r.body.purchaseId===bought&&r.body.snapshot.balance===93,'other key never debits again');
 const second=make(p1.id,5);await dev.quote(second);
 r=await dev.confirm(t1,second);ck(r.status===409&&r.body.code==='purchase_pending','one delivery in flight per account');
 const ev=await dev.deliver(bought);
 ck(keys(ev)==='action,eventId,fingerprint,funding,intentId,product,purchaseId,quantity,subject'&&ev.quantity===7&&ev.product===DIAMOND_PRODUCT&&ev.funding==='sandbox','conversion event: the 8 fields plus funding');
 r=await dev.api('/purchases/'+bought,{auth:t1});ck(r.body.state==='delivered'&&r.body.receipt.funding==='sandbox','receipt can be read again');
 ck((await dev.api('/purchases/'+bought,{auth:t2})).status===404,'other account cannot see it');

 // 4. Technical void returns the Marizetes; too much is refused.
 r=await dev.confirm(t1,second);ck(r.body.snapshot.balance===88,'second conversion debited');
 const voided=await dev.cancel(r.body.purchaseId);ck(voided.action==='void'&&voided.funding==='sandbox','void event also carries funding');
 s=await dev.snapshot(t1);ck(s.balance===93&&s.convertible===93,'refund restores the balance');
 const tooBig=make(p1.id,94);await dev.quote(tooBig);
 r=await dev.confirm(t1,tooBig);ck(r.status===409&&r.body.code==='insufficient_balance','more than the balance is refused');

 // 5. The products on sale keep the old shapes.
 const vip=make(p1.id,1,'dota86_vip');
 r=await dev.quote(vip);ck(keys(r.body)==='currency,expiresAt,intentId,price'&&r.body.price===PRICES.dota86_vip,'vip quote unchanged');
 r=await dev.confirm(t1,vip);ck(keys(r.body.receipt)==='currency,id,price'&&r.body.snapshot.balance===90,'vip receipt unchanged');
 const vipEvent=await dev.deliver(r.body.purchaseId);ck(keys(vipEvent)==='action,eventId,fingerprint,intentId,product,purchaseId,quantity,subject','vip event keeps the 8 fields');

 // 6. Expiry and switching off after the quote: no debit, with a code the game already handles.
 const late=make(p1.id,2);await dev.quote(late);
 lab.db.prepare('UPDATE dota86_purchase_intents SET expires=1 WHERE id=?').run(late.intentId);
 r=await dev.confirm(t1,late);ck(r.body.code==='intent_expired','expired quote refused');
 const open=make(p1.id,2);await dev.quote(open);
 r=await off.confirm(t1,open);ck(r.status===409&&r.body.code==='intent_expired','switched off after the quote: refused as expired');
 ck((await off.snapshot(t1)).balance===90,'nothing was debited');
 r=await off.api('/purchases/'+bought,{auth:t1});ck(r.status===200&&r.body.receipt.funding==='sandbox','switched off: past conversion still readable');
 r=await off.confirm(t1,first);ck(r.body.purchaseId===bought,'switched off: repeating a debited intent returns it');
 const inFlight=make(p1.id,2);await dev.quote(inFlight);
 r=await dev.confirm(t1,inFlight);await off.deliver(r.body.purchaseId);ck((await off.snapshot(t1)).balance===88,'switched off: what was debited is still delivered');

 // 7. Weekly renewal while testing: the Marizete balance returns to 100, past conversions stay.
 clock+=7*86400_000;
 s=await dev.snapshot(t1);ck(s.balance===100&&s.convertible===100,'next week renews the convertible balance');
 ck(lab.db.prepare("SELECT count(*) n FROM dota86_wallet_purchases WHERE product=? AND state='delivered'").get(DIAMOND_PRODUCT).n===2,'delivered conversions untouched');
 ck(origins(p1.id)==='100/0','renewal is not paid balance');

 // 8. Origin. p2 gets a manual credit (never counts as paid) and a real top-up.
 await admin.grantCredits(H(op.cookie),p2.email,20,randomUUID());
 let serial=0;
 function topUp(userId,amount,provider='pix-manual'){
  const receipt=randomUUID(),ref='E2E'+(++serial),at=Date.now();
  lab.db.prepare('INSERT INTO wallet_accounts VALUES (?,?) ON CONFLICT DO NOTHING').run(userId,at);
  lab.db.prepare("INSERT INTO payment_receipts VALUES (?,?,?,?,?,'BRL','confirmed',?)").run(receipt,userId,provider,ref,amount*100,at);
  lab.db.prepare("INSERT INTO wallet_ledger VALUES (?,?,?,'payment',?,NULL,?,?,NULL)").run(randomUUID(),userId,amount,'pix:'+ref,at,receipt);
  return ref;
 }
 topUp(p2.id,3,'synthetic-in-process');
 ck(origins(p2.id)==='23/0','manual credit and synthetic payment are not paid');
 topUp(p2.id,50);
 ck(origins(p2.id)==='23/50','a real top-up is paid');
 const test=environment({diamonds:true}),game=environment({diamonds:true,funding:'paid'});
 s=await test.snapshot(t2);ck(s.balance===73&&s.convertible===23,'test environment sees only the unpaid balance');
 s=await game.snapshot(t2);ck(s.balance===73&&s.convertible===50,'new game sees only the paid balance');
 const tooMuch=make(p2.id,24);await test.quote(tooMuch);
 r=await test.confirm(t2,tooMuch);ck(r.body.code==='insufficient_balance','test environment cannot reach paid balance');
 const allFree=make(p2.id,23);await test.quote(allFree);
 r=await test.confirm(t2,allFree);ck(r.status===202&&origins(p2.id)==='0/50','test conversion takes only unpaid balance');
 await test.deliver(r.body.purchaseId);
 const testVip=make(p2.id,1,'dota86_vip');await test.quote(testVip);
 r=await test.confirm(t2,testVip);ck(r.body.code==='insufficient_balance'&&origins(p2.id)==='0/50','test products cannot spend paid balance either');
 r=await game.quote(make(p2.id,1,'dota86_vip'));ck(r.status===409&&r.body.code==='invalid_product','new game does not sell the old products');

 const paidOne=make(p2.id,30);
 r=await game.quote(paidOne);ck(r.body.funding==='paid','new game quote says paid');
 r=await test.quote(paidOne);ck(r.status===409&&r.body.code==='intent_conflict','the other environment cannot take over the quote');
 r=await test.confirm(t2,paidOne);ck(r.body.code==='intent_expired'&&origins(p2.id)==='0/50','nor confirm it');
 r=await game.confirm(t2,paidOne);
 ck(r.status===202&&r.body.receipt.funding==='paid'&&r.body.snapshot.balance===20&&r.body.snapshot.convertible===20,'paid conversion debits paid balance');
 const paidVoid=await game.cancel(r.body.purchaseId);
 ck(paidVoid.funding==='paid'&&origins(p2.id)==='0/50','void returns the Marizetes to the paid balance');
 await admin.grantCredits(H(op.cookie),p2.email,10,randomUUID());
 const paidTwo=make(p2.id,50);await game.quote(paidTwo);
 r=await game.confirm(t2,paidTwo);ck(origins(p2.id)==='10/0','paid conversion never mixes in unpaid balance');
 await game.deliver(r.body.purchaseId);
 const mixed=make(p2.id,1);await game.quote(mixed);
 r=await game.confirm(t2,mixed);ck(r.body.code==='insufficient_balance','unpaid balance is worth nothing in the new game');

 // Other uses of the wallet (Ruth, site) spend unpaid first, and a refund puts each part back.
 topUp(p2.id,40);
 const debit=randomUUID();
 lab.db.prepare("INSERT INTO wallet_ledger VALUES (?,?,?,'purchase',?,?,?,NULL,NULL)").run(debit,p2.id,-15,'ruth-purchase:'+debit,p2.id,Date.now());
 ck(origins(p2.id)==='0/35','other purchase: unpaid first, the rest from paid');
 lab.db.prepare("INSERT INTO wallet_ledger VALUES (?,?,?,'refund',?,NULL,?,NULL,?)").run(randomUUID(),p2.id,15,'ruth-compensation:'+debit,Date.now(),debit);
 ck(origins(p2.id)==='10/40','refund restores each origin');
 const ref=topUp(p2.id,8);
 lab.db.prepare("INSERT INTO wallet_ledger VALUES (?,?,?,'adjustment',?,NULL,?,NULL,NULL)").run(randomUUID(),p2.id,-8,'pix-refund:'+ref,Date.now());
 ck(origins(p2.id)==='10/40','a Pix refund leaves from the paid balance');

 // The renewal still refuses to run next to real payments.
 let refused=false;try{createWeeklyReset(lab,{enabled:true,amount:100})}catch{refused=true}
 ck(refused,'renewal refused once a real payment exists');
 for(const user of [p1,p2,op]){
  const o=originBalances(lab.db,user.id),total=lab.db.prepare('SELECT balance FROM wallet_balances WHERE user_id=?').get(user.id)?.balance??0;
  ck(o.free>=0&&o.paid>=0&&o.free+o.paid===total,'origins add up to the balance '+user.email);
 }

 // 9. Statement.
 const sheet=createWalletLab(lab).account,labels=async u=>(await sheet.overview(H(u.cookie))).history.map(x=>ledgerLabel(x,a=>a));
 const l1=await labels(p1);
 ck(l1.includes('Dotinha86 · Diamantes')&&l1.includes('Estorno Dotinha86 · Diamantes')&&!l1.includes('Dotinha86 · undefined'),'statement names conversion and refund');

 // 10. Closing the old sales (SPEC-DOTA86-ENCERRAR-ANTIGAS-20261208): no new quote, everything already started goes on.
 const configured=value=>execFileSync(process.execPath,['--input-type=module','-e',"console.log((await import('./runtime-config.mjs')).DOTA86_LEGACY_CLOSED)"],{cwd:new URL('.',import.meta.url),env:{...process.env,...(value===undefined?{}:{MZ_DOTA86_LEGACY_CLOSED:value})},encoding:'utf8'}).trim();
 ck(DOTA86_LEGACY_CLOSED===false&&configured()==='false','MZ_DOTA86_LEGACY_CLOSED unset means open');
 ck(configured('1')==='true'&&configured('0')==='false'&&configured('true')==='false','only the value 1 closes');
 const selling=environment({diamonds:true}),closed=environment({diamonds:true,legacyClosed:true}),nothing=environment({legacyClosed:true});
 const perk=Object.keys(PRICES).find(p=>p.startsWith('dota86_perk_'));
 const openQuote=make(p1.id,1,'dota86_vip_3m'),leftToExpire=make(p1.id,1,'dota86_vip'),debited=make(p2.id,1,perk);
 for(const i of [openQuote,leftToExpire,debited])ck((await selling.quote(i)).status===200,'quoted before closing: '+i.product);
 r=await selling.confirm(t2,debited);ck(r.status===202&&r.body.state==='pending_delivery','debited before closing');
 const pendingId=r.body.purchaseId;
 const stored=()=>lab.db.prepare('SELECT count(*) n FROM dota86_purchase_intents').get().n,expiry=i=>lab.db.prepare('SELECT expires FROM dota86_purchase_intents WHERE id=?').get(i.intentId).expires;
 const intentsBefore=stored(),refusedOnes=Object.keys(PRICES).map(p=>make(p1.id,1,p));
 for(const i of refusedOnes){r=await closed.quote(i);ck(r.status===409&&r.body.code==='invalid_product','closed: new quote refused '+i.product)}
 ck(stored()===intentsBefore,'closed: a refused quote records nothing');
 const expiresBefore=expiry(openQuote);
 r=await closed.quote({...openQuote,expiresAt:openQuote.expiresAt+60_000});
 ck(r.status===409&&r.body.code==='invalid_product'&&expiry(openQuote)===expiresBefore,'closed: an open quote cannot be renewed');
 const left=(await closed.snapshot(t1)).balance;
 r=await closed.confirm(t1,openQuote);
 ck(r.status===202&&keys(r.body.receipt)==='currency,id,price'&&r.body.receipt.price===PRICES.dota86_vip_3m&&r.body.snapshot.balance===left-PRICES.dota86_vip_3m,'closed: an open quote can still be confirmed');
 const lastOld=r.body.purchaseId;
 ck((await closed.confirm(t1,openQuote)).body.purchaseId===lastOld,'closed: repeating returns the same purchase');
 const lastEvent=await closed.deliver(lastOld);ck(keys(lastEvent)==='action,eventId,fingerprint,intentId,product,purchaseId,quantity,subject','closed: old product is still delivered');
 ck((await closed.api('/purchases/'+lastOld,{auth:t1})).body.state==='delivered','closed: receipt can be read');
 ck((await closed.confirm(t2,debited)).body.purchaseId===pendingId,'closed: a purchase debited earlier is returned');
 const beforeVoid=(await closed.snapshot(t2)).balance;
 await closed.cancel(pendingId);ck((await closed.snapshot(t2)).balance===beforeVoid+PRICES[perk],'closed: technical void still refunds');
 lab.db.prepare('UPDATE dota86_purchase_intents SET expires=1 WHERE id=?').run(leftToExpire.intentId);
 r=await closed.confirm(t1,leftToExpire);ck(r.status===409&&r.body.code==='intent_expired','closed: what was left open expires as usual');
 const conversionWhileClosed=make(p1.id,2);
 ck((await closed.quote(conversionWhileClosed)).body.funding==='sandbox','closed: conversion is still quoted');
 r=await closed.confirm(t1,conversionWhileClosed);ck(r.status===202,'closed: conversion still debits');await closed.deliver(r.body.purchaseId);
 ck((await nothing.quote(make(p1.id,2))).body.code==='invalid_product'&&(await nothing.quote(make(p1.id,1,'dota86_vip'))).body.code==='invalid_product','closed with conversion off: nothing for sale');
 r=await selling.quote(refusedOnes[0]);ck(r.status===200&&r.body.price===PRICES[refusedOnes[0].product],'reopening sells again, same intent included');

 // 11. Migration over a database that already has purchases, written the way the previous version writes (rollback).
 {const D=(await import('better-sqlite3')).default,sql=f=>readFileSync(new URL('./domain/'+f,import.meta.url),'utf8'),m=new D(':memory:');
  m.pragma('foreign_keys=ON');m.exec('CREATE TABLE site_users(id TEXT PRIMARY KEY);CREATE TABLE wallet_ledger(id TEXT PRIMARY KEY)');m.exec(sql('0009_dota86_wallet.sql'));
  m.transaction(()=>m.exec(sql('0014_dota86_perks.sql'))).immediate();
  const h='a'.repeat(64);m.exec("INSERT INTO site_users VALUES ('u');INSERT INTO wallet_ledger VALUES ('d')");
  const add=(id,product,quantity)=>{try{m.prepare('INSERT INTO dota86_purchase_intents VALUES (?,?,?,?,?,?,?)').run(id,'u',product,quantity,h,1,1);return true}catch{return false}};
  add('i','dota86_vip',1);add('i2','dota86_perk_sure',1);
  m.prepare("INSERT INTO dota86_wallet_purchases VALUES ('p','i','u','dota86_vip',1,?,'d','delivered',1,1)").run(h);
  const before=JSON.stringify(m.prepare('SELECT * FROM dota86_purchase_intents ORDER BY id').all());
  m.transaction(()=>m.exec(sql('0015_dota86_diamonds.sql'))).immediate();
  ck(JSON.stringify(m.prepare('SELECT * FROM dota86_purchase_intents ORDER BY id').all())===before&&m.prepare('SELECT count(*) n FROM dota86_wallet_purchases').get().n===1&&m.prepare('PRAGMA foreign_key_check').all().length===0,'migration keeps intents and purchases');
  ck(add('v','dota86_vip_3m',1),'previous version still writes after the migration');
  ck(add('a','dota86_diamonds',1)&&add('b','dota86_diamonds',32767),'conversion quantities accepted');
  ck(!add('c','dota86_diamonds',0)&&!add('e','dota86_diamonds',32768)&&!add('f','dota86_vip',2)&&!add('g','outra_coisa',1),'everything else refused');
  let orphan=false;try{m.exec("DELETE FROM dota86_purchase_intents WHERE id='i'")}catch{orphan=true}ck(orphan,'purchases still reference the intents');m.close();}
 ck(lab.db.prepare('PRAGMA foreign_key_check').all().length===0,'database constraints');
 console.log(JSON.stringify({status:'PASS_DOTA86_DIAMONDS',count:checks.length,checks}));
}catch(e){console.error('FAIL_DOTA86_DIAMONDS',JSON.stringify({last:checks.at(-1),message:e.message?.slice(0,300)}));process.exitCode=1}
finally{lab.close()}
renameSync(STAGING_DB,new URL('./data/dota86-diamonds-qa.sqlite',import.meta.url));
