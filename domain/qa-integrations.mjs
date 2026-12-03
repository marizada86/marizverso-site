// B-003: real delivery and Google sign-in for the staging QA only, behind an explicit recipient allowlist.
// Secrets come from operator-provided files; values are never logged or rendered.
import { readFileSync } from 'node:fs';
import { STAGING,PRODUCTION,DEPLOYED } from '../runtime-config.mjs';
import { parseDiscord } from './discord-link.mjs';
const emailShape=/^[a-z0-9][a-z0-9._+-]*@[a-z0-9-]+(\.[a-z0-9-]+)+$/;
export const fixtureEmail=email=>typeof email==='string'&&/^[a-z0-9][a-z0-9._+-]*@example\.invalid$/i.test(email);
// {resend_api_key, from, recipients:[...]} — Resend SMTP (smtp.resend.com:465, user "resend").
export function parseRealMail(raw){
 const d=typeof raw==='string'?JSON.parse(raw):raw;
 if(!d||typeof d.resend_api_key!=='string'||!/^re_[A-Za-z0-9_]{16,}$/.test(d.resend_api_key))throw Error('Real mail: invalid key format');
 const from=typeof d.from==='string'?d.from.trim():'';
 const addr=(from.match(/<([^<>]+)>$/)?.[1]??from).toLowerCase();
 if(!emailShape.test(addr)||addr.endsWith('@example.invalid')||from.length>120)throw Error('Real mail: invalid sender');
 const recipients=Array.isArray(d.recipients)?[...new Set(d.recipients.map(x=>typeof x==='string'?x.trim().toLowerCase():''))]:[];
 if(recipients.length<1||recipients.length>5||!recipients.every(x=>emailShape.test(x)&&!fixtureEmail(x)))throw Error('Real mail: 1-5 real recipients required');
 return Object.freeze({key:d.resend_api_key,from,recipients:Object.freeze(recipients)});
}
// Google Cloud "OAuth client" JSON as downloaded ({web:{client_id,client_secret}}) or {client_id,client_secret}.
export function parseGoogle(raw){
 const d0=typeof raw==='string'?JSON.parse(raw):raw;const d=d0?.web??d0;
 if(!d||typeof d.client_id!=='string'||!/^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/.test(d.client_id)||typeof d.client_secret!=='string'||d.client_secret.length<10)throw Error('Google: invalid client file');
 return Object.freeze({clientId:d.client_id,clientSecret:d.client_secret});
}
function fromFile(name,parse){
 const path=process.env[name];
 if(!path)return null;
 if(!DEPLOYED)throw Error(name+' requires a deployed profile');
 return parse(readFileSync(path,'utf8'));
}
export function stagingIntegrations(){
 if(!STAGING)throw Error('Staging integrations require staging profile');
 return {realMail:fromFile('MZ_QA_REAL_MAIL_FILE',parseRealMail),google:fromFile('MZ_GOOGLE_OAUTH_FILE',parseGoogle),discord:fromFile('MZ_DISCORD_FILE',parseDiscord)};
}
export const realEmail=email=>typeof email==='string'&&emailShape.test(email.trim().toLowerCase())&&!fixtureEmail(email.trim())&&email.length<=254;
// Production (B-004 S-404): {resend_api_key, from}. No allowlist; every real address can receive account mail.
export function parseProductionMail(raw){
 const d=typeof raw==='string'?JSON.parse(raw):raw;
 if(!d||typeof d.resend_api_key!=='string'||!/^re_[A-Za-z0-9_]{16,}$/.test(d.resend_api_key))throw Error('Mail: invalid key format');
 const from=typeof d.from==='string'?d.from.trim():'';
 const addr=(from.match(/<([^<>]+)>$/)?.[1]??from).toLowerCase();
 if(!emailShape.test(addr)||addr.endsWith('@example.invalid')||from.length>120)throw Error('Mail: invalid sender');
 return Object.freeze({key:d.resend_api_key,from,recipients:null});
}
export function productionIntegrations(){
 if(!PRODUCTION)throw Error('Production integrations require production profile');
 const realMail=fromFile('MZ_MAIL_FILE',parseProductionMail);
 if(!realMail)throw Error('Production requires MZ_MAIL_FILE');
 return {realMail,google:fromFile('MZ_GOOGLE_OAUTH_FILE',parseGoogle),discord:fromFile('MZ_DISCORD_FILE',parseDiscord)};
}
