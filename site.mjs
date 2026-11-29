import {content} from './public-content.mjs';
import {page} from './layout.mjs';
import {createAccountLab,ORIGIN} from './domain/account-lab.mjs';
import {STAGING} from './runtime-config.mjs';
import {createWalletLab} from './domain/wallet-lab.mjs';
import {createRuthLab} from './domain/ruth-lab.mjs';
import {createPlaytestLab} from './domain/playtest-lab.mjs';
import {createSitePlaytestView} from './domain/site-playtest-view.mjs';
import {createRankLab} from './domain/rank-lab.mjs';
import {createAdminLab} from './domain/admin-lab.mjs';
import {createSessionLab} from './domain/session-lab.mjs';
import {createRuthWalletLab,RUTH_WALLET_PATH} from './domain/ruth-wallet-lab.mjs';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
const e=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json','cache-control':'no-store'}});
let init;
async function setup(){
 const lab=await createAccountLab({qa:process.env.MZ_LOCAL_WEB_QA==='framework'?'framework':process.env.MZ_LOCAL_WEB_QA==='1'?'web':false}),ruth=createRuthLab(lab),{account:wallet}=createWalletLab(lab),domain=createPlaytestLab(lab),staff=createAdminLab(lab),session=createSessionLab(lab,domain),ruthWallet=createRuthWalletLab(lab),rank=createRankLab(lab),site=createSitePlaytestView(domain);
 return {lab,ruth,wallet,domain,site,rank,staff,session,ruthWallet};
}
const form=(action,fields,button)=>'<form method="post" action="'+action+'">'+fields+'<button>'+button+'</button></form>';
const input=(name,label,type='text',extra='')=>'<label>'+label+'<input name="'+name+'" type="'+type+'" '+extra+' required></label>';
const hidden=(n,v)=>'<input type="hidden" name="'+n+'" value="'+e(v)+'">';
const list=(items,render)=>items.length?'<ul>'+items.map(x=>'<li>'+render(x)+'</li>').join('')+'</ul>':'<p>Sem registros.</p>';
const html=(s,status=200,headers={})=>new Response(s,{status,headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-store','content-security-policy':"default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",...headers}});
function redirect(path,authResponse){const h=new Headers({location:path,'cache-control':'no-store'});for(const cookie of authResponse?.headers.getSetCookie()??[])h.append('set-cookie',cookie);return new Response(null,{status:303,headers:h})}
export async function handle(req,{viewOnly=false}={}){
 const url=new URL(req.url),english=url.pathname==='/en'||url.pathname.startsWith('/en/'),raw=english?url.pathname.slice(3)||'/':url.pathname,path=raw==='/'?raw:raw.replace(/\/$/,'');
 if(url.origin!==ORIGIN)return json({ok:false},400);
 if(req.method==='GET'&&['/local.css','/local.js','/marizete-oficial.png','/marizverso-symbol.png'].includes(path)){
  return new Response(readFileSync(new URL('./public'+path,import.meta.url)),{headers:{'content-type':path.endsWith('.css')?'text/css; charset=utf-8':path.endsWith('.js')?'text/javascript; charset=utf-8':'image/png','cache-control':'no-store'}})
 }
 const {lab,ruth,wallet,domain,site,rank,staff,session,ruthWallet}=await (init??=setup());
 // Server-to-server Ruth wallet API: bearer/projector credentials only, never cookies or forms.
 if(url.pathname.startsWith(RUTH_WALLET_PATH+'/'))return ruthWallet.handle(req,{delegated:lab.ruthWalletDelegated});
 if(path.startsWith('/api/account-auth/')&&req.method==='GET')return lab.handle(req);
 if(req.method==='POST'&&['/api/account-auth/oauth2/token','/api/account-auth/oauth2/introspect','/api/account-auth/oauth2/revoke','/api/account-auth/oauth2/consent'].includes(path))return lab.handle(req);
 const headers=new Headers(req.headers);
 const current=await (await lab.handle(new Request(ORIGIN+'/api/account-auth/get-session',{headers}))).json();
 const me=current?.user??null,summary=me?await wallet.overview(headers):null,balance=summary?.balance??0;
 const lang=english||url.searchParams.get('lang')==='en'?'en':'pt'; const L=(pt,en)=>lang==='en'?en:pt; const program=me?await site.view(headers):null; const review=me?await staff.reviewQueue(headers):null;
 const localizedBody=body=>lang!=='en'?body:body.replaceAll('<p>Sem registros.</p>','<p>No records.</p>').replace(/(href|action)="(\/[a-z][^"]*)"/g,(match,attr,target)=>{
  if(target.startsWith('/en/')||target.startsWith('/api/')||target.startsWith('/roblox-assets/')||target.startsWith('/game-art/')||/\.(?:png|webp|svg|js|css)(?:$|\?)/.test(target))return match;
  if(attr==='action')return attr+'="'+target+(target.includes('?')?'&amp;':'?')+'lang=en"';
  return attr+'="/en'+target+'"';
 });
 const render=(title,body,status=200)=>{body=localizedBody(body);return viewOnly?{title,body,me:me?{name:me.name}:null,balance,path,approved:program?.state==='approved',lang,status}:html(page(title,body,me,balance,path,program?.state==='approved',lang),status)};
 const go=(target,response)=>redirect(lang==='en'&&!target.startsWith('/en/')?'/en'+target:target,response);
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
  else if(path==='/actions/mfa-enable'){
   if(!me)return go('/conta');
   out=await authCall('/two-factor/enable',{password:data.password,method:'totp'});
   if(out.ok){const info=await out.json();const body='<section class="auth-card"><h2>'+L('Configure seu autenticador','Set up your authenticator')+'</h2><p>'+L('Insira este URI no seu autenticador de teste. Guarde os códigos de recuperação em local seguro.','Enter this URI in your test authenticator. Store backup codes securely.')+'</p><p class="mfa-secret">'+e(info.totpURI)+'</p><ul>'+info.backupCodes.map(x=>'<li>'+e(x)+'</li>').join('')+'</ul>'+form('/actions/mfa-verify'+(lang==='en'?'?lang=en':''),input('code',L('Código de 6 dígitos','Six-digit code'),'text','inputmode="numeric" autocomplete="one-time-code" maxlength="6"'),'Confirmar')+'</section>';return html(page(L('Configurar MFA','Set up MFA'),body,me,balance,path,false,lang));}
  }
  else if(path==='/actions/mfa-verify'||path==='/actions/mfa-backup'){
   out=await authCall(path==='/actions/mfa-backup'?'/two-factor/verify-backup-code':'/two-factor/verify-totp',{code:data.code,trustDevice:false});
   if(out.ok)return go('/conta',out);
  }
  else if(path==='/actions/signout'){out=await authCall('/sign-out',{});if(out.ok)return go('/conta',out);}
  else if(path==='/actions/profile'){out=await authCall('/update-user',{name:data.name});if(out.ok)return go('/conta',out);}
  else if(path==='/actions/acquire'){const v=await wallet.acquire(headers,data.product,randomUUID(),data.campaignName);if(v.ok)return go('/carteira');}
  else if(path==='/actions/ruth-identity-provision'||path==='/actions/ruth-identity-rotate'){
   if(!STAGING||!me||data.confirm!=='yes')return render('Identidade Ruth','<p>Operação indisponível.</p>',403);
   const result=path==='/actions/ruth-identity-rotate'?await lab.rotateRuthIdentity(headers):await lab.provisionRuthIdentity(headers);
   if(!result.ok)return render('Identidade Ruth','<p>Operação não concluída. Consulte o estado e não repita sem revisão.</p>',400);
   // One-time response to the authorized operator, never in a page/RSC payload or server log.
   return new Response(JSON.stringify({client_id:result.clientId,client_secret:result.clientSecret,identity_resource:result.resource},null,2),{status:200,headers:{'content-type':'application/json; charset=utf-8','content-disposition':'attachment; filename="ruth-qa-client.json"','cache-control':'no-store, private','pragma':'no-cache','x-content-type-options':'nosniff','referrer-policy':'no-referrer'}});
  }
  else if(path==='/actions/ruth-wallet-provision'){
   if(!me||data.confirm!=='yes')return render('Carteira Ruth','<p>Operação indisponível.</p>',403);
   const result=await lab.provisionRuthWallet(headers);
   if(!result.ok)return render('Carteira Ruth','<p>Operação não concluída. Consulte o estado e não repita sem revisão.</p>',400);
   // One-time response to the authorized operator, never in a page/RSC payload or server log.
   return new Response(JSON.stringify({client_id:result.clientId,client_secret:result.clientSecret,issuer:result.issuer,wallet_resource:result.resource,projector_secret:result.projectorSecret},null,2),{status:200,headers:{'content-type':'application/json; charset=utf-8','content-disposition':'attachment; filename="ruth-wallet-client.json"','cache-control':'no-store, private','pragma':'no-cache','x-content-type-options':'nosniff','referrer-policy':'no-referrer'}});
  }
  else if(path==='/actions/admin-credit'){
   const v=await staff.grantCredits(headers,data.email,Number(data.amount),data.request,data.note||undefined);
   if(v.ok)return go('/conta/carteira-admin?ok=1');
   return render(L('Crédito de Marizetes','Marizete credit'),'<p>'+e(v.message??L('Operação indisponível.','Unavailable.'))+'</p><a href="/conta/carteira-admin">'+L('Voltar','Back')+'</a>',400);
  }
  else if(path==='/actions/staff-decision'){const v=await staff.decide(headers,data.application,data.decision,data.reason);if(v.ok)return go('/conta/playtest-revisao');}
  else if(path==='/actions/apply'){const v=await site.request(headers,data.accept==='yes');if(v.accepted)return go('/conta');}
  else if(path==='/actions/invite'){const v=await ruth.invite(headers,data.campaign,data.userId);if(v.ok)return go('/ruth');}
  else if(path==='/actions/accept'){const v=await ruth.accept(headers,data.invite);if(v.ok)return go('/ruth');}
  else if(path==='/actions/sheet'){const v=await ruth.createSheet(headers,data.campaign,data.name,{level:1,hp:10,notes:''});if(v.ok)return go('/ruth');}
  else if(path==='/actions/alias'){const v=await rank.preference(headers,data.alias,data.consent==='yes');if(v.ok)return go('/conta');}
  if(tab)return authError('continue');
  return render('Operação indisponível','<p>Confira os dados, sessão e requisitos do fluxo local.</p><a href="'+target+'">Voltar</a>',400);
 }
 if(req.method!=='GET')return json({ok:false},405);
 const requireAccount=()=>'<p>'+L('Entre com uma conta fictícia confirmada para continuar.','Sign in with a verified test account to continue.')+'</p><a href="/conta">'+L('Minha Conta','My Account')+'</a>';
 if(path==='/conta/ruth-identidade'){
  const s=await lab.ruthProvisionStatus(headers);
  if(!s.ok)return render(L('Identidade Ruth','Ruth identity'),'<p>'+L('Área reservada à administração de homologação.','Reserved for authorized staging administration.')+'</p>',403);
  const state={not_started:L('Não provisionado','Not provisioned'),pending:L('Em andamento','Pending'),completed:L('Provisionado','Provisioned'),review_required:L('Revisão necessária','Review required')}[s.state];
  const button=s.state==='not_started'?form('/actions/ruth-identity-provision','<label><input type="checkbox" name="confirm" value="yes" required>'+L('Confirmo o provisionamento único do cliente Ruth de homologação.','I confirm the one-time Ruth staging client provisioning.')+'</label>',L('Provisionar cliente','Provision client')):s.state==='completed'?form('/actions/ruth-identity-rotate','<label><input type="checkbox" name="confirm" value="yes" required>'+L('Confirmo invalidar o segredo anterior e salvar o novo em local seguro.','I confirm invalidating the old secret and storing the replacement securely.')+'</label>',L('Rotacionar segredo','Rotate secret')):'';
  return render(L('Identidade Ruth','Ruth identity'),'<section class="auth-card"><h2>'+L('Cliente de homologação','Staging client')+'</h2><p>'+e(state)+'</p><p>openid · profile · email</p><p>'+L('O segredo é entregue uma única vez. Guarde-o no armazenamento seguro do ambiente de homologação; não compartilhe o arquivo.','The secret is delivered once. Store it in the staging secret store; do not share the file.')+'</p>'+button+'<a href="/conta">'+L('Voltar à conta','Back to account')+'</a></section>');
 }
 if(path==='/conta/ruth-carteira'){
  const s=await lab.ruthWalletStatus(headers);
  if(!s.ok)return render(L('Carteira Ruth','Ruth wallet'),'<p>'+L('Área reservada à administração de homologação.','Reserved for authorized staging administration.')+'</p>',403);
  const state={not_started:L('Não provisionada','Not provisioned'),pending:L('Em andamento','Pending'),completed:L('Provisionada','Provisioned'),review_required:L('Revisão necessária','Review required')}[s.state];
  const button=s.state==='not_started'?form('/actions/ruth-wallet-provision','<label><input type="checkbox" name="confirm" value="yes" required>'+L('Confirmo o provisionamento único da carteira do Ruth.','I confirm the one-time Ruth wallet provisioning.')+'</label>',L('Provisionar carteira','Provision wallet')):'';
  return render(L('Carteira Ruth','Ruth wallet'),'<section class="auth-card"><h2>'+L('Cliente Ruth com carteira','Ruth wallet client')+'</h2><p>'+e(state)+'</p><p>openid · profile · email · wallet:read · ruth:purchase</p><p>'+L('Cliente, segredo e segredo do projetor são entregues uma única vez. Guarde-os no armazenamento seguro da homologação; não compartilhe o arquivo.','Client, secret and projector secret are delivered once. Store them in the staging secret store; do not share the file.')+'</p>'+button+'</section>');
 }
 if(path==='/conta/carteira-admin'){
  const team=await staff.team(headers);
  if(!team.ok)return render(L('Crédito de Marizetes','Marizete credit'),'<p>'+L('Área reservada à administração.','Reserved for administration.')+'</p>',403);
  return render(L('Crédito de Marizetes','Marizete credit'),'<section class="auth-card">'+(url.searchParams.get('ok')?'<p>'+L('Crédito registrado.','Credit recorded.')+'</p>':'')+form('/actions/admin-credit',hidden('request',randomUUID())+input('email',L('E-mail da conta','Account e-mail'),'email')+input('amount',L('Marizetes (1 a 1000)','Marizetes (1 to 1000)'),'number','min="1" max="1000"')+'<label>'+L('Motivo (opcional)','Reason (optional)')+'<input name="note" maxlength="200"></label>',L('Creditar','Credit'))+'<p>'+L('Cada crédito fica registrado no histórico da conta e na auditoria.','Each credit is recorded in the account history and audit log.')+'</p></section>');
 }
 if(path==='/conta/mfa-desafio')return render(L('Verificação em duas etapas','Two-step verification'),'<section class="auth-card">'+form('/actions/mfa-verify',input('code',L('Código do autenticador','Authenticator code'),'text','inputmode="numeric" autocomplete="one-time-code" maxlength="6"'),L('Confirmar','Verify'))+'<h3>'+L('Código de recuperação','Backup code')+'</h3>'+form('/actions/mfa-backup',input('code',L('Código de recuperação','Backup code')),L('Confirmar','Verify'))+'</section>');
 if(path==='/conta/seguranca-mfa')return render(L('Verificação em duas etapas','Two-step verification'),me?me.twoFactorEnabled?'<p>'+L('MFA habilitado.','MFA enabled.')+'</p>':'<section class="auth-card">'+form('/actions/mfa-enable',input('password',L('Senha atual','Current password'),'password'),L('Configurar MFA','Set up MFA'))+'</section>':requireAccount());
 if(path==='/conta/entrar-oidc'||path==='/conta/autorizar-oidc'){
  const raw=url.search.slice(1),client=lab.protocolInfo(raw);
  if(!client)return render('Identidade Marizverso','<section><p>Nenhum cliente autorizado correspondente. Inicie pelo aplicativo.</p><a href="/conta">Minha Conta</a></section>');
  if(path==='/conta/entrar-oidc')return render('Entrar com Marizverso','<section class="auth-card"><h2>'+e(client.name)+'</h2><p>Use somente uma conta central confirmada.</p>'+form('/actions/oidc-signin',hidden('oauth_query',raw)+input('email','E-mail fictício','email')+input('password','Senha','password','minlength="8" maxlength="128"'),'Entrar')+'</section>');
  if(!me)return render('Identidade Marizverso','<p>Entre primeiro na sua conta central e inicie novamente pelo aplicativo.</p>');
  const fields=hidden('oauth_query',raw);
  return render('Autorizar aplicativo','<section class="auth-card"><h2>'+e(client.name)+'</h2><p>O aplicativo solicita identificação com a conta Marizverso. A autorização será validada pelo provedor oficial.</p>'+form('/actions/oidc-consent',fields+hidden('decision','accept'),'Continuar')+form('/actions/oidc-consent',fields+hidden('decision','decline'),'Cancelar')+'</section>');
 }
 if(path==='/')return render('Marizverso','<section><h2>'+L('Ambiente de homologação local','Local testing environment')+'</h2><p>'+L('Conta central, carteira, jogos, programa Playtest e Ruth. Nenhuma operação real é enviada para fora.','Central account, wallet, games, Playtest and Ruth. No real operation is sent externally.')+'</p><a href="/conta">'+L('Começar pela conta','Start with an account')+'</a></section>');
 if(path==='/conta'){
  if(!me){
   const tab=['login','register','recover','resend'].includes(url.searchParams.get('tab'))?url.searchParams.get('tab'):'login';
   const en=lang==='en',L=(pt,eng)=>en?eng:pt,ts=en?'&lang=en':'';
   const password=label=>'<label>'+label+'<span class="password-field"><input name="password" type="password" minlength="8" maxlength="128" required><button class="toggle" type="button" data-password-toggle aria-pressed="false">'+L('Mostrar','Show')+'</button></span></label>';
   const email=input('email','E-mail','email','autocomplete="email" placeholder="teste@example.invalid"');
   const tabs='<nav class="account-tabs" aria-label="Conta"><a '+(tab==='login'?'aria-current="page"':'')+' href="/conta?tab=login'+ts+'">'+L('Entrar','Sign in')+'</a><a '+(tab==='register'?'aria-current="page"':'')+' href="/conta?tab=register'+ts+'">'+L('Cadastrar','Register')+'</a></nav>';
   const notice=url.searchParams.has('registered')?L('Confira a caixa local para confirmar o e-mail.','Check the local mailbox to verify your email.'):url.searchParams.has('sent')?L('Se a conta estiver apta, as instruções estarão na caixa local.','If eligible, instructions will be in the local mailbox.'):url.searchParams.has('reset')?L('Senha atualizada. Entre novamente.','Password updated. Sign in again.'):'';
   const errorMessages={
    'fixture-email':L('Use um e-mail de teste terminado em @example.invalid, como teste@example.invalid. Não use sua conta real.','Use a test address ending in @example.invalid, such as test@example.invalid. Do not use a real account.'),
    'password-length':L('A senha precisa ter de 8 a 128 caracteres.','Password must be 8 to 128 characters.'),
    'privacy':L('Marque o aceite do aviso de privacidade para continuar.','Accept the privacy notice to continue.'),
    'google':L('Não foi possível entrar com o Google. Contas com verificação em duas etapas (equipe) entram com e-mail e senha; nesta homologação, só endereços liberados podem usar o Google.','Could not sign in with Google. Accounts with two-step verification (team) sign in with email and password; in this staging only allowlisted addresses can use Google.'),
    'continue':L('Não foi possível continuar. Confira o e-mail e a senha ou confirme seu cadastro na caixa local. Você pode reenviar a confirmação ou recuperar a senha.','Could not continue. Check your email and password or verify your account in the local mailbox. You can resend verification or reset your password.')
   };
   const key=url.searchParams.get('err');const error=Object.hasOwn(errorMessages,key)?errorMessages[key]:null;
   const help='<p class="muted">'+L('Este teste não usa seu e-mail real. Cadastre uma conta como teste@example.invalid, com uma senha fictícia de pelo menos 8 caracteres. Depois, abra a caixa local, confirme e entre.','This test does not use your real email. Register a test@example.invalid account with a fictional password of at least 8 characters. Then open the local mailbox, verify and sign in.')+'</p>';
   let content='';
   const google=lab.googleEnabled&&(tab==='login'||tab==='register')?form('/actions/google','<input type="hidden" name="tab" value="'+(tab==='register'?'register':'login')+'"><label class="check"><input type="checkbox" name="accept" value="yes" required>'+L('Li e aceito o aviso de privacidade.','I accept the privacy notice.')+'</label>',L('Continuar com Google','Continue with Google')):'';
   if(tab==='register')content=form('/actions/signup',input('name',L('Nome','Name'))+email+password(L('Senha (mínimo 8 caracteres)','Password (at least 8 characters)'))+'<label class="check"><input type="checkbox" name="accept" value="yes" required>'+L('Li e aceito o aviso de privacidade do laboratório.','I accept the lab privacy notice.')+'</label>',L('Criar conta','Create account'));
   else if(tab==='recover'||tab==='resend')content=form(tab==='recover'?'/actions/recover':'/actions/resend',email,L('Enviar instruções','Send instructions'));
   else content=form('/actions/signin',email+password(L('Senha','Password')),L('Entrar','Sign in'))+'<p><a href="/conta?tab=recover'+ts+'">'+L('Esqueci minha senha','Forgot password')+'</a> · <a href="/conta?tab=resend'+ts+'">'+L('Reenviar confirmação','Resend verification')+'</a></p>';
   return render(L('Minha Conta','My Account'),'<section class="auth-card">'+tabs+(notice?'<p role="status">'+notice+'</p>':'')+(error?'<p class="auth-error" role="alert">'+error+'</p>':'')+help+content+google+'<a href="/caixa-local">'+L('Caixa de e-mail fictícia','Local test mailbox')+'</a></section>');
  }
  const en=lang==='en',L=(pt,eng)=>en?eng:pt,loc=p=>(en?'/en':'')+p;
  const statusLabels={not_applied:L('Não solicitado','Not requested'),pending:L('Em análise','Pending review'),approved:L('Aprovado','Approved'),rejected:L('Recusado','Declined'),revoked:L('Revogado','Revoked')};
  const profile='<section><h2>'+L('Perfil','Profile')+'</h2><p>'+e(me.name)+'</p><p>'+e(me.email)+' · '+L('Conta central confirmada.','Verified central account.')+'</p>'+form('/actions/profile',input('name',L('Nome','Name'),'text','value="'+e(me.name)+'"'),L('Atualizar','Update'))+'</section>';
  const walletInfo='<section><h2>'+L('Carteira','Wallet')+'</h2><p class="balance-large"><img class="coin" src="/marizete-oficial.png" alt="Marizetes"> '+e(balance)+'</p><a href="'+loc('/carteira')+'">'+L('Saldo e histórico','Balance and history')+'</a> · <a href="'+loc('/apoiar')+'">'+L('Apoiar','Support')+'</a></section>';
  const staffNotice=me.id&&staff.staffMfaPending(me.id)?'<section class="staff-mfa" role="alert"><h2>'+L('Equipe: MFA obrigatório','Team: MFA required')+'</h2><p>'+L('Sua conta tem um papel da equipe. Ative a verificação em duas etapas para usar as áreas restritas.','Your account has a team role. Enable two-step verification to use restricted areas.')+'</p><a href="'+loc('/conta/seguranca-mfa')+'">'+L('Ativar agora','Enable now')+'</a></section>':'';
  const rights='<section><h2>'+L('Meus conteúdos','My content')+'</h2>'+list(summary?.rights??[],x=>e(x.name))+'</section>';
  const security='<section><h2>'+L('Segurança','Security')+'</h2><p>'+L('MFA: ','MFA: ')+L(me.twoFactorEnabled?'habilitado':'não habilitado',me.twoFactorEnabled?'enabled':'not enabled')+'</p><a href="'+loc('/conta/seguranca-mfa')+'">'+L('Configurar verificação em duas etapas','Set up two-step verification')+'</a><p>'+L('E-mail confirmado. Altere sua senha pelo fluxo oficial de recuperação.','Email verified. Change your password through the official recovery flow.')+'</p>'+(url.searchParams.has('sent')?'<p role="status">'+L('Confira a caixa local.','Check the local mailbox.')+'</p>':'')+form('/actions/recover','',L('Enviar link de recuperação','Send recovery link'))+'<a href="/caixa-local">'+L('Caixa local','Local mailbox')+'</a>'+form('/actions/signout','',L('Sair','Sign out'))+'</section>';
  const rankPref='<section><h2>'+L('Participação no placar público','Public leaderboard preference')+'</h2>'+form('/actions/alias',input('alias',L('Pseudônimo','Alias'))+'<label><input type="checkbox" name="consent" value="yes"> '+L('Aceito aparecer no ranking público','I agree to appear publicly')+'</label>',L('Salvar preferência','Save preference'))+'</section>';
  const pt='<section><h2>Playtest</h2><p>'+L('Estado','Status')+': <strong>'+e(statusLabels[program?.state]??program?.state)+'</strong></p>'+(program?.canRequest?form('/actions/apply','<label><input type="checkbox" name="accept" value="yes" required>'+L('Aceito as regras do programa.','I accept the program rules.')+'</label>',L('Solicitar participação','Apply')):'')+(program?.state==='approved'?'<a href="'+loc('/playtest')+'">'+L('Acessar área Playtest','Open Playtest area')+'</a>':'')+'</section>';
  const ruthAdmin=await lab.ruthProvisionStatus(headers);
  const ruthAdminLink=ruthAdmin.ok?'<section><h2>'+L('Identidade Ruth','Ruth identity')+'</h2><a href="'+loc('/conta/ruth-identidade')+'">'+L('Provisionamento de homologação','Staging provisioning')+'</a> · <a href="'+loc('/conta/ruth-carteira')+'">'+L('Carteira do Ruth','Ruth wallet')+'</a> · <a href="'+loc('/conta/carteira-admin')+'">'+L('Creditar Marizetes','Credit Marizetes')+'</a></section>':'';
  return render(L('Minha Conta','My Account'),'<div class="account-dashboard">'+staffNotice+profile+walletInfo+rights+security+pt+rankPref+ruthAdminLink+(review?.ok?'<section><h2>'+L('Equipe de revisão','Review team')+'</h2><a href="'+loc('/conta/playtest-revisao')+'">'+L('Revisar solicitações','Review applications')+'</a></section>':'')+'</div>');
 }
 if(path==='/caixa-local'&&STAGING)return render(L('Caixa de teste','Test mailbox'),'<p>'+L('Entrega de teste reservada ao operador autorizado; não há caixa pública em homologação.','Test delivery is reserved for the authorized operator; no public staging mailbox.')+'</p>',403);
 if(path==='/caixa-local')return render(L('Caixa de teste local','Local test mailbox'),'<p>'+L('Somente mensagens fictícias desta execução. Nunca use e-mail real.','Only fictional messages in this session. Never use real email.')+'</p>'+list(lab.inbox.filter(x=>['verification','reset'].includes(x.kind)),x=>e(x.recipient)+' · <a href="'+e(x.url)+'">'+(x.kind==='reset'?L('Redefinir senha','Reset password'):L('Confirmar conta de teste','Verify test account'))+'</a>'));
 if(path==='/redefinir'){const token=url.searchParams.get('token');return render(L('Redefinir senha','Reset password'),token?'<section class="auth-card">'+form('/actions/reset',hidden('token',token)+input('password',L('Nova senha','New password'),'password','minlength="8" maxlength="128"'),L('Redefinir','Reset'))+'</section>':'<p>'+L('Solicite novo link pela Minha Conta.','Request a new link from My Account.')+'</p>');}
 const publicPage=content(path,lang,url.searchParams);if(publicPage)return render(publicPage.title,publicPage.body);
 if(path==='/acervo')return render(lang==='en'?'Collection':'Acervo','<section><h2>Histórias, HQs e modelagens</h2><p>Conteúdo completo no próximo lote.</p></section>');
 if(path==='/roblox')return render('Roblox','<section><h2>Nottblox</h2><p>Portfólio completo no próximo lote.</p></section>');
 if(path==='/apoiar')return render(L('Apoiar','Support'),'<section><h2>'+L('Em breve','Coming soon')+'</h2><p>'+L('Em breve você poderá apoiar o Marizverso e receber Marizetes.','Soon you will be able to support Marizverso and receive Marizetes.')+'</p></section>');
 if(path==='/carteira'){
  if(!me)return render(L('Carteira','Wallet'),requireAccount());
  const catalog=await wallet.catalog(headers);
  return render(L('Carteira','Wallet'),'<section><h2><img class="coin" src="/marizete-oficial.png" alt=""> '+e(balance)+' Marizetes</h2><p>'+L('Sem transferência ou saque.','No transfers or withdrawals.')+'</p><a href="/apoiar">'+L('Apoiar','Support')+'</a><h3>'+L('Histórico','History')+'</h3>'+list(summary.history,x=>e(x.delta)+' · '+e(x.source))+'<h3>'+L('Pedidos','Orders')+'</h3>'+list(summary.payments,x=>'R$ '+e(x.amount_minor/100)+' · '+e(x.status))+'</section><section><h2>'+L('Catálogo demonstrativo','Demonstration catalog')+'</h2>'+list(catalog.rows,x=>e(x.name)+' · '+e(x.price_units)+' MZ '+(x.owned?'— '+L('adquirido','owned'):form('/actions/acquire',hidden('product',x.id)+(x.kind==='campaign'?input('campaignName',L('Nome da campanha','Campaign name')):''),L('Adquirir','Acquire'))))+'</section>');
 }
 if(path==='/conta/playtest-revisao'){
  const en=lang==='en',L=(pt,eng)=>en?eng:pt;
  if(!review?.ok)return render('Playtest','<p>'+L('Área reservada à equipe autorizada.','Area reserved for authorized staff.')+'</p>',403);
  const decision=(row,next,reason,label)=>form('/actions/staff-decision',hidden('application',row.id)+hidden('decision',next)+hidden('reason',reason),label);
  return render(L('Revisão Playtest','Playtest review'),'<section><p>'+L('Fila local de solicitações. Cada decisão é registrada.','Local application queue. Each decision is recorded.')+'</p>'+list(review.rows,row=>'<strong>'+e(row.name)+'</strong> · '+e(row.status)+(row.status==='pending'?decision(row,'approved','requirements_met',L('Aprovar','Approve'))+decision(row,'rejected','requirements_not_met',L('Recusar','Decline')):row.status==='approved'?decision(row,'revoked','participation_ended',L('Revogar','Revoke')):''))+'</section>');
 }
 if(path==='/playtest'){
  const en=lang==='en',L=(pt,eng)=>en?eng:pt;
  if(program?.state!=='approved')return render('Playtest','<p>'+L('Área exclusiva para contas aprovadas. Acompanhe sua solicitação em Minha Conta.','Only approved accounts can use this area. Follow your application in My Account.')+'</p><a href="'+(en?'/en':'')+'/conta">'+L('Minha Conta','My Account')+'</a>');
  return render('Playtest','<section class="launcher-card"><h2>Marizverso Launcher</h2><p>'+L('Acesso aprovado. Instale o Launcher para Windows e entre com sua conta central.','Access approved. Install the Windows Launcher and sign in with your central account.')+'</p><ol><li>'+L('Baixe a versão autorizada quando estiver disponível.','Download the authorized version when available.')+'</li><li>'+L('Instale no PC e entre com sua conta.','Install on your PC and sign in.')+'</li></ol><p>'+L('Instalador indisponível neste candidato local.','Installer unavailable in this local candidate.')+'</p><button disabled>'+L('Download indisponível','Download unavailable')+'</button></section>');
 }
 if(path==='/jogos')return render('Jogos','<section><h2>Abyss Megadungeon</h2><p>PC • catálogo público. Links de download e compra externos desligados neste candidato.</p><a href="/ranking">Rank geral (local)</a><h2>Nottcard</h2><p>PC • catálogo público.</p></section>');
 if(path==='/ranking')return render('Rank geral','<section><p>Sem resultados reais neste banco local. Estatísticas e compatibilidade de builds dependem de homologação.</p></section>');
 if(path==='/ruth'){
  if(!me)return render(L('Ruth — demonstração local','Ruth — local demonstration'),'<section><h2>Ruth</h2><p>'+L('Simulação local separada; não é o aplicativo oficial.','Separate local simulation; not the official app.')+'</p><p>'+L('Organize campanhas, jogadores e fichas de RPG em um só lugar.','Organize campaigns, players and RPG character sheets in one place.')+'</p>'+requireAccount()+'</section>');
  const campaigns=await ruth.campaigns(headers),invitations=await ruth.invitations(headers);
  return render(L('Ruth — demonstração local','Ruth — local demonstration'),'<section><p>'+L('Simulação local separada; compras e preços de teste não representam a Ruth oficial.','Separate local simulation; test purchases and prices do not represent the official Ruth app.')+'</p><h2>Campanhas</h2><a href="/carteira">Adquirir campanha de exemplo</a>'+list(campaigns.rows,x=>e(x.name)+' · '+e(x.role)+form('/actions/sheet',hidden('campaign',x.id)+input('name','Nome da ficha'),'Criar ficha')+(x.role==='owner'?form('/actions/invite',hidden('campaign',x.id)+input('userId','Identificador da conta fictícia'),'Convidar') : ''))+'<h3>Convites</h3>'+list(invitations.rows,x=>e(x.id)+form('/actions/accept',hidden('invite',x.id),'Aceitar'))+'</section>');
 }
 return render('Página não encontrada','<p>Fora do escopo do candidato.</p>',404);
}
