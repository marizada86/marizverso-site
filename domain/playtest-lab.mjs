import {ORIGIN,assertCandidate} from './account-lab.mjs';
import {randomUUID} from 'node:crypto';
const unavailable=()=>({ok:false,message:'Operação indisponível.'});
export function createPlaytestLab(lab){
 const db=lab.db;
 assertCandidate(db);
 const eligible=id=>!!db.prepare('SELECT 1 FROM active_playtesters WHERE user_id=?').get(id);
 const verified=id=>!!db.prepare("SELECT 1 FROM site_users WHERE id=? AND status='active' AND email_verified_at IS NOT NULL").get(id);
 const reviewer=id=>!!db.prepare("SELECT 1 FROM active_role_grants WHERE user_id=? AND role='playtest_reviewer'").get(id);
 async function actor(headers,requireMfa=false){
  const res=await lab.handle(new Request(ORIGIN+'/api/account-auth/get-session',{headers:new Headers(headers)}));
  if(!res.ok)return null;const body=await res.json();
  return body?.user?.emailVerified&&(!requireMfa||body.user.mfaVerified===true)&&verified(body.user.id)?body.user.id:null;
 }
 function audit(id,action,type,subject){db.prepare('INSERT INTO audit_events VALUES (?,?,?,?,?,?,?,?)').run(randomUUID(),id,action,type,subject,Date.now(),randomUUID(),'accepted')}
 async function status(headers){
  const id=await actor(headers);if(!id)return unavailable();
  const row=db.prepare('SELECT id,status FROM playtest_applications WHERE user_id=?').get(id);
  return {ok:true,applicationId:row?.id??null,status:row?.status??'not_applied',launcherEligible:eligible(id)};
 }
 async function apply(headers,consent){
  const id=await actor(headers);if(!id||consent!==true)return unavailable();
  return db.transaction(()=>{
   if(!verified(id))return unavailable();
   const old=db.prepare('SELECT id,status FROM playtest_applications WHERE user_id=?').get(id);
   if(old)return {ok:true,applicationId:old.id,status:old.status,created:false};
   const app=randomUUID(),now=Date.now();
   db.prepare("INSERT INTO playtest_applications VALUES (?,?,'pending','fixture-notice-v1',?,?,NULL,NULL)").run(app,id,now,now);
   audit(id,'playtest.apply','application',app);
   return {ok:true,applicationId:app,status:'pending',created:true};
  }).immediate();
 }
 async function catalog(headers){
  const id=await actor(headers);if(!id||!eligible(id))return unavailable();
  return {ok:true,rows:db.prepare(`SELECT b.id,b.version,b.platform,g.slug,p.name FROM playtest_build_access a JOIN game_builds b ON b.id=a.build_id JOIN catalog_games g ON g.id=b.game_id JOIN catalog_products p ON p.id=g.product_id WHERE a.user_id=? AND p.status='active' ORDER BY g.slug,b.version`).all(id)};
 }
 async function downloadEligibility(headers,buildId){
  const id=await actor(headers);if(!id)return unavailable();
  const yes=!!db.prepare(`SELECT 1 FROM playtest_build_access a JOIN catalog_games g ON g.id=a.game_id JOIN catalog_products p ON p.id=g.product_id WHERE a.user_id=? AND a.build_id=? AND p.status='active'`).get(id,buildId);
  return {ok:true,eligible:yes,simulationOnly:true};
 }
 async function tasks(headers){
  const id=await actor(headers);if(!id||!eligible(id))return unavailable();
  const now=Date.now();
  return {ok:true,rows:db.prepare(`SELECT t.id,t.title,c.name AS cycle,g.slug FROM playtest_tasks t JOIN playtest_cycles c ON c.id=t.cycle_id JOIN catalog_games g ON g.id=t.game_id JOIN catalog_products p ON p.id=g.product_id WHERE p.status='active' AND c.starts_at<=? AND c.ends_at>? AND EXISTS (SELECT 1 FROM playtest_build_access a WHERE a.user_id=? AND a.game_id=t.game_id) ORDER BY g.slug,t.title`).all(now,now,id)};
 }
 async function createTask(headers,cycleId,title){
  const id=await actor(headers,true);if(!id||!reviewer(id)||typeof title!=='string'||!title.trim()||title.trim().length>140)return unavailable();
  return db.transaction(()=>{
   if(!reviewer(id))return unavailable();
   const c=db.prepare('SELECT game_id FROM playtest_cycles WHERE id=? AND ends_at>?').get(cycleId,Date.now());
   if(!c)return unavailable();
   const task=randomUUID();
   db.prepare('INSERT INTO playtest_tasks VALUES (?,?,?,?)').run(task,cycleId,c.game_id,title.trim());
   audit(id,'playtest.task.create','task',task);
   return {ok:true,id:task};
  }).immediate();
 }
 return {status,apply,catalog,downloadEligibility,tasks,createTask};
}
