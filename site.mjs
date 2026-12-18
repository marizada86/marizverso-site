import {content} from './public-content.mjs';
import {page} from './layout.mjs';
import {privacyPage,backupPrivacyPage} from './privacy-page.mjs';
import {createAccountLab,ORIGIN} from './domain/account-lab.mjs';
import {DEPLOYED,LAB_NOTICE,RUTH_ORIGIN} from './runtime-config.mjs';
import {FORM_ACTION} from './form-action.mjs';
import {createWalletLab} from './domain/wallet-lab.mjs';
import {ledgerLabel} from './domain/ledger-label.mjs';
import {createRuthLab} from './domain/ruth-lab.mjs';
import {createPlaytestLab} from './domain/playtest-lab.mjs';
import {createSitePlaytestView} from './domain/site-playtest-view.mjs';
import {createRankLab} from './domain/rank-lab.mjs';
import {createAdminLab} from './domain/admin-lab.mjs';
import {createMetricsLab} from './domain/metrics-lab.mjs';
import {metricsBody} from './domain/metrics-view.mjs';
import {createSessionLab} from './domain/session-lab.mjs';
import {createDiscordLink,DISCORD_CALLBACK_PATH} from './domain/discord-link.mjs';
import {discordPage} from './discord-view.mjs';
import {createRuthWalletLab,RUTH_WALLET_PATH} from './domain/ruth-wallet-lab.mjs';
import {createDota86WalletLab,DOTA86_WALLET_PATH} from './domain/dota86-wallet-lab.mjs';
import {createWeeklyReset} from './domain/wallet-weekly-reset.mjs';
import {createKrIntake,krApi,KR_API_PATHS} from './domain/kr-intake.mjs';
import {krSubmitPage,krAdminPage} from './kr-view.mjs';
import {KR_INTAKE_ENABLED} from './runtime-config.mjs';
import {DOTA86_WALLET_ENABLED,DOTA86_DIAMONDS_ENABLED,DOTA86_LEGACY_CLOSED,WEEKLY_RESET} from './runtime-config.mjs';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const e=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json','cache-control':'no-store'}});
let init;
async function setup(){
 const lab=await createAccountLab({qa:process.env.MZ_LOCAL_WEB_QA==='framework'?'framework':process.env.MZ_LOCAL_WEB_QA==='1'?'web':false}),ruth=createRuthLab(lab),weekly=createWeeklyReset(lab,WEEKLY_RESET),{account:wallet}=createWalletLab(lab,{weekly}),domain=createPlaytestLab(lab),staff=createAdminLab(lab),session=createSessionLab(lab,domain),ruthWallet=createRuthWalletLab(lab,{weekly}),dota86Wallet=createDota86WalletLab(lab,{enabled:DOTA86_WALLET_ENABLED,diamonds:DOTA86_DIAMONDS_ENABLED,legacyClosed:DOTA86_LEGACY_CLOSED,weekly}),rank=createRankLab(lab),site=createSitePlaytestView(domain);
 const discord=createDiscordLink(lab,{config:lab.discordConfig,origin:ORIGIN});
 const metrics=createMetricsLab(lab);
 const kr=createKrIntake({dir:process.env.MZ_KR_DIR||fileURLToPath(new URL('./data/kr-intake',import.meta.url)),enabled:KR_INTAKE_ENABLED});
 return {kr,discord,metrics,lab,ruth,wallet,domain,site,rank,staff,session,ruthWallet,dota86Wallet,weekly};
}
const form=(action,fields,button,variant='primary')=>'<form method="post" action="'+action+'">'+fields+'<button class="'+variant+'">'+button+'</button></form>';
const initial=name=>(Array.from(String(name??'').trim())[0]??'?').toUpperCase();
const input=(name,label,type='text',extra='')=>'<label>'+label+'<input name="'+name+'" type="'+type+'" '+extra+' required></label>';
const hidden=(n,v)=>'<input type="hidden" name="'+n+'" value="'+e(v)+'">';
// O aplicativo autenticador pede só a chave (secret), não o URI otpauth:// completo.
const mfaKey=uri=>{try{return new URL(uri).searchParams.get('secret')||uri}catch{return uri}};
const list=(items,render)=>items.length?'<ul>'+items.map(x=>'<li>'+render(x)+'</li>').join('')+'</ul>':'<p>Sem registros.</p>';
const html=(s,status=200,headers={})=>new Response(s,{status,headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-store','content-security-policy':"default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self'; "+FORM_ACTION+"; base-uri 'none'; frame-ancestors 'none'",...headers}});
function redirect(path,authResponse){const h=new Headers({location:path,'cache-control':'no-store'});for(const cookie of authResponse?.headers.getSetCookie()??[])h.append('set-cookie',cookie);return new Response(null,{status:303,headers:h})}
// F1 (PLAN-LOGIN-GOOGLE-20261201): mensagem por causa. O Better Auth devolve `error=<código>` junto de `err=google`.
const GOOGLE_CODES=new Set(['account_not_linked','unable_to_create_user','unable_to_create_session','access_denied','state_mismatch','invalid_code','signup_disabled','email_not_found','user_info_is_missing','please_restart_the_process','state_not_found']);
function googleCode(raw){return GOOGLE_CODES.has(raw)?raw:'unknown'}
function googleMessage(code,L,labNotice){
  const base={
    account_not_linked:L('Já existe uma conta com este e-mail. Entre com e-mail e senha.','An account with this email already exists. Sign in with email and password.'),
    unable_to_create_user:L('Este e-mail não pôde ser cadastrado com o Google.','This email could not be registered with Google.')+(labNotice?L(' Nesta homologação, só endereços liberados podem usar o Google.',' In this staging only allowlisted addresses can use Google.'):''),
    signup_disabled:L('O cadastro com Google não está disponível para este e-mail.','Google sign-up is not available for this email.'),
    unable_to_create_session:L('Não foi possível iniciar a sessão com o Google. Tente novamente ou entre com e-mail e senha.','Could not start the session with Google. Try again or sign in with email and password.'),
    access_denied:L('O acesso com o Google foi cancelado.','Google sign-in was cancelled.'),
    state_mismatch:L('A sessão de login expirou ou o navegador bloqueou os cookies. Tente de novo na mesma aba, sem janela anônima.','The sign-in session expired or the browser blocked cookies. Try again in the same tab, outside a private window.'),
    state_not_found:L('A sessão de login expirou ou o navegador bloqueou os cookies. Tente de novo na mesma aba, sem janela anônima.','The sign-in session expired or the browser blocked cookies. Try again in the same tab, outside a private window.'),
    please_restart_the_process:L('A sessão de login expirou. Tente de novo.','The sign-in session expired. Try again.'),
  }[code];
  return base??L('Não foi possível entrar com o Google. Tente novamente ou entre com e-mail e senha.','Could not sign in with Google. Try again or sign in with email and password.');
}
// Weekly Marizete renewal API for apps (B-W). Bearer token of the Ruth or Dota86 client resolved by introspection; the
// client comes from the token, never from the request. GET -> notice for this week; POST /ack {week} -> mark seen.
const weeklyLimits=new Map();
async function weeklyApi(req,url,lab,weekly){
 const out=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:{'content-type':'application/json','cache-control':'private, no-store',vary:'Authorization','x-content-type-options':'nosniff','referrer-policy':'no-referrer'}});
 try{
  const raw=req.headers.get('authorization');
  if(!raw?.startsWith('Bearer ')||raw.length>8192)return out({code:'unauthenticated'},401);
  const who=await lab.walletClientOf(raw.slice(7));
  if(!who)return out({code:'unauthenticated'},401);
  const t=Date.now(),lim=weeklyLimits.get(who.userId);
  if(!lim||lim.reset<=t)weeklyLimits.set(who.userId,{count:1,reset:t+60_000});else if(++lim.count>60)return out({code:'rate_limited'},429);
  if(url.search)return out({code:'not_found'},404);
  if(url.pathname==='/api/wallet/weekly-reset'){
   if(req.method!=='GET')return out({code:'method'},405);
   return out(weekly.notice(who.userId,who.client));
  }
  if(req.method!=='POST')return out({code:'method'},405);
  if(req.headers.get('content-type')?.split(';')[0]!=='application/json')return out({code:'content_type'},415);
  const raw2=await req.arrayBuffer();
  if(raw2.byteLength>1024)return out({code:'too_large'},413);
  let input;try{input=JSON.parse(Buffer.from(raw2).toString('utf8'))}catch{return out({code:'invalid'},400)}
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==1||typeof input.week!=='string')return out({code:'invalid'},400);
  const r=weekly.ack(who.userId,who.client,input.week);
  return r.ok?out({ok:true}):out({code:r.code},404);
 }catch{return out({code:'unavailable'},503)}
}
export async function handle(req,{viewOnly=false}={}){
 const url=new URL(req.url),english=url.pathname==='/en'||url.pathname.startsWith('/en/'),raw=english?url.pathname.slice(3)||'/':url.pathname,path=raw==='/'?raw:raw.replace(/\/$/,'');
 if(url.origin!==ORIGIN)return json({ok:false},400);
 if(req.method==='GET'&&['/local.css','/local.js','/marizete-oficial.png','/marizverso-symbol.png'].includes(path)){
  return new Response(readFileSync(new URL('./public'+path,import.meta.url)),{headers:{'content-type':path.endsWith('.css')?'text/css; charset=utf-8':path.endsWith('.js')?'text/javascript; charset=utf-8':'image/png','cache-control':'no-store'}})
 }
 const {kr,discord,metrics,lab,ruth,wallet,domain,site,rank,staff,session,ruthWallet,dota86Wallet,weekly}=await (init??=setup());
 // Server-to-server Ruth wallet API: bearer/projector credentials only, never cookies or forms.
 if(url.pathname.startsWith(RUTH_WALLET_PATH+'/'))return ruthWallet.handle(req,{delegated:lab.ruthWalletDelegated});
 if(url.pathname.startsWith(DOTA86_WALLET_PATH+'/'))return dota86Wallet.handle(req,{delegated:lab.dota86WalletDelegated});
 // Weekly Marizete renewal notice for apps (B-W): bearer token of the Ruth or Dota86 client, never cookies or forms.
 if(url.pathname==='/api/wallet/weekly-reset'||url.pathname==='/api/wallet/weekly-reset/ack')return weeklyApi(req,url,lab,weekly);
 // Recepção de relatórios da Atena: sem cookie nem sessão; só vale com MZ_KR_INTAKE=1.
 if(KR_API_PATHS.includes(url.pathname))return krApi(kr,req,url);
 if(path.startsWith('/api/account-auth/')&&req.method==='GET')return lab.handle(req);
 if(req.method==='POST'&&['/api/account-auth/oauth2/token','/api/account-auth/oauth2/introspect','/api/account-auth/oauth2/revoke','/api/account-auth/oauth2/consent'].includes(path))return lab.handle(req);
 const headers=new Headers(req.headers);
 const current=await (await lab.handle(new Request(ORIGIN+'/api/account-auth/get-session',{headers}))).json();
 const me=current?.user??null,summary=me?await wallet.overview(headers):null,balance=summary?.balance??0;
 const lang=english||url.searchParams.get('lang')==='en'?'en':'pt'; const L=(pt,en)=>lang==='en'?en:pt; const program=me?await site.view(headers):null; const review=me?await staff.reviewQueue(headers):null;
 const fmtDay=iso=>{const d=new Date(Date.parse(iso)-3*3600_000);return String(d.getUTCDate()).padStart(2,'0')+'/'+String(d.getUTCMonth()+1).padStart(2,'0')};
 const weeklyReset=me&&weekly.enabled?weekly.notice(me.id,'site'):null;
 const weeklyBanner=weeklyReset?.pending?'<section class="notice weekly-reset"><p><strong>'+(weeklyReset.first_time?L('Você começa com ','You start with ')+e(weeklyReset.balance)+L(' Marizetes para testar.',' Marizetes to try things out.'):L('Seu saldo foi renovado: você tem ','Your balance was renewed: you have ')+e(weeklyReset.balance)+' Marizetes.')+'</strong></p><p>'+L('Enquanto o Marizverso estiver em testes, os saldos voltam para ','While Marizverso is in testing, balances go back to ')+e(weeklyReset.amount)+L(' toda quinta-feira. O que você já comprou continua na sua conta. Próxima renovação: ',' every Thursday. What you already bought stays in your account. Next renewal: ')+fmtDay(weeklyReset.next_reset_at)+'.</p>'+form('/actions/weekly-ack',hidden('week',weeklyReset.week),L('Entendi','Got it'))+'</section>':'';
 const weeklyNote=weekly.enabled?'<p class="muted">'+L('Saldos de teste: voltam para ','Test balances: reset to ')+e(weekly.amount)+L(' toda quinta-feira.',' every Thursday.')+'</p>':'';
 const localizedBody=body=>lang!=='en'?body:body.replaceAll('<p>Sem registros.</p>','<p>No records.</p>').replace(/(href|action)="(\/[a-z][^"]*)"/g,(match,attr,target)=>{
  if(target.startsWith('/en/')||target.startsWith('/api/')||target.startsWith('/roblox-assets/')||target.startsWith('/game-art/')||/\.(?:png|webp|svg|js|css)(?:$|\?)/.test(target))return match;
  if(attr==='action')return attr+'="'+target+(target.includes('?')?'&amp;':'?')+'lang=en"';
  return attr+'="/en'+target+'"';
 });
 const render=(title,body,status=200)=>{body=localizedBody(body);return viewOnly?{title,body,me:me?{name:me.name,email:me.email}:null,lab:LAB_NOTICE,balance,path,approved:program?.state==='approved',lang,status}:html(page(title,body,me,balance,path,program?.state==='approved',lang),status)};
 const go=(target,response)=>redirect(lang==='en'&&!target.startsWith('/en/')?'/en'+target:target,response);
 // Vínculo do Discord (Dotinha86): volta do OAuth. A sessão (cookie Lax) precisa ser a mesma que abriu o fluxo.
 if(path===DISCORD_CALLBACK_PATH){
  if(!discord.enabled||req.method!=='GET')return json({ok:false},404);
  const out=me?await discord.callback({userId:me.id,sessionId:await lab.sessionRef(headers),state:url.searchParams.get('state'),code:url.searchParams.get('code'),error:url.searchParams.get('error')}):{result:'expired',lang:'pt'};
  const response=redirect((out.lang==='en'?'/en':'')+'/discord/dotinha?r='+out.result);
  response.headers.set('referrer-policy','no-referrer');
  return response;
 }
 if(req.method==='POST'){
  if(req.headers.get('origin')!==ORIGIN)return json({ok:false},400);
  let data;try{data=Object.fromEntries(await req.formData())}catch{return render('Confira os campos','<p>Formulário inválido.</p>',400)}
  const authCall=(route,body)=>lab.handle(new Request(ORIGIN+'/api/account-auth'+route,{method:'POST',headers:{origin:ORIGIN,cookie:headers.get('cookie')??'','content-type':'application/json'},body:JSON.stringify(['/sign-up/email','/request-password-reset','/send-verification-email'].includes(route)?{...body,locale:lang}:body)}));
  let out,target='/conta';
  const authTabs={'/actions/signup':'register','/actions/signin':'login','/actions/recover':'recover','/actions/resend':'resend'};
  const tab=authTabs[path];
  const authError=(code)=>redirect('/conta?tab='+tab+'&err='+code+(lang==='en'?'&lang=en':''));
  if(tab){
   if(path==='/actions/recover'&&me)data.email=me.email;
   data.email=typeof data.email==='string'?data.email.trim().toLowerCase():'';
   if(!lab.allowedEmail(data.email))return authError('fixture-email');
   if(['register','login'].includes(tab)&&(typeof data.password!=='string'||data.password.length<8||data.password.length>128))return authError('password-length');
   if(tab==='register'&&data.accept!=='yes')return authError('privacy');
  }
  if(path==='/actions/signup'){out=await authCall('/sign-up/email',{name:data.name,email:data.email,password:data.password,acceptPrivacy:data.accept==='yes'});if(out.ok)return go('/conta?registered=1',out);}
  else if(path==='/actions/recover'){out=await authCall('/request-password-reset',{email:me?.email??data.email});if(out.ok)return go('/conta?tab=recover&sent=1',out);}
  else if(path==='/actions/resend'){out=await authCall('/send-verification-email',{email:data.email});if(out.ok)return go('/conta?sent=1',out);}
  else if(path==='/actions/reset'){out=await authCall('/reset-password',{token:data.token,newPassword:data.password});if(out.ok)return go('/conta?reset=1',out);}
  else if(path==='/actions/signin'){out=await authCall('/sign-in/email',{email:data.email,password:data.password});if(out.ok){const state=await out.clone().json();return go(state.twoFactorRequired?'/conta/mfa-desafio':'/conta',out);}}
  else if(path==='/actions/google'){
   // B-003: Google sign-in (staging QA allowlist). Privacy acceptance first; only the official Google authorize URL is followed.
   if(!lab.googleEnabled)return redirect('/conta?tab=login&err=google'+(lang==='en'?'&lang=en':''));
   if(data.accept!=='yes')return redirect('/conta?tab='+(data.tab==='register'?'register':'login')+'&err=privacy'+(lang==='en'?'&lang=en':''));
   out=await authCall('/sign-in/social',{provider:'google',acceptPrivacy:true,locale:lang});
   const next=out.ok?(await out.clone().json().catch(()=>null))?.url:null;
   if(typeof next==='string'&&next.startsWith('https://accounts.google.com/'))return redirect(next,out);
   return redirect('/conta?tab=login&err=google'+(lang==='en'?'&lang=en':''));
  }
  else if(path==='/actions/google-oidc'){
   // Google a partir da tela de login de um aplicativo (Dota86, Ruth): preserva a query assinada do OIDC.
   if(!lab.protocolInfo(data.oauth_query))return render('Identidade Marizverso','<p>Solicitação indisponível. Inicie novamente no aplicativo.</p>',400);
   const back='/conta/entrar-oidc?'+data.oauth_query+'&err=';
   if(!lab.googleEnabled)return redirect(back+'google');
   if(data.accept!=='yes')return redirect(back+'privacy');
   out=await authCall('/sign-in/social',{provider:'google',acceptPrivacy:true,locale:lang,oauth_query:data.oauth_query});
   const next=out.ok?(await out.clone().json().catch(()=>null))?.url:null;
   if(typeof next==='string'&&next.startsWith('https://accounts.google.com/'))return redirect(next,out);
   return redirect(back+'google');
  }
  else if(path==='/actions/oidc-signin'){
   if(!lab.protocolInfo(data.oauth_query))return render('Identidade Marizverso','<p>Solicitação indisponível. Inicie novamente no aplicativo.</p>',400);
   out=await authCall('/sign-in/email',{email:typeof data.email==='string'?data.email.trim().toLowerCase():'',password:data.password,oauth_query:data.oauth_query});
   if(out.ok){const state=await out.clone().json();if(state.twoFactorRequired)return go('/conta/mfa-desafio',out);const target=lab.protocolReturn(state.authorizationUrl);if(target)return redirect(target,out);}
   return render('Identidade Marizverso','<p>Não foi possível concluir. Confirme sua conta central e inicie novamente no aplicativo.</p>',400);
  }
  else if(path==='/actions/oidc-consent'){
   if(!me||!lab.protocolInfo(data.oauth_query)||!['accept','decline'].includes(data.decision))return render('Identidade Marizverso','<p>Solicitação indisponível.</p>',400);
   out=await authCall('/oauth2/consent',{accept:data.decision==='accept',oauth_query:data.oauth_query});
   if(out.ok){const state=await out.json();const target=lab.protocolReturn(state.url??state.redirect_uri);if(target)return redirect(target,out);}
   return render('Identidade Marizverso','<p>Não foi possível concluir. Inicie novamente no aplicativo.</p>',400);
  }
  else if(path==='/actions/discord-link'){
   if(!discord.enabled)return json({ok:false},404);
   if(!me)return go('/discord/dotinha');
   const started=discord.start({userId:me.id,sessionId:await lab.sessionRef(headers),lang});
   return started.ok?redirect(started.url):go('/discord/dotinha?r='+started.code);
  }
  else if(path==='/actions/discord-unlink'){
   if(!discord.enabled)return json({ok:false},404);
   if(!me)return go('/discord/dotinha');
   return go('/discord/dotinha?r='+(await discord.unlink(me.id)).result);
  }
  else if(path==='/actions/mfa-enable'){
   if(!me)return go('/conta');
   out=await authCall('/two-factor/enable',{password:data.password,method:'totp'});
   if(!out.ok){const r=await out.clone().json().catch(()=>null);if(r?.code==='reauth_required')return render(L('Entre novamente','Sign in again'),'<section class="auth-card"><p class="auth-error" role="alert">'+L('Por segurança, entre novamente com o Google e ative o autenticador em até 10 minutos.','For security, sign in with Google again and turn on the authenticator within 10 minutes.')+'</p>'+form('/actions/signout','',L('Sair e entrar de novo','Sign out and sign in again'))+'</section>',401);}
   if(out.ok){const info=await out.json();const body='<section class="auth-card"><h2>'+L('Configure seu autenticador','Set up your authenticator')+'</h2><ol class="steps"><li>'+L('No aplicativo autenticador, escolha adicionar conta e cole esta chave:','In your authenticator app, choose add account and paste this key:')+'<p class="mfa-secret">'+e(mfaKey(info.totpURI))+'</p></li><li>'+L('Guarde estes códigos de recuperação em local seguro. Cada um funciona uma vez, se você perder o celular:','Store these backup codes somewhere safe. Each works once if you lose your phone:')+'<ul class="backup-codes">'+info.backupCodes.map(x=>'<li>'+e(x)+'</li>').join('')+'</ul></li><li>'+L('Digite abaixo o código de 6 dígitos que o aplicativo mostra agora.','Enter the 6-digit code the app shows now.')+'</li></ol>'+form('/actions/mfa-verify'+(lang==='en'?'?lang=en':''),input('code',L('Código de 6 dígitos','Six-digit code'),'text','inputmode="numeric" autocomplete="one-time-code" maxlength="6"'),'Confirmar')+'</section>';return html(page(L('Configurar MFA','Set up MFA'),body,me,balance,path,false,lang));}
  }
  else if(path==='/actions/mfa-verify'||path==='/actions/mfa-backup'){
   out=await authCall(path==='/actions/mfa-backup'?'/two-factor/verify-backup-code':'/two-factor/verify-totp',{code:data.code,trustDevice:false});
   if(out.ok){if(typeof data.oauth_query==='string'&&data.oauth_query&&lab.protocolInfo(data.oauth_query))return redirect('/api/account-auth/oauth2/authorize?'+data.oauth_query,out);return go('/conta',out);}
  }
  else if(path==='/actions/signout'){out=await authCall('/sign-out',{});if(out.ok)return go('/conta',out);}
  else if(path==='/actions/profile'){out=await authCall('/update-user',{name:data.name});if(out.ok)return go('/conta',out);}
  else if(path==='/actions/acquire'&&LAB_NOTICE){const v=await wallet.acquire(headers,data.product,randomUUID(),data.campaignName);if(v.ok)return go('/carteira');}
  else if(path==='/actions/ruth-identity-provision'||path==='/actions/ruth-identity-rotate'){
   if(!DEPLOYED||!me||data.confirm!=='yes')return render('Identidade Ruth','<p>Operação indisponível.</p>',403);
   const result=path==='/actions/ruth-identity-rotate'?await lab.rotateRuthIdentity(headers):await lab.provisionRuthIdentity(headers);
   if(!result.ok)return render('Identidade Ruth','<p>Operação não concluída. Consulte o estado e não repita sem revisão.</p>',400);
   // One-time response to the authorized operator, never in a page/RSC payload or server log.
   return new Response(JSON.stringify({client_id:result.clientId,client_secret:result.clientSecret,identity_resource:result.resource},null,2),{status:200,headers:{'content-type':'application/json; charset=utf-8','content-disposition':(LAB_NOTICE?'attachment; filename="ruth-qa-client.json"':'attachment; filename="ruth-client.json"'),'cache-control':'no-store, private','pragma':'no-cache','x-content-type-options':'nosniff','referrer-policy':'no-referrer'}});
  }
  else if(path==='/actions/dota86-provision'){
   if(!me||data.confirm!=='yes')return render('Dota86','<p>Operação indisponível.</p>',403);
   const result=await lab.provisionDota86(headers);
   if(!result.ok)return render('Dota86','<p>Operação não concluída. Consulte o estado e não repita sem revisão.</p>',400);
   // Entrega única ao operador autorizado; nunca em página, RSC ou log.
   return new Response(JSON.stringify({DOTA86_OIDC_ISSUER:result.issuer,DOTA86_OIDC_CLIENT_ID:result.clientId,DOTA86_OIDC_CLIENT_SECRET:result.clientSecret,DOTA86_OIDC_WALLET_RESOURCE:result.resource,DOTA86_OIDC_CALLBACK:result.redirect},null,2),{status:200,headers:{'content-type':'application/json; charset=utf-8','content-disposition':'attachment; filename="dota86-client.json"','cache-control':'no-store, private','pragma':'no-cache','x-content-type-options':'nosniff','referrer-policy':'no-referrer'}});
  }
  else if(path==='/actions/weekly-ack'){
   if(me)weekly.ack(me.id,'site',typeof data.week==='string'?data.week:'');
   return go('/conta');
  }
  else if(path==='/actions/dota86-wallet-provision'){
   if(!me||data.confirm!=='yes')return render('Dota86','<p>Operação indisponível.</p>',403);
   const result=await lab.provisionDota86Wallet(headers);
   if(!result.ok)return render('Dota86','<p>Operação não concluída. Consulte o estado e não repita sem revisão.</p>',400);
   // Entrega única ao operador autorizado; nunca em página, RSC ou log.
   return new Response(JSON.stringify({DOTA86_WALLET_PROJECTOR_SECRET:result.projectorSecret},null,2),{status:200,headers:{'content-type':'application/json; charset=utf-8','content-disposition':'attachment; filename="dota86-wallet.json"','cache-control':'no-store, private','pragma':'no-cache','x-content-type-options':'nosniff','referrer-policy':'no-referrer'}});
  }
  else if(path==='/actions/ruth-wallet-provision'){
   if(!me||data.confirm!=='yes')return render('Carteira Ruth','<p>Operação indisponível.</p>',403);
   const result=await lab.provisionRuthWallet(headers);
   if(!result.ok)return render('Carteira Ruth','<p>Operação não concluída. Consulte o estado e não repita sem revisão.</p>',400);
   // One-time response to the authorized operator, never in a page/RSC payload or server log.
   return new Response(JSON.stringify({client_id:result.clientId,client_secret:result.clientSecret,issuer:result.issuer,wallet_resource:result.resource,projector_secret:result.projectorSecret},null,2),{status:200,headers:{'content-type':'application/json; charset=utf-8','content-disposition':'attachment; filename="ruth-wallet-client.json"','cache-control':'no-store, private','pragma':'no-cache','x-content-type-options':'nosniff','referrer-policy':'no-referrer'}});
  }
  else if(path==='/actions/metrics-refresh'){
   if(!await staff.isAdmin(headers))return render(L('Métricas','Metrics'),'<p>'+L('Área reservada à administração.','Reserved for administrators.')+'</p>',403);
   const v=await metrics.refresh();
   return go('/conta/metricas?r='+(v.ok?'ok':v.code==='wait'?'wait':'falha'));
  }
  else if(path==='/actions/kr-decide'){
   if(!kr.enabled)return json({ok:false},404);
   if(!await staff.isAdmin(headers))return render(L('Relatórios recebidos','Received reports'),'<p>'+L('Área reservada à administração.','Reserved for administrators.')+'</p>',403);
   const v=kr.decide(String(data.id??''),String(data.mode??''));
   return go('/conta/kr-recebidos?r='+(v.ok?String(data.mode):'erro'));
  }
  else if(path==='/actions/admin-credit'){
   const v=await staff.grantCredits(headers,data.email,Number(data.amount),data.request,data.note||undefined);
   if(v.ok)return go('/conta/carteira-admin?ok=1');
   return render(L('Crédito de Marizetes','Marizete credit'),'<p>'+e(v.message??L('Operação indisponível.','Unavailable.'))+'</p><a href="/conta/carteira-admin">'+L('Voltar','Back')+'</a>',400);
  }
  else if(path==='/actions/team-role'){
   // B-004/S-403: admin (MFA session) grants/revokes scoped team roles by e-mail; domain enforces target MFA, no self-change, no admin role.
   const t=await staff.team(headers);
   if(!t.ok)return go('/conta/equipe-papeis?err=denied');
   const target=t.rows.find(r=>r.email===String(data.email??'').trim().toLowerCase());
   if(!target)return go('/conta/equipe-papeis?err=account');
   const v=await staff.setTeamRole(headers,target.id,data.role,data.mode);
   if(v.ok)return go('/conta/equipe-papeis?ok='+(data.mode==='revoke'?'revoked':'granted'));
   return go('/conta/equipe-papeis?err='+(/verificação em duas etapas/.test(v.message??'')?'mfa':'denied'));
  }
  else if(path==='/actions/team-admin'){
   const v=await staff.setAdmin(headers,data.email,data.confirm_email,data.mode);
   if(v.ok)return go('/conta/equipe-papeis?ok='+(data.mode==='revoke'?'admin_revoked':'admin_granted'));
   return go('/conta/equipe-papeis?err='+v.code);
  }
  else if(path==='/actions/staff-decision'){const v=await staff.decide(headers,data.application,data.decision,data.reason);if(v.ok)return go('/conta/playtest-revisao');}
  else if(path==='/actions/apply'){const v=await site.request(headers,data.accept==='yes');if(v.accepted)return go('/conta');}
  else if(path==='/actions/invite'){const v=await ruth.invite(headers,data.campaign,data.userId);if(v.ok)return go('/ruth');}
  else if(path==='/actions/accept'){const v=await ruth.accept(headers,data.invite);if(v.ok)return go('/ruth');}
  else if(path==='/actions/sheet'){const v=await ruth.createSheet(headers,data.campaign,data.name,{level:1,hp:10,notes:''});if(v.ok)return go('/ruth');}
  else if(path==='/actions/alias'){const v=await rank.preference(headers,data.alias,data.consent==='yes');if(v.ok)return go('/conta');}
  if(tab)return authError('continue');
  return render('Operação indisponível','<p>Confira os dados e tente novamente.</p><a href="'+target+'">Voltar</a>',400);
 }
 if(req.method!=='GET')return json({ok:false},405);
 const requireAccount=()=>'<p>'+L('Entre na sua conta para continuar.','Sign in to your account to continue.')+'</p><a href="/conta">'+L('Minha Conta','My Account')+'</a>';
 if(path==='/conta/ruth-identidade'){
  const s=await lab.ruthProvisionStatus(headers);
  if(!s.ok)return render(L('Identidade Ruth','Ruth identity'),'<p>'+(LAB_NOTICE?L('Área reservada à administração de homologação.','Reserved for authorized staging administration.'):L('Área reservada à administração.','Reserved for administrators.'))+'</p>',403);
  const state={not_started:L('Não provisionado','Not provisioned'),pending:L('Em andamento','Pending'),completed:L('Provisionado','Provisioned'),review_required:L('Revisão necessária','Review required')}[s.state];
  const button=s.state==='not_started'?form('/actions/ruth-identity-provision','<label><input type="checkbox" name="confirm" value="yes" required>'+(LAB_NOTICE?L('Confirmo o provisionamento único do cliente Ruth de homologação.','I confirm the one-time Ruth staging client provisioning.'):L('Confirmo o provisionamento único do cliente Ruth.','I confirm the one-time Ruth client provisioning.'))+'</label>',L('Provisionar cliente','Provision client')):s.state==='completed'?form('/actions/ruth-identity-rotate','<label><input type="checkbox" name="confirm" value="yes" required>'+L('Confirmo invalidar o segredo anterior e salvar o novo em local seguro.','I confirm invalidating the old secret and storing the replacement securely.')+'</label>',L('Rotacionar segredo','Rotate secret')):'';
  return render(L('Identidade Ruth','Ruth identity'),'<section class="auth-card"><h2>'+(LAB_NOTICE?L('Cliente de homologação','Staging client'):L('Cliente Ruth','Ruth client'))+'</h2><p>'+e(state)+'</p><p>openid · profile · email</p><p>'+L('O segredo é entregue uma única vez. Guarde-o no armazenamento seguro do ambiente de homologação; não compartilhe o arquivo.','The secret is delivered once. Store it in the staging secret store; do not share the file.')+'</p>'+button+'<a href="/conta">'+L('Voltar à conta','Back to account')+'</a></section>');
 }
 if(path==='/conta/dota86-cliente'){
  const s=await lab.dota86Status(headers);
  if(!s.ok)return render('Dota86','<p>'+L('Área reservada à administração.','Reserved for administrators.')+'</p>',403);
  const state={not_started:L('Não provisionado','Not provisioned'),pending:L('Em andamento','Pending'),completed:L('Provisionado','Provisioned'),review_required:L('Revisão necessária','Review required')}[s.state];
  const button=s.state==='not_started'?form('/actions/dota86-provision','<label><input type="checkbox" name="confirm" value="yes" required>'+L('Confirmo o provisionamento único do cliente Dota86.','I confirm the one-time Dota86 client provisioning.')+'</label>',L('Provisionar cliente','Provision client')):'';
  return render('Dota86','<section class="auth-card"><h2>'+L('Cliente Dota86','Dota86 client')+'</h2><p>'+e(state)+'</p><p>openid · profile · email · wallet:read · dota86:purchase</p><p>'+L('Retorno: ','Callback: ')+e(s.redirect)+'</p><p>'+L('O segredo é entregue uma única vez, num arquivo. Guarde-o no armazenamento seguro do servidor; não compartilhe o arquivo.','The secret is delivered once, as a file. Store it in the server secret store; do not share the file.')+'</p>'+button+'<a href="/conta">'+L('Voltar à conta','Back to account')+'</a></section>');
 }
 if(path==='/conta/dota86-carteira'){
  const s=await lab.dota86WalletStatus(headers);
  if(!s.ok)return render('Dota86','<p>'+L('Área reservada à administração.','Reserved for administrators.')+'</p>',403);
  const state={not_started:L('Não provisionada','Not provisioned'),pending:L('Em andamento','Pending'),completed:L('Provisionada','Provisioned'),review_required:L('Revisão necessária','Review required')}[s.state];
  const button=s.state==='not_started'&&s.clientReady?form('/actions/dota86-wallet-provision','<label><input type="checkbox" name="confirm" value="yes" required>'+L('Confirmo o provisionamento único da carteira do Dota86.','I confirm the one-time Dota86 wallet provisioning.')+'</label>',L('Provisionar carteira','Provision wallet')):'';
  return render('Dota86','<section class="auth-card"><h2>'+L('Carteira do Dota86','Dota86 wallet')+'</h2><p>'+e(state)+'</p>'+(s.clientReady?'':'<p>'+L('Provisione antes o cliente Dota86.','Provision the Dota86 client first.')+'</p>')+'<p>'+L('O segredo do projetor é entregue uma única vez, num arquivo. Guarde-o no armazenamento seguro do servidor; não compartilhe o arquivo. Provisionar não liga as rotas da carteira: isso é a chave MZ_DOTA86_WALLET_ENABLED.','The projector secret is delivered once, as a file. Store it in the server secret store; do not share the file. Provisioning does not turn the wallet routes on: that is the MZ_DOTA86_WALLET_ENABLED switch.')+'</p>'+button+'<a href="/conta">'+L('Voltar à conta','Back to account')+'</a></section>');
 }
 if(path==='/conta/ruth-carteira'){
  const s=await lab.ruthWalletStatus(headers);
  if(!s.ok)return render(L('Carteira Ruth','Ruth wallet'),'<p>'+(LAB_NOTICE?L('Área reservada à administração de homologação.','Reserved for authorized staging administration.'):L('Área reservada à administração.','Reserved for administrators.'))+'</p>',403);
  const state={not_started:L('Não provisionada','Not provisioned'),pending:L('Em andamento','Pending'),completed:L('Provisionada','Provisioned'),review_required:L('Revisão necessária','Review required')}[s.state];
  const button=s.state==='not_started'?form('/actions/ruth-wallet-provision','<label><input type="checkbox" name="confirm" value="yes" required>'+L('Confirmo o provisionamento único da carteira do Ruth.','I confirm the one-time Ruth wallet provisioning.')+'</label>',L('Provisionar carteira','Provision wallet')):'';
  return render(L('Carteira Ruth','Ruth wallet'),'<section class="auth-card"><h2>'+L('Cliente Ruth com carteira','Ruth wallet client')+'</h2><p>'+e(state)+'</p><p>openid · profile · email · wallet:read · ruth:purchase</p><p>'+L('Cliente, segredo e segredo do projetor são entregues uma única vez. Guarde-os no armazenamento seguro da homologação; não compartilhe o arquivo.','Client, secret and projector secret are delivered once. Store them in the staging secret store; do not share the file.')+'</p>'+button+'</section>');
 }
 if(path==='/conta/equipe-papeis'){
  const team=await staff.team(headers);
  if(!team.ok)return render(L('Papéis da equipe','Team roles'),'<p>'+L('Área reservada à administração.','Reserved for administration.')+'</p>',403);
  const roleLabels={admin:L('Administração','Administration'),staff:L('Equipe','Staff'),playtest_reviewer:L('Revisão de feedback','Feedback review'),ruth_moderator:L('Moderação do Ruth','Ruth moderation')};
  const members=new Map();for(const r of team.rows){const m=members.get(r.id)??{...r,roles:[]};if(r.role)m.roles.push(r.role);members.set(r.id,m)}
  const staffMembers=[...members.values()].filter(m=>m.roles.length);
  const okMsg={granted:L('Papel concedido.','Role granted.'),revoked:L('Papel removido.','Role removed.')}[url.searchParams.get('ok')]??{admin_granted:L('Administração concedida.','Administration granted.'),admin_revoked:L('Administração removida.','Administration removed.')}[url.searchParams.get('ok')];
  const errMsg={confirm:L('Os dois e-mails precisam ser iguais.','Both e-mails must match.'),stale:L('Por segurança, saia, entre de novo com a verificação em duas etapas e repita em até 10 minutos.','For security, sign out, sign in again with two-step verification and retry within 10 minutes.'),self:L('Você não pode alterar a própria administração.','You cannot change your own administration.'),founder:L('O administrador inicial não pode ser removido por aqui.','The initial administrator cannot be removed here.'),mfa:L('A conta precisa ativar a verificação em duas etapas antes de receber um papel.','The account must turn on two-step verification before receiving a role.'),account:L('Não há conta confirmada com esse e-mail.','No verified account with that e-mail.'),denied:L('Operação não permitida (você não pode alterar o próprio papel).','Operation not allowed (you cannot change your own role).')}[url.searchParams.get('err')];
  const mfaChip=m=>m.mfa?'<span class="chip ok">✓ '+L('2 etapas','2-step')+'</span>':'<span class="chip warn">! '+L('sem 2 etapas','no 2-step')+'</span>';
  const roleSelect='<label>'+L('Papel','Role')+'<select name="role" required>'+['staff','playtest_reviewer','ruth_moderator'].map(r=>'<option value="'+r+'">'+roleLabels[r]+'</option>').join('')+'</select></label>';
  const rows=staffMembers.length?'<ul class="team-list">'+staffMembers.map(m=>'<li><div><strong>'+e(m.name)+'</strong> <span class="muted">'+e(m.email)+'</span> '+mfaChip(m)+'</div><div class="role-chips">'+m.roles.map(r=>'<span class="chip">'+e(roleLabels[r]??r)+'</span>'+(r==='admin'?'':form('/actions/team-role',hidden('email',m.email)+hidden('role',r)+hidden('mode','revoke'),L('Remover','Remove'),'secondary'))).join('')+'</div></li>').join('')+'</ul>':'<p class="muted">'+L('Ninguém tem papel da equipe ainda.','No one has a team role yet.')+'</p>';
  const adminList=await staff.admins(headers);
  const adminFields=input('email',L('E-mail da conta','Account e-mail'),'email')+input('confirm_email',L('Repita o e-mail','Repeat the e-mail'),'email','autocomplete="off"');
  const adminRows=(adminList.rows??[]).map(a=>'<li><div><strong>'+e(a.name)+'</strong> <span class="muted">'+e(a.email)+'</span> '+(a.founder?'<span class="chip">'+L('Admin inicial','Initial admin')+'</span>':'')+(a.self?'<span class="chip">'+L('Você','You')+'</span>':'')+'</div>'+(a.self||a.founder?'':'<details><summary>'+L('Remover administração','Remove administration')+'</summary>'+form('/actions/team-admin',hidden('email',a.email)+hidden('mode','revoke')+input('confirm_email',L('Digite o e-mail para confirmar','Type the e-mail to confirm'),'email','autocomplete="off"'),L('Remover','Remove'),'secondary')+'</details>')+'</li>').join('');
  const adminSection='<section><h2>'+L('Administradores','Administrators')+'</h2><p class="auth-error">'+L('Um administrador pode creditar Marizetes, dar e remover papéis (inclusive o de outros administradores), decidir pedidos de playtest, ver métricas e cuidar da identidade e carteira do Ruth. Conceda só a quem você confia por inteiro.','An administrator can credit Marizetes, grant and remove roles (including other administrators), decide Playtest applications, see metrics and manage Ruth identity and wallet. Grant only to someone you fully trust.')+'</p><p class="muted">'+L('Exige verificação em duas etapas na conta da pessoa e que você tenha entrado há no máximo 10 minutos. Os administradores recebem aviso por e-mail.','Requires two-step verification on that account and your own sign-in within the last 10 minutes. Administrators are e-mailed.')+'</p><ul class="team-list">'+adminRows+'</ul><h3>'+L('Tornar administrador','Make administrator')+'</h3>'+form('/actions/team-admin',adminFields+hidden('mode','grant'),L('Tornar administrador','Make administrator'))+'</section>';
  return render(L('Papéis da equipe','Team roles'),(okMsg?'<p role="status" class="status">'+okMsg+'</p>':'')+(errMsg?'<p class="auth-error" role="alert">'+errMsg+'</p>':'')+'<section><h2>'+L('Conceder papel','Grant role')+'</h2><p class="muted">'+L('A pessoa precisa ter conta confirmada e verificação em duas etapas ativa. Cada mudança fica na auditoria.','The person needs a verified account with two-step verification on. Every change is audited.')+'</p>'+form('/actions/team-role',input('email',L('E-mail da conta','Account e-mail'),'email')+roleSelect+hidden('mode','grant'),L('Conceder','Grant'))+'</section>'+adminSection+'<section><h2>'+L('Equipe atual','Current team')+'</h2>'+rows+'</section><p><a href="/conta?secao=equipe">'+L('Voltar para a conta','Back to account')+'</a></p>');
 }
 if(path==='/conta/metricas'){
  const title=L('Métricas','Metrics');
  if(!await staff.isAdmin(headers))return render(title,'<p>'+L('Área reservada à administração.','Reserved for administrators.')+'</p>',403);
  const r=url.searchParams.get('r'),notice={ok:L('Dados atualizados.','Data refreshed.'),wait:L('Espere um minuto antes de atualizar de novo.','Wait a minute before refreshing again.'),falha:L('Não foi possível atualizar. O que já estava guardado continua.','Could not refresh. Stored data was kept.')}[r];
  return render(title,metricsBody({snaps:metrics.list(),L,configured:metrics.configured,metric:url.searchParams.get('m'),notice,refreshForm:form('/actions/metrics-refresh','',L('Atualizar agora','Refresh now'),'secondary'),now:metrics.now(),discord:metrics.discord()}));
 }
 // Download de um relatório (só administração): anexo, nunca exibido. Fica em /api/ porque a página do Next não serve arquivos.
 if(kr.enabled&&url.pathname.startsWith('/api/kr/download/')){
  if(!await staff.isAdmin(headers))return json({ok:false},403);
  const file=/^\/api\/kr\/download\/([0-9a-f-]{36})$/.exec(url.pathname);
  const item=file&&req.method==='GET'?kr.read(file[1]):null;
  if(!item)return json({ok:false},404);
  return new Response(item.bytes,{headers:{'content-type':'text/markdown; charset=utf-8','content-disposition':'attachment; filename="KR-'+file[1].slice(0,8)+'.md"','cache-control':'no-store, private','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'; sandbox"}});
 }
 // Fila de relatórios da Atena (só administração). O conteúdo é texto de terceiros: baixado como anexo, nunca exibido.
 if(kr.enabled&&path.startsWith('/conta/kr-recebidos')){
  const title=L('Relatórios de Conhecimento recebidos','Received knowledge reports');
  if(!await staff.isAdmin(headers))return render(title,'<p>'+L('Área reservada à administração.','Reserved for administrators.')+'</p>',403);
  if(path!=='/conta/kr-recebidos')return json({ok:false},404);
  const notes={accept:L('Aprovado para ingestão.','Approved for ingestion.'),reject:L('Rejeitado e apagado.','Rejected and deleted.'),ingested:L('Marcado como ingerido; arquivo apagado.','Marked as ingested; file deleted.'),erro:L('Operação não permitida neste estado.','Operation not allowed in this state.')};
  const view=krAdminPage({L,items:kr.list(),notice:notes[url.searchParams.get('r')],form,hidden});
  return render(view.title,view.body);
 }
 if(kr.enabled&&path==='/enviar-relatorio'){const view=krSubmitPage({L});return render(view.title,view.body);}
 if(path==='/conta/carteira-admin'){
  const team=await staff.team(headers);
  if(!team.ok)return render(L('Crédito de Marizetes','Marizete credit'),'<p>'+L('Área reservada à administração.','Reserved for administration.')+'</p>',403);
  return render(L('Crédito de Marizetes','Marizete credit'),'<section class="auth-card">'+(url.searchParams.get('ok')?'<p>'+L('Crédito registrado.','Credit recorded.')+'</p>':'')+form('/actions/admin-credit',hidden('request',randomUUID())+input('email',L('E-mail da conta','Account e-mail'),'email')+input('amount',L('Marizetes (1 a 1000)','Marizetes (1 to 1000)'),'number','min="1" max="1000"')+'<label>'+L('Motivo (opcional)','Reason (optional)')+'<input name="note" maxlength="200"></label>',L('Creditar','Credit'))+'<p>'+L('Cada crédito fica registrado no histórico da conta e na auditoria.','Each credit is recorded in the account history and audit log.')+'</p></section>');
 }
 if(path==='/conta/mfa-desafio'){const oq=url.searchParams.get('oauth_query'),carry=oq&&lab.protocolInfo(oq)?hidden('oauth_query',oq):'';return render(L('Verificação em duas etapas','Two-step verification'),'<section class="auth-card">'+form('/actions/mfa-verify',carry+input('code',L('Código do autenticador','Authenticator code'),'text','inputmode="numeric" autocomplete="one-time-code" maxlength="6"'),L('Confirmar','Verify'))+'<h3>'+L('Código de recuperação','Backup code')+'</h3>'+form('/actions/mfa-backup',carry+input('code',L('Código de recuperação','Backup code')),L('Confirmar','Verify'))+'</section>')}
 if(path==='/conta/seguranca-mfa')return render(L('Verificação em duas etapas','Two-step verification'),me?me.twoFactorEnabled?'<section class="auth-card"><p><span class="chip ok">✓ '+L('Ativa','On')+'</span> '+L('MFA habilitado. Ao entrar, pedimos um código do seu aplicativo autenticador.','MFA enabled. When you sign in, we ask for a code from your authenticator app.')+'</p><a href="/conta?secao=seguranca">'+L('Voltar para Segurança','Back to Security')+'</a></section>':'<section class="auth-card"><p>'+L('Além da senha, cada entrada vai pedir um código de 6 dígitos gerado por um aplicativo autenticador (Google Authenticator, Microsoft Authenticator, 2FAS ou similar).','Besides your password, each sign-in will ask for a 6-digit code from an authenticator app (Google Authenticator, Microsoft Authenticator, 2FAS or similar).')+'</p><ol class="steps"><li>'+(me.hasPassword===false?L('Você entrou com o Google: não pedimos senha, mas a ativação só vale se você entrou há até 10 minutos.','You signed in with Google: we do not ask for a password, but turning this on only works if you signed in within the last 10 minutes.'):L('Confirme sua senha atual.','Confirm your current password.'))+'</li><li>'+L('Adicione a conta no aplicativo autenticador com a chave que vamos mostrar.','Add the account to your authenticator app using the key we will show.')+'</li><li>'+L('Digite o código de 6 dígitos e guarde os códigos de recuperação.','Enter the 6-digit code and store your backup codes.')+'</li></ol>'+form('/actions/mfa-enable',me.hasPassword===false?'':input('password',L('Senha atual','Current password'),'password','autocomplete="current-password"'),L('Continuar','Continue'))+'</section>':requireAccount());
 if(path==='/conta/entrar-oidc'||path==='/conta/autorizar-oidc'){
  if(url.searchParams.get('err')==='google')console.warn('[login-google]',JSON.stringify({code:googleCode(url.searchParams.get('error')),ua:(headers.get('user-agent')??'').slice(0,160),oidc:true}));
  const qs=new URLSearchParams(url.search),errKey=qs.get('err'),errCode=errKey==='google'?qs.get('error'):null;qs.delete('err');if(errKey==='google')qs.delete('error');const raw=qs.toString(),client=lab.protocolInfo(raw);
  const oidcErr=errKey==='google'?googleMessage(googleCode(errCode),(pt)=>pt,LAB_NOTICE):errKey==='privacy'?'Marque o aceite do aviso de privacidade para continuar.':'';
  if(!client)return render('Identidade Marizverso','<section><p>Nenhum cliente autorizado correspondente. Inicie pelo aplicativo.</p><a href="/conta">Minha Conta</a></section>');
  if(path==='/conta/entrar-oidc')return render('Entrar com Marizverso','<section class="auth-card"><h2>'+e(client.name)+'</h2><p>Entre com a sua conta Marizverso.</p>'+(oidcErr?'<p class="auth-error" role="alert">'+oidcErr+'</p>':'')+(lab.googleEnabled?'<div class="social">'+form('/actions/google-oidc',hidden('oauth_query',raw)+'<label class="check"><input type="checkbox" name="accept" value="yes" required>Li e aceito a <a href="/privacidade" target="_blank">política de privacidade</a>.</label>','Continuar com Google','google')+'</div><p class="divider"><span>ou com e-mail</span></p>':'')+form('/actions/oidc-signin',hidden('oauth_query',raw)+input('email','E-mail','email')+input('password','Senha','password','minlength="8" maxlength="128"'),'Entrar')+'</section>');
  if(!me)return render('Identidade Marizverso','<p>Entre primeiro na sua conta central e inicie novamente pelo aplicativo.</p>');
  const fields=hidden('oauth_query',raw);
  return render('Autorizar aplicativo','<section class="auth-card"><h2>'+e(client.name)+'</h2><p>O aplicativo solicita identificação com a conta Marizverso. A autorização será validada pelo provedor oficial.</p>'+form('/actions/oidc-consent',fields+hidden('decision','accept'),'Continuar')+form('/actions/oidc-consent',fields+hidden('decision','decline'),'Cancelar')+'</section>');
 }
 if(path==='/'&&!LAB_NOTICE)return render('Marizverso','<section><h2>'+L('Bem-vindo ao Marizverso','Welcome to Marizverso')+'</h2><p>'+L('Jogos, histórias e ferramentas de RPG com uma única conta.','Games, stories and RPG tools with a single account.')+'</p><ul class="link-list"><li><a href="/jogos">'+L('Jogos','Games')+'</a></li><li><a href="/acervo">'+L('Acervo','Collection')+'</a></li><li><a href="/apps">'+L('Apps, como o Ruth','Apps such as Ruth')+'</a></li></ul><a href="/conta">'+(me?L('Minha conta','My account'):L('Entrar ou criar conta','Sign in or create an account'))+'</a></section>');
 if(path==='/')return render('Marizverso','<section><h2>'+L('Ambiente de homologação local','Local testing environment')+'</h2><p>'+L('Conta central, carteira, jogos, programa Playtest e Ruth. Nenhuma operação real é enviada para fora.','Central account, wallet, games, Playtest and Ruth. No real operation is sent externally.')+'</p><a href="/conta">'+L('Começar pela conta','Start with an account')+'</a></section>');
 if(path==='/conta'){
  if(url.searchParams.get('err')==='google')console.warn('[login-google]',JSON.stringify({code:googleCode(url.searchParams.get('error')),ua:(headers.get('user-agent')??'').slice(0,160)}));
  if(!me){
   const tab=['login','register','recover','resend'].includes(url.searchParams.get('tab'))?url.searchParams.get('tab'):'login';
   const en=lang==='en',L=(pt,eng)=>en?eng:pt,ts=en?'&lang=en':'';
   const password=label=>'<label>'+label+'<span class="password-field"><input name="password" type="password" minlength="8" maxlength="128" required><button class="toggle" type="button" data-password-toggle aria-pressed="false">'+L('Mostrar','Show')+'</button></span></label>';
   const email=input('email','E-mail','email','autocomplete="email" placeholder="'+(LAB_NOTICE?'teste@example.invalid':L('voce@email.com','you@email.com'))+'"');
   const tabs='<nav class="account-tabs" aria-label="Conta"><a '+(tab==='login'?'aria-current="page"':'')+' href="/conta?tab=login'+ts+'">'+L('Entrar','Sign in')+'</a><a '+(tab==='register'?'aria-current="page"':'')+' href="/conta?tab=register'+ts+'">'+L('Cadastrar','Register')+'</a></nav>';
   const notice=url.searchParams.has('registered')?(LAB_NOTICE?L('Confira a caixa local para confirmar o e-mail.','Check the local mailbox to verify your email.'):L('Enviamos um e-mail para confirmar seu cadastro. Confira também o spam.','We sent an email to confirm your registration. Also check your spam folder.')):url.searchParams.has('sent')?(LAB_NOTICE?L('Se a conta estiver apta, as instruções estarão na caixa local.','If eligible, instructions will be in the local mailbox.'):L('Se houver uma conta com esse e-mail, enviamos as instruções. Confira também o spam.','If there is an account with that email, we sent instructions. Also check your spam folder.')):url.searchParams.has('reset')?L('Senha atualizada. Entre novamente.','Password updated. Sign in again.'):'';
   const errorMessages={
    'fixture-email':LAB_NOTICE?L('Use um e-mail de teste terminado em @example.invalid, como teste@example.invalid. Não use sua conta real.','Use a test address ending in @example.invalid, such as test@example.invalid. Do not use a real account.'):L('Confira o e-mail digitado.','Check the email address you typed.'),
    'password-length':L('A senha precisa ter de 8 a 128 caracteres.','Password must be 8 to 128 characters.'),
    'privacy':L('Marque o aceite do aviso de privacidade para continuar.','Accept the privacy notice to continue.'),
    'google':googleMessage(googleCode(url.searchParams.get('error')),L,LAB_NOTICE),
    'continue':L('Não foi possível continuar. Confira o e-mail e a senha ou confirme seu cadastro pelo link enviado ao seu e-mail. Você pode reenviar a confirmação ou recuperar a senha.','Could not continue. Check your email and password or confirm your registration through the link sent to your email. You can resend verification or reset your password.')
   };
   const key=url.searchParams.get('err');const error=Object.hasOwn(errorMessages,key)?errorMessages[key]:null;
   const help='<p class="muted">'+L('Este teste não usa seu e-mail real. Cadastre uma conta como teste@example.invalid, com uma senha fictícia de pelo menos 8 caracteres. Depois, abra a caixa local, confirme e entre.','This test does not use your real email. Register a test@example.invalid account with a fictional password of at least 8 characters. Then open the local mailbox, verify and sign in.')+'</p>';
   let content='';
   const google=lab.googleEnabled&&(tab==='login'||tab==='register')?form('/actions/google','<input type="hidden" name="tab" value="'+(tab==='register'?'register':'login')+'"><label class="check"><input type="checkbox" name="accept" value="yes" required>'+L('Li e aceito a ','I accept the ')+'<a href="/privacidade" target="_blank">'+L('política de privacidade','privacy policy')+'</a>.'+'</label>',L('Continuar com Google','Continue with Google'),'google'):'';
   if(tab==='register')content=form('/actions/signup',input('name',L('Nome','Name'))+email+password(L('Senha (mínimo 8 caracteres)','Password (at least 8 characters)'))+'<label class="check"><input type="checkbox" name="accept" value="yes" required>'+L('Li e aceito a ','I accept the ')+'<a href="/privacidade" target="_blank">'+L('política de privacidade','privacy policy')+'</a>.'+'</label>',L('Criar conta','Create account'));
   else if(tab==='recover'||tab==='resend')content=form(tab==='recover'?'/actions/recover':'/actions/resend',email,L('Enviar instruções','Send instructions'));
   else content=form('/actions/signin',email+password(L('Senha','Password')),L('Entrar','Sign in'))+'<p><a href="/conta?tab=recover'+ts+'">'+L('Esqueci minha senha','Forgot password')+'</a> · <a href="/conta?tab=resend'+ts+'">'+L('Reenviar confirmação','Resend verification')+'</a></p>';
   return render(L('Minha Conta','My Account'),'<section class="auth-card">'+tabs+(notice?'<p role="status" class="status">'+notice+'</p>':'')+(error?'<p class="auth-error" role="alert">'+error+'</p>':'')+(google?'<div class="social">'+google+'</div><p class="divider"><span>'+L('ou com e-mail','or with email')+'</span></p>':'')+(LAB_NOTICE?help:'')+content+(LAB_NOTICE?'<p class="lab-link"><a href="/caixa-local">'+L('Caixa de e-mail fictícia','Local test mailbox')+'</a></p>':'')+'</section>');
  }
  const en=lang==='en',L=(pt,eng)=>en?eng:pt,loc=p=>(en?'/en':'')+p;
  const statusLabels={not_applied:L('Não solicitado','Not requested'),pending:L('Em análise','Pending review'),approved:L('Aprovado','Approved'),rejected:L('Recusado','Declined'),revoked:L('Revogado','Revoked')};
  const ptLabel=statusLabels[program?.state]??program?.state??statusLabels.not_applied;
  const mfaOn=!!me.twoFactorEnabled;
  const ruthAdmin=await lab.ruthProvisionStatus(headers);
  const teamAdmin=(await staff.team(headers)).ok;
  const isTeam=!!(ruthAdmin.ok||review?.ok||teamAdmin);
  let alias=null;try{alias=lab.db.prepare('SELECT alias FROM public_rank_aliases WHERE user_id=? AND revoked_at IS NULL').get(me.id)?.alias??null}catch{}
  const tabs=[['geral',L('Visão geral','Overview')],['perfil',L('Perfil','Profile')],['seguranca',L('Segurança','Security')],['carteira',L('Carteira','Wallet')],['playtest','Playtest'],['privacidade',L('Privacidade','Privacy')],...(isTeam?[['equipe',L('Equipe','Team')]]:[])];
  const asked=url.searchParams.get('secao');const tab=tabs.some(([k])=>k===asked)?asked:'geral';
  const marizetes=n=>'<span class="balance-inline"><img class="coin" src="/marizete-oficial.png" alt=""> '+e(n)+' Marizetes</span>';
  const chip=(cls,text)=>'<li class="chip '+cls+'">'+text+'</li>';
  const hero='<div class="account-hero"><span class="avatar avatar-lg" aria-hidden="true">'+e(initial(me.name))+'</span><div><p class="hello">'+L('Olá, ','Hello, ')+e(me.name)+'</p><p class="muted">'+e(me.email)+'</p><ul class="chips">'+chip('ok','✓ '+L('E-mail confirmado','Email verified'))+chip(mfaOn?'ok':'warn',(mfaOn?'✓ ':'! ')+L('Verificação em duas etapas: ','Two-step verification: ')+(mfaOn?L('ativa','on'):L('desativada','off')))+chip('',L('Playtest: ','Playtest: ')+e(ptLabel))+'</ul></div></div>';
  const nav='<nav class="account-sections" aria-label="'+L('Seções da conta','Account sections')+'">'+tabs.map(([k,label])=>'<a href="/conta'+(k==='geral'?'':'?secao='+k)+'"'+(k===tab?' aria-current="page"':'')+'>'+label+'</a>').join('')+'</nav>';
  const staffNotice=me.id&&staff.staffMfaPending(me.id)?'<section class="staff-mfa" role="alert"><h2>'+L('Equipe: MFA obrigatório','Team: MFA required')+'</h2><p>'+L('Sua conta tem um papel da equipe. Ative a verificação em duas etapas para usar as áreas restritas.','Your account has a team role. Enable two-step verification to use restricted areas.')+'</p><a class="button primary" href="/conta/seguranca-mfa">'+L('Ativar agora','Enable now')+'</a></section>':'';
  const rightsList=summary?.rights??[];
  const contentEmpty='<p class="muted">'+L('Você ainda não tem conteúdos. Explore o ','You have no content yet. Explore the ')+'<a href="/acervo">'+L('Acervo','Collection')+'</a>'+L(' e os ',' and ')+'<a href="/jogos">'+L('Jogos','Games')+'</a>.</p>';
  const contents=rightsList.length?list(rightsList,x=>e(x.name)):contentEmpty;
  const sent=url.searchParams.has('sent')?'<p role="status" class="status">'+L('Enviamos o link para o seu e-mail.','We sent the link to your email.')+(LAB_NOTICE?' '+L('Neste teste, ele fica na caixa local.','In this test it is in the local mailbox.'):'')+'</p>':'';
  const sections={
   geral:(mfaOn?'':'<section class="callout warn"><h2>'+L('Proteja sua conta','Protect your account')+'</h2><p>'+L('Ative a verificação em duas etapas: além da senha, será pedido um código do seu aplicativo autenticador.','Turn on two-step verification: besides your password, you will be asked for a code from your authenticator app.')+'</p><a class="button primary" href="/conta/seguranca-mfa">'+L('Ativar verificação','Turn on verification')+'</a></section>')
    +'<div class="account-dashboard"><section><h2>'+L('Carteira','Wallet')+'</h2><p class="balance-large">'+marizetes(balance)+'</p><a href="/conta?secao=carteira">'+L('Ver carteira','Open wallet')+'</a></section>'
    +'<section><h2>'+L('Meus conteúdos','My content')+'</h2>'+contents+'</section>'
    +'<section><h2>Playtest</h2><p>'+L('Situação','Status')+': <strong>'+e(ptLabel)+'</strong></p><a href="/conta?secao=playtest">'+(program?.canRequest?L('Solicitar participação','Apply'):L('Ver detalhes','View details'))+'</a></section></div>',
   perfil:'<section><h2>'+L('Perfil','Profile')+'</h2><dl class="facts"><dt>'+L('Nome exibido','Display name')+'</dt><dd>'+e(me.name)+'</dd><dt>E-mail</dt><dd>'+e(me.email)+' <span class="chip ok">✓ '+L('confirmado','verified')+'</span></dd></dl>'
    +'<h3>'+L('Alterar nome exibido','Change display name')+'</h3>'+form('/actions/profile',input('name',L('Nome','Name'),'text','value="'+e(me.name)+'" maxlength="80"'),L('Salvar nome','Save name'))+'</section>',
   seguranca:'<section><h2>'+L('Verificação em duas etapas','Two-step verification')+'</h2><p>'+(mfaOn?'<span class="chip ok">✓ '+L('Ativa','On')+'</span> '+L('Ao entrar, pedimos um código do seu aplicativo autenticador.','When you sign in, we ask for a code from your authenticator app.'):'<span class="chip warn">! '+L('Desativada','Off')+'</span> '+L('Recomendado: proteja a conta com um código do aplicativo autenticador.','Recommended: protect your account with a code from an authenticator app.'))+'</p>'+(mfaOn?'':'<a class="button primary" href="/conta/seguranca-mfa">'+L('Ativar verificação','Turn on verification')+'</a>')+'</section>'+(me.hasPassword===false?'<section><h2>'+L('Senha','Password')+'</h2><p>'+L('Sua conta entra só com o Google. Se quiser também entrar com e-mail e senha, enviamos um link para o seu e-mail para você criar uma senha.','Your account signs in with Google only. If you also want to sign in with email and password, we will email you a link to create a password.')+'</p>'+form('/actions/recover','',L('Criar senha por e-mail','Create a password by email'))+'</section>':'')
    +'<section><h2>'+L('Senha','Password')+'</h2><p>'+L('Para alterar a senha, enviamos um link para ','To change your password, we send a link to ')+e(me.email)+'.</p>'+sent+form('/actions/recover','',L('Enviar link para alterar a senha','Send password change link'))+(LAB_NOTICE?'<p><a href="/caixa-local">'+L('Abrir caixa local de teste','Open local test mailbox')+'</a></p>':'')+'</section>'
    +'<section><h2>'+L('Sessão','Session')+'</h2><p>'+L('Conectado como ','Signed in as ')+'<strong>'+e(me.name)+'</strong>.</p>'+form('/actions/signout','',L('Sair','Sign out'),'secondary')+'</section>',
   carteira:'<section><h2>'+L('Carteira','Wallet')+'</h2><p class="balance-large">'+marizetes(balance)+'</p><p>'+L('Marizetes são a moeda do Marizverso, usada em conteúdos e apps como o Ruth e o Dotinha+. Não há transferência nem saque.','Marizetes are the Marizverso currency, used for content and apps such as Ruth and Dotinha+. No transfers or withdrawals.')+'</p><a class="button primary" href="/carteira">'+L('Ver histórico e catálogo','View history and catalog')+'</a></section>',
   playtest:'<section><h2>Playtest</h2><p>'+L('O programa Playtest dá acesso antecipado aos jogos do Marizverso em troca de relatos sobre o que você jogou.','The Playtest program gives early access to Marizverso games in exchange for reports on what you played.')+'</p><p>'+L('Situação','Status')+': <strong>'+e(ptLabel)+'</strong></p>'+(program?.canRequest?form('/actions/apply','<label class="check"><input type="checkbox" name="accept" value="yes" required> '+L('Aceito as regras do programa.','I accept the program rules.')+'</label>',L('Solicitar participação','Apply')):'')+(program?.state==='approved'?'<a class="button primary" href="/playtest">'+L('Acessar área Playtest','Open Playtest area')+'</a>':'')+'</section>',
   privacidade:'<section><h2>'+L('Placar público','Public leaderboard')+'</h2><p>'+(alias?L('Você aparece no placar público como ','You appear on the public leaderboard as ')+'<strong>'+e(alias)+'</strong>.':L('Você não aparece no placar público.','You do not appear on the public leaderboard.'))+'</p><p class="muted">'+L('Só o pseudônimo e a pontuação são públicos; seu nome e e-mail nunca aparecem.','Only the alias and score are public; your name and email never appear.')+'</p>'+form('/actions/alias',input('alias',L('Pseudônimo','Alias'),'text',alias?'value="'+e(alias)+'"':'')+'<label class="check"><input type="checkbox" name="consent" value="yes"'+(alias?' checked':'')+'> '+L('Aceito aparecer no placar público','I agree to appear publicly')+'</label>',L('Salvar preferência','Save preference'))+'</section>',
   equipe:'<section class="team-area"><h2>'+L('Área da equipe','Team area')+'</h2><ul class="link-list">'+(teamAdmin?'<li><a href="/conta/equipe-papeis">'+L('Papéis da equipe','Team roles')+'</a></li>'+(kr.enabled?'<li><a href="/conta/kr-recebidos">'+L('Relatórios de conhecimento recebidos','Received knowledge reports')+'</a></li>':'')+'<li><a href="/conta/metricas">'+L('Métricas dos jogos','Game metrics')+'</a></li>':'')+(review?.ok?'<li><a href="/conta/playtest-revisao">'+L('Revisar solicitações de Playtest (administração)','Review Playtest applications (admin)')+'</a></li>':'')+(ruthAdmin.ok?'<li><a href="/conta/ruth-identidade">'+(LAB_NOTICE?L('Identidade Ruth (homologação)','Ruth identity (staging)'):L('Identidade Ruth','Ruth identity'))+'</a></li><li><a href="/conta/ruth-carteira">'+L('Carteira do Ruth','Ruth wallet')+'</a></li><li><a href="/conta/carteira-admin">'+L('Creditar Marizetes','Credit Marizetes')+'</a></li>':'')+'</ul></section>'
  };
  return render(L('Minha Conta','My Account'),weeklyBanner+staffNotice+hero+nav+'<div class="account-panel">'+sections[tab]+'</div>');
 }
 if(path==='/caixa-local'&&!LAB_NOTICE)return render(L('Página não encontrada','Page not found'),'<p>'+L('A página que você procurou não existe.','The page you are looking for does not exist.')+'</p>',404);
 if(path==='/caixa-local'&&DEPLOYED)return render(L('Caixa de teste','Test mailbox'),'<p>'+L('Entrega de teste reservada ao operador autorizado; não há caixa pública em homologação.','Test delivery is reserved for the authorized operator; no public staging mailbox.')+'</p>',403);
 if(path==='/caixa-local')return render(L('Caixa de teste local','Local test mailbox'),'<p>'+L('Somente mensagens fictícias desta execução. Nunca use e-mail real.','Only fictional messages in this session. Never use real email.')+'</p>'+list(lab.inbox.filter(x=>['verification','reset'].includes(x.kind)),x=>e(x.recipient)+' · <a href="'+e(x.url)+'">'+(x.kind==='reset'?L('Redefinir senha','Reset password'):L('Confirmar conta de teste','Verify test account'))+'</a>'));
 if(path==='/redefinir'){const token=url.searchParams.get('token');return render(L('Redefinir senha','Reset password'),token?'<section class="auth-card">'+form('/actions/reset',hidden('token',token)+input('password',L('Nova senha','New password'),'password','minlength="8" maxlength="128"'),L('Redefinir','Reset'))+'</section>':'<p>'+L('Solicite novo link pela Minha Conta.','Request a new link from My Account.')+'</p>');}
 const publicPage=content(path,lang,url.searchParams);if(publicPage)return render(publicPage.title,publicPage.body);
 if(path==='/acervo')return render(lang==='en'?'Collection':'Acervo','<section><h2>Histórias, HQs e modelagens</h2><p>Conteúdo completo no próximo lote.</p></section>');
 if(path==='/roblox')return render('Roblox','<section><h2>Nottblox</h2><p>Portfólio completo no próximo lote.</p></section>');
 if(path==='/privacidade'){const p=privacyPage(lang);return render(p.title,p.body);}
 if(path==='/discord/dotinha'&&discord.enabled){
  const view=discordPage({L,account:me?await discord.status(me.id):null,result:url.searchParams.get('r'),inviteUrl:discord.inviteUrl});
  return render(view.title,view.body);
 }
 if(path==='/privacidade-ruth-backup'){const p=backupPrivacyPage();return render(p.title,p.body);}
 if(path==='/apoiar')return render(L('Apoiar','Support'),'<section><h2>'+L('Em breve','Coming soon')+'</h2><p>'+L('Em breve você poderá apoiar o Marizverso e receber Marizetes.','Soon you will be able to support Marizverso and receive Marizetes.')+'</p></section>');
 if(path==='/carteira'){
  if(!me)return render(L('Carteira','Wallet'),requireAccount());
  const catalog=await wallet.catalog(headers);
  return render(L('Carteira','Wallet'),weeklyBanner+'<section><h2><img class="coin" src="/marizete-oficial.png" alt=""> '+e(balance)+' Marizetes</h2><p>'+L('Sem transferência ou saque.','No transfers or withdrawals.')+'</p>'+weeklyNote+'<h3>'+L('Histórico','History')+'</h3>'+list(summary.history,x=>e(x.delta)+' · '+e(ledgerLabel(x,L)))+'<h3>'+L('Pedidos','Orders')+'</h3>'+list(summary.payments,x=>'R$ '+e(x.amount_minor/100)+' · '+e(x.status))+'</section>'+(!LAB_NOTICE?'':'<section><h2>'+L('Catálogo demonstrativo','Demonstration catalog')+'</h2>'+list(catalog.rows,x=>e(x.name)+' · '+e(x.price_units)+' MZ '+(x.owned?'— '+L('adquirido','owned'):form('/actions/acquire',hidden('product',x.id)+(x.kind==='campaign'?input('campaignName',L('Nome da campanha','Campaign name')):''),L('Adquirir','Acquire'))))+'</section>'));
 }
 if(path==='/conta/playtest-revisao'){
  const en=lang==='en',L=(pt,eng)=>en?eng:pt;
  if(!review?.ok)return render('Playtest','<p>'+L('Área reservada a contas administradoras.','Area reserved for administrator accounts.')+'</p>',403);
  const decision=(row,next,reason,label)=>form('/actions/staff-decision',hidden('application',row.id)+hidden('decision',next)+hidden('reason',reason),label);
  return render(L('Revisão Playtest','Playtest review'),'<section><p>'+L('Fila de solicitações. Cada decisão é registrada.','Application queue. Each decision is recorded.')+'</p>'+list(review.rows,row=>'<strong>'+e(row.name)+'</strong> <span class="muted">'+e(row.email)+'</span> · '+e(new Date(row.requested_at).toISOString().slice(0,10))+' · '+e(row.status)+(row.status==='pending'?decision(row,'approved','requirements_met',L('Aprovar','Approve'))+decision(row,'rejected','requirements_not_met',L('Recusar','Decline')):row.status==='approved'?decision(row,'revoked','participation_ended',L('Revogar','Revoke')):''))+'</section>');
 }
 if(path==='/playtest'){
  const en=lang==='en',L=(pt,eng)=>en?eng:pt;
  if(program?.state!=='approved')return render('Playtest','<p>'+L('Área exclusiva para contas aprovadas. Acompanhe sua solicitação em Minha Conta.','Only approved accounts can use this area. Follow your application in My Account.')+'</p><a href="'+(en?'/en':'')+'/conta">'+L('Minha Conta','My Account')+'</a>');
  return render('Playtest','<section class="launcher-card"><h2>Marizverso Launcher</h2><p>'+L('Acesso aprovado. Instale o Launcher para Windows e entre com sua conta central.','Access approved. Install the Windows Launcher and sign in with your central account.')+'</p><ol><li>'+L('Baixe a versão autorizada quando estiver disponível.','Download the authorized version when available.')+'</li><li>'+L('Instale no PC e entre com sua conta.','Install on your PC and sign in.')+'</li></ol><p>'+L('O instalador ainda não está disponível.','The installer is not available yet.')+'</p><button disabled>'+L('Download indisponível','Download unavailable')+'</button></section>');
 }
 if(path==='/jogos')return render('Jogos','<section><h2>Abyss Megadungeon</h2><p>PC • catálogo público. Links de download e compra externos desligados neste candidato.</p><h2>Nottcard</h2><p>PC • catálogo público.</p></section>');
 if(!LAB_NOTICE&&path==='/ranking')return render(L('Página não encontrada','Page not found'),'<p>'+L('A página que você procurou não existe.','The page you are looking for does not exist.')+'</p>',404);
 if(path==='/ranking')return render('Rank geral','<section><p>Sem resultados reais neste banco local. Estatísticas e compatibilidade de builds dependem de homologação.</p></section>');
 if(!LAB_NOTICE&&path==='/ruth')return redirect(RUTH_ORIGIN+'/');
 if(path==='/ruth'){
  if(!me)return render(L('Ruth — demonstração local','Ruth — local demonstration'),'<section><h2>Ruth</h2><p>'+L('Simulação local separada; não é o aplicativo oficial.','Separate local simulation; not the official app.')+'</p><p>'+L('Organize campanhas, jogadores e fichas de RPG em um só lugar.','Organize campaigns, players and RPG character sheets in one place.')+'</p>'+requireAccount()+'</section>');
  const campaigns=await ruth.campaigns(headers),invitations=await ruth.invitations(headers);
  return render(L('Ruth — demonstração local','Ruth — local demonstration'),'<section><p>'+L('Simulação local separada; compras e preços de teste não representam a Ruth oficial.','Separate local simulation; test purchases and prices do not represent the official Ruth app.')+'</p><h2>Campanhas</h2><a href="/carteira">Adquirir campanha de exemplo</a>'+list(campaigns.rows,x=>e(x.name)+' · '+e(x.role)+form('/actions/sheet',hidden('campaign',x.id)+input('name','Nome da ficha'),'Criar ficha')+(x.role==='owner'?form('/actions/invite',hidden('campaign',x.id)+input('userId','Identificador da conta fictícia'),'Convidar') : ''))+'<h3>Convites</h3>'+list(invitations.rows,x=>e(x.id)+form('/actions/accept',hidden('invite',x.id),'Aceitar'))+'</section>');
 }
 return render(L('Página não encontrada','Page not found'),'<p>'+(LAB_NOTICE?'Fora do escopo do candidato.':L('A página que você procurou não existe.','The page you are looking for does not exist.'))+'</p>',404);
}
