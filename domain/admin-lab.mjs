// Local domain prototype only. Every actor comes from the ordinary verified Better Auth session.
// No HTTP listener, no privilege provisioning, no production-compatible MFA adapter in this lot.
import { ORIGIN,assertCandidate } from './account-lab.mjs';
import { randomUUID } from 'node:crypto';
const scopedRoles=new Set(['staff','playtest_reviewer','ruth_moderator']);
const transitions={pending:new Set(['approved','rejected']),approved:new Set(['revoked']),rejected:new Set([]),revoked:new Set([])};
const reasons=new Set(['requirements_met','requirements_not_met','participation_ended','scope_changed']);
const timestamp=()=>Date.now();
// PLAN-MZ-ADMIN-PAINEL B-001: changing who is admin needs a two-step sign-in at most this old.
const RECENT_MFA_MS=10*60*1000;
const fail=()=>({ok:false,message:'Operação indisponível ou fora do escopo.'});
export function createAdminLab(lab){
 const db=lab.db;
 assertCandidate(db);
 const roles=db.prepare('SELECT role FROM active_role_grants WHERE user_id=?');
 async function actor(headers,required){
  const res=await lab.handle(new Request(ORIGIN+'/api/account-auth/get-session',{headers:new Headers(headers)}));
  if(!res.ok)return null;
  const body=await res.json();
  if(!body?.user?.emailVerified||body.user.mfaVerified!==true)return null;
  const id=body.user.id;
  return roles.all(id).some(x=>x.role===required)?id:null;
 }
 const staffReady=id=>!!db.prepare('SELECT 1 FROM auth_users WHERE id=? AND twoFactorEnabled=1').get(id);
 // Staff (any active role) without MFA enrolled: used to warn on the account page; actions already require an MFA session.
 function staffMfaPending(userId){return roles.all(userId).length>0&&!staffReady(userId)}
 // Recheck current role in the same transaction as changes; never trust a caller's claimed role.
 function stillAuthorized(id,role){return roles.all(id).some(x=>x.role===role)}
 function audit(actorId,action,subjectType,subjectId,at){
  db.prepare('INSERT INTO audit_events VALUES (?,?,?,?,?,?,?,?)').run(randomUUID(),actorId,action,subjectType,subjectId,at,randomUUID(),'accepted');
 }
 const isAdmin=async headers=>!!await actor(headers,'admin');
 async function reviewQueue(headers){
  // Decisão do dono (2026-12-01): só conta admin lista e decide pedidos de playtest. 'playtest_reviewer' segue valendo
  // apenas para feedback/rank (playtest-lab, rank-lab, session-lab).
  const id=await actor(headers,'admin');
  if(!id)return fail();
  return {ok:true,rows:db.prepare("SELECT a.id,u.display_name AS name,u.email_normalized AS email,a.status,a.consent_at AS requested_at,a.updated_at FROM playtest_applications a JOIN site_users u ON u.id=a.user_id ORDER BY CASE a.status WHEN 'pending' THEN 0 ELSE 1 END,a.updated_at,a.id").all()};
 }
 async function decide(headers,applicationId,next,reason){
  const id=await actor(headers,'admin');
  if(!id||!reasons.has(reason)||typeof applicationId!=='string')return fail();
  return db.transaction(()=>{
   if(!stillAuthorized(id,'admin'))return fail();
   const row=db.prepare('SELECT id,user_id,status FROM playtest_applications WHERE id=?').get(applicationId);
   if(!row||row.user_id===id||!transitions[row.status]?.has(next))return fail();
   const now=timestamp();
   db.prepare('UPDATE playtest_applications SET status=?,decided_by=?,decided_at=?,updated_at=? WHERE id=?').run(next,id,now,now,row.id);
   db.prepare('INSERT INTO playtest_decisions VALUES (?,?,?,?,?,?,?)').run(randomUUID(),row.id,row.status,next,id,now,reason);
   audit(id,'playtest.'+next,'application',row.id,now);
   return {ok:true,status:next};
  }).immediate();
 }
 async function team(headers){
  const id=await actor(headers,'admin');
  if(!id)return fail();
  return {ok:true,rows:db.prepare("SELECT u.id,u.display_name AS name,u.email_normalized AS email,COALESCE(a.twoFactorEnabled,0) AS mfa,g.role FROM site_users u LEFT JOIN auth_users a ON a.id=u.id LEFT JOIN active_role_grants g ON g.user_id=u.id WHERE u.status='active' AND u.email_verified_at IS NOT NULL ORDER BY u.display_name,g.role").all()};
 }
 async function setTeamRole(headers,targetId,role,mode){
  const id=await actor(headers,'admin');
  if(!id||id===targetId||!scopedRoles.has(role)||!['grant','revoke'].includes(mode))return fail();
  return db.transaction(()=>{
   if(!stillAuthorized(id,'admin'))return fail();
   const user=db.prepare("SELECT id FROM site_users WHERE id=? AND status='active' AND email_verified_at IS NOT NULL").get(targetId);
   if(!user)return fail();
   // B-003: staff roles only for accounts with two-step verification enrolled (MFA cannot be disabled through the allowed routes).
   if(mode==='grant'&&!staffReady(targetId))return {ok:false,message:'A conta precisa ativar a verificação em duas etapas antes de receber um papel da equipe.'};
   const existing=db.prepare('SELECT id FROM site_role_grants WHERE user_id=? AND role=? AND revoked_at IS NULL').get(targetId,role);
   const now=timestamp();
   if(mode==='grant'&&!existing)db.prepare('INSERT INTO site_role_grants VALUES (?,?,?,?,?,NULL)').run(randomUUID(),targetId,role,id,now);
   else if(mode==='revoke'&&existing)db.prepare('UPDATE site_role_grants SET revoked_at=? WHERE id=?').run(now,existing.id);
   else return {ok:true,changed:false};
   audit(id,'role.'+mode+'.'+role,'account',targetId,now);
   return {ok:true,changed:true};
  }).immediate();
 }
 // Bootstrap admins (granted_by NULL: nobody in the panel granted them) can never be removed from the panel.
 const founder=userId=>!!db.prepare("SELECT 1 FROM site_role_grants WHERE user_id=? AND role='admin' AND granted_by IS NULL AND revoked_at IS NULL").get(userId);
 async function admins(headers){
  const id=await actor(headers,'admin');
  if(!id)return fail();
  const rows=db.prepare("SELECT u.id,u.display_name AS name,u.email_normalized AS email FROM active_role_grants g JOIN site_users u ON u.id=g.user_id WHERE g.role='admin' ORDER BY u.display_name").all();
  return {ok:true,rows:rows.map(r=>({...r,self:r.id===id,founder:founder(r.id)}))};
 }
 // The only way to grant or remove 'admin'. The e-mail is typed twice; no self-change, so one admin always remains.
 async function setAdmin(headers,email,confirmation,mode){
  const refuse=code=>({ok:false,code});
  const id=await actor(headers,'admin');
  if(!id)return refuse('denied');
  const clean=v=>typeof v==='string'?v.trim().toLowerCase():'';
  const target=clean(email);
  if(!['grant','revoke'].includes(mode))return refuse('denied');
  if(!target||target!==clean(confirmation))return refuse('confirm');
  const sessionId=await lab.sessionRef(new Headers(headers));
  const verified=sessionId?db.prepare('SELECT verified_at FROM local_mfa_sessions WHERE user_id=? AND session_id=?').get(id,sessionId):null;
  if(!verified||timestamp()-verified.verified_at>RECENT_MFA_MS)return refuse('stale');
  const out=db.transaction(()=>{
   if(!stillAuthorized(id,'admin'))return refuse('denied');
   const user=db.prepare("SELECT id FROM site_users WHERE email_normalized=? AND status='active' AND email_verified_at IS NOT NULL").get(target);
   if(!user)return refuse('account');
   if(user.id===id)return refuse('self');
   if(mode==='grant'&&!staffReady(user.id))return refuse('mfa');
   if(mode==='revoke'&&founder(user.id))return refuse('founder');
   const existing=db.prepare("SELECT id FROM site_role_grants WHERE user_id=? AND role='admin' AND revoked_at IS NULL").get(user.id);
   const now=timestamp();
   if(mode==='grant'&&!existing)db.prepare('INSERT INTO site_role_grants VALUES (?,?,?,?,?,NULL)').run(randomUUID(),user.id,'admin',id,now);
   else if(mode==='revoke'&&existing)db.prepare('UPDATE site_role_grants SET revoked_at=? WHERE id=?').run(now,existing.id);
   else return {ok:true,changed:false};
   audit(id,'role.'+mode+'.admin','account',user.id,now);
   return {ok:true,changed:true,targetId:user.id};
  }).immediate();
  if(out.changed)await lab.notifyAdminChange(out.targetId);
  return {ok:out.ok,code:out.code,changed:out.changed};
 }
 async function history(headers){
  const id=await actor(headers,'admin');
  if(!id)return fail();
  return {ok:true,rows:db.prepare('SELECT a.action,a.subject_type,u.display_name AS actor,a.occurred_at,a.result FROM audit_events a LEFT JOIN site_users u ON u.id=a.actor_id ORDER BY a.occurred_at,a.rowid').all()};
 }
 // D2: no payment provider in 2.0. Credits enter only through an MFA admin, audited and idempotent per request.
 async function grantCredits(headers,email,amount,requestRef,note){
  const id=await actor(headers,'admin');
  const target=typeof email==='string'?email.trim().toLowerCase():'';
  if(!id||!target||target.length>254||!Number.isSafeInteger(amount)||amount<1||amount>1000||typeof requestRef!=='string'||!/^[0-9a-f-]{36}$/.test(requestRef))return fail();
  if(note!==undefined&&(typeof note!=='string'||note.length>200))return fail();
  return db.transaction(()=>{
   if(!stillAuthorized(id,'admin'))return fail();
   const prior=db.prepare('SELECT l.user_id,l.delta FROM admin_credit_requests r JOIN wallet_ledger l ON l.id=r.ledger_id WHERE r.actor_id=? AND r.request_ref=?').get(id,requestRef);
   if(prior)return {ok:true,changed:false};
   const user=db.prepare("SELECT id FROM site_users WHERE email_normalized=? AND status='active' AND email_verified_at IS NOT NULL").get(target);
   if(!user)return {ok:false,message:'Conta confirmada não encontrada.'};
   const now=timestamp(),ledger=randomUUID();
   db.prepare('INSERT INTO wallet_accounts VALUES (?,?) ON CONFLICT DO NOTHING').run(user.id,now);
   db.prepare("INSERT INTO wallet_ledger VALUES (?,?,?,'adjustment',?,?,?,NULL,NULL)").run(ledger,user.id,amount,'admin-credit:'+ledger,id,now);
   db.prepare('INSERT INTO admin_credit_requests VALUES (?,?,?)').run(id,requestRef,ledger);
   audit(id,'wallet.admin.credit','wallet_ledger',ledger,now);
   return {ok:true,changed:true,amount};
  }).immediate();
 }
 return {isAdmin,reviewQueue,decide,team,setTeamRole,admins,setAdmin,history,grantCredits,staffMfaPending};
}
