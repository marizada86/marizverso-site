// Offline local domain candidate: no Django server, OIDC login or external providers.
import { ORIGIN,assertCandidate } from './account-lab.mjs';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
const fail=()=>({ok:false,message:'Operação indisponível ou fora do escopo.'});
const validName=value=>typeof value==='string'&&value.trim().length>0&&value.trim().length<=100;
const ts=()=>Date.now();
export function createRuthLab(lab){
 const db=lab.db;assertCandidate(db);
 const identity=db.prepare("SELECT id FROM site_users WHERE id=? AND status='active' AND email_verified_at IS NOT NULL");
 async function actor(headers){
   const res=await lab.handle(new Request(ORIGIN+'/api/account-auth/get-session',{headers:new Headers(headers)}));
   if(!res.ok)return null;
   const who=await res.json();return who?.user?.emailVerified&&identity.get(who.user.id)?who.user.id:null;
 }
 function owner(campaign,id){return db.prepare("SELECT id FROM ruth_campaigns WHERE id=? AND owner_id=? AND status='active'").get(campaign,id)}
 function member(campaign,id){return db.prepare("SELECT m.role FROM ruth_campaign_members m JOIN ruth_campaigns c ON c.id=m.campaign_id WHERE c.id=? AND m.user_id=? AND m.removed_at IS NULL AND c.status='active'").get(campaign,id)}
 function audit(id,action,type,subject,now){db.prepare('INSERT INTO audit_events VALUES (?,?,?,?,?,?,?,?)').run(randomUUID(),id,action,type,subject,now,randomUUID(),'accepted')}
 async function createCampaign(headers,name){
  const id=await actor(headers);if(!id||!validName(name))return fail();
  return db.transaction(()=>{
   if(!identity.get(id))return fail();
   const campaign=randomUUID(),now=ts();
   // Four fixture seats (owner counts); no payment/entitlement integration.
   db.prepare("INSERT INTO ruth_campaigns VALUES (?,?,?,'active',4,?)").run(campaign,id,name.trim(),now);
   audit(id,'ruth.campaign.create','campaign',campaign,now);
   return {ok:true,campaignId:campaign,seats:4,capacitySource:'synthetic_fixture_only'};
  }).immediate();
 }
 async function campaigns(headers){
  const id=await actor(headers);if(!id)return fail();
  const rows=db.prepare("SELECT c.id,c.name,c.seats,m.role FROM ruth_campaigns c JOIN ruth_campaign_members m ON m.campaign_id=c.id WHERE m.user_id=? AND m.removed_at IS NULL AND c.status='active' ORDER BY c.name").all(id);
  return {ok:true,rows};
 }
 async function invite(headers,campaign,target){
  const id=await actor(headers);if(!id||typeof campaign!=='string'||typeof target!=='string'||target===id)return fail();
  return db.transaction(()=>{
   if(!identity.get(id)||!owner(campaign,id)||!identity.get(target)||member(campaign,target))return fail();
   const now=ts();
   db.prepare("UPDATE ruth_local_invites SET status='revoked',resolved_at=? WHERE campaign_id=? AND target_user_id=? AND status='pending' AND expires_at<=?").run(now,campaign,target,now);
   const existing=db.prepare("SELECT id FROM ruth_local_invites WHERE campaign_id=? AND target_user_id=? AND status='pending'").get(campaign,target);
   if(existing)return {ok:true,inviteId:existing.id,changed:false};
   const invitation=randomUUID();
   db.prepare("INSERT INTO ruth_local_invites VALUES (?,?,?,?,'pending',?,?,NULL)").run(invitation,campaign,target,id,now,now+86400000);
   audit(id,'ruth.invite.create','invite',invitation,now);
   return {ok:true,inviteId:invitation,changed:true};
  }).immediate();
 }
 async function invitations(headers){
  const id=await actor(headers);if(!id)return fail();
  return {ok:true,rows:db.prepare("SELECT i.id,c.name,i.expires_at FROM ruth_local_invites i JOIN ruth_campaigns c ON c.id=i.campaign_id WHERE i.target_user_id=? AND i.status='pending' AND i.expires_at>? AND c.status='active'").all(id,ts())};
 }
 async function accept(headers,inviteId){
  const id=await actor(headers);if(!id||typeof inviteId!=='string')return fail();
  return db.transaction(()=>{
   if(!identity.get(id))return fail();
   const now=ts();
   const row=db.prepare("SELECT i.* FROM ruth_local_invites i JOIN ruth_campaigns c ON c.id=i.campaign_id WHERE i.id=? AND i.target_user_id=? AND i.status='pending' AND i.expires_at>? AND c.status='active'").get(inviteId,id,now);
   if(!row||!owner(row.campaign_id,row.issuer_id))return fail();
   const occupancy=db.prepare('SELECT count(*) n FROM ruth_campaign_members WHERE campaign_id=? AND removed_at IS NULL').get(row.campaign_id).n;
   const capacity=db.prepare('SELECT seats FROM ruth_campaigns WHERE id=?').get(row.campaign_id).seats;
   if(occupancy>=capacity&&!member(row.campaign_id,id))return {ok:false,message:'Campanha sem vaga disponível.'};
   if(!member(row.campaign_id,id)){
     const prior=db.prepare('SELECT role FROM ruth_campaign_members WHERE campaign_id=? AND user_id=?').get(row.campaign_id,id);
     if(prior)db.prepare("UPDATE ruth_campaign_members SET role='player',removed_at=NULL,joined_at=? WHERE campaign_id=? AND user_id=?").run(now,row.campaign_id,id);
     else db.prepare("INSERT INTO ruth_campaign_members VALUES (?,?,'player',?,NULL)").run(row.campaign_id,id,now);
   }
   db.prepare("UPDATE ruth_local_invites SET status='accepted',resolved_at=? WHERE id=?").run(now,inviteId);
   audit(id,'ruth.invite.accept','invite',inviteId,now);
   return {ok:true,campaignId:row.campaign_id};
  }).immediate();
 }
 async function members(headers,campaign){
  const id=await actor(headers);if(!id||!member(campaign,id))return fail();
  return {ok:true,rows:db.prepare('SELECT u.display_name AS name,m.role FROM ruth_campaign_members m JOIN site_users u ON u.id=m.user_id WHERE m.campaign_id=? AND m.removed_at IS NULL ORDER BY m.joined_at,u.display_name').all(campaign)};
 }
 async function remove(headers,campaign,target){
  const id=await actor(headers);if(!id||target===id)return fail();
  return db.transaction(()=>{
   if(!identity.get(id)||!owner(campaign,id))return fail();
   const now=ts();
   const changed=db.prepare('UPDATE ruth_campaign_members SET removed_at=? WHERE campaign_id=? AND user_id=? AND removed_at IS NULL').run(now,campaign,target).changes;
   if(changed!==1)return {ok:true,changed:false};
   db.prepare("UPDATE ruth_local_invites SET status='revoked',resolved_at=? WHERE campaign_id=? AND target_user_id=? AND status='pending'").run(now,campaign,target);
   audit(id,'ruth.member.remove','campaign',campaign,now);return {ok:true,changed:true};
  }).immediate();
 }
 function validSheet(data){
   return data&&typeof data==='object'&&!Array.isArray(data)&&Object.keys(data).every(k=>['level','hp','notes'].includes(k))&&Number.isSafeInteger(data.level)&&data.level>=1&&data.level<=99&&Number.isSafeInteger(data.hp)&&data.hp>=0&&data.hp<=9999&&typeof data.notes==='string'&&data.notes.length<=1000;
 }
 async function createSheet(headers,campaign,name,data){
  const id=await actor(headers);if(!id||!validName(name)||!validSheet(data))return fail();
  return db.transaction(()=>{
   const m=member(campaign,id);if(!identity.get(id)||!m||!['owner','gm','player'].includes(m.role))return fail();
   const sheet=randomUUID(),now=ts();
   db.prepare("INSERT INTO ruth_character_sheets VALUES (?,?,?,?,'active','fixture-rpg',?)").run(sheet,campaign,id,name.trim(),now);
   db.prepare('INSERT INTO ruth_sheet_revisions VALUES (?,1,?,?,?)').run(sheet,id,JSON.stringify(data),now);
   audit(id,'ruth.sheet.create','sheet',sheet,now);return {ok:true,sheetId:sheet,revision:1};
  }).immediate();
 }
 async function reviseSheet(headers,sheet,data){
  const id=await actor(headers);if(!id||!validSheet(data))return fail();
  return db.transaction(()=>{
   const row=db.prepare("SELECT campaign_id FROM ruth_character_sheets WHERE id=? AND member_id=? AND state='active'").get(sheet,id);
   if(!row||!identity.get(id)||!member(row.campaign_id,id))return fail();
   const rev=db.prepare('SELECT max(revision) n FROM ruth_sheet_revisions WHERE sheet_id=?').get(sheet).n+1,now=ts();
   db.prepare('INSERT INTO ruth_sheet_revisions VALUES (?,?,?,?,?)').run(sheet,rev,id,JSON.stringify(data),now);
   audit(id,'ruth.sheet.revise','sheet',sheet,now);return {ok:true,revision:rev};
  }).immediate();
 }
 async function mySheets(headers,campaign){
  const id=await actor(headers);if(!id||!member(campaign,id))return fail();
  const rows=db.prepare("SELECT s.id,s.name,r.revision,r.payload_json FROM ruth_character_sheets s JOIN ruth_sheet_revisions r ON r.sheet_id=s.id WHERE s.campaign_id=? AND s.member_id=? AND s.state='active' AND r.revision=(SELECT MAX(x.revision) FROM ruth_sheet_revisions x WHERE x.sheet_id=s.id)").all(campaign,id);
  return {ok:true,rows:rows.map(({payload_json,...row})=>({...row,data:JSON.parse(payload_json)}))};
 }
 return {createCampaign,campaigns,invite,invitations,accept,members,remove,createSheet,reviseSheet,mySheets};
}
