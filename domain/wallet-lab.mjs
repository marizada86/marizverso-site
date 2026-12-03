// Offline-only wallet domain. No payment SDK/webhook, transfer, withdrawal or provider network.
import {ORIGIN,assertCandidate} from './account-lab.mjs';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
const fail=(message='Operação indisponível ou fora do escopo.')=>({ok:false,message});
const keyOk=x=>typeof x==='string'&&/^[a-zA-Z0-9_-]{1,80}$/.test(x);
const ts=()=>Date.now();
export function createWalletLab(lab,{weekly=null}={}){
 const db=lab.db;assertCandidate(db);
 // Illustrative pricing only, never official price or a provider request.
 const seeds=[
  ['fixture-free','DEMO-FREE','Conteúdo gratuito de exemplo','game',0],
  ['fixture-paid','DEMO-PAID','Conteúdo pago de exemplo','game',4],
  ['fixture-campaign','DEMO-RUTH','Campanha Ruth de exemplo','campaign',10]
 ];
 for(const [id,sku,name,kind,price] of seeds){
  db.prepare("INSERT OR IGNORE INTO catalog_products VALUES (?,?,?,?,'active')").run(id,sku,name,kind);
  db.prepare('INSERT OR IGNORE INTO catalog_fixture_prices VALUES (?,?)').run(id,price);
 }
 const identity=db.prepare("SELECT id FROM site_users WHERE id=? AND status='active' AND email_verified_at IS NOT NULL");
 async function actor(headers){
  const res=await lab.handle(new Request(ORIGIN+'/api/account-auth/get-session',{headers:new Headers(headers)}));
  if(!res.ok)return null;
  const who=await res.json(),id=who?.user?.emailVerified&&identity.get(who.user.id)?who.user.id:null;
  if(id)weekly?.ensure(id);
  return id;
 }
 function wallet(id,now){db.prepare('INSERT INTO wallet_accounts VALUES (?,?) ON CONFLICT DO NOTHING').run(id,now)}
 function audit(id,action,type,subject,now){db.prepare('INSERT INTO audit_events VALUES (?,?,?,?,?,?,?,?)').run(randomUUID(),id,action,type,subject,now,randomUUID(),'accepted')}
 function amount(id){return db.prepare('SELECT balance FROM wallet_balances WHERE user_id=?').get(id)?.balance??0}
 async function overview(headers){
  const id=await actor(headers);if(!id)return fail();
  const payments=db.prepare("SELECT amount_minor,currency,status FROM payment_receipts WHERE user_id=? ORDER BY rowid").all(id);
  const history=db.prepare("SELECT l.delta,l.source,l.occurred_at,p.product FROM wallet_ledger l LEFT JOIN dota86_wallet_purchases p ON p.debit_id=l.id OR p.debit_id=l.reverses_id WHERE l.user_id=? ORDER BY l.rowid").all(id);
  const rights=db.prepare("SELECT p.name,p.kind,e.source FROM entitlements e JOIN catalog_products p ON p.id=e.product_id WHERE e.user_id=? AND e.revoked_at IS NULL ORDER BY p.sku").all(id);
  return {ok:true,balance:amount(id),unit:'Marizete',payments,history,rights};
 }
 async function catalog(headers){
  const id=await actor(headers);if(!id)return fail();
  return {ok:true,rows:db.prepare("SELECT p.id,p.sku,p.name,p.kind,f.price_units,EXISTS(SELECT 1 FROM entitlements e WHERE e.user_id=? AND e.product_id=p.id AND e.revoked_at IS NULL) AS owned FROM catalog_products p JOIN catalog_fixture_prices f ON f.product_id=p.id WHERE p.status='active' ORDER BY p.sku").all(id)};
 }
 async function startSupport(headers,reais,requestRef){
  const id=await actor(headers);if(!id||!keyOk(requestRef)||!Number.isSafeInteger(reais)||reais<1||reais>1000)return fail('Informe um valor inteiro de reais no laboratório.');
  return db.transaction(()=>{
   if(!identity.get(id))return fail();
   const prior=db.prepare('SELECT p.id,p.amount_minor,p.status FROM support_intents s JOIN payment_receipts p ON p.id=s.receipt_id WHERE s.user_id=? AND s.request_ref=?').get(id,requestRef);
   if(prior)return prior.amount_minor===reais*100?{ok:true,receiptId:prior.id,status:prior.status,changed:false}:fail();
   const receipt=randomUUID(),now=ts();wallet(id,now);
   db.prepare("INSERT INTO payment_receipts VALUES (?,?,'synthetic-in-process',?,?,'BRL','pending',NULL)").run(receipt,id,'fixture-'+receipt,reais*100);
   db.prepare('INSERT INTO support_intents VALUES (?,?,?)').run(id,requestRef,receipt);
   audit(id,'wallet.support.request','receipt',receipt,now);
   return {ok:true,receiptId:receipt,status:'pending',changed:true};
  }).immediate();
 }
 // This is a local simulation driver, not a user endpoint or an implementation of a provider event.
 function fixtureConfirm(receiptId){
  return db.transaction(()=>{
   const r=db.prepare("SELECT * FROM payment_receipts WHERE id=? AND provider='synthetic-in-process'").get(receiptId);
   if(!r)return fail();
   if(r.status==='confirmed')return {ok:true,changed:false,status:'confirmed'};
   if(r.status!=='pending'||r.currency!=='BRL'||r.amount_minor%100!==0)return fail();
   const now=ts();const units=r.amount_minor/100;wallet(r.user_id,now);
   db.prepare("UPDATE payment_receipts SET status='confirmed',confirmed_at=? WHERE id=?").run(now,r.id);
   db.prepare("INSERT INTO wallet_ledger VALUES (?,?,?,'payment',?,NULL,?,?,NULL)").run(randomUUID(),r.user_id,units,'fixture-payment:'+r.id,now,r.id);
   audit(r.user_id,'wallet.support.fixture-confirmed','receipt',r.id,now);
   return {ok:true,changed:true,status:'confirmed',units};
  }).immediate();
 }
 async function acquire(headers,product,requestRef,campaignName=null){
  const id=await actor(headers);if(!id||!keyOk(requestRef)||typeof product!=='string')return fail();
  return db.transaction(()=>{
   if(!identity.get(id))return fail();
   const prior=db.prepare('SELECT product_id,entitlement_id,purchase_id,campaign_id FROM wallet_order_receipts WHERE user_id=? AND request_ref=?').get(id,requestRef);
   if(prior)return prior.product_id===product?{ok:true,changed:false,entitlementId:prior.entitlement_id,purchaseId:prior.purchase_id,campaignId:prior.campaign_id}:fail();
   const p=db.prepare("SELECT p.id,p.kind,f.price_units FROM catalog_products p JOIN catalog_fixture_prices f ON p.id=f.product_id WHERE p.id=? AND p.status='active'").get(product);
   if(!p||!['game','character','campaign'].includes(p.kind))return fail();
   if(p.kind==='campaign'&&(typeof campaignName!=='string'||!campaignName.trim()||campaignName.length>100))return fail();
   const owned=db.prepare('SELECT id,purchase_id FROM entitlements WHERE user_id=? AND product_id=? AND revoked_at IS NULL').get(id,product);
   if(owned){
    const existingCampaign=db.prepare('SELECT campaign_id FROM ruth_campaign_entitlement_links WHERE entitlement_id=?').get(owned.id);
    db.prepare('INSERT INTO wallet_order_receipts VALUES (?,?,?,?,?,?)').run(id,requestRef,product,owned.id,owned.purchase_id,existingCampaign?.campaign_id??null);
    return {ok:true,changed:false,entitlementId:owned.id,purchaseId:owned.purchase_id,campaignId:existingCampaign?.campaign_id??null};
   }
   const now=ts(),price=p.price_units;
   if(amount(id)<price)return fail('Saldo insuficiente de Marizetes.');
   wallet(id,now);
   const entitlement=randomUUID();let purchase=null,campaign=null;
   if(price>0){
    purchase=randomUUID();const ledger=randomUUID();
    db.prepare("INSERT INTO wallet_ledger VALUES (?,?,?,'purchase',?,?,?,NULL,NULL)").run(ledger,id,-price,'fixture-order:'+purchase,id,now);
    db.prepare('INSERT INTO purchases VALUES (?,?,?,?,?,?)').run(purchase,id,product,price,ledger,now);
    db.prepare("INSERT INTO entitlements VALUES (?,?,?,?,'purchase',?,NULL)").run(entitlement,id,product,purchase,now);
   }else{
    // L1 has no 'free' enum: external denotes a non-paid right; explicit claim is the source receipt.
    db.prepare("INSERT INTO entitlements VALUES (?,?,?,NULL,'external',?,NULL)").run(entitlement,id,product,now);
    db.prepare('INSERT INTO catalog_free_claims VALUES (?,?,?,?)').run(id,product,entitlement,now);
   }
   if(p.kind==='campaign'){
    if(!purchase)throw Error('Fixture campaign must be paid');
    campaign=randomUUID();
    db.prepare("INSERT INTO ruth_campaigns VALUES (?,?,?,'active',4,?)").run(campaign,id,campaignName.trim(),now);
    db.prepare('INSERT INTO ruth_campaign_entitlement_links VALUES (?,?,?,?,?)').run(campaign,id,product,entitlement,purchase);
   }
   db.prepare('INSERT INTO wallet_order_receipts VALUES (?,?,?,?,?,?)').run(id,requestRef,product,entitlement,purchase,campaign);
   audit(id,'wallet.catalog.acquire','entitlement',entitlement,now);
   return {ok:true,changed:true,entitlementId:entitlement,purchaseId:purchase,campaignId:campaign};
  }).immediate();
 }
 return {account:{overview,catalog,startSupport,acquire},fixtureProvider:{confirm:fixtureConfirm}};
}
