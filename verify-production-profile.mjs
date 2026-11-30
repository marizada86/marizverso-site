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
 console.log(JSON.stringify({result:'PASS',checks:checks.length,list:checks}));
}catch(e){console.error(JSON.stringify({result:'FAIL',after:checks.at(-1),error:e.message}));process.exitCode=1}
finally{clean();rmSync(tmp,{recursive:true,force:true})}
