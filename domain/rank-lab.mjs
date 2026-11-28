import {ORIGIN,assertCandidate} from './account-lab.mjs';
import {randomUUID} from 'node:crypto';
const fail=()=>({ok:false,message:'Operação indisponível.'});
const weekStart=ms=>{const d=new Date(ms);d.setUTCHours(0,0,0,0);d.setUTCDate(d.getUTCDate()-((d.getUTCDay()+6)%7));return d.getTime()};
export function createRankLab(lab){
 const db=lab.db;assertCandidate(db);
 async function actor(headers,requireMfa=false){const res=await lab.handle(new Request(ORIGIN+'/api/account-auth/get-session',{headers:new Headers(headers)}));if(!res.ok)return null;const u=(await res.json())?.user;return u?.emailVerified&&(!requireMfa||u.mfaVerified===true)&&db.prepare("SELECT 1 FROM site_users WHERE id=? AND status='active' AND email_verified_at IS NOT NULL").get(u.id)?u.id:null}
 const tester=id=>!!db.prepare('SELECT 1 FROM active_playtesters WHERE user_id=?').get(id);
 const staff=id=>!!db.prepare("SELECT 1 FROM active_role_grants WHERE user_id=? AND role='playtest_reviewer'").get(id);
 function audit(id,action,subject){db.prepare('INSERT INTO audit_events VALUES (?,?,?,?,?,?,?,?)').run(randomUUID(),id,action,'feedback',subject,Date.now(),randomUUID(),'accepted')}
 function feedback(fid){return db.prepare("SELECT * FROM playtest_feedback WHERE id=? AND status='accepted'").get(fid)}
 function credit(id,f,reason,points,build=null,at=Date.now()){db.prepare('INSERT INTO playtest_rank_credits VALUES (?,?,?,?,?,?,?,?,?,?)').run(randomUUID(),f.id,f.user_id,f.game_id,f.cycle_id,reason,points,build,at,id);audit(id,'playtest.rank.'+reason,f.id)}
 async function base(headers,fid,classification){
  const id=await actor(headers,true);if(!id||!staff(id))return fail();
  return db.transaction(()=>{if(!staff(id))return fail();const f=feedback(fid);if(!f||f.user_id===id)return fail();
   if(!['useful','accepted_bug','accepted_suggestion'].includes(classification)||(classification==='accepted_bug'&&f.kind!=='bug')||(classification==='accepted_suggestion'&&f.kind!=='suggestion'))return fail();
   const old=db.prepare("SELECT reason,points FROM playtest_rank_credits WHERE feedback_id=? AND reason<>'eligible_build'").get(fid);
   if(old)return {ok:old.reason===classification,awarded:0,reason:'already_classified'};
   const now=Date.now(),start=weekStart(now);
   if(classification==='useful'&&db.prepare("SELECT COUNT(*) n FROM playtest_rank_credits WHERE user_id=? AND reason='useful' AND awarded_at>=? AND awarded_at<?").get(f.user_id,start,start+604800000).n>=3)return {ok:true,awarded:0,reason:'weekly_cap'};
   const points=classification==='useful'?1:3;credit(id,f,classification,points,null,now);return {ok:true,awarded:points};
  }).immediate();
 }
 async function integrated(headers,fid,buildId){
  const id=await actor(headers,true);if(!id||!staff(id))return fail();
  return db.transaction(()=>{if(!staff(id))return fail();const f=feedback(fid);if(!f||f.user_id===id)return fail();
   if(!db.prepare("SELECT 1 FROM playtest_rank_credits WHERE feedback_id=? AND reason<>'eligible_build'").get(fid))return fail();
   if(db.prepare("SELECT 1 FROM playtest_rank_credits WHERE feedback_id=? AND reason='eligible_build'").get(fid))return {ok:true,awarded:0};
   if(!db.prepare("SELECT 1 FROM game_builds WHERE id=? AND game_id=? AND state='released' AND released_at>=?").get(buildId,f.game_id,f.submitted_at))return fail();
   credit(id,f,'eligible_build',2,buildId);return {ok:true,awarded:2};
  }).immediate();
 }
 async function privateBoard(headers,game,cycle){
  const id=await actor(headers);if(!id||!tester(id))return fail();
  const rows=db.prepare("SELECT r.rank,r.points,u.display_name AS name,(r.user_id=?) AS own FROM ranking_playtest_private r JOIN site_users u ON u.id=r.user_id WHERE r.game_id=? AND r.cycle_id=? ORDER BY r.rank,u.display_name").all(id,game,cycle);
  const history=db.prepare("SELECT reason,points,awarded_at FROM playtest_rank_credits WHERE user_id=? AND game_id=? AND cycle_id=? ORDER BY awarded_at,rowid").all(id,game,cycle);
  return {ok:true,rows,history};
 }
 async function preference(headers,alias,consent){
  const id=await actor(headers);if(!id)return fail();
  if(consent===false){db.prepare("UPDATE public_rank_aliases SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL").run(Date.now(),id);return {ok:true};}
  if(consent!==true||typeof alias!=='string'||!alias.trim()||alias.length>40)return fail();
  try{db.prepare("INSERT INTO public_rank_aliases VALUES (?,?,?,NULL) ON CONFLICT(user_id) DO UPDATE SET alias=excluded.alias,consent_at=excluded.consent_at,revoked_at=NULL").run(id,alias.trim(),Date.now());return {ok:true};}catch{return fail();}
 }
 function publicBoard(board){return {ok:true,rows:db.prepare("SELECT rank,alias,score FROM ranking_public WHERE board_id=? ORDER BY rank,alias").all(board)}}
 return {base,integrated,privateBoard,preference,publicBoard};
}
export {weekStart};
