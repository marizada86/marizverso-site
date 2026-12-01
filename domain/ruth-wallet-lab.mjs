// Ruth wallet protocol for the Marizverso 2.0 Central.
// Port of base A lib/platform-economy/ruth-purchases.ts + ruth-http.ts onto the L1 ledger (wallet_ledger).
// All state transitions are local transactions; transport never runs under a database lock.
import {createHash,randomUUID,timingSafeEqual} from 'node:crypto';
import {assertCandidate} from './account-lab.mjs';

export const RUTH_WALLET_PATH='/api/internal/ruth-wallet/v1';
export const PRICES=Object.freeze({campaign:20,seat:5});
const MAX_SEATS=999;
const INTENT_TTL=15*60_000;

export class WalletError extends Error{constructor(code,status=400){super(code);this.code=code;this.status=status}}
const fail=(code,status=400)=>{throw new WalletError(code,status)};
const sha=value=>createHash('sha256').update(value).digest('hex');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const uuid=value=>typeof value==='string'&&UUID.test(value)?value:fail('invalid_id');
const text=(value,max)=>typeof value==='string'&&value.length>0&&value.length<=max?value:fail('invalid');
const integer=(value,min,max)=>Number.isSafeInteger(value)&&value>=min&&value<=max?value:fail('invalid');
export function strict(input,fields){
 if(!input||typeof input!=='object'||Array.isArray(input))fail('invalid');
 const keys=Object.keys(input);
 if(keys.length!==fields.length||fields.some(f=>!Object.hasOwn(input,f)))fail('invalid_fields');
 return input;
}
// Must match Ruth wallet_purchases.fingerprint (compact JSON, non-ASCII kept, sha256 hex).
export function intentFingerprint(i){return sha(JSON.stringify([i.id,i.campaign_id,i.subject,i.product,i.expected_version,i.name]))}

export function createRuthWalletLab(lab,{now=()=>Date.now(),weekly=null}={}){
 const db=lab.db;assertCandidate(db);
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
 const rightEvent=(user,purchase,state)=>db.prepare('INSERT INTO ruth_wallet_events VALUES (?,?,?,?,?)').run(randomUUID(),user,purchase,state,now());

 function snapshot(userId){
  weekly?.ensure(userId);
  return atomic(()=>{
   const ledger=db.prepare('SELECT count(*) n FROM wallet_ledger WHERE user_id=?').get(userId).n;
   const events=db.prepare('SELECT count(*) n FROM ruth_wallet_events WHERE user_id=?').get(userId).n;
   const receipts=db.prepare('SELECT id,delta,source,occurred_at AS at FROM wallet_ledger WHERE user_id=? ORDER BY rowid DESC LIMIT 20').all(userId);
   const campaigns=db.prepare('SELECT campaign_id AS campaignId,name,seats,version,state FROM ruth_wallet_rights WHERE owner_id=? ORDER BY name').all(userId);
   return {accountId:userId,revision:ledger+events,currency:'Marizetes',balance:balance(userId),receipts,campaigns};
  });
 }

 function service(raw){
  if(typeof raw!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(raw))fail('unauthenticated',401);
  const row=db.prepare("SELECT projector_secret_hash h FROM ruth_wallet_provision WHERE id=1 AND state='completed'").get();
  if(!row?.h||!timingSafeEqual(Buffer.from(sha(raw)),Buffer.from(row.h)))fail('unauthenticated',401);
  limit('ruth-projector',600,60_000);
 }

 function register(input){
  const d=strict(input,['intentId','campaignId','subject','product','expectedVersion','name','fingerprint','expiresAt']);
  const t=now();
  const intent={id:uuid(d.intentId),campaign_id:uuid(d.campaignId),subject:text(d.subject,255),product:d.product,expected_version:integer(d.expectedVersion,0,2_147_483_646),name:text(d.name,100),fingerprint:typeof d.fingerprint==='string'&&/^[0-9a-f]{64}$/.test(d.fingerprint)?d.fingerprint:fail('invalid'),expires:integer(d.expiresAt,t+1,t+INTENT_TTL+5000)};
  if(!['campaign','seat'].includes(intent.product)||(intent.product==='campaign')!==(intent.expected_version===0)||intent.fingerprint!==intentFingerprint(intent))fail('intent_conflict',409);
  return atomic(()=>{
   const old=db.prepare('SELECT * FROM ruth_purchase_intents WHERE id=? OR (campaign_id=? AND product=? AND expected_version=?)').get(intent.id,intent.campaign_id,intent.product,intent.expected_version);
   if(old){
    if(old.id!==intent.id||old.fingerprint!==intent.fingerprint)fail('intent_conflict',409);
    if(!db.prepare('SELECT 1 FROM ruth_wallet_purchases WHERE intent_id=?').get(intent.id))db.prepare('UPDATE ruth_purchase_intents SET expires=? WHERE id=?').run(intent.expires,intent.id);
   }else{
    if(!verified.get(intent.subject))fail('invalid_subject',409);
    db.prepare('INSERT INTO ruth_purchase_intents VALUES (?,?,?,?,?,?,?,?,?)').run(intent.id,intent.campaign_id,intent.subject,intent.product,intent.expected_version,intent.name,intent.fingerprint,intent.expires,t);
   }
   return {intentId:intent.id,price:PRICES[intent.product],currency:'Marizetes',expiresAt:intent.expires};
  });
 }

 const row=value=>db.prepare('SELECT * FROM ruth_wallet_purchases WHERE id=?').get(uuid(value))??fail('not_found',404);
 function event(purchase,eventId){
  const intent=db.prepare('SELECT * FROM ruth_purchase_intents WHERE id=?').get(purchase.intent_id);
  const id=eventId??db.prepare('SELECT id FROM ruth_wallet_outbox WHERE purchase_id=?').get(purchase.id).id;
  return {eventId:id,purchaseId:purchase.id,intentId:intent.id,campaignId:intent.campaign_id,subject:intent.subject,product:intent.product,name:intent.name,
   expectedVersion:purchase.expected_version,version:purchase.version,seats:purchase.seats,entitlementId:purchase.entitlement_id,fingerprint:purchase.fingerprint,
   action:purchase.state==='void_pending'||purchase.state==='compensated'?'void':'apply'};
 }
 function result(userId,purchase){
  const debit=db.prepare('SELECT delta FROM wallet_ledger WHERE id=?').get(purchase.debit_id);
  return {purchaseId:purchase.id,intentId:purchase.intent_id,state:purchase.state,receipt:{id:purchase.debit_id,price:-debit.delta,currency:'Marizetes'},snapshot:snapshot(userId)};
 }

 function purchase(userId,input){
  const d=strict(input,['intentId','key']),intentId=uuid(d.intentId),key=uuid(d.key);
  weekly?.ensure(userId);
  const purchaseId=atomic(()=>{
   const prior=db.prepare('SELECT intent_id,purchase_id FROM ruth_wallet_idempotency WHERE user_id=? AND key=?').get(userId,key);
   if(prior)return prior.intent_id===intentId?prior.purchase_id:fail('idempotency_conflict',409);
   const intent=db.prepare('SELECT * FROM ruth_purchase_intents WHERE id=? AND subject=?').get(intentId,userId)??fail('not_found',404);
   const existing=db.prepare('SELECT id FROM ruth_wallet_purchases WHERE intent_id=?').get(intent.id);
   if(existing){db.prepare('INSERT INTO ruth_wallet_idempotency VALUES (?,?,?,?)').run(userId,key,intent.id,existing.id);return existing.id}
   if(intent.expires<=now())fail('intent_expired',409);
   const right=db.prepare('SELECT * FROM ruth_wallet_rights WHERE campaign_id=?').get(intent.campaign_id);
   if(intent.product==='campaign'?Boolean(right):(!right||right.owner_id!==userId||right.state!=='active'||right.version!==intent.expected_version))fail('revision_conflict',409);
   if(right&&right.seats>=MAX_SEATS)fail('capacity_limit',409);
   if(db.prepare("SELECT 1 FROM ruth_wallet_purchases WHERE campaign_id=? AND state IN ('pending_delivery','void_pending')").get(intent.campaign_id))fail('purchase_pending',409);
   const price=PRICES[intent.product];
   ensureWallet(userId);
   if(balance(userId)<price)fail('insufficient_balance',409);
   const id=randomUUID(),debitId=randomUUID(),entitlementId=right?.entitlement_id??randomUUID(),version=intent.expected_version+1,seats=right?right.seats+1:4,t=now();
   db.prepare("INSERT INTO wallet_ledger VALUES (?,?,?,'purchase',?,?,?,NULL,NULL)").run(debitId,userId,-price,'ruth-purchase:'+id,userId,t);
   if(!right)db.prepare("INSERT INTO ruth_wallet_rights VALUES (?,?,?,?,?,?,'active')").run(intent.campaign_id,entitlementId,userId,intent.name,seats,version);
   else db.prepare('UPDATE ruth_wallet_rights SET seats=?,version=? WHERE campaign_id=?').run(seats,version,intent.campaign_id);
   db.prepare("INSERT INTO ruth_wallet_purchases VALUES (?,?,?,?,?,?,?,?,?,?,'pending_delivery',?,?)").run(id,intent.id,userId,intent.campaign_id,intent.expected_version,version,seats,entitlementId,intent.fingerprint,debitId,t,t);
   db.prepare('INSERT INTO ruth_wallet_outbox(id,purchase_id,version) VALUES (?,?,?)').run(randomUUID(),id,version);
   db.prepare('INSERT INTO ruth_wallet_idempotency VALUES (?,?,?,?)').run(userId,key,intent.id,id);
   audit(userId,'ruth.wallet.purchase','ruth_purchase',id);
   rightEvent(userId,id,'pending_delivery');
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
   const rows=db.prepare(`SELECT p.*,o.id event_id FROM ruth_wallet_outbox o JOIN ruth_wallet_purchases p ON p.id=o.purchase_id
    WHERE o.acknowledged=0 AND o.lease_until<=? AND p.state IN ('pending_delivery','void_pending') ORDER BY p.created,p.rowid LIMIT 100`).all(now());
   for(const r of rows)db.prepare('UPDATE ruth_wallet_outbox SET lease_until=? WHERE id=?').run(now()+60_000,r.event_id);
   return {events:rows.map(r=>event(r,r.event_id))};
  });
 }
 function match(p,input,eventId){
  const d=strict(input,['purchaseId','version','fingerprint']),ev=event(p);
  if(d.purchaseId!==p.id||d.version!==p.version||d.fingerprint!==p.fingerprint||(eventId&&eventId!==ev.eventId))fail('receipt_conflict',409);
 }
 function ack(eventId,input){
  return atomic(()=>{
   const o=db.prepare('SELECT purchase_id FROM ruth_wallet_outbox WHERE id=?').get(uuid(eventId))??fail('not_found',404);
   const p=row(o.purchase_id);match(p,input,eventId);
   if(p.state==='compensated')fail('terminal_void',409);
   // An apply committed before a void request wins; it must never be refunded.
   if(p.state!=='delivered'){
    db.prepare("UPDATE ruth_wallet_purchases SET state='delivered',updated=? WHERE id=?").run(now(),p.id);
    db.prepare('UPDATE ruth_wallet_outbox SET acknowledged=1 WHERE id=?').run(eventId);
    rightEvent(p.user_id,p.id,'delivered');
   }
   return {state:'delivered'};
  });
 }
 function requestVoid(purchaseId){
  return atomic(()=>{
   const p=row(purchaseId);
   if(p.state==='delivered')fail('already_delivered',409);
   if(p.state==='pending_delivery'){
    db.prepare("UPDATE ruth_wallet_purchases SET state='void_pending',updated=? WHERE id=?").run(now(),p.id);
    db.prepare('UPDATE ruth_wallet_outbox SET lease_until=0 WHERE purchase_id=?').run(p.id);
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
   db.prepare("INSERT INTO wallet_ledger VALUES (?,?,?,'refund',?,NULL,?,NULL,?)").run(randomUUID(),p.user_id,-debit.delta,'ruth-compensation:'+p.debit_id,now(),p.debit_id);
   // Preserve monotonic capacity version. A failed seat delivery removes that seat only.
   const intent=db.prepare('SELECT product FROM ruth_purchase_intents WHERE id=?').get(p.intent_id);
   if(intent.product==='campaign')db.prepare("UPDATE ruth_wallet_rights SET state='void' WHERE campaign_id=?").run(p.campaign_id);
   else db.prepare('UPDATE ruth_wallet_rights SET seats=seats-1 WHERE campaign_id=? AND version=?').run(p.campaign_id,p.version);
   db.prepare("UPDATE ruth_wallet_purchases SET state='compensated',updated=? WHERE id=?").run(now(),p.id);
   db.prepare('UPDATE ruth_wallet_outbox SET acknowledged=1 WHERE purchase_id=?').run(p.id);
   rightEvent(p.user_id,p.id,'compensated');
   audit(null,'ruth.wallet.technical_compensation','ruth_purchase',p.id);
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
 // delegated(token, scope) resolves the Central user id from an introspected OIDC access token, or throws.
 async function handle(request,{delegated}){
  try{
   const url=new URL(request.url),path=url.pathname.slice(RUTH_WALLET_PATH.length);
   if(!url.pathname.startsWith(RUTH_WALLET_PATH+'/')||url.search)fail('not_found',404);
   if(!['GET','POST'].includes(request.method))fail('method',405);
   const raw=request.headers.get('authorization');
   const delegatedRoute=path==='/snapshot'||path==='/purchases'||/^\/purchases\/[0-9a-f-]{36}$/.test(path);
   if(delegatedRoute){
    if(!raw?.startsWith('Bearer ')||raw.length>8192)fail('unauthenticated',401);
    const userId=await delegated(raw.slice(7),request.method==='POST'?'ruth:purchase':'wallet:read');
    if(!userId)fail('unauthenticated',401);
    limit('ruth-wallet:'+userId,120,60_000);
    if(path==='/snapshot'&&request.method==='GET')return json({snapshot:snapshot(userId)});
    if(path==='/purchases'&&request.method==='POST'){const r=purchase(userId,await body(request));return json(r,r.state==='pending_delivery'?202:200)}
    if(request.method==='GET'&&path.startsWith('/purchases/'))return json(get(userId,path.split('/')[2]));
    fail('method',405);
   }
   // Separate service credential; a delegated token cannot reach these transitions.
   if(!raw?.startsWith('Ruth-Projector '))fail('unauthenticated',401);
   service(raw.slice('Ruth-Projector '.length));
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
