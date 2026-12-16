import {createOTP} from '@better-auth/utils/otp';
import {base32} from '@better-auth/utils/base32';
import {createRequire} from 'node:module';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {randomBytes,createHash} from 'node:crypto';
import {writeFileSync,existsSync,readFileSync,renameSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {dirname,join} from 'node:path';
const root=dirname(fileURLToPath(import.meta.url)),origin='http://127.0.0.1:41751',checks=[];
if(existsSync(join(root,'data','local-candidate.sqlite')))throw Error('Prior web QA exists');
const server=spawn('cmd.exe',['/d','/c','ABRIR-LOCAL.cmd'],{cwd:root,env:{...process.env,NEXT_TELEMETRY_DISABLED:'1'},stdio:['ignore','pipe','pipe'],windowsHide:true});let passed=false;
let cookie='';
function ck(v,l){if(!v)throw Error('Assertion '+l);checks.push(l)}
const req=(path,body)=>fetch(path.startsWith('http://')?path:origin+path,{redirect:'manual',headers:{origin,...(cookie?{cookie}:{}),...(body?{'content-type':'application/x-www-form-urlencoded'}:{})},...(body?{method:'POST',body:new URLSearchParams(body)}:{})});
try{
 await Promise.race([new Promise((resolve,reject)=>{let text='';server.stdout.on('data',c=>{text+=c;if(text.includes('Ready in'))resolve()});server.once('error',reject);server.once('exit',()=>reject(Error('server exit')))}),new Promise((_,r)=>setTimeout(()=>r(Error('startup timeout')),15000).unref())]);
 const home=await req('/');ck(home.ok&&(await home.text()).includes('Ambiente de teste do Marizverso 2.0'),'HTTP home and candidate notice');
 const icon=await req('/marizete-oficial.png');ck(icon.ok&&icon.headers.get('content-type')==='image/png'&&(await icon.arrayBuffer()).byteLength>0,'official coin served');
 ck((await req('/jogos')).ok,'public games');
 const get=async path=>{const response=await req(path);if([301,302,307,308].includes(response.status)){const u=new URL(response.headers.get('location'),origin);if(u.origin!==origin)throw Error('Unexpected external redirect');return req(u.href)}return response};
 for(const prefix of ['', '/en']){
  const apps=await(await req(prefix+'/apps')).text();
  ck(apps.includes('href="https://ruth.marizverso.com/"')&&apps.includes('/apps/ruth.png')&&apps.includes('<h2>Ruth</h2>'),'official Ruth card '+prefix);
  const head=apps.split('</header>')[0];
  ck(head.includes('href="'+prefix+'/apps"')&&!head.includes('href="'+prefix+'/ruth"'),'Apps menu replaces Ruth '+prefix);
  ck(head.includes('href="'+prefix+'/roblox"')&&head.includes('class="button primary signin"'),'Roblox in menu and sign-in button '+prefix);
 }
 const ruthIcon=await req('/apps/ruth.png');ck(ruthIcon.ok&&Buffer.from(await ruthIcon.arrayBuffer()).equals(readFileSync(join(root,'public','apps','ruth.png'))),'approved public app icon');
 const localRuth=await(await req('/ruth')).text();ck(localRuth.includes('demonstração local')&&localRuth.includes('não é o aplicativo oficial'),'local Ruth demo explicitly separate');
 const content=JSON.parse(readFileSync(join(root,'public-content.json'),'utf8'));
 const games=await(await get('/jogos/')).text();ck(games.includes('Abyss Megadungeon')&&games.includes('Nottcard')&&games.includes('https://github.com/marizada86/abyss-megadungeon')&&games.includes('https://github.com/marizada86/nottcard'),'two PC game cards and exact repository links');
 const eg=await(await get('/en/jogos/')).text();ck(games.includes('/game-art/nottcard/cover.webp')&&eg.includes('/game-art/nottcard/cover.webp')&&eg.includes('Games'),'NottCard cover PT and EN');const cover=await get('/game-art/nottcard/cover.webp');ck(cover.ok&&cover.headers.get('content-type')==='image/webp'&&Buffer.from(await cover.arrayBuffer()).equals(readFileSync(join(root,'public','game-art','nottcard','cover.webp'))),'NottCard cover HTTP exact bytes');
 const all=await(await get('/acervo/')).text();ck((all.match(/class="catalog-card"/g)||[]).length===5,'all collection cards');
 for(const [key,count] of [['hqs',1],['contos',1],['sistemas',1],['impressao',1],['modelos',1]]){const x=await(await get('/acervo/?categoria='+key)).text();ck((x.match(/class="catalog-card"/g)||[]).length===count,'filter '+key)}
 const printNames=['Aelindor','Diley Mão Leve','Din','Finrie','Kael','Khan','Max'];
 for(const prefix of ['','/en']){
  const print=await(await get(prefix+'/acervo/?categoria=impressao')).text(),model=await(await get(prefix+'/acervo/?categoria=modelos')).text();
  ck(print.includes('<h2>Silmarillion RPG</h2>')&&!printNames.some(n=>print.includes('<h2>'+n+'</h2>'))&&!print.includes('<h2>Kayron</h2>'),'printing single collection '+prefix);
  const collection=await(await get(prefix+'/modelagens-3d/silmarillion-rpg/')).text();ck(printNames.every(n=>collection.includes('<h2>'+n+'</h2>'))&&!collection.includes('<h2>Kayron</h2>')&&(collection.match(/class="catalog-card"/g)||[]).length===7,'seven collection members '+prefix);
  for(const item of content.silmarillionModels)ck((await get(prefix+item.href)).ok,'preserved detail '+prefix+item.href);
  ck(model.includes('<h2>Kayron</h2>')&&!printNames.some(n=>model.includes('<h2>'+n+'</h2>')),'3D membership '+prefix);
  ck(print.includes(prefix?'Models for 3D Printing':'Modelos para Impressão 3D')&&model.includes(prefix?'3D Models':'Modelos 3D'),'localized labels '+prefix);
  const legacy=await(await get(prefix+'/modelagens-3d/')).text();ck((legacy.match(/class="catalog-card"/g)||[]).length===8,'legacy all models '+prefix);
 }
 for(const [prefix,lang] of [['','pt'],['/en','en']]){
  const page=await(await get(prefix+'/roblox/')).text();
  ck((page.match(/class="catalog-card"/g)||[]).length===content.robloxGames.length&&content.robloxGames.every(g=>page.includes('<h2>'+g.name+'</h2>')&&page.includes(g.image[lang])&&page.includes(g.link[lang])),'Roblox game cards '+lang);
  ck(page.includes('href="https://www.roblox.com/games/71160004343082/MageCataclysm86"')&&page.includes('href="'+prefix+'/roblox/nottblox"'),'Roblox card links '+lang);
  ck(['https://www.youtube.com/watch?v=eayhmBIDpmk','https://www.youtube.com/shorts/xmI4QwrCCe4'].every(u=>page.includes('href="'+u+'"')),'MageCataclysm86 trailer and short links '+lang);
  const cover=await get(content.robloxGames[0].image[lang]);ck(cover.ok&&cover.headers.get('content-type')==='image/webp','MageCataclysm86 cover '+lang);
 }
 const rb=await(await get('/roblox/nottblox')).text(),re=await(await get('/en/roblox/nottblox')).text();
 ck((rb.match(/class="portfolio-card"/g)||[]).length===120&&rb.includes('Personagens')&&rb.includes('Locais'),'Roblox 115 characters and five places');
 ck((re.match(/class="portfolio-card"/g)||[]).length===120&&re.includes('Characters')&&re.includes('Locations'),'English Roblox and same entries');
 const refs=['capa.png',...content.roblox.models.map(x=>x[0]),...content.roblox.copy.pt.entries.map(x=>x[0])];
 for(const rel of refs){const response=await get('/roblox-assets/'+rel);const got=Buffer.from(await response.arrayBuffer());ck(response.ok&&createHash('sha256').update(got).digest('hex')===createHash('sha256').update(readFileSync(join(root,'public','roblox-assets',rel))).digest('hex'),'asset match '+rel)}
 for(const path of ['/historias/lucas-e-pampas/','/contos/lucas-e-pampas/','/en/historias/lucas-e-pampas/','/sistemas/a-vontade-do-fogo/','/en/sistemas/a-vontade-do-fogo/','/hqs/nottgard/','/en/hqs/nottgard/','/modelagens-3d/kayron/'])ck((await get(path)).ok,'deep route '+path);
 const chapter=content.chapters[0].slug;ck((await(await get('/hqs/nottgard/'+chapter+'/')).text()).includes('leitor completo deste capítulo chega em breve'),'HQ reader limitation disclosed');
 ck((await(await get('/historias/lucas-e-pampas/?pov=lucas')).text()).includes('class="story"'),'local story reader');


 const wrong=await req('/actions/signin',{email:'fixture@example.test',password:'fictional-pass'});
 ck(wrong.status===303&&wrong.headers.get('location').includes('err=fixture-email'),'non-fixture domain guidance redirect');
 ck((await(await req(wrong.headers.get('location'))).text()).includes('teste@example.invalid'),'plain local email guidance on login card');
 const short=await req('/actions/signup',{name:'Fixture',email:'fixture@example.invalid',password:'short',accept:'yes'});
 ck(short.status===303&&short.headers.get('location').includes('err=password-length'),'ordinary signup length guidance');
 const consent=await req('/actions/signup',{name:'Fixture',email:'fixture@example.invalid',password:'fixture-pass'});
 ck(consent.status===303&&consent.headers.get('location').includes('err=privacy'),'ordinary consent guidance');
 const email='frontend-ui@example.invalid',password=randomBytes(4).toString('hex');
 const pt=await(await req('/conta')).text(),en=await(await req('/conta?lang=en')).text(),reg=await(await req('/conta?tab=register')).text();ck(pt.includes('auth-card')&&pt.includes('data-password-toggle')&&pt.includes('Entrar')&&!pt.includes('coin-link'),'signed out card and no coin');ck(en.includes('My Account')&&en.includes('Games'), 'English header and login');ck(reg.includes('minlength="8"')&&reg.includes('Criar conta'),'register tab and 8 minimum');
 const priv=await(await req('/privacidade')).text(),privEN=await(await req('/en/privacidade')).text();ck(priv.includes('Política de Privacidade')&&priv.includes('admin@marizverso.com')&&priv.includes('Uso Limitado')&&privEN.includes('Privacy Policy')&&reg.includes('href="/privacidade"'),'privacy policy page and link from registration');
 const bk=await(await req('/privacidade-ruth-backup')).text();ck(priv.includes('Versão 1.2')&&priv.includes('Convites de campanha no Ruth')&&priv.includes('cópias de segurança diárias')&&privEN.includes('Campaign invitations in Ruth')&&privEN.includes('daily encrypted backups')&&bk.includes('Marizverso Backups')&&bk.includes('drive.file')&&bk.includes('rclone crypt')&&bk.includes('admin@marizverso.com')&&!/Restic|marizada\.tech|Ruth-staging/.test(bk),'privacy 1.1 (Ruth invitations, backups) and Marizverso Backups page');
 const wk=await req('/api/wallet/weekly-reset'),wkAck=await req('/api/wallet/weekly-reset/ack'),dw=await req('/api/internal/dota86-wallet/v1/snapshot');ck(wk.status===401&&wkAck.status===401&&(await wk.json()).code==='unauthenticated','weekly-reset API requires a bearer token');ck(dw.status===503&&(await dw.json()).code==='wallet_unavailable','Dota86 wallet routes off by default (503 wallet_unavailable)');
 ck((await(await req('/acervo')).text()).includes('theme-acervo')&&(await(await req('/roblox')).text()).includes('theme-roblox'),'distinct page headers');
 ck((await req('/actions/signup',{name:'Fixture Web',email,password,accept:'yes'})).status===303,'HTTP signup form');
 const mailbox=await(await req('/caixa-local')).text();
 const link=mailbox.match(/href="(http:\/\/127\.0\.0\.1:41751\/api\/account-auth\/verify-email[^"]+)"/)?.[1].replaceAll('&amp;','&');
 ck(!!link,'local verification mail');
 ck([200,302,303].includes((await req(link)).status),'ordinary local email confirmation');
 const login=await req('/actions/signin',{email,password});ck(login.status===303,'HTTP signin form');
 cookie=login.headers.getSetCookie().find(x=>x.startsWith('mz_lab.session_token=')).split(';',1)[0];
 ck((await(await req('/conta')).text()).includes('E-mail confirmado'),'HTTP session and account');
 const signedGames=await(await req('/jogos')).text(),signedHead=signedGames.split('</header>')[0];
 ck(signedHead.includes('class="account-name">Fixture Web<')&&signedHead.includes(email)&&signedHead.includes('/actions/signout')&&!signedHead.includes('class="button primary signin"'),'signed-in name, email and sign out in every page header');
 ck((await req('/actions/support',{amount:'20'})).status===400,'D2: support order disabled');
 ck((await(await req('/apoiar')).text()).includes('Em breve'),'D2: Apoiar shows coming soon');
 ck((await req('/actions/acquire',{product:'fixture-free'})).status===303,'free content via form');
 ck((await(await req('/carteira')).text()).includes('adquirido'),'entitlement shown');
 ck((await req('/actions/apply',{accept:'yes'})).status===303,'Playtest application form');
 ck((await(await req('/conta')).text()).includes('Em análise'),'pending application shown on account');
 ck((await req('/ruth')).ok,'Ruth member page');
 ck((await req('/actions/signout',{})).status===303,'ordinary signout');cookie='';
 ck((await req('/actions/recover',{email})).status===303,'ordinary recovery request');const recover=await(await req('/caixa-local')).text();const reset=recover.match(/href="(http:\/\/127\.0\.0\.1:41751\/api\/account-auth\/reset-password[^"]+)"/)?.[1].replaceAll('&amp;','&');ck(!!reset,'local official reset link');const callback=await req(reset);const location=callback.headers.get('location');ck(!!location,'official recovery redirect');const dest=new URL(location,origin);ck(dest.pathname==='/redefinir'&&!!dest.searchParams.get('token'),'official reset destination');ck((await req(dest.href)).ok,'reset page');const replacement=randomBytes(4).toString('hex');ck((await req('/actions/reset',{token:dest.searchParams.get('token'),password:replacement})).status===303,'ordinary reset form');ck((await req('/actions/signin',{email,password:replacement})).status===303,'new eight-character password login');

 const activeLogin=await req('/actions/signin',{email,password:replacement});
 cookie=activeLogin.headers.getSetCookie().find(x=>x.startsWith('mz_lab.session_token=')).split(';',1)[0];
 const playerCookie=cookie;
 const dashboard=await(await req('/conta')).text();ck(dashboard.includes('Perfil')&&dashboard.includes('Meus conteúdos')&&dashboard.includes('Segurança')&&dashboard.includes('Conteúdo gratuito de exemplo'),'account profile, rights, wallet and security');
 const dashboardEN=await(await req('/en/conta')).text();ck(dashboardEN.includes('Profile')&&dashboardEN.includes('My content')&&dashboardEN.includes('Security'),'account English labels');
 let reviewerPassword;
 async function addAccount(name,address,lang='pt'){
  cookie='';const p=randomBytes(4).toString('hex');if(name==='Fixture Reviewer')reviewerPassword=p;
  const suffix=lang==='en'?'?lang=en':'';const sign=await req('/actions/signup'+suffix,{name,email:address,password:p,accept:'yes'});ck(sign.status===303,'signup '+name);if(lang==='en')ck(sign.headers.get('location').startsWith('/en/conta'),'EN signup redirect');
  const mail=await(await req('/caixa-local')).text(),entry=mail.split('<li>').find(x=>x.includes(address)&&x.includes('/verify-email'));
  const link=entry?.match(/href="(http:[^"]+verify-email[^"]+)"/)?.[1].replaceAll('&amp;','&');
  ck(!!link,'local verification '+name);const verification=await req(link);ck([200,302,303].includes(verification.status),'ordinary verification '+name);if(lang==='en')ck(new URL(verification.headers.get('location'),origin).pathname==='/en/conta','EN verification return');
  const login=await req('/actions/signin'+suffix,{email:address,password:p});ck(login.status===303,'ordinary signin '+name);if(lang==='en')ck(login.headers.get('location')==='/en/conta','EN login redirect');
  return login.headers.getSetCookie().find(x=>x.startsWith('mz_lab.session_token=')).split(';',1)[0];
 }
 let reviewerCookie=await addAccount('Fixture Reviewer','reviewer@example.invalid');
 cookie=reviewerCookie;const security=await(await req('/conta/seguranca-mfa')).text();ck(security.includes('Senha atual'),'MFA enrollment form');
 const enrollment=await req('/actions/mfa-enable',{password:reviewerPassword});ck(enrollment.ok,'official MFA setup via form');
 const setup=await enrollment.text(),uri=setup.match(/class="mfa-secret">([^<]+)</)?.[1].replaceAll('&amp;','&');ck(!!uri&&/^[A-Z2-7]+=*$/i.test(uri)&&!uri.includes('otpauth'),'one-time authenticator setup shows only the key');
 const otp=createOTP(new TextDecoder().decode(base32.decode(uri)));
 const checked=await req('/actions/mfa-verify',{code:await otp.totp()});ck(checked.status===303,'MFA confirmation form');
 reviewerCookie=checked.headers.getSetCookie().find(x=>x.startsWith('mz_lab.session_token=')).split(';',1)[0];
 cookie=reviewerCookie;ck((await req('/actions/signout',{})).status===303,'MFA user signout');
 cookie='';const mfaLogin=await req('/actions/signin',{email:'reviewer@example.invalid',password:reviewerPassword});ck(mfaLogin.status===303&&mfaLogin.headers.get('location')==='/conta/mfa-desafio','official MFA login challenge route');
 cookie=mfaLogin.headers.getSetCookie().map(x=>x.split(';',1)[0]).filter(x=>!x.endsWith('=')).join('; ');
 ck((await(await req('/conta/mfa-desafio')).text()).includes('Código do autenticador'),'MFA challenge form');
 const final=await req('/actions/mfa-verify',{code:await otp.totp()});ck(final.status===303,'official MFA challenge complete');
 reviewerCookie=final.headers.getSetCookie().find(x=>x.startsWith('mz_lab.session_token=')).split(';',1)[0];
 cookie=reviewerCookie;ck((await(await req('/conta')).text()).includes('Verificação em duas etapas: ativa'),'verified MFA status');

 const secondCookie=await addAccount('Fixture Declined','declined@example.invalid','en');
 cookie=secondCookie;ck((await req('/actions/apply',{accept:'yes'})).status===303,'second application');
 // Only this synthetic QA runner establishes an initial role, never the site or a user action.
 const Database=createRequire('D:/dev/marizverso.com/package.json')('better-sqlite3');
 const qa=new Database(join(root,'data','local-candidate.sqlite'),{fileMustExist:true});
 let applicant,declined,reviewer;
 try{
  qa.pragma('foreign_keys=ON');
  reviewer=qa.prepare('SELECT id FROM site_users WHERE email_normalized=?').get('reviewer@example.invalid').id;
  qa.prepare('INSERT INTO site_role_grants VALUES (?,?,?,?,?,NULL)').run('fixture-reviewer-role',reviewer,'playtest_reviewer',null,Date.now());qa.prepare('INSERT INTO site_role_grants VALUES (?,?,?,?,?,NULL)').run('fixture-admin-role',reviewer,'admin',null,Date.now());
  const app=qa.prepare('SELECT a.id FROM playtest_applications a JOIN site_users u ON u.id=a.user_id WHERE u.email_normalized=?');
  applicant=app.get(email).id;declined=app.get('declined@example.invalid').id;
 }finally{qa.close()}
 cookie=reviewerCookie;
 const queue=(await(await req('/conta/playtest-revisao')).text()).split('</header>').pop();
 ck(!queue.includes('<strong>Fixture Reviewer</strong>')&&queue.includes('<strong>Fixture Declined</strong>')&&queue.includes('Aprovar')&&queue.includes('Recusar'),'ordinary staff review queue');
 ck((await req('/actions/staff-decision',{application:applicant,decision:'approved',reason:'requirements_met'})).status===303,'staff approval');
 ck((await req('/actions/staff-decision',{application:declined,decision:'rejected',reason:'requirements_not_met'})).status===303,'staff refusal');
 const rolesPage=(await(await req('/conta/equipe-papeis')).text()).split('</header>').pop();ck(rolesPage.includes('action="/actions/team-role"')&&rolesPage.includes('reviewer@example.invalid')&&!rolesPage.includes('fixture-admin-role'),'admin team roles page');
 const noMfa=await req('/actions/team-role',{email,role:'staff',mode:'grant'});ck(noMfa.status===303&&noMfa.headers.get('location').includes('err=mfa'),'team role refused without target MFA');
 const self=await req('/actions/team-role',{email:'reviewer@example.invalid',role:'staff',mode:'grant'});ck(self.status===303&&self.headers.get('location').includes('err=denied'),'admin cannot change own roles');
 const adminRole=await req('/actions/team-role',{email:'declined@example.invalid',role:'admin',mode:'grant'});ck(adminRole.headers.get('location')?.includes('err='),'admin role not grantable from UI');
 cookie=playerCookie;
 const approved=await(await req('/conta')).text();ck(approved.includes('Aprovado')&&approved.includes('href="/playtest"'),'approved account menu');
 const launcher=await(await req('/playtest')).text();ck(launcher.includes('Marizverso Launcher')&&launcher.includes('Download indisponível')&&launcher.includes('<button disabled>'),'approved launcher instructions and unavailable download');
 const launcherEN=await(await req('/en/playtest')).text();ck(launcherEN.includes('Download unavailable'),'English launcher instructions');
 ck((await(await req('/conta/equipe-papeis')).text()).includes('Área reservada à administração.')&&(await req('/actions/team-role',{email,role:'staff',mode:'grant'})).headers.get('location').includes('err=denied'),'non-admin cannot manage team roles');
 const deniedQueue=await req('/conta/playtest-revisao');ck(deniedQueue.status<500&&(await deniedQueue.text()).includes('Área reservada a contas administradoras.'),'non-staff review queue denied without server error');
 cookie=secondCookie;const refused=await(await req('/conta')).text();ck(refused.includes('Recusado')&&!refused.includes('href="/playtest"'),'refused status and no menu');
 cookie=reviewerCookie;ck((await req('/actions/staff-decision',{application:applicant,decision:'revoked',reason:'participation_ended'})).status===303,'staff revocation');
 cookie=playerCookie;const revoked=await(await req('/conta')).text();ck(revoked.includes('Revogado')&&!revoked.includes('href="/playtest"'),'revoked state and removed menu');
 const read=new Database(join(root,'data','local-candidate.sqlite'),{readonly:true,fileMustExist:true});
 try{ck(read.prepare('SELECT count(*) n FROM playtest_decisions').get().n===3,'three staff decisions recorded');ck(read.prepare("SELECT count(*) n FROM audit_events WHERE action IN ('playtest.approved','playtest.rejected','playtest.revoked') AND actor_id=?").get(reviewer).n===3,'staff decision receipts attributed');ck(read.prepare('PRAGMA foreign_key_check').all().length===0,'QA database integrity');}finally{read.close()}

 cookie=secondCookie;
 const er=await req('/actions/recover?lang=en',{email:'declined@example.invalid'});ck(er.status===303&&er.headers.get('location').startsWith('/en/conta'),'EN recovery redirect');
 const m=await(await req('/en/caixa-local')).text();const item=m.split('<li>').find(x=>x.includes('declined@example.invalid')&&x.includes('/reset-password'));
 const resetEN=item?.match(/href="(http:[^"]+reset-password[^"]+)"/)?.[1].replaceAll('&amp;','&');ck(!!resetEN,'EN recovery link');
 const rr=await req(resetEN),destEN=new URL(rr.headers.get('location'),origin);ck(destEN.pathname==='/en/redefinir','EN reset return');ck((await(await req(destEN.href)).text()).includes('New password'),'EN reset form');
 const newEN=randomBytes(4).toString('hex');const resetResult=await req('/actions/reset?lang=en',{token:destEN.searchParams.get('token'),password:newEN});ck(resetResult.status===303&&resetResult.headers.get('location').startsWith('/en/conta'),'EN reset redirect');
 cookie='';ck((await req('/actions/signin?lang=en',{email:'declined@example.invalid',password:newEN})).headers.get('location')==='/en/conta','EN reset password login');

 const discovery=await req('/api/account-auth/.well-known/openid-configuration');ck(discovery.ok,'official OIDC discovery HTTP');
 const md=await discovery.json();ck(md.issuer===origin+'/api/account-auth'&&md.id_token_signing_alg_values_supported.includes('RS256'),'HTTP issuer and RS256');
 ck((await req('/api/account-auth/jwks')).ok,'official public JWKS HTTP');
 const result={status:'PASS_NEXT_LOOPBACK_HTTP_FORMS',count:checks.length,checks,scope:'synthetic separate web QA database; HTTP transport, no graphical browser; no payment, real email, actual Launcher or production'};
 writeFileSync(join(root,'ENTRYPOINT-RESULTADO.json'),JSON.stringify(result,null,2));passed=true;console.log(JSON.stringify(result));
}catch(e){console.error('FAIL_HTTP',e.message);process.exitCode=1}
finally{
 if(server.exitCode===null&&server.pid){spawnSync('taskkill',['/PID',String(server.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});if(server.exitCode===null)await once(server,'exit')}
 if(passed){const data=join(root,'data'),from=join(data,'local-candidate.sqlite'),to=join(data,'entrypoint-qa-candidate.sqlite');if(existsSync(to))throw Error('QA evidence already exists');renameSync(from,to);for(const ext of ['-wal','-shm','-journal'])if(existsSync(from+ext))renameSync(from+ext,to+ext)}
}

