// B-004 S-404: production runtime profile, offline. Synthetic config files only; never sends mail (no signup to real addresses).
import {spawnSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync,existsSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes} from 'node:crypto';
const root=dirname(fileURLToPath(import.meta.url)),checks=[];
const ck=(v,l)=>{if(!v)throw Error('Assertion: '+l);checks.push(l)};
const tmp=mkdtempSync(join(tmpdir(),'mz-prod-profile-'));
const mail=join(tmp,'mail.json'),google=join(tmp,'google.json');
writeFileSync(mail,JSON.stringify({resend_api_key:'re_Synthetic'+randomBytes(12).toString('hex'),from:'Marizverso <noreply@marizverso-qa.test>'}));
writeFileSync(google,JSON.stringify({web:{client_id:'123456789-synthetic.apps.googleusercontent.com',client_secret:'GOCSPX-synthetic-'+randomBytes(6).toString('hex')}}));
const prodDb=join(root,'data','marizverso-central.sqlite');
const clean=()=>{for(const f of [prodDb,prodDb+'-wal',prodDb+'-shm'])if(existsSync(f))rmSync(f)};
if(existsSync(prodDb))throw Error('A production-named database already exists here; refusing to touch it');
const baseEnv={...process.env,MZ_RUNTIME_PROFILE:'production',MZ_PUBLIC_ORIGIN:'https://marizverso.com',MZ_RUTH_ORIGIN:'https://ruth.marizverso.com'};
delete baseEnv.MZ_LOCAL_WEB_QA;delete baseEnv.MZ_TEST_SMTP_ENABLED;delete baseEnv.MZ_QA_REAL_MAIL_FILE;
const run=(code,env)=>spawnSync(process.execPath,['--input-type=module','-e',code],{cwd:root,env,encoding:'utf8'});
try{
 // Config guards.
 ck(run("await import('./runtime-config.mjs')",{...baseEnv,MZ_PUBLIC_ORIGIN:'https://dev.marizverso.com'}).status!==0,'production refuses non-production origin');
 ck(run("await import('./runtime-config.mjs')",{...baseEnv,MZ_TEST_SMTP_ENABLED:'1'}).status!==0,'production refuses test SMTP');
 ck(run("await import('./runtime-config.mjs')",{...baseEnv,MZ_LOCAL_WEB_QA:'1'}).status!==0,'production refuses web QA fixtures');
 // rc5/rc6: Dota86 origin, wallet switch and weekly renewal flags.
 const imp=env=>run("await import('./runtime-config.mjs')",{...baseEnv,...env});
 ck(imp({MZ_DOTA86_ORIGIN:'https://dota86.marizverso.com'}).status!==0,'production refuses any Dota86 origin but dota86-dev');
 ck(imp({MZ_DOTA86_ORIGIN:'https://dota86-dev.marizverso.com'}).status===0,'production accepts the dota86-dev origin');
 ck(imp({MZ_DOTA86_WALLET_ENABLED:'1'}).status!==0,'Dota86 wallet switch needs the Dota86 origin');
 ck(imp({MZ_DOTA86_WALLET_ENABLED:'1',MZ_DOTA86_ORIGIN:'https://dota86-dev.marizverso.com'}).status===0,'Dota86 wallet switch accepted with the origin');
 ck(imp({MZ_WALLET_RESET_NOW:'2026-12-10T03:00:00Z'}).status!==0,'production refuses the weekly-reset test clock');
 for(const bad of ['0','-1','1.5','abc','10001'])ck(imp({MZ_WALLET_RESET_AMOUNT:bad}).status!==0,'production refuses weekly reset amount '+bad);
 const wr=run("const c=await import('./runtime-config.mjs');console.log(JSON.stringify({...c.WEEKLY_RESET,now:typeof c.WEEKLY_RESET.now,w:c.DOTA86_WALLET_ENABLED}))",baseEnv);
 ck(JSON.parse(wr.stdout).enabled===false&&JSON.parse(wr.stdout).amount===100&&JSON.parse(wr.stdout).w===false,'weekly renewal and Dota86 wallet are off by default');
 ck(imp({MZ_WALLET_RESET_FROM:'2026-12-10'}).status===0,'production accepts a Thursday start for the renewal');
 for(const bad of ['2026-12-09','2026-12-10T00:00','abc'])ck(imp({MZ_WALLET_RESET_FROM:bad}).status!==0,'production refuses renewal start '+bad);
 const cfg=run("const c=await import('./runtime-config.mjs');console.log(JSON.stringify(c))",baseEnv);
 const c=JSON.parse(cfg.stdout);
 ck(c.PRODUCTION&&c.DEPLOYED&&!c.STAGING&&c.ORIGIN==='https://marizverso.com'&&c.RUTH_ORIGIN==='https://ruth.marizverso.com'&&c.COOKIE_PREFIX==='mz'&&c.LAB_NOTICE===false&&c.TEST_SMTP===false,'production constants');
 ck(run("const {createAccountLab}=await import('./domain/account-lab.mjs');await createAccountLab()",baseEnv).status!==0,'production requires the mail file');
 clean();
 // Lab behaviour with mail only, then with Google.
 const probe=`
  const {createAccountLab,ORIGIN}=await import('./domain/account-lab.mjs');
  const lab=await createAccountLab({bootstrap:true});
  const out={mail:lab.realMailEnabled,google:lab.googleEnabled,real:lab.allowedEmail('pessoa@exemplo-real.com.br'),fixture:lab.allowedEmail('teste@example.invalid'),bad:lab.allowedEmail('sem-arroba')};
  const r=await lab.handle(new Request(ORIGIN+'/api/account-auth/sign-up/email',{method:'POST',headers:{origin:ORIGIN,'content-type':'application/json'},body:JSON.stringify({name:'X',email:'teste@example.invalid',password:'ficticia-123',acceptPrivacy:true})}));
  out.fixtureSignup=r.status;out.fixtureMsg=(await r.json()).message;
  out.beginFixture=lab.beginInitialQaAdminSetup('teste@example.invalid').ok;
  const b=lab.beginInitialQaAdminSetup('Admin@Exemplo-Real.com.br');out.beginReal=b.ok&&b.email==='admin@exemplo-real.com.br';
  out.inbox=lab.inbox.length;out.db=lab.db.name.endsWith('marizverso-central.sqlite');
  lab.close();console.log(JSON.stringify(out));`;
 const a=run(probe,{...baseEnv,MZ_MAIL_FILE:mail});
 ck(a.status===0,'production lab starts with mail file ('+(a.stderr||'').slice(0,160)+')');
 const o=JSON.parse(a.stdout.trim().split('\n').pop());
 ck(o.mail&&!o.google,'mail on, Google off without client file');
 ck(o.real&&!o.fixture&&!o.bad,'any real address allowed; fixtures and malformed refused');
 ck(o.fixtureSignup===400&&o.fixtureMsg==='Confira o e-mail digitado.','fixture signup refused with production wording');
 ck(!o.beginFixture&&o.beginReal,'initial admin needs a real address (normalized)');
 ck(o.inbox===0&&o.db,'no local inbox delivery; production database file');
 clean();
 const g=run(probe,{...baseEnv,MZ_MAIL_FILE:mail,MZ_GOOGLE_OAUTH_FILE:google});
 ck(g.status===0&&JSON.parse(g.stdout.trim().split('\n').pop()).google,'Google on with client file');
 clean();
 // B-005 prep: no testing-environment wording leaks into production pages.
 const home=run("const s=await import('./site.mjs');const v=await s.handle(new Request('https://marizverso.com/',{headers:{host:'marizverso.com'}}),{viewOnly:true});console.log(JSON.stringify({b:v.body,t:v.title}))",{...baseEnv,MZ_MAIL_FILE:mail});
 const hv=JSON.parse(home.stdout.trim().split('\n').pop());
 ck(home.status===0&&hv.b.includes('Bem-vindo ao Marizverso')&&!/homologa|testing environment|fict/i.test(hv.b),'production home has no testing wording');
 const site=readFileSync(join(root,'site.mjs'),'utf8');
 ck(site.includes("LAB_NOTICE?'attachment; filename=\"ruth-qa-client.json\"':'attachment; filename=\"ruth-client.json\"'")&&site.includes("L('Cliente Ruth','Ruth client')"),'Ruth client provisioning uses production wording');
 clean();
 // B-005 rc4: anonymous routes free of testing wording; demo-only routes absent in production.
 const paths=['/','/en','/jogos','/acervo','/apps','/roblox','/sistemas','/historias','/contos','/hqs','/hqs/nottgard/','/hqs/nottgard/prologo-r3','/apoiar','/privacidade','/privacidade-ruth-backup','/conta/dota86-cliente','/conta/dota86-carteira','/carteira','/caixa-local','/conta','/conta?registered=1','/conta?sent=1','/conta/seguranca-mfa','/conta/mfa-desafio','/conta/entrar-oidc','/conta/ruth-identidade','/conta/equipe-papeis','/redefinir','/nao-existe'];
 const crawl=run(`const s=await import('./site.mjs');const out=[];for(const p of ${JSON.stringify(paths)}){const v=await s.handle(new Request('https://marizverso.com'+p,{headers:{host:'marizverso.com'}}),{viewOnly:true});out.push({p,x:(v.title??'')+' '+(v.body??'')})}
  const g=async p=>{const r=await s.handle(new Request('https://marizverso.com'+p,{headers:{host:'marizverso.com'}}));return {p,s:r.status,l:r.headers.get('location')}};
  console.log(JSON.stringify({out,extra:[await g('/ruth'),await g('/ranking'),await g('/caixa-local')]}))`,{...baseEnv,MZ_MAIL_FILE:mail});
 ck(crawl.status===0,'anonymous production crawl runs ('+(crawl.stderr||'').slice(0,160)+')');
 const cw=JSON.parse(crawl.stdout.trim().split('\n').pop());
 const leaks=cw.out.filter(v=>/homologa|fict[ií]|testing environment|example\.invalid|candidato|demonstra|simula[çc]|caixa local|local mailbox|pr[ée]via local|local candidate|banco local|fluxo local|staging|fictional/i.test(v.x)).map(v=>v.p);
 ck(cw.out.length===paths.length&&leaks.length===0,'anonymous production pages have no testing wording ('+leaks.join(',')+')');
 const [ruthR,rankR,boxR]=cw.extra;
 ck(ruthR.s===303&&ruthR.l==='https://ruth.marizverso.com/','local Ruth demonstration redirects to the real Ruth');
 ck(rankR.s===404&&boxR.s===404,'ranking and test mailbox do not exist in production');
 ck(!site.includes('E-mail fictício')&&site.includes("input('email','E-mail','email')"),'OIDC sign-in asks for a real e-mail');
 ck(site.includes("(LAB_NOTICE?L('Identidade Ruth (homologação)','Ruth identity (staging)'):L('Identidade Ruth','Ruth identity'))"),'team area Ruth link without staging label');
 ck(site.includes("(!LAB_NOTICE?'':'<section><h2>'+L('Catálogo demonstrativo'")&&site.includes("else if(path==='/actions/acquire'&&LAB_NOTICE){"),'demonstration catalog hidden and not purchasable in production');
 ck(!/candidato local|local candidate/.test(site),'no local-candidate wording in logged-in pages');
 console.log(JSON.stringify({result:'PASS',checks:checks.length,list:checks}));
}catch(e){console.error(JSON.stringify({result:'FAIL',after:checks.at(-1),error:e.message}));process.exitCode=1}
finally{clean();rmSync(tmp,{recursive:true,force:true})}
