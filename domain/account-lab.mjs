// Offline-only account laboratory. No env config, no network listeners, no production database.
import { createRequire } from 'node:module';
import { AsyncLocalStorage } from 'node:async_hooks';
import { pathToFileURL } from 'node:url';
import { readFileSync,readdirSync,existsSync } from 'node:fs';
import { dirname,join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes,createHash,randomUUID } from 'node:crypto';
const root=dirname(fileURLToPath(import.meta.url));
const require=createRequire(import.meta.url);
const Database=require('better-sqlite3');
const pinned=JSON.parse(readFileSync(join(dirname(require.resolve('better-auth')),'..','package.json'),'utf8'));
if(pinned.version!=='1.7.7')throw Error('Expected Better Auth 1.7.7');
const {betterAuth}=await import(pathToFileURL(require.resolve('better-auth')).href);
const {getMigrations}=await import(pathToFileURL(require.resolve('better-auth/db/migration')).href);
const {jwt,twoFactor}=await import(pathToFileURL(require.resolve('better-auth/plugins')).href);
const {oauthProvider}=await import(pathToFileURL(require.resolve('@better-auth/oauth-provider')).href);
const oidcScopes=['openid','profile','email','wallet:read','ruth:purchase','dota86:purchase'];
const oidcMethods=new Map([['GET /.well-known/openid-configuration',true],['GET /.well-known/oauth-authorization-server',true],['GET /jwks',true],['GET /oauth2/authorize',true],['POST /oauth2/consent',true],['POST /oauth2/token',true],['GET /oauth2/userinfo',true],['POST /oauth2/introspect',true],['POST /oauth2/revoke',true]]);

import {ORIGIN,STAGING,PRODUCTION,DEPLOYED,COOKIE_PREFIX,RUTH_ORIGIN,TEST_SMTP,DOTA86_ORIGIN} from '../runtime-config.mjs';
import {stagingIntegrations,productionIntegrations,realEmail} from './qa-integrations.mjs';
const ruthIdentityResource=ORIGIN+'/api/internal/ruth-identity/v1';
const ruthScopes=['openid','profile','email'];
// Wallet mode (B-002): Ruth requests a token whose audience is the wallet resource.
const ruthWalletResource=ORIGIN+'/api/internal/ruth-wallet/v1';
const ruthWalletScopes=['openid','profile','email','wallet:read','ruth:purchase'];
// rc6a: Dota86 pede token com audiência no recurso da carteira dele (contrato SPEC-DOTA86-006 §1). As rotas da carteira
// só chegam na rc6b; até lá o Dota86 roda com DOTA86_WALLET_ENABLED=0 e usa o token só para login e introspecção.
const dota86WalletResource=ORIGIN+'/api/internal/dota86-wallet/v1';
const dota86Scopes=['openid','profile','email','wallet:read','dota86:purchase'];
export {ORIGIN};
const base='/api/account-auth';
const fixtureEmail=email=>typeof email==='string' && /^[a-z0-9][a-z0-9._+-]*@example\.invalid$/i.test(email);
const genericSignUp={ok:true,message:'Se o e-mail estiver apto, você receberá orientações. Confira também o spam; se já possui conta, entre ou recupere a senha.'};
const genericVerification={ok:true,message:'Se houver uma conta aguardando confirmação, enviaremos uma nova mensagem. Confira também o spam.'};
const genericRecovery={ok:true,message:'Se houver uma conta apta, enviaremos instruções de recuperação. Confira também o spam.'};
const reply=(body,status=200,headers={})=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json','cache-control':'no-store',...headers}});
const allowed=new Map([
 ['POST /sign-up/email','signup'],['POST /sign-in/email','signin'],['POST /send-verification-email','resend'],
 ['GET /verify-email','verify'],['POST /request-password-reset','recovery'],['POST /reset-password','reset'],
 ['POST /sign-in/social','social'],['GET /callback/google','social-callback'],['POST /two-factor/enable','mfa-enable'],['POST /two-factor/verify-totp','mfa-verify'],['POST /two-factor/verify-backup-code','mfa-verify'],['GET /get-session','session'],['POST /update-user','profile'],['POST /sign-out','logout']
]);
export const LOCAL_DB=join(root,'..','data','local-candidate.sqlite');
export const STAGING_DB=join(root,'..','data','staging-account-candidate.sqlite');
export const FRAMEWORK_QA_DB=join(root,'..','data','framework-qa-candidate.sqlite');
export const WEB_QA_DB=join(root,'..','data','web-qa-candidate.sqlite');
export const QA_DB=join(root,'..','data','qa-candidate.sqlite');
export const PRODUCTION_DB=join(root,'..','data','marizverso-central.sqlite');
export function assertCandidate(db){
 if(![LOCAL_DB,STAGING_DB,QA_DB,WEB_QA_DB,FRAMEWORK_QA_DB,PRODUCTION_DB].includes(db.name))throw Error('Candidate database only');
}
function migrate(db,id,sql){
 const sha=createHash('sha256').update(sql).digest('hex');
 db.transaction(()=>{
  const old=db.prepare('SELECT sha256 FROM local_migrations WHERE id=?').get(id);
  if(old){if(old.sha256!==sha)throw Error('Migration drift');return}
  db.exec(sql);db.prepare('INSERT INTO local_migrations VALUES (?,?,?)').run(id,sha,Date.now());
 }).immediate();
}
export async function createAccountLab({qa=false,bootstrap=false,integrations}={}){
 if(integrations&&qa!==true)throw Error('Integration fixtures are QA-only');
 // B-003: staging reads operator files; QA fixtures may inject parsed config and a capturing transport.
 const integ=qa===true?{realMail:null,google:null,discord:null,transport:null,...integrations}:PRODUCTION&&qa===false?{...productionIntegrations(),transport:null}:STAGING&&qa===false?{...stagingIntegrations(),transport:null}:{realMail:null,google:null,transport:null};
 // Production: any real address. Staging: only the operator allowlist.
 const realRecipient=email=>typeof email==='string'&&!!integ.realMail&&(PRODUCTION?realEmail(email):integ.realMail.recipients.includes(email.trim().toLowerCase()));
 const allowedEmail=email=>PRODUCTION?realRecipient(email):fixtureEmail(email)||realRecipient(email);
 if(bootstrap&&(!DEPLOYED||qa!==false))throw Error('Initial admin setup requires a dedicated deployed process');
 if(DEPLOYED&&qa!==false)throw Error('QA fixture privileges unavailable on a deployed server');
 const name=PRODUCTION?PRODUCTION_DB:STAGING?STAGING_DB:qa==='framework'?FRAMEWORK_QA_DB:qa==='web'?WEB_QA_DB:qa===true?QA_DB:LOCAL_DB;
 const db=new Database(name);assertCandidate(db);db.pragma('foreign_keys=ON');
 db.exec('CREATE TABLE IF NOT EXISTS local_migrations(id TEXT PRIMARY KEY,sha256 TEXT NOT NULL,applied_at INTEGER NOT NULL) STRICT; CREATE TABLE IF NOT EXISTS local_auth_secret(id INTEGER PRIMARY KEY CHECK(id=1),secret TEXT NOT NULL) STRICT');
 db.prepare('INSERT OR IGNORE INTO local_auth_secret VALUES (1,?)').run(randomBytes(48).toString('hex'));
 for(const f of readdirSync(join(root,'lote01-migrations')).filter(x=>x.endsWith('.sql')).sort())migrate(db,f,readFileSync(join(root,'lote01-migrations',f),'utf8'));
 // This local sink is the only mail delivery; no SMTP, no raw token output.
 const inbox=[];
 const smtp=TEST_SMTP?require('nodemailer').createTransport({host:'qa-mail',port:1025,secure:false,connectionTimeout:5000,greetingTimeout:5000,socketTimeout:10000,logger:false,debug:false}):null;
 const realTransport=integ.realMail?(integ.transport??require('nodemailer').createTransport({host:'smtp.resend.com',port:465,secure:true,auth:{user:'resend',pass:integ.realMail.key},connectionTimeout:8000,greetingTimeout:8000,socketTimeout:15000,logger:false,debug:false})):null;
 const send=async(kind,user,url)=>{
   if(!allowedEmail(user.email))throw Error('Fixture address required');
   if(url && new URL(url).origin!==ORIGIN)throw Error('Fixture URL required');
   if(realRecipient(user.email)){
     // Allowlisted operator address in QA: real delivery through Resend.
     const subject={verification:'Marizverso — confirme seu e-mail',reset:'Marizverso — redefinição de senha','existing-account-notice':'Marizverso — você já tem uma conta','mfa-enabled':'Marizverso — verificação em duas etapas ativada','admin-changed':'Marizverso — mudança nos administradores'}[kind];
     if(!subject)throw Error('Delivery unavailable');
     const body={verification:'Para confirmar seu e-mail na conta Marizverso, abra o link abaixo (válido por 20 minutos):',reset:'Para escolher uma nova senha da conta Marizverso, abra o link abaixo (válido por 20 minutos):','existing-account-notice':'Alguém tentou criar uma conta Marizverso com este e-mail, mas ele já está cadastrado. Se foi você, entre ou recupere a senha.','mfa-enabled':'A verificação em duas etapas foi ativada na sua conta Marizverso. Se não foi você, entre em contato com a equipe imediatamente.','admin-changed':'A lista de administradores da conta Marizverso mudou e este aviso vai para os administradores e para a conta afetada. Confira em Papéis da equipe. Se a mudança não era esperada, aja imediatamente.'}[kind];
     await realTransport.sendMail({from:integ.realMail.from,to:user.email,subject,text:body+(url?'\n\n'+url:'')+(kind==='mfa-enabled'||kind==='admin-changed'?'':'\n\nSe você não pediu isso, ignore esta mensagem.')+(STAGING?'\n\nAmbiente de homologação (dev.marizverso.com).':'')});
     return;
   }
   if(smtp){
     const subject={verification:'Marizverso QA - confirmação',reset:'Marizverso QA - recuperação','existing-account-notice':'Marizverso QA - conta existente','mfa-enabled':'Marizverso QA - 2FA ativada','admin-changed':'Marizverso QA - administradores'}[kind];
     if(!subject)throw Error('Test delivery unavailable');
     await smtp.sendMail({from:'noreply@example.invalid',to:user.email,subject,text:'Mensagem sintética de homologação. '+(url??'Use o fluxo normal da conta central.')});
   }else inbox.push(Object.freeze({kind,recipient:user.email,url:url??null}));
 };
 // Warns every current admin and the affected account. A delivery failure never undoes or blocks the change.
 const notifyAdminChange=async targetId=>{
   const users=db.prepare("SELECT u.email_normalized AS email FROM site_users u WHERE u.id=? OR u.id IN (SELECT user_id FROM active_role_grants WHERE role='admin')").all(targetId);
   for(const u of users)void send('admin-changed',u).catch(()=>{});
 };
 const verifiedIdentity=id=>!!db.prepare("SELECT 1 FROM site_users WHERE id=? AND status='active' AND email_verified_at IS NOT NULL").get(id);
 // PLAN-LOGIN-GOOGLE F2b: conta só com Google (sem senha) ativa o autenticador sem senha, mas só com login recente.
 // allowPasswordless só dispensa a senha de quem NÃO tem credencial de senha; quem tem senha continua digitando.
 const PASSWORDLESS_ENABLE_MS=10*60*1000;
 const hasPassword=id=>!!db.prepare("SELECT 1 FROM auth_accounts WHERE userId=? AND providerId='credential' AND COALESCE(password,'')<>''").get(id);
 const authorizedAdmin=(user,session)=>!!(user?.id&&session?.id&&user.emailVerified&&user.twoFactorEnabled&&db.prepare("SELECT 1 FROM active_role_grants g JOIN local_mfa_sessions m ON m.user_id=g.user_id WHERE g.user_id=? AND g.role='admin' AND m.session_id=?").get(user.id,session.id));
 // rc6a: aprovação de playtester vigente (view active_playtesters, DEC-001); ausente = false.
 const activePlaytester=id=>!!db.prepare('SELECT 1 FROM active_playtesters WHERE user_id=?').get(id);
 const identityRevision=id=>db.prepare('SELECT revision FROM site_identity_revisions WHERE user_id=?').get(id)?.revision;
 const rotationContext=new AsyncLocalStorage();
 const clientPrivilege=async ctx=>{
   if(qa===true)return true;
   if(!authorizedAdmin(ctx.user,ctx.session))return false;
   if(['create','read'].includes(ctx.action))return true;
   if(!DEPLOYED||ctx.action!=='rotate')return false;
   const scope=rotationContext.getStore();
   return !!(scope&&scope.userId===ctx.user.id&&scope.sessionId===ctx.session.id&&db.prepare("SELECT 1 FROM ruth_identity_provision WHERE id=1 AND state='pending' AND actor_id=? AND client_id=?").get(ctx.user.id,scope.clientId));
 };
 const resourcePrivilege=async ctx=>qa===true||(['create','read','link'].includes(ctx.action)&&authorizedAdmin(ctx.user,ctx.session));
 const options={
   baseURL:ORIGIN,basePath:base,secret:db.prepare('SELECT secret FROM local_auth_secret WHERE id=1').get().secret,
   database:db,logger:{disabled:true},telemetry:{enabled:false},trustedOrigins:[ORIGIN],
   user:{modelName:'auth_users'}, account:{modelName:'auth_accounts',accountLinking:{enabled:true,disableImplicitLinking:true,allowDifferentEmails:false,trustedProviders:[]}},
   session:{modelName:'auth_sessions',cookieCache:{enabled:false},expiresIn:400*86400,updateAge:86400},
   verification:{modelName:'auth_verifications',storeIdentifier:'hashed'},
   advanced:{cookiePrefix:COOKIE_PREFIX,useSecureCookies:DEPLOYED},
   rateLimit:{enabled:true,storage:'memory',window:60,max:300,customRules:{'/sign-in/email':{window:60,max:20},'/sign-in/social':{window:60,max:20}}},
   emailAndPassword:{enabled:true,requireEmailVerification:true,autoSignIn:false,minPasswordLength:8,maxPasswordLength:128,
     revokeSessionsOnPasswordReset:true,resetPasswordTokenExpiresIn:1200,
     onExistingUserSignUp:async({user})=>{if(user.emailVerified)send('existing-account-notice',user);},
     sendResetPassword:async({user,url})=>send('reset',user,url)},
   emailVerification:{sendOnSignUp:true,autoSignInAfterVerification:false,expiresIn:1200,
     sendVerificationEmail:async({user,url})=>send('verification',user,url)},
   plugins:[
     twoFactor({issuer:PRODUCTION?'Marizverso':'Marizverso Local',skipVerificationOnEnable:false,allowPasswordless:true,accountLockout:{enabled:true},schema:{twoFactor:{modelName:'auth_two_factor'}}}),
     jwt({jwks:{keyPairConfig:{alg:'RS256'}},schema:{jwks:{modelName:'local_jwks'}}}),
     oauthProvider({loginPage:'/conta/entrar-oidc',consentPage:'/conta/autorizar-oidc',scopes:oidcScopes,grantTypes:['authorization_code'],accessTokenExpiresIn:900,idTokenExpiresIn:900,storeClientSecret:'hashed',storeTokens:'hashed',allowDynamicClientRegistration:false,clientPrivileges:clientPrivilege,resourcePrivileges:resourcePrivilege,validateRedirectUri:(uri,registered)=>registered.includes(uri),customUserInfoClaims:async({user,jwt})=>{if(!verifiedIdentity(user.id))throw Error('Account unavailable');const aud=jwt?.aud;return (Array.isArray(aud)?aud:[aud]).includes(dota86WalletResource)?{marizverso_playtester:activePlaytester(user.id)}:{}},customAccessTokenClaims:async({user,resources})=>{if(!user||!verifiedIdentity(user.id))throw Error('Account unavailable');const dota86=!!resources?.includes(dota86WalletResource);if(!resources?.includes(ruthIdentityResource)&&!resources?.includes(ruthWalletResource)&&!dota86)return {};const revision=identityRevision(user.id);if(!Number.isInteger(revision)||revision<0)throw Error('Identity revision unavailable');return dota86?{identity_revision:revision,marizverso_playtester:activePlaytester(user.id)}:{identity_revision:revision}}})
   ],
   // B-003: Google only when the staging operator file exists; QA allowlist enforced in databaseHooks.
   socialProviders:integ.google?{google:{clientId:integ.google.clientId,clientSecret:integ.google.clientSecret,prompt:'select_account',disableImplicitSignUp:false}}:{},
   databaseHooks:{
     user:{create:{before:async user=>allowedEmail(user.email)?{data:user}:false}},
     session:{create:{before:async(session,ctx)=>{
       // PLAN-LOGIN-GOOGLE F2: o plugin twoFactor não desafia login social. A sessão do Google de uma conta com MFA é criada
       // e marcada "pendente" no hook `after` (local_mfa_pending). Pendente sem linha em local_mfa_sessions não autentica
       // nada (get-session devolve null e handle() bloqueia tudo, inclusive o authorize do OIDC) até o TOTP/código de
       // recuperação ser verificado em /two-factor/verify-*. Sessões criadas por senha+TOTP não passam por aqui.
       return {data:session};
     },after:async(session,ctx)=>{
       if(ctx?.path?.startsWith('/callback/')&&db.prepare('SELECT 1 FROM auth_users WHERE id=? AND twoFactorEnabled=1').get(session.userId))
         {try{db.prepare('INSERT OR IGNORE INTO local_mfa_pending VALUES (?,?,?)').run(session.id,session.userId,Date.now())}catch(error){try{db.prepare('DELETE FROM auth_sessions WHERE id=?').run(session.id)}catch{}throw error}}
     }}}
   }

 };
 const migration=await getMigrations(options);await migration.runMigrations();
 // One authoritative ID from Better Auth, mapped into L1 logical identity.
 // No credentials/sessions in the business projection. This is a prototype bridge, not a prod migration.
 migrate(db,'0006-auth-projection',readFileSync(join(root,'projection.sql'),'utf8'));
 migrate(db,'0007-ruth-invites',readFileSync(join(root,'0006_ruth_local_invites.sql'),'utf8'));
 migrate(db,'0008-wallet',readFileSync(join(root,'0007_wallet_lab.sql'),'utf8'));
 migrate(db,'0009-task-selection',"CREATE TABLE fixture_task_selection(session_id TEXT NOT NULL REFERENCES playtest_sessions_new(id),task_id TEXT NOT NULL REFERENCES playtest_tasks(id),progress INTEGER NOT NULL CHECK(progress BETWEEN 0 AND 100),PRIMARY KEY(session_id,task_id)) STRICT");
 migrate(db,'0010-mfa-session-assurance',"CREATE TABLE local_mfa_sessions(session_id TEXT PRIMARY KEY REFERENCES auth_sessions(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,verified_at INTEGER NOT NULL) STRICT");
 migrate(db,'0017-mfa-pending-social',"CREATE TABLE local_mfa_pending(session_id TEXT PRIMARY KEY REFERENCES auth_sessions(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,created_at INTEGER NOT NULL) STRICT");
 migrate(db,'0011-ruth-identity-provisioning',`
 CREATE TABLE site_identity_revisions(user_id TEXT PRIMARY KEY REFERENCES site_users(id),revision INTEGER NOT NULL CHECK(revision>=0)) STRICT;
 INSERT INTO site_identity_revisions SELECT id,0 FROM site_users;
 CREATE TRIGGER site_identity_revision_create AFTER INSERT ON site_users BEGIN INSERT INTO site_identity_revisions VALUES(NEW.id,0); END;
 CREATE TRIGGER site_identity_revision_change AFTER UPDATE OF email_normalized,email_verified_at,status ON site_users WHEN OLD.email_normalized IS NOT NEW.email_normalized OR OLD.email_verified_at IS NOT NEW.email_verified_at OR OLD.status IS NOT NEW.status BEGIN UPDATE site_identity_revisions SET revision=revision+1 WHERE user_id=NEW.id; END;
 CREATE TABLE ruth_identity_provision(id INTEGER PRIMARY KEY CHECK(id=1),actor_id TEXT NOT NULL REFERENCES site_users(id),state TEXT NOT NULL CHECK(state IN ('pending','completed','review_required')),client_id TEXT,resource TEXT NOT NULL,updated_at INTEGER NOT NULL) STRICT;
 `);
 migrate(db,'0012-initial-qa-admin',`
 CREATE TABLE initial_qa_admin_setup(id INTEGER PRIMARY KEY CHECK(id=1),state TEXT NOT NULL CHECK(state IN ('pending','completed')),started_at INTEGER NOT NULL,completed_at INTEGER,user_id TEXT REFERENCES site_users(id)) STRICT;
 `);
 migrate(db,'0013-ruth-wallet',readFileSync(join(root,'0008_ruth_wallet.sql'),'utf8'));
 migrate(db,'0014-dota86-identity',`
 CREATE TABLE dota86_provision(id INTEGER PRIMARY KEY CHECK(id=1),actor_id TEXT NOT NULL REFERENCES site_users(id),state TEXT NOT NULL CHECK(state IN ('pending','completed','review_required')),client_id TEXT,resource TEXT NOT NULL,redirect_uri TEXT NOT NULL,updated_at INTEGER NOT NULL) STRICT;
 `);
 migrate(db,'0015-dota86-wallet',readFileSync(join(root,'0009_dota86_wallet.sql'),'utf8'));
 migrate(db,'0016-wallet-weekly-reset',readFileSync(join(root,'0010_wallet_weekly_reset.sql'),'utf8'));
 // 0018 é do depósito Pix (branch feat/deposito-pix).
 migrate(db,'0019-discord-link',readFileSync(join(root,'0012_discord_link.sql'),'utf8'));
 migrate(db,'0020-metrics',readFileSync(join(root,'0013_metrics.sql'),'utf8'));
 migrate(db,'0021-dota86-perks',readFileSync(join(root,'0014_dota86_perks.sql'),'utf8'));
 migrate(db,'0022-dota86-diamonds',readFileSync(join(root,'0015_dota86_diamonds.sql'),'utf8'));
 const auth=betterAuth(options);
 // Dedicated first-run QA operator process only; never available from the web entrypoint.
 let setupEmail=null;
 function beginInitialQaAdminSetup(email){
   if(!bootstrap||!DEPLOYED)return {ok:false};
   // Production (S-408): the operator types the real admin address; staging keeps the fixed QA fixture.
   const target=PRODUCTION?String(email??'').trim().toLowerCase():'qa-admin@example.invalid';
   if(PRODUCTION&&!realRecipient(target))return {ok:false};
   return db.transaction(()=>{
     if(db.prepare('SELECT 1 FROM initial_qa_admin_setup').get()||db.prepare('SELECT 1 FROM site_users').get()||db.prepare('SELECT 1 FROM site_role_grants').get()||db.prepare('SELECT 1 FROM ruth_identity_provision').get())return {ok:false};
     db.prepare("INSERT INTO initial_qa_admin_setup VALUES(1,'pending',?,NULL,NULL)").run(Date.now());
     setupEmail=target;
     return {ok:true,email:target};
   }).immediate();
 }
 async function completeInitialQaAdminSetup(headers){
   if(!bootstrap||!DEPLOYED||!setupEmail)return {ok:false};
   const actor=await auth.api.getSession({headers:new Headers(headers)});
   const u=actor?.user,s=actor?.session;
   if(!u?.id||!s?.id||u.email!==setupEmail||!u.emailVerified||!u.twoFactorEnabled)return {ok:false};
   return db.transaction(()=>{
     const setup=db.prepare("SELECT state FROM initial_qa_admin_setup WHERE id=1").get();
     if(setup?.state!=='pending'||db.prepare('SELECT COUNT(*) AS n FROM site_users').get().n!==1||!verifiedIdentity(u.id)||db.prepare('SELECT 1 FROM site_role_grants').get()||!db.prepare('SELECT 1 FROM local_mfa_sessions WHERE user_id=? AND session_id=?').get(u.id,s.id))return {ok:false};
     const now=Date.now();
     db.prepare('INSERT INTO site_role_grants VALUES (?,?,?,?,?,NULL)').run(randomUUID(),u.id,'admin',null,now);
     db.prepare("UPDATE initial_qa_admin_setup SET state='completed',completed_at=?,user_id=? WHERE id=1").run(now,u.id);
     db.prepare('INSERT INTO audit_events VALUES (?,?,?,?,?,?,?,?)').run(randomUUID(),u.id,PRODUCTION?'initial_admin.setup':'qa.initial_admin.setup','account',u.id,now,randomUUID(),'accepted');
     return {ok:true};
   }).immediate();
 }
 // Server-only fixed provisioning. No public route, no arbitrary caller-defined redirect or scopes.
 async function ruthProvisionStatus(headers){
   if(!DEPLOYED)return {ok:false};
   const actor=await auth.api.getSession({headers:new Headers(headers)});
   if(!authorizedAdmin(actor?.user,actor?.session))return {ok:false};
   const row=db.prepare('SELECT state FROM ruth_identity_provision WHERE id=1').get();
   return {ok:true,state:row?.state??'not_started'};
 }
 async function provisionRuthIdentity(headers){
   if(!DEPLOYED) return {ok:false,status:'staging_required'};
   const h=new Headers(headers);
   const actor=await auth.api.getSession({headers:h});
   if(!authorizedAdmin(actor?.user,actor?.session))return {ok:false,status:'unavailable'};
   if(db.prepare('SELECT 1 FROM ruth_identity_provision WHERE id=1').get())return {ok:false,status:'review_existing'};
   db.prepare("INSERT INTO ruth_identity_provision VALUES(1,?,'pending',NULL,?,?)").run(actor.user.id,ruthIdentityResource,Date.now());
   let clientId=null;
   try{
     const resource=await auth.api.adminCreateOAuthResource({headers:h,body:{identifier:ruthIdentityResource,name:'Ruth identity only',allowedScopes:ruthScopes,signingAlgorithm:'RS256',accessTokenTtl:900}});
     if(resource.identifier!==ruthIdentityResource)throw Error('Provisioning unavailable');
     const client=await auth.api.adminCreateOAuthClient({headers:h,body:{client_name:PRODUCTION?'Ruth identity':'Ruth identity - staging',application_type:'web',redirect_uris:[RUTH_ORIGIN+'/api/auth/federation/callback'],scope:ruthScopes.join(' '),grant_types:['authorization_code'],response_types:['code'],token_endpoint_auth_method:'client_secret_basic',require_pkce:true,skip_consent:false}});
     if(typeof client.client_id!=='string'||typeof client.client_secret!=='string')throw Error('Provisioning unavailable');
     clientId=client.client_id;
     const linked=await auth.api.adminLinkClientResource({headers:h,params:{identifier:ruthIdentityResource,client_id:clientId}});
     if(!linked?.linked)throw Error('Provisioning unavailable');
     db.transaction(()=>{
       db.prepare("UPDATE ruth_identity_provision SET state='completed',client_id=?,updated_at=? WHERE id=1").run(clientId,Date.now());
       db.prepare('INSERT INTO audit_events VALUES (?,?,?,?,?,?,?,?)').run(randomUUID(),actor.user.id,'ruth.identity.provision','oauth_client',clientId,Date.now(),randomUUID(),'accepted');
     })();
     return {ok:true,status:'completed',clientId,clientSecret:client.client_secret,resource:ruthIdentityResource};
   }catch{
     db.prepare("UPDATE ruth_identity_provision SET state='review_required',client_id=?,updated_at=? WHERE id=1").run(clientId,Date.now());
     return {ok:false,status:'review_required'};
   }
 }
 // Rotate only the fixed, already-provisioned staging client, via the official provider API.
 async function rotateRuthIdentity(headers){
   if(!DEPLOYED)return {ok:false,status:'staging_required'};
   const h=new Headers(headers),actor=await auth.api.getSession({headers:h});
   if(!authorizedAdmin(actor?.user,actor?.session))return {ok:false,status:'unavailable'};
   const row=db.prepare("SELECT client_id,resource FROM ruth_identity_provision WHERE id=1 AND state='completed' AND actor_id=?").get(actor.user.id);
   if(!row?.client_id||row.resource!==ruthIdentityResource)return {ok:false,status:'review_required'};
   const lock=db.prepare("UPDATE ruth_identity_provision SET state='pending',updated_at=? WHERE id=1 AND state='completed' AND actor_id=? AND client_id=?").run(Date.now(),actor.user.id,row.client_id);
   if(lock.changes!==1)return {ok:false,status:'review_required'};
   try{
     const client=await rotationContext.run({userId:actor.user.id,sessionId:actor.session.id,clientId:row.client_id},()=>auth.api.rotateClientSecret({headers:h,body:{client_id:row.client_id}}));
     if(client.client_id!==row.client_id||typeof client.client_secret!=='string'||!client.client_secret)throw Error('Rotation unavailable');
     db.transaction(()=>{
       db.prepare("UPDATE ruth_identity_provision SET state='completed',updated_at=? WHERE id=1").run(Date.now());
       db.prepare('INSERT INTO audit_events VALUES (?,?,?,?,?,?,?,?)').run(randomUUID(),actor.user.id,'ruth.identity.rotate','oauth_client',row.client_id,Date.now(),randomUUID(),'accepted');
     })();
     return {ok:true,status:'completed',clientId:row.client_id,clientSecret:client.client_secret,resource:row.resource};
   }catch{
     db.prepare("UPDATE ruth_identity_provision SET state='review_required',updated_at=? WHERE id=1").run(Date.now());
     return {ok:false,status:'review_required'};
   }
 }
 // B-002: wallet-mode Ruth client, Central-only introspection client and Ruth projector secret.
 // One-time delivery to an MFA admin; the introspection secret never leaves the Central.
 const walletAllowed=()=>DEPLOYED||qa===true;
 async function ruthWalletStatus(headers){
   if(!walletAllowed())return {ok:false};
   const actor=await auth.api.getSession({headers:new Headers(headers)});
   if(!authorizedAdmin(actor?.user,actor?.session))return {ok:false};
   return {ok:true,state:db.prepare('SELECT state FROM ruth_wallet_provision WHERE id=1').get()?.state??'not_started'};
 }
 async function provisionRuthWallet(headers){
   if(!walletAllowed())return {ok:false,status:'staging_required'};
   const h=new Headers(headers),actor=await auth.api.getSession({headers:h});
   if(!authorizedAdmin(actor?.user,actor?.session))return {ok:false,status:'unavailable'};
   if(db.prepare('SELECT 1 FROM ruth_wallet_provision WHERE id=1').get())return {ok:false,status:'review_existing'};
   db.prepare("INSERT INTO ruth_wallet_provision(id,actor_id,state,resource,updated_at) VALUES(1,?,'pending',?,?)").run(actor.user.id,ruthWalletResource,Date.now());
   const step=(sql,...args)=>db.prepare(sql).run(...args,Date.now());
   try{
     const resource=await auth.api.adminCreateOAuthResource({headers:h,body:{identifier:ruthWalletResource,name:'Ruth wallet',allowedScopes:ruthWalletScopes,signingAlgorithm:'RS256',accessTokenTtl:900}});
     if(resource.identifier!==ruthWalletResource)throw Error('Provisioning unavailable');
     const ruth=await auth.api.adminCreateOAuthClient({headers:h,body:{client_name:'Ruth - carteira',application_type:'web',redirect_uris:[RUTH_ORIGIN+'/api/auth/federation/callback'],scope:ruthWalletScopes.join(' '),grant_types:['authorization_code'],response_types:['code'],token_endpoint_auth_method:'client_secret_basic',require_pkce:true,skip_consent:false}});
     if(typeof ruth.client_id!=='string'||typeof ruth.client_secret!=='string')throw Error('Provisioning unavailable');
     step("UPDATE ruth_wallet_provision SET ruth_client_id=?,updated_at=? WHERE id=1",ruth.client_id);
     if(!(await auth.api.adminLinkClientResource({headers:h,params:{identifier:ruthWalletResource,client_id:ruth.client_id}}))?.linked)throw Error('Provisioning unavailable');
     // Central-only resource-server credential, used solely to call /oauth2/introspect.
     const inspector=await auth.api.adminCreateOAuthClient({headers:h,body:{client_name:'Central - introspeccao carteira',application_type:'web',redirect_uris:['https://central-introspection.invalid/unused'],scope:'openid',grant_types:['authorization_code'],response_types:['code'],token_endpoint_auth_method:'client_secret_basic',require_pkce:true,skip_consent:false}});
     if(typeof inspector.client_id!=='string'||typeof inspector.client_secret!=='string')throw Error('Provisioning unavailable');
     // Resource-server link: the provider only lets linked clients introspect tokens for this audience.
     if(!(await auth.api.adminLinkClientResource({headers:h,params:{identifier:ruthWalletResource,client_id:inspector.client_id}}))?.linked)throw Error('Provisioning unavailable');
     const projector=randomBytes(32).toString('base64url');
     db.transaction(()=>{
       db.prepare("UPDATE ruth_wallet_provision SET state='completed',introspection_client_id=?,introspection_secret=?,projector_secret_hash=?,updated_at=? WHERE id=1").run(inspector.client_id,inspector.client_secret,createHash('sha256').update(projector).digest('hex'),Date.now());
       db.prepare('INSERT INTO audit_events VALUES (?,?,?,?,?,?,?,?)').run(randomUUID(),actor.user.id,'ruth.wallet.provision','oauth_client',ruth.client_id,Date.now(),randomUUID(),'accepted');
     })();
     return {ok:true,status:'completed',clientId:ruth.client_id,clientSecret:ruth.client_secret,resource:ruthWalletResource,issuer:ORIGIN+base,projectorSecret:projector};
   }catch{
     step("UPDATE ruth_wallet_provision SET state='review_required',updated_at=? WHERE id=1");
     return {ok:false,status:'review_required'};
   }
 }
 // rc6a (B-D1): cliente de login do Dota86 (confidencial, PKCE), recurso da carteira do Dota86 e vínculo para a
 // introspecção pelo próprio cliente (o Dota86 confere a sessão a cada 5 min). Entrega única a um admin com MFA.
 const dota86Allowed=()=>!!DOTA86_ORIGIN&&(DEPLOYED||qa===true);
 async function dota86Status(headers){
   if(!dota86Allowed())return {ok:false};
   const actor=await auth.api.getSession({headers:new Headers(headers)});
   if(!authorizedAdmin(actor?.user,actor?.session))return {ok:false};
   const row=db.prepare('SELECT state,redirect_uri FROM dota86_provision WHERE id=1').get();
   return {ok:true,state:row?.state??'not_started',redirect:row?.redirect_uri??DOTA86_ORIGIN+'/api/auth/federation/callback'};
 }
 async function provisionDota86(headers){
   if(!dota86Allowed())return {ok:false,status:'unavailable'};
   const h=new Headers(headers),actor=await auth.api.getSession({headers:h});
   if(!authorizedAdmin(actor?.user,actor?.session))return {ok:false,status:'unavailable'};
   if(db.prepare('SELECT 1 FROM dota86_provision WHERE id=1').get())return {ok:false,status:'review_existing'};
   const redirect=DOTA86_ORIGIN+'/api/auth/federation/callback';
   db.prepare("INSERT INTO dota86_provision VALUES(1,?,'pending',NULL,?,?,?)").run(actor.user.id,dota86WalletResource,redirect,Date.now());
   let clientId=null;
   try{
     const resource=await auth.api.adminCreateOAuthResource({headers:h,body:{identifier:dota86WalletResource,name:'Dota86 wallet',allowedScopes:dota86Scopes,signingAlgorithm:'RS256',accessTokenTtl:900}});
     if(resource.identifier!==dota86WalletResource)throw Error('Provisioning unavailable');
     const client=await auth.api.adminCreateOAuthClient({headers:h,body:{client_name:'Dota86',application_type:'web',redirect_uris:[redirect],scope:dota86Scopes.join(' '),grant_types:['authorization_code'],response_types:['code'],token_endpoint_auth_method:'client_secret_basic',require_pkce:true,skip_consent:false}});
     if(typeof client.client_id!=='string'||typeof client.client_secret!=='string')throw Error('Provisioning unavailable');
     clientId=client.client_id;
     if(!(await auth.api.adminLinkClientResource({headers:h,params:{identifier:dota86WalletResource,client_id:clientId}}))?.linked)throw Error('Provisioning unavailable');
     db.transaction(()=>{
       db.prepare("UPDATE dota86_provision SET state='completed',client_id=?,updated_at=? WHERE id=1").run(clientId,Date.now());
       db.prepare('INSERT INTO audit_events VALUES (?,?,?,?,?,?,?,?)').run(randomUUID(),actor.user.id,'dota86.provision','oauth_client',clientId,Date.now(),randomUUID(),'accepted');
     })();
     return {ok:true,status:'completed',clientId,clientSecret:client.client_secret,resource:dota86WalletResource,issuer:ORIGIN+base,redirect};
   }catch{
     db.prepare("UPDATE dota86_provision SET state='review_required',client_id=?,updated_at=? WHERE id=1").run(clientId,Date.now());
     return {ok:false,status:'review_required'};
   }
 }
 // rc6b (B-D1): Central-only introspection client + projector secret for the Dota86 wallet. Needs the rc6a client first.
 // The projector secret is delivered once; only its sha256 is kept. Provisioning does NOT enable the wallet routes
 // (MZ_DOTA86_WALLET_ENABLED) — but it is what lets the Central validate Dota86 tokens, e.g. for the weekly-reset notice.
 async function dota86WalletStatus(headers){
   if(!dota86Allowed())return {ok:false};
   const actor=await auth.api.getSession({headers:new Headers(headers)});
   if(!authorizedAdmin(actor?.user,actor?.session))return {ok:false};
   const client=db.prepare("SELECT 1 FROM dota86_provision WHERE id=1 AND state='completed'").get();
   return {ok:true,clientReady:!!client,state:db.prepare('SELECT state FROM dota86_wallet_provision WHERE id=1').get()?.state??'not_started'};
 }
 async function provisionDota86Wallet(headers){
   if(!dota86Allowed())return {ok:false,status:'unavailable'};
   const h=new Headers(headers),actor=await auth.api.getSession({headers:h});
   if(!authorizedAdmin(actor?.user,actor?.session))return {ok:false,status:'unavailable'};
   const client=db.prepare("SELECT client_id FROM dota86_provision WHERE id=1 AND state='completed'").get();
   if(!client?.client_id)return {ok:false,status:'client_required'};
   if(db.prepare('SELECT 1 FROM dota86_wallet_provision WHERE id=1').get())return {ok:false,status:'review_existing'};
   db.prepare("INSERT INTO dota86_wallet_provision(id,actor_id,state,updated_at) VALUES(1,?,'pending',?)").run(actor.user.id,Date.now());
   try{
     const inspector=await auth.api.adminCreateOAuthClient({headers:h,body:{client_name:'Central - introspeccao Dota86',application_type:'web',redirect_uris:['https://central-introspection.invalid/unused'],scope:'openid',grant_types:['authorization_code'],response_types:['code'],token_endpoint_auth_method:'client_secret_basic',require_pkce:true,skip_consent:false}});
     if(typeof inspector.client_id!=='string'||typeof inspector.client_secret!=='string')throw Error('Provisioning unavailable');
     // Resource-server link: the provider only lets linked clients introspect tokens for this audience.
     if(!(await auth.api.adminLinkClientResource({headers:h,params:{identifier:dota86WalletResource,client_id:inspector.client_id}}))?.linked)throw Error('Provisioning unavailable');
     const projector=randomBytes(32).toString('base64url');
     db.transaction(()=>{
       db.prepare("UPDATE dota86_wallet_provision SET state='completed',introspection_client_id=?,introspection_secret=?,projector_secret_hash=?,updated_at=? WHERE id=1").run(inspector.client_id,inspector.client_secret,createHash('sha256').update(projector).digest('hex'),Date.now());
       db.prepare('INSERT INTO audit_events VALUES (?,?,?,?,?,?,?,?)').run(randomUUID(),actor.user.id,'dota86.wallet.provision','oauth_client',inspector.client_id,Date.now(),randomUUID(),'accepted');
     })();
     return {ok:true,status:'completed',resource:dota86WalletResource,issuer:ORIGIN+base,projectorSecret:projector};
   }catch{
     db.prepare("UPDATE dota86_wallet_provision SET state='review_required',updated_at=? WHERE id=1").run(Date.now());
     return {ok:false,status:'review_required'};
   }
 }
 // Resolve the Central user id for a Dota86 delegated access token, or null. Same checks as ruthWalletDelegated.
 async function dota86WalletDelegated(token,scope){
   const p=db.prepare("SELECT c.client_id dota86_client_id,w.introspection_client_id,w.introspection_secret FROM dota86_wallet_provision w JOIN dota86_provision c ON c.id=1 AND c.state='completed' WHERE w.id=1 AND w.state='completed'").get();
   if(!p?.introspection_secret||typeof token!=='string'||!token||token.length>8192)return null;
   const response=await auth.handler(new Request(ORIGIN+base+'/oauth2/introspect',{method:'POST',headers:{authorization:'Basic '+Buffer.from(p.introspection_client_id+':'+p.introspection_secret).toString('base64'),'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({token,token_type_hint:'access_token'})}));
   if(!response.ok)return null;
   const proof=await response.json();
   const audience=typeof proof.aud==='string'?[proof.aud]:proof.aud;
   if(proof.active!==true||proof.iss!==ORIGIN+base||proof.client_id!==p.dota86_client_id||!Array.isArray(audience)||!audience.includes(dota86WalletResource)||typeof proof.scope!=='string'||!proof.scope.split(' ').includes(scope)||typeof proof.sub!=='string'||!Number.isSafeInteger(proof.identity_revision)||typeof proof.exp!=='number'||proof.exp*1000<=Date.now())return null;
   if(!db.prepare('SELECT 1 FROM oauthClient WHERE clientId=? AND COALESCE(disabled,0)=0').get(p.dota86_client_id))return null;
   if(!verifiedIdentity(proof.sub)||identityRevision(proof.sub)!==proof.identity_revision)return null;
   return proof.sub;
 }
 // Which app is calling with a bearer token (weekly-reset notice): {userId, client} or null. Never widens either app's scopes.
 async function walletClientOf(token){
   const ruthUser=await ruthWalletDelegated(token,'wallet:read');
   if(ruthUser)return {userId:ruthUser,client:'ruth'};
   const dotaUser=await dota86WalletDelegated(token,'wallet:read');
   return dotaUser?{userId:dotaUser,client:'dota86'}:null;
 }
 // Resolve the Central user id for a Ruth delegated access token, or null. Fresh DB checks supplement the provider.
 async function ruthWalletDelegated(token,scope){
   const p=db.prepare("SELECT ruth_client_id,introspection_client_id,introspection_secret FROM ruth_wallet_provision WHERE id=1 AND state='completed'").get();
   if(!p?.introspection_secret||typeof token!=='string'||!token||token.length>8192)return null;
   const response=await auth.handler(new Request(ORIGIN+base+'/oauth2/introspect',{method:'POST',headers:{authorization:'Basic '+Buffer.from(p.introspection_client_id+':'+p.introspection_secret).toString('base64'),'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({token,token_type_hint:'access_token'})}));
   if(!response.ok)return null;
   const proof=await response.json();
   const audience=typeof proof.aud==='string'?[proof.aud]:proof.aud;
   if(proof.active!==true||proof.iss!==ORIGIN+base||proof.client_id!==p.ruth_client_id||!Array.isArray(audience)||!audience.includes(ruthWalletResource)||typeof proof.scope!=='string'||!proof.scope.split(' ').includes(scope)||typeof proof.sub!=='string'||!Number.isSafeInteger(proof.identity_revision)||typeof proof.exp!=='number'||proof.exp*1000<=Date.now())return null;
   if(!db.prepare('SELECT 1 FROM oauthClient WHERE clientId=? AND COALESCE(disabled,0)=0').get(p.ruth_client_id))return null;
   if(!verifiedIdentity(proof.sub)||identityRevision(proof.sub)!==proof.identity_revision)return null;
   return proof.sub;
 }
 // Id da sessão já aceita pelo get-session (o vínculo do Discord prende o state do OAuth a ela).
 async function sessionRef(headers){
  const data=await auth.api.getSession({headers:new Headers(headers)}).catch(()=>null);
  return data?.session?.id??null;
 }
 function protocolInfo(raw){
  if(typeof raw!=='string'||raw.length>4096)return null;
  const q=new URLSearchParams(raw);
  if(!q.get('sig')||!q.get('exp')||!q.get('client_id'))return null;
  const client=db.prepare('SELECT name,redirectUris FROM oauthClient WHERE clientId=? AND COALESCE(disabled,0)=0').get(q.get('client_id'));
  return client?{name:client.name??'Aplicativo autorizado'}:null;
 }
 function protocolReturn(value){
  if(typeof value!=='string')return null;
  try{
   const target=new URL(value,ORIGIN);
   if(target.username||target.password||target.hash)return null;
   if(target.origin===ORIGIN&&target.pathname==='/conta/autorizar-oidc'&&protocolInfo(target.search.slice(1)))return target.href;
   if(!target.searchParams.has('code')&&!target.searchParams.has('error'))return null;
   const redirect=new URL(target);
   for(const k of ['code','state','iss','error','error_description','error_uri'])redirect.searchParams.delete(k);
   const rows=db.prepare('SELECT redirectUris FROM oauthClient WHERE COALESCE(disabled,0)=0').all();
   return rows.some(row=>JSON.parse(row.redirectUris).some(uri=>new URL(uri).href===redirect.href))?target.href:null;
  }catch{return null}
 }
 // Rotas que um navegador com sessão pendente ainda precisa: desafio, saída, novo login, cadastro, recuperação de senha e
 // confirmação de e-mail (nenhuma delas usa a sessão para autorizar algo).
 const MFA_PENDING_ALLOWED=new Set(['/two-factor/verify-totp','/two-factor/verify-backup-code','/sign-out','/get-session','/callback/google','/sign-in/email','/sign-in/social','/sign-up/email','/request-password-reset','/reset-password','/send-verification-email','/verify-email']);
 const mfaPendingAllowed=relative=>MFA_PENDING_ALLOWED.has(relative)||relative.startsWith('/reset-password/');
 // Sessão de login social de conta com MFA ainda sem segundo fator verificado. Falha FECHADO: se não der para resolver a
 // sessão de um pedido que traz cookie, trata como pendente.
 async function mfaPending(headers){
  const h=new Headers(headers);
  if(!h.get('cookie'))return false;
  let data;
  try{data=await auth.api.getSession({headers:h})}catch{return true}
  if(!data?.session)return false;
  if(!db.prepare('SELECT 1 FROM local_mfa_pending WHERE session_id=? AND user_id=?').get(data.session.id,data.user.id))return false;
  return !db.prepare('SELECT 1 FROM local_mfa_sessions WHERE user_id=? AND session_id=?').get(data.user.id,data.session.id);
 }
 async function handle(request){
  const url=new URL(request.url);
  if(url.origin!==ORIGIN || !url.pathname.startsWith(base+'/'))return reply({ok:false},404);
  const relative=url.pathname.slice(base.length);
  // F2: sessão de conta com MFA sem verificação (login social) só alcança o desafio, a saída e um novo login.
  if(!mfaPendingAllowed(relative)){
   const pending=await mfaPending(request.headers);
   if(pending){
    if(request.method==='GET'&&relative==='/oauth2/authorize'){
     const query=url.search.slice(1);
     return new Response(null,{status:303,headers:{location:ORIGIN+'/conta/mfa-desafio'+(protocolInfo(query)?'?oauth_query='+encodeURIComponent(query):''),'cache-control':'no-store'}});
    }
    return reply({ok:false,code:'mfa_required',message:'Confirme a verificação em duas etapas.'},401);
   }
  }
  if(oidcMethods.has(request.method+' '+relative)){
   if(relative==='/oauth2/consent'&&request.headers.get('origin')!==ORIGIN)return reply({ok:false},400);
   const result=await auth.handler(request);
   const h=new Headers(result.headers);h.set('cache-control','no-store');h.set('referrer-policy','no-referrer');
   return new Response(result.body,{status:result.status,headers:h});
  }
  const action=allowed.get(request.method+' '+relative) ?? (request.method==='GET' && relative.startsWith('/reset-password/') ? 'reset-callback' : undefined);
  if(!action)return reply({ok:false,message:'Operação indisponível neste laboratório.'},404);
  // Only ordinary fixture operations; no arbitrary callbacks or provider calls.
  let mfaWasOff=false;
  if(request.method==='POST'){
   if(request.headers.get('origin')!==ORIGIN)return reply({ok:false},400);
   let input;try{input=await request.clone().json()}catch{return reply({ok:false,message:'Confira os campos.'},400)}
   if(['signup','signin','resend','recovery'].includes(action)&&!allowedEmail(input.email))return reply({ok:false,message:PRODUCTION?'Confira o e-mail digitado.':'Use uma conta fictícia example.invalid.'},400);
   if(action==='social'){
     if(!integ.google||input.provider!=='google'||input.acceptPrivacy!==true)return reply({ok:false,message:'Leia e aceite o aviso de privacidade.'},400);
     const locale=input.locale==='en'?'/en':'';
     // Login de um aplicativo (OIDC): só com query assinada válida. Depois do Google o navegador volta ao authorize.
     if(input.oauth_query!==undefined&&!protocolInfo(input.oauth_query))return reply({ok:false},400);
     const resume=input.oauth_query!==undefined?ORIGIN+'/api/account-auth/oauth2/authorize?'+input.oauth_query:null;
     request=new Request(request.url,{method:'POST',headers:request.headers,body:JSON.stringify({provider:'google',callbackURL:resume??ORIGIN+locale+'/conta',errorCallbackURL:input.oauth_query!==undefined?ORIGIN+'/conta/entrar-oidc?'+input.oauth_query+'&err=google':ORIGIN+locale+'/conta?err=google',newUserCallbackURL:resume??ORIGIN+locale+'/conta?welcome=google',disableRedirect:true})});
   }
   if(action==='signup'&&input.acceptPrivacy!==true)return reply({ok:false,message:'Leia e aceite o aviso de privacidade.'},400);
   if(action==='mfa-enable'){const existing=await auth.api.getSession({headers:request.headers});if(!existing?.user?.emailVerified||!verifiedIdentity(existing.user.id)||existing.user.twoFactorEnabled)return reply({ok:false},400);
     // Sem senha (só Google): exige login recente, no lugar da senha.
     if(!hasPassword(existing.user.id)&&!(Date.now()-new Date(existing.session.createdAt).getTime()<=PASSWORDLESS_ENABLE_MS))return reply({ok:false,code:'reauth_required',message:'Entre novamente com o Google e ative em até 10 minutos.'},401);}
   if(action==='mfa-verify'){const pre=await auth.api.getSession({headers:request.headers}).catch(()=>null);mfaWasOff=!!pre?.user&&!pre.user.twoFactorEnabled;}
   if(action==='mfa-verify'&&input.trustDevice===true)return reply({ok:false},400);
   if(action==='signin'&&input.oauth_query!==undefined&&!protocolInfo(input.oauth_query))return reply({ok:false},400);
   if(action==='profile'&&(!input.name || typeof input.name!=='string' || input.name.trim().length>100 || Object.keys(input).some(k=>k!=='name')))return reply({ok:false,message:'Confira o nome.'},400);
   if(action==='signup'||action==='resend'||action==='recovery'){
     // The library receives fixed local callback destinations and consent metadata is separate.
     const body={...input};delete body.acceptPrivacy;const locale=body.locale==='en'?'/en':'';delete body.locale;
     if(action==='recovery'){body.redirectTo=ORIGIN+locale+'/redefinir';delete body.callbackURL}
     else body.callbackURL=ORIGIN+locale+'/conta';
     request=new Request(request.url,{method:'POST',headers:request.headers,body:JSON.stringify(body)});
   }
  }
  const result=await auth.handler(request);
  if(action==='signup'&&result.ok)return reply(genericSignUp);
  if(action==='recovery'&&result.ok)return reply(genericRecovery);
  if(action==='resend'&&result.ok)return reply(genericVerification);
  if(action==='session'&&result.ok){const data=await result.json();const enabled=data?.user?.twoFactorEnabled===true;const assurance=enabled&&!!db.prepare('SELECT 1 FROM local_mfa_sessions WHERE user_id=? AND session_id=?').get(data.user.id,data.session.id);if(enabled&&!assurance&&db.prepare('SELECT 1 FROM local_mfa_pending WHERE session_id=?').get(data.session.id))return reply(null);return reply(data?.user?{user:{id:data.user.id,name:data.user.name,email:data.user.email,emailVerified:data.user.emailVerified,twoFactorEnabled:enabled,mfaVerified:assurance,hasPassword:hasPassword(data.user.id)},session:{expiresAt:data.session.expiresAt}}:null);}
  if(action==='mfa-verify'&&result.ok){
   const headers=new Headers(result.headers);headers.delete('content-length');
   const sessionCookie=(await auth.$context).authCookies.sessionToken.name+'=';
   const cookie=result.headers.getSetCookie().find(x=>x.startsWith(sessionCookie)&&x.split(';',1)[0].length>sessionCookie.length);
   // Sem cookie novo: o TOTP foi validado contra a sessão que já existia (login social pendente de MFA).
   const data=await auth.api.getSession({headers:cookie?new Headers({cookie:cookie.split(';',1)[0]}):new Headers(request.headers)}).catch(()=>null);
   if(!data?.session)return reply({ok:false},400);
   if(!data?.user?.twoFactorEnabled||!verifiedIdentity(data.user.id))return reply({ok:false},400);
   db.prepare('INSERT OR IGNORE INTO local_mfa_sessions VALUES (?,?,?)').run(data.session.id,data.user.id,Date.now());
   if(mfaWasOff)void send('mfa-enabled',data.user).catch(()=>{});
   return new Response(JSON.stringify({ok:true}),{status:200,headers});
  }
  if(action==='signin'&&result.ok){const data=await result.json();const headers=new Headers(result.headers);headers.delete('content-length');const target=protocolReturn(data?.url??data?.redirect_uri);return new Response(JSON.stringify({ok:true,message:'Bem-vindo.',twoFactorRequired:data?.twoFactorRedirect===true,...(target?{authorizationUrl:target}:{})}),{status:result.status,headers});}
  if(action==='social-callback'&&[301,302,303,307].includes(result.status)){
   const sessionCookie=(await auth.$context).authCookies.sessionToken.name+'=';
   const cookie=result.headers.getSetCookie().find(x=>x.startsWith(sessionCookie)&&x.split(';',1)[0].length>sessionCookie.length);
   const data=cookie?await auth.api.getSession({headers:new Headers({cookie:cookie.split(';',1)[0]})}).catch(()=>null):null;
   if(data?.user?.twoFactorEnabled){
    const h=new Headers(result.headers);
    let target='/conta/mfa-desafio';
    try{const to=new URL(h.get('location'),ORIGIN);if(to.pathname.startsWith('/en/')||to.pathname==='/en')target='/en'+target;if(to.pathname==='/api/account-auth/oauth2/authorize'&&protocolInfo(to.search.slice(1)))target+='?oauth_query='+encodeURIComponent(to.search.slice(1))}catch{}
    h.set('location',ORIGIN+target);h.set('cache-control','no-store');
    return new Response(null,{status:303,headers:h});
   }
  }
  return result;
 }
 return {handle,sessionRef,notifyAdminChange,discordConfig:integ.discord??null,inbox,db,allowedEmail,googleEnabled:!!integ.google,realMailEnabled:!!integ.realMail,protocolInfo,protocolReturn,provisionRuthIdentity,rotateRuthIdentity,ruthProvisionStatus,dota86Status,provisionDota86,dota86WalletStatus,provisionDota86Wallet,dota86WalletDelegated,walletClientOf,ruthWalletStatus,provisionRuthWallet,ruthWalletDelegated,...(bootstrap?{beginInitialQaAdminSetup,completeInitialQaAdminSetup}:{}),...(qa===true?{fixtureFramework:auth}:{}),close:()=>{inbox.length=0;db.close()}};
}
