// Weekly Marizete renewal during the testing phase (rc6b; PLAN-MZ-FECHAMENTO-20261201 B-W, decisions D8-D12).
// Rule: every Thursday 00:00 America/Sao_Paulo (UTC-3, no DST since 2019) each verified account's balance returns to
// `amount` (100). Applied lazily on the first balance read or purchase of the week: no scheduler, idempotent by
// ledger reference. Only the balance moves: purchases/entitlements and in-game currencies are untouched.
// Safety: never applies once a confirmed non-synthetic payment exists (real money must never be reset).
import {randomUUID} from 'node:crypto';

const BRT_OFFSET_MS=3*3600_000,DAY=86400_000;
export const RESET_CLIENTS=Object.freeze(['site','ruth','dota86']);

// Week id = date (YYYY-MM-DD, Brasília) of the most recent Thursday 00:00 at or before `t`.
export function weekOf(t){
 const local=new Date(t-BRT_OFFSET_MS),since=(local.getUTCDay()-4+7)%7;
 const startLocal=Date.UTC(local.getUTCFullYear(),local.getUTCMonth(),local.getUTCDate()-since);
 const start=startLocal+BRT_OFFSET_MS;
 return {week:new Date(startLocal).toISOString().slice(0,10),start,next:start+7*DAY};
}

// `from` (YYYY-MM-DD, a Thursday): the renewal only applies to weeks starting on or after it. Without it, turning the
// switch on applies the current week at each account's next access.
export function createWeeklyReset(lab,{enabled=false,amount=100,now=()=>Date.now(),from=null}={}){
 const db=lab.db;
 if(from!==null&&!(/^\d{4}-\d{2}-\d{2}$/.test(from)&&new Date(from+'T00:00:00Z').getUTCDay()===4))throw Error('Invalid weekly reset start');
 const active=()=>from===null||weekOf(now()).week>=from;
 if(!Number.isSafeInteger(amount)||amount<1||amount>10000)throw Error('Invalid weekly reset amount');
 const realPayments=()=>!!db.prepare("SELECT 1 FROM payment_receipts WHERE status IN ('confirmed','refunded') AND provider<>'synthetic-in-process' LIMIT 1").get();
 // Startup refusal: the renewal must never run next to real payments.
 if(enabled&&realPayments())throw Error('Weekly reset refused: real payments exist');
 const verified=db.prepare("SELECT 1 FROM site_users WHERE id=? AND status='active' AND email_verified_at IS NOT NULL");
 const balanceOf=id=>db.prepare('SELECT balance FROM wallet_balances WHERE user_id=?').get(id)?.balance??0;
 const reset=(id,week)=>db.prepare('SELECT ledger_id,previous_balance,balance_after,applied_at FROM wallet_weekly_resets WHERE user_id=? AND week=?').get(id,week);

 // Idempotent: at most one ledger entry per (user, week), whatever the concurrency or retries.
 function ensure(userId){
  if(!enabled||!active()||typeof userId!=='string')return null;
  const {week}=weekOf(now());
  const done=reset(userId,week);
  if(done)return {week,applied:false,previous:done.previous_balance,balance:done.balance_after};
  if(realPayments()||!verified.get(userId))return null;
  return db.transaction(()=>{
   const again=reset(userId,week);
   if(again)return {week,applied:false,previous:again.previous_balance,balance:again.balance_after};
   const t=now();
   db.prepare('INSERT INTO wallet_accounts VALUES (?,?) ON CONFLICT DO NOTHING').run(userId,t);
   const before=balanceOf(userId),delta=amount-before;
   let ledgerId=null;
   // delta=0 would violate the ledger's delta<>0 rule: nothing to write, only the week is recorded.
   if(delta!==0){ledgerId=randomUUID();db.prepare("INSERT INTO wallet_ledger VALUES (?,?,?,'adjustment',?,NULL,?,NULL,NULL)").run(ledgerId,userId,delta,'weekly-reset:'+userId+':'+week,t)}
   db.prepare('INSERT INTO wallet_weekly_resets VALUES (?,?,?,?,?,?)').run(userId,week,ledgerId,before,amount,t);
   db.prepare('INSERT INTO audit_events VALUES (?,?,?,?,?,?,?,?)').run(randomUUID(),null,'wallet.weekly_reset','wallet',userId,t,randomUUID(),'accepted');
   return {week,applied:true,previous:before,balance:amount};
  }).immediate();
 }

 // What an app shows on its first access of the week (GET /api/wallet/weekly-reset).
 function notice(userId,client){
  if(!RESET_CLIENTS.includes(client))throw Error('Unknown client');
  const {week,next}=weekOf(now()),r=ensure(userId);
  const base={enabled:!!enabled,pending:false,week,next_reset_at:new Date(next).toISOString(),amount,...(from?{starts_week:from}:{})};
  if(!r)return base;
  const seen=db.prepare('SELECT 1 FROM wallet_reset_notices WHERE user_id=? AND client=? AND week=?').get(userId,client,r.week);
  const earlier=db.prepare('SELECT 1 FROM wallet_weekly_resets WHERE user_id=? AND week<>?').get(userId,r.week);
  return {...base,pending:!seen,balance:r.balance,previous_balance:r.previous,first_time:!earlier};
 }

 // POST /api/wallet/weekly-reset/ack: only the current week's notice can be marked seen.
 function ack(userId,client,week){
  if(!RESET_CLIENTS.includes(client))throw Error('Unknown client');
  const cur=weekOf(now()).week;
  if(!enabled||!active()||week!==cur||!reset(userId,cur))return {ok:false,code:'not_found'};
  db.prepare('INSERT OR IGNORE INTO wallet_reset_notices VALUES (?,?,?,?)').run(userId,client,cur,now());
  return {ok:true};
 }
 return {ensure,notice,ack,weekOf:()=>weekOf(now()),enabled,amount};
}
