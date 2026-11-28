// In-memory L06 authority and existing L01 schema. No network or actual audio objects.
import {ORIGIN,assertCandidate} from './account-lab.mjs';
import {randomUUID} from 'node:crypto';
export function createSessionLab(lab,domain){
 const db=lab.db;assertCandidate(db);
 const unavailable=()=>({ok:false,message:'Operacao indisponivel'});
 async function actor(headers,requireMfa=false){const res=await lab.handle(new Request(ORIGIN+'/api/account-auth/get-session',{headers:new Headers(headers)}));if(!res.ok)return null;const u=(await res.json())?.user;return u?.emailVerified&&(!requireMfa||u.mfaVerified===true)&&db.prepare("SELECT 1 FROM site_users WHERE id=? AND status='active' AND email_verified_at IS NOT NULL").get(u.id)?u.id:null}
 const access=(id,build)=>!!db.prepare("SELECT 1 FROM playtest_build_access a JOIN catalog_games g ON g.id=a.game_id JOIN catalog_products p ON p.id=g.product_id WHERE a.user_id=? AND a.build_id=? AND p.status='active'").get(id,build);
 const staff=id=>!!id&&!!db.prepare("SELECT 1 FROM active_role_grants WHERE user_id=? AND role='playtest_reviewer'").get(id);
 const owned=(id,session)=>db.prepare('SELECT * FROM playtest_sessions_new WHERE user_id=? AND id=?').get(id,session);
 async function begin(headers,build,cycle,selected){
  const id=await actor(headers);if(!id||!Array.isArray(selected)||selected.length>100||new Set(selected).size!==selected.length)return unavailable();
  return db.transaction(()=>{if(!access(id,build))return unavailable();
   const now=Date.now(),row=db.prepare('SELECT b.game_id FROM game_builds b JOIN playtest_cycles c ON c.game_id=b.game_id WHERE b.id=? AND c.id=? AND c.starts_at<=? AND c.ends_at>?').get(build,cycle,now,now);
   if(!row||selected.some(t=>!db.prepare('SELECT 1 FROM playtest_tasks WHERE id=? AND game_id=? AND cycle_id=?').get(t,row.game_id,cycle)))return unavailable();
   const sid=randomUUID();db.prepare("INSERT INTO playtest_sessions_new VALUES (?,?,?,?,?,?,NULL,'started')").run(sid,id,build,row.game_id,cycle,now);
   for(const task of selected)db.prepare('INSERT INTO fixture_task_selection VALUES (?,?,0)').run(sid,task);
   return {ok:true,session:sid,selected:[...selected],scope:'LOCAL_FIXTURE_ONLY'};
  }).immediate()
 }
 async function update(headers,session,task,value){const id=await actor(headers);if(!id||!Number.isInteger(value)||value<0||value>100)return unavailable();return db.transaction(()=>{const s=owned(id,session);if(!s||s.state!=='started'||!access(id,s.build_id))return unavailable();const r=db.prepare('UPDATE fixture_task_selection SET progress=MAX(progress,?) WHERE session_id=? AND task_id=?').run(value,session,task);return {ok:r.changes===1,scope:'UNVERIFIED_CLIENT_PROGRESS_FIXTURE'};}).immediate()}
 async function end(headers,session){const id=await actor(headers);if(!id)return unavailable();return db.transaction(()=>{const s=owned(id,session);if(!s||s.state!=='started')return unavailable();db.prepare("UPDATE playtest_sessions_new SET ended_at=?,state='completed' WHERE id=?").run(Date.now(),session);return {ok:true,selected:db.prepare('SELECT task_id,progress FROM fixture_task_selection WHERE session_id=?').all(session)};}).immediate()}
 async function feedback(headers,session,task,kind,body,micReceipt){
  const id=await actor(headers);if(!id||!['bug','suggestion','general'].includes(kind)||typeof body!=='string'||!body.trim()||body.length>4000)return unavailable();
  return db.transaction(()=>{const s=owned(id,session);if(!s||s.state!=='completed'||!access(id,s.build_id)||(task&&!db.prepare('SELECT 1 FROM fixture_task_selection WHERE session_id=? AND task_id=?').get(session,task)))return unavailable();
   const fid=randomUUID(),now=Date.now();db.prepare("INSERT INTO playtest_feedback VALUES (?,?,?,?,?,?,?,'submitted',?,?,NULL,NULL)").run(fid,session,id,s.game_id,s.cycle_id,task??null,kind,body.trim(),now);
   // Never create stored-audio metadata: no actual object or bytes exist in this lab.
   return {ok:true,id:fid,audio:micReceipt?.status==='SYNTHETIC_METADATA_ONLY'?{status:'SYNTHETIC_METADATA_ONLY',bytesStored:0,uploaded:false}:null};
  }).immediate()
 }
 async function queue(headers){const id=await actor(headers,true);if(!staff(id))return unavailable();return {ok:true,rows:db.prepare("SELECT id,session_id,kind,status,body,task_id FROM playtest_feedback WHERE status='submitted' ORDER BY submitted_at").all(),scope:'LOCAL_PRIVATE_STAFF_FIXTURE'}}
 async function review(headers,fid,decision){const id=await actor(headers,true);if(!staff(id)||!['accepted','rejected'].includes(decision))return unavailable();return db.transaction(()=>{if(!staff(id))return unavailable();const now=Date.now(),r=db.prepare("UPDATE playtest_feedback SET status=?,reviewer_id=?,reviewed_at=? WHERE id=? AND status='submitted'").run(decision,id,now,fid);if(r.changes!==1)return unavailable();db.prepare('INSERT INTO audit_events VALUES (?,?,?,?,?,?,?,?)').run(randomUUID(),id,'playtest.feedback.review','feedback',fid,now,randomUUID(),'accepted');return {ok:true,decision};}).immediate()}
 return {begin,update,end,feedback,queue,review}
}
