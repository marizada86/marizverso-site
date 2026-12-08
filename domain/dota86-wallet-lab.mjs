// Dota86 wallet protocol for the Marizverso 2.0 Central (rc6b; PLAN-MZ-FECHAMENTO-20261201 B-D1).
// Mirrors ruth-wallet-lab.mjs for the contract in SPEC-DOTA86-006 (api/game/wallet.py on the Dota86 side):
// intent (service credential) -> confirmation (delegated token + idempotency key) -> outbox -> delivery ack.
// All state transitions are local transactions; transport never runs under a database lock.
import {PERK_NAMES,PERK_PRICE} from './dota86-perks.mjs';
import {createHash,randomUUID,timingSafeEqual} from 'node:crypto';
import {assertCandidate} from './account-lab.mjs';
import {originBalances} from './wallet-origin.mjs';

export const DOTA86_WALLET_PATH='/api/internal/dota86-wallet/v1';
// Prices are the Marizverso side of the contract; the Dota86 mirrors them in economy.MARIZETE_PRODUCTS.
// B-004 (PLAN-DOTA86-060): 3 Marizetes a month; 1, 3 and 6 months at 3, 9 and 18 (no discount);
// the 12-month product no longer exists (an intent for it is refused as invalid_product).
export const PRICES=Object.freeze({dota86_vip:3,dota86_vip_3m:9,dota86_vip_6m:18,
 ...Object.fromEntries(Object.keys(PERK_NAMES).map(p=>[p,PERK_PRICE]))});
// Conversão em Diamantes (PLAN-DOTA86-073): 1 Marizete por Diamante, só de ida; fora da tabela de preços porque a
// quantidade varia. A Central só debita e comprova; o saldo de Diamantes é do jogo.
export const DIAMOND_PRODUCT='dota86_diamonds';
export const MAX_CONVERSION=32767;
const priceOf=intent=>intent.product===DIAMOND_PRODUCT?intent.quantity:PRICES[intent.product];
const INTENT_TTL=15*60_000;

export class WalletError extends Error{constructor(code,status=400){super(code);this.code=code;this.status=status}}
const fail=(code,status=400)=>{throw new WalletError(code,status)};
const sha=value=>createHash('sha256').update(value).digest('hex');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const uuid=value=>typeof value==='string'&&UUID.test(value)?value:fail('invalid_id');
const text=(value,max)=>typeof value==='string'&&value.length>0&&value.length<=max?value:fail('invalid');
const integer=(value,min,max)=>Number.isSafeInteger(value)&&value>=min&&value<=max?value:fail('invalid');
function strict(input,fields){
 if(!input||typeof input!=='object'||Array.isArray(input))fail('invalid');
 const keys=Object.keys(input);
 if(keys.length!==fields.length||fields.some(f=>!Object.hasOwn(input,f)))fail('invalid_fields');
 return input;
}
// Must match Dota86 wallet.fingerprint: sha256 of compact JSON [intentId, subject, product, quantity], non-ASCII kept.
export function intentFingerprint(i){return sha(JSON.stringify([i.id,i.subject,i.product,i.quantity]))}

// `diamonds` liga a conversão (MZ_DOTA86_DIAMONDS, desligada por padrão). `funding` é a origem que este ambiente
// consome: 'sandbox' (dota86-dev, só saldo não pago) ou 'paid' (jogo novo, só saldo pago). Hoje só existe o sandbox.
// `legacyClosed` (MZ_DOTA86_LEGACY_CLOSED) encerra a venda da tabela de preços: só recusa cotação, inclusive a renovação
// de uma já aberta. Confirmação, fila e anulação não mudam, para o que já começou terminar.
export function createDota86WalletLab(lab,{now=()=>Date.now(),enabled=false,weekly=null,diamonds=false,funding='sandbox',legacyClosed=false}={}){
 const db=lab.db;assertCandidate(db);
 if(funding!=='sandbox'&&funding!=='paid')throw Error('Invalid wallet funding');
 const limits=new Map();
 function limit(key,max,windowMs){
  const t=now(),entry=limits.get(key);
  if(!entry||entry.reset<=t){limits.set(key,{count:1,reset:t+windowMs});return}
  if(++entry.count>max)fail('rate_limited',429);
 }
 const atomic=fn=>db.transaction(fn).immediate();
 const verified=db.prepare("SELECT id FROM site_users WHERE id=? AND status='active' AND email_verified_at IS NOT NULL");
 const ensureWallet=id=>db.prepare('INSERT INTO wallet_accounts VALUES (?,?) ON CONFLICT DO NOTHING').run(id,now());
 const balance=id=>db.prepare('SELECT balance FROM wallet_balances WHERE user_id=?').get(id)?.balance??0;
 const audit=(actor,action,type,subject)=>db.prepare('INSERT INTO audit_events VALUES (?,?,?,?,?,?,?,?)').run(randomUUID(),actor,action,type,subject,now(),randomUUID(),'accepted');
 const walletEvent=(user,purchase,state)=>db.prepare('INSERT INTO dota86_wallet_events VALUES (?,?,?,?,?)').run(randomUUID(),user,purchase,state,now());
 const spendable=id=>originBalances(db,id)[funding==='paid'?'paid':'free'];
 const fundingOf=intentId=>db.prepare('SELECT funding FROM dota86_conversion_funding WHERE intent_id=?').get(intentId)?.funding;
 // Só a conversão leva `funding`; os outros produtos respondem exatamente como antes.
 const origin=intent=>intent.product===DIAMOND_PRODUCT?{funding:fundingOf(intent.id)}:{};

 function snapshot(userId){
  weekly?.ensure(userId);
  return atomic(()=>{
   const ledger=db.prepare('SELECT count(*) n FROM wallet_ledger WHERE user_id=?').get(userId).n;
   const events=db.prepare('SELECT count(*) n FROM dota86_wallet_events WHERE user_id=?').get(userId).n;
   const receipts=db.prepare('SELECT id,delta,source,occurred_at AS at FROM wallet_ledger WHERE user_id=? ORDER BY rowid DESC LIMIT 20').all(userId);
   // `convertible`: quanto este ambiente pode converter agora. Só aparece com a conversão ligada.
   return {accountId:userId,revision:ledger+events,currency:'Marizetes',balance:balance(userId),receipts,...(diamonds?{convertible:spendable(userId)}:{})};
  });
 }

 function service(raw){
  if(typeof raw!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(raw))fail('unauthenticated',401);
  const row=db.prepare("SELECT projector_secret_hash h FROM dota86_wallet_provision WHERE id=1 AND state='completed'").get();
  if(!row?.h||!timingSafeEqual(Buffer.from(sha(raw)),Buffer.from(row.h)))fail('unauthenticated',401);
  limit('dota86-projector',600,60_000);
 }

 function register(input){
  const d=strict(input,['intentId','subject','product','quantity','fingerprint','expiresAt']);
  const t=now();
  const conversion=d.product===DIAMOND_PRODUCT;
  // O jogo novo ('paid') só converte: assinatura e melhorias por Marizetes não existem lá.
  const sold=conversion?diamonds:!legacyClosed&&funding==='sandbox'&&Object.hasOwn(PRICES,d.product);
  const intent={id:uuid(d.intentId),subject:text(d.subject,255),product:sold?d.product:fail('invalid_product',409),
   quantity:conversion?integer(d.quantity,1,MAX_CONVERSION):d.quantity===1?1:fail('invalid'),
   fingerprint:typeof d.fingerprint==='string'&&/^[0-9a-f]{64}$/.test(d.fingerprint)?d.fingerprint:fail('invalid'),expires:integer(d.expiresAt,t+1,t+INTENT_TTL+5000)};
  if(intent.fingerprint!==intentFingerprint(intent))fail('intent_conflict',409);
  return atomic(()=>{
   const old=db.prepare('SELECT * FROM dota86_purchase_intents WHERE id=?').get(intent.id);
   if(old){
    if(old.fingerprint!==intent.fingerprint||old.subject!==intent.subject||(conversion&&fundingOf(old.id)!==funding))fail('intent_conflict',409);
    if(!db.prepare('SELECT 1 FROM dota86_wallet_purchases WHERE intent_id=?').get(intent.id))db.prepare('UPDATE dota86_purchase_intents SET expires=? WHERE id=?').run(intent.expires,intent.id);
   }else{
    if(!verified.get(intent.subject))fail('invalid_subject',409);
    db.prepare('INSERT INTO dota86_purchase_intents VALUES (?,?,?,?,?,?,?)').run(intent.id,intent.subject,intent.product,intent.quantity,intent.fingerprint,intent.expires,t);
    if(conversion)db.prepare('INSERT INTO dota86_conversion_funding VALUES (?,?)').run(intent.id,funding);
   }
   return {intentId:intent.id,price:priceOf(intent),currency:'Marizetes',expiresAt:intent.expires,...origin(intent)};
  });
 }

 const row=value=>db.prepare('SELECT * FROM dota86_wallet_purchases WHERE id=?').get(uuid(value))??fail('not_found',404);
 function event(p,eventId){
  const intent=db.prepare('SELECT * FROM dota86_purchase_intents WHERE id=?').get(p.intent_id);
  const id=eventId??db.prepare('SELECT id FROM dota86_wallet_outbox WHERE purchase_id=?').get(p.id).id;
  // Exactly the 8 fields the Dota86 client accepts (EVENT_FIELDS); a conversion adds `funding`.
  return {eventId:id,purchaseId:p.id,intentId:intent.id,subject:intent.subject,product:intent.product,quantity:p.quantity,fingerprint:p.fingerprint,
   action:p.state==='void_pending'||p.state==='compensated'?'void':'apply',...origin(intent)};
 }
 function result(userId,p){
  const debit=db.prepare('SELECT delta FROM wallet_ledger WHERE id=?').get(p.debit_id);
  return {purchaseId:p.id,intentId:p.intent_id,state:p.state,receipt:{id:p.debit_id,price:-debit.delta,currency:'Marizetes',...origin({id:p.intent_id,product:p.product})},snapshot:snapshot(userId)};
 }

 function purchase(userId,input){
  const d=strict(input,['intentId','key']),intentId=uuid(d.intentId),key=uuid(d.key);
  weekly?.ensure(userId);
  const purchaseId=atomic(()=>{
   const prior=db.prepare('SELECT intent_id,purchase_id FROM dota86_wallet_idempotency WHERE user_id=? AND key=?').get(userId,key);
   if(prior)return prior.intent_id===intentId?prior.purchase_id:fail('idempotency_conflict',409);
   const intent=db.prepare('SELECT * FROM dota86_purchase_intents WHERE id=? AND subject=?').get(intentId,userId)??fail('not_found',404);
   const existing=db.prepare('SELECT id FROM dota86_wallet_purchases WHERE intent_id=?').get(intent.id);
   if(existing){db.prepare('INSERT INTO dota86_wallet_idempotency VALUES (?,?,?,?)').run(userId,key,intent.id,existing.id);return existing.id}
   if(intent.expires<=now())fail('intent_expired',409);
   // Cotação que este ambiente não vende mais (conversão desligada, ou cotada para outra origem) conta como vencida:
   // é o código que o jogo já entende para desfazer a confirmação, sem débito.
   const conversion=intent.product===DIAMOND_PRODUCT;
   if(conversion?!diamonds||fundingOf(intent.id)!==funding:funding!=='sandbox')fail('intent_expired',409);
   // One delivery in flight per account: a second purchase waits for the first to be delivered or compensated.
   if(db.prepare("SELECT 1 FROM dota86_wallet_purchases WHERE user_id=? AND state IN ('pending_delivery','void_pending')").get(userId))fail('purchase_pending',409);
   const price=priceOf(intent);
   ensureWallet(userId);
   // O saldo da outra origem não entra na conta: para este ambiente, ele não existe.
   if(spendable(userId)<price)fail('insufficient_balance',409);
   const id=randomUUID(),debitId=randomUUID(),t=now();
   db.prepare("INSERT INTO wallet_ledger VALUES (?,?,?,'purchase',?,?,?,NULL,NULL)").run(debitId,userId,-price,'dota86-purchase:'+id,userId,t);
   db.prepare("INSERT INTO dota86_wallet_purchases VALUES (?,?,?,?,?,?,?,'pending_delivery',?,?)").run(id,intent.id,userId,intent.product,intent.quantity,intent.fingerprint,debitId,t,t);
   db.prepare('INSERT INTO dota86_wallet_outbox(id,purchase_id) VALUES (?,?)').run(randomUUID(),id);
   db.prepare('INSERT INTO dota86_wallet_idempotency VALUES (?,?,?,?)').run(userId,key,intent.id,id);
   audit(userId,'dota86.wallet.purchase','dota86_purchase',id);
   walletEvent(userId,id,'pending_delivery');
   return id;
  });
  return get(userId,purchaseId);
 }

 function get(userId,value){
  const p=row(value);
  if(p.user_id!==userId)fail('not_found',404);
  return result(userId,p);
 }

 function lease(){
  return atomic(()=>{
   const rows=db.prepare(`SELECT p.*,o.id event_id FROM dota86_wallet_outbox o JOIN dota86_wallet_purchases p ON p.id=o.purchase_id
    WHERE o.acknowledged=0 AND o.lease_until<=? AND p.state IN ('pending_delivery','void_pending') ORDER BY p.created,p.rowid LIMIT 100`).all(now());
   for(const r of rows)db.prepare('UPDATE dota86_wallet_outbox SET lease_until=? WHERE id=?').run(now()+60_000,r.event_id);
   return {events:rows.map(r=>event(r,r.event_id))};
  });
 }
 function match(p,input,eventId){
  const d=strict(input,['purchaseId','quantity','fingerprint']),ev=event(p);
  if(d.purchaseId!==p.id||d.quantity!==p.quantity||d.fingerprint!==p.fingerprint||(eventId&&eventId!==ev.eventId))fail('receipt_conflict',409);
 }
 function ack(eventId,input){
  return atomic(()=>{
   const o=db.prepare('SELECT purchase_id FROM dota86_wallet_outbox WHERE id=?').get(uuid(eventId))??fail('not_found',404);
   const p=row(o.purchase_id);match(p,input,eventId);
   if(p.state==='compensated')fail('terminal_void',409);
   // An apply committed before a void request wins; it must never be refunded.
   if(p.state!=='delivered'){
    db.prepare("UPDATE dota86_wallet_purchases SET state='delivered',updated=? WHERE id=?").run(now(),p.id);
    db.prepare('UPDATE dota86_wallet_outbox SET acknowledged=1 WHERE id=?').run(eventId);
    walletEvent(p.user_id,p.id,'delivered');
   }
   return {state:'delivered'};
  });
 }
 function requestVoid(purchaseId){
  return atomic(()=>{
   const p=row(purchaseId);
   if(p.state==='delivered')fail('already_delivered',409);
   if(p.state==='pending_delivery'){
    db.prepare("UPDATE dota86_wallet_purchases SET state='void_pending',updated=? WHERE id=?").run(now(),p.id);
    db.prepare('UPDATE dota86_wallet_outbox SET lease_until=0 WHERE purchase_id=?').run(p.id);
    p.state='void_pending';
   }
   return event(p);
  });
 }
 function voidAck(purchaseId,input){
  return atomic(()=>{
   const p=row(purchaseId);match(p,input);
   if(p.state==='compensated')return {state:'compensated'};
   if(p.state!=='void_pending')fail('void_fence_required',409);
   const debit=db.prepare('SELECT delta FROM wallet_ledger WHERE id=?').get(p.debit_id);
   db.prepare("INSERT INTO wallet_ledger VALUES (?,?,?,'refund',?,NULL,?,NULL,?)").run(randomUUID(),p.user_id,-debit.delta,'dota86-compensation:'+p.debit_id,now(),p.debit_id);
   db.prepare("UPDATE dota86_wallet_purchases SET state='compensated',updated=? WHERE id=?").run(now(),p.id);
   db.prepare('UPDATE dota86_wallet_outbox SET acknowledged=1 WHERE purchase_id=?').run(p.id);
   walletEvent(p.user_id,p.id,'compensated');
   audit(null,'dota86.wallet.technical_compensation','dota86_purchase',p.id);
   return {state:'compensated'};
  });
 }

 const headers={'content-type':'application/json','cache-control':'private, no-store',vary:'Authorization','referrer-policy':'no-referrer','x-content-type-options':'nosniff'};
 const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers});
 async function body(request){
  if(request.headers.get('content-type')?.split(';')[0]!=='application/json')fail('content_type',415);
  const raw=await request.arrayBuffer();
  if(raw.byteLength>8192)fail('too_large',413);
  let input;try{input=JSON.parse(Buffer.from(raw).toString('utf8'))}catch{fail('invalid')}
  if(!input||typeof input!=='object'||Array.isArray(input))fail('invalid');
  return input;
 }
 // delegated(token, scope) resolves the Central user id from an introspected OIDC access token, or null.
 async function handle(request,{delegated}){
  try{
   // DOTA86_WALLET_ENABLED switch (D3): off => the wallet does not exist for the Dota86 (it runs with its wallet disabled).
   if(!enabled)fail('wallet_unavailable',503);
   const url=new URL(request.url),path=url.pathname.slice(DOTA86_WALLET_PATH.length);
   if(!url.pathname.startsWith(DOTA86_WALLET_PATH+'/')||url.search)fail('not_found',404);
   if(!['GET','POST'].includes(request.method))fail('method',405);
   const raw=request.headers.get('authorization');
   const delegatedRoute=path==='/snapshot'||path==='/purchases'||/^\/purchases\/[0-9a-f-]{36}$/.test(path);
   if(delegatedRoute){
    if(!raw?.startsWith('Bearer ')||raw.length>8192)fail('unauthenticated',401);
    const userId=await delegated(raw.slice(7),request.method==='POST'?'dota86:purchase':'wallet:read');
    if(!userId)fail('unauthenticated',401);
    limit('dota86-wallet:'+userId,120,60_000);
    if(path==='/snapshot'&&request.method==='GET')return json({snapshot:snapshot(userId)});
    if(path==='/purchases'&&request.method==='POST'){const r=purchase(userId,await body(request));return json(r,r.state==='pending_delivery'?202:200)}
    if(request.method==='GET'&&path.startsWith('/purchases/'))return json(get(userId,path.split('/')[2]));
    fail('method',405);
   }
   // Separate service credential; a delegated token cannot reach these transitions.
   if(!raw?.startsWith('Dota86-Projector '))fail('unauthenticated',401);
   service(raw.slice('Dota86-Projector '.length));
   if(request.method!=='POST')fail('method',405);
   const input=await body(request);
   if(path==='/intents')return json(register(input));
   if(path==='/projections/lease'){strict(input,[]);return json(lease())}
   let m=/^\/projections\/([0-9a-f-]{36})\/ack$/.exec(path);
   if(m)return json(ack(m[1],input));
   m=/^\/purchases\/([0-9a-f-]{36})\/(void|void-ack)$/.exec(path);
   if(m){if(m[2]==='void'){strict(input,[]);return json(requestVoid(m[1]))}return json(voidAck(m[1],input))}
   fail('not_found',404);
  }catch(error){
   return error instanceof WalletError?json({code:error.code},error.status):json({code:'wallet_unavailable'},503);
  }
 }
 return {handle,snapshot,register,purchase,get,lease,ack,requestVoid,voidAck,service};
}
