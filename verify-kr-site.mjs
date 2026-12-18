// SPEC-034 B-003: integração da recepção de relatórios da Atena com a Central (site.mjs, sessão, papel admin e ponte HTTP).
// Banco sintético de staging; nenhuma chamada sai da máquina. Exige data/ sem os bancos local/staging.
// Rode também com KR_SITE_OFF=1 (outra execução, banco novo) para conferir o comportamento desligado.
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {createOTP} from '@better-auth/utils/otp';
import {base32} from '@better-auth/utils/base32';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,renameSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const OFF=process.env.KR_SITE_OFF==='1';
const temp=mkdtempSync(join(tmpdir(),'mz-kr-site-'));
Object.assign(process.env,{MZ_RUNTIME_PROFILE:'staging',MZ_PUBLIC_ORIGIN:'https://dev.marizverso.com',MZ_RUTH_ORIGIN:'https://dev-ruth.marizverso.com',MZ_DOTA86_ORIGIN:'https://dota86-dev.marizverso.com',MZ_KR_DIR:join(temp,'kr')});
if(OFF)delete process.env.MZ_KR_INTAKE;else process.env.MZ_KR_INTAKE='1';
delete process.env.MZ_LOCAL_WEB_QA;
const checks=[];function ck(v,l){if(!v)throw Error('Assertion: '+l);checks.push(l)}
const sha=b=>createHash('sha256').update(b).digest('hex');
mkdirSync(new URL('./data',import.meta.url),{recursive:true});
const {createAccountLab,ORIGIN,STAGING_DB,LOCAL_DB}=await import('./domain/account-lab.mjs');
const {solvePow}=await import('./domain/kr-intake.mjs');
if(existsSync(STAGING_DB)||existsSync(LOCAL_DB))throw Error('Fresh synthetic candidate required');
const lab=await createAccountLab();
const {handle}=await import('./site.mjs');
const REL=JSON.parse(readFileSync(new URL('./domain/kr-releases.json',import.meta.url),'utf8')).releases.at(-1);
const report=()=>'---\n'+Object.entries({kind:'knowledge-report',schema:'2',profile:'public',state:'DRAFT',project:'anon-'+randomUUID().slice(0,8),add_version:REL.version,plan:'PLAN-1',generated:'2026-12-18',submission_id:randomUUID(),license:'CC0-1.0',consent:'1-draft',installation_version:REL.version,installation_payload_hash:REL.payloadHash,privacy:'reviewed'}).map(([k,v])=>k+': "'+v+'"').join('\n')+'\n---\n# Knowledge Report — PLAN-1\n\n## Lessons by role\n\n### indiano\n- lesson: validar o contrato antes de implementar | evidence: plano local | confidence: medium\n';
const visit=(path,{cookie='',data,method,headers={},body}={})=>handle(new Request(ORIGIN+path,{method:method??(data||body?'POST':'GET'),headers:{origin:ORIGIN,...(cookie?{cookie}:{}),...(data?{'content-type':'application/x-www-form-urlencoded'}:{}),...headers},...(data?{body:new URLSearchParams(data)}:body?{body}:{})}));
async function upload(text){
 const c=await(await visit('/api/kr/challenge')).json();
 return visit('/api/kr/submit',{method:'POST',headers:{'content-type':'text/markdown','x-kr-pow':c.challenge+':'+solvePow(c.challenge)},body:text});
}
const base=ORIGIN+'/api/account-auth';
const req=(path,method='GET',body,cookie='')=>lab.handle(new Request(path.startsWith('http')?path:base+path,{method,headers:{origin:ORIGIN,...(cookie?{cookie}:{}),...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})}));
const jar=res=>res.headers.getSetCookie().map(x=>x.split(';',1)[0]).filter(x=>!x.endsWith('=')).join('; ');
async function account(name,email){
 const password=randomBytes(8).toString('hex');
 ck((await req('/sign-up/email','POST',{name,email,password,acceptPrivacy:true})).ok,'signup '+name);
 await req(lab.inbox.findLast(x=>x.recipient===email&&x.kind==='verification').url);
 const login=await req('/sign-in/email','POST',{email,password}),cookie=jar(login),me=await(await req('/get-session','GET',undefined,cookie)).json();
 return {id:me.user.id,password,cookie};
}
async function enrollMfa(u){
 const enroll=await(await req('/two-factor/enable','POST',{password:u.password,method:'totp'},u.cookie)).json();
 const otp=createOTP(new TextDecoder().decode(base32.decode(new URL(enroll.totpURI).searchParams.get('secret'))));
 const mfa=await req('/two-factor/verify-totp','POST',{code:await otp.totp(),trustDevice:false},u.cookie);ck(mfa.ok,'two-step for the admin');u.cookie=jar(mfa);
}
try{
 if(OFF){
  ck((await visit('/enviar-relatorio')).status===404||(await visit('/enviar-relatorio')).status===200&&!(await(await visit('/enviar-relatorio')).text()).includes('data-kr-form'),'submission page absent when off');
  for(const p of ['/api/kr/challenge','/api/kr/submit','/api/kr/withdraw','/conta/kr-recebidos'])ck([403,404].includes((await visit(p)).status),'off: '+p);
  ck(!existsSync(join(temp,'kr')),'off: no storage folder created');
  console.log(JSON.stringify({result:'PASS',mode:'off',checks:checks.length}));
 }else{
  // ---- páginas públicas ----
  const page=await visit('/enviar-relatorio');const html=await page.text();
  ck(page.status===200&&html.includes('data-kr-form')&&html.includes('action="/api/kr/submit"')&&html.includes('CC0 1.0')&&html.includes('kr-hp'),'submission page (pt)');
  ck(page.headers.get('content-security-policy').includes("script-src 'self'")&&!page.headers.get('content-security-policy').includes('unsafe-inline'),'strict page CSP');
  ck((await(await visit('/en/enviar-relatorio')).text()).includes('Send an Atena knowledge report'),'submission page (en)');
  const priv=await(await visit('/privacidade')).text();ck(priv.includes('Relatórios de Conhecimento da Atena')&&priv.includes('1.3'),'privacy page updated (pt)');
  ck((await(await visit('/en/privacidade')).text()).includes('Atena knowledge reports'),'privacy page updated (en)');
  // ---- API pela Central ----
  const first=report(),r1=await upload(first),o1=await r1.json();
  ck(r1.status===201&&o1.ok&&/^[0-9a-f-]{36}$/.test(o1.submission_id),'upload through the site handler');
  ck(r1.headers.get('cache-control')==='no-store'&&r1.headers.get('x-content-type-options')==='nosniff','api headers');
  ck((await upload(first)).status===409,'duplicate refused');
  ck((await upload('<html>nope</html>')).status===422,'garbage refused');
  const c=await(await visit('/api/kr/challenge')).json();
  const fd=new FormData();fd.set('file',new Blob([report()]),'KR.md');
  const mp=await handle(new Request(ORIGIN+'/api/kr/submit',{method:'POST',headers:{origin:ORIGIN,'x-kr-pow':c.challenge+':'+solvePow(c.challenge)},body:fd}));
  ck(mp.status===201,'multipart upload through the site handler');
  // ---- fila: só administração ----
  const admin=await account('KR Admin','kr-admin@example.invalid'),plain=await account('KR Plain','kr-plain@example.invalid');
  lab.db.prepare('INSERT INTO site_role_grants VALUES (?,?,?,?,?,NULL)').run('fixture-kr-admin',admin.id,'admin',null,Date.now());
  await enrollMfa(admin);
  const id=o1.submission_id,dl='/api/kr/download/'+id;
  for(const [who,cookie] of [['anonymous',''],['plain account',plain.cookie]]){
   const list=await visit('/conta/kr-recebidos',{cookie});ck(list.status===403&&!(await list.text()).includes(id.slice(0,8)),'queue closed to '+who);
   ck((await visit(dl,{cookie})).status===403,'download closed to '+who);
   const dec=await visit('/actions/kr-decide',{cookie,data:{id,mode:'reject'}});ck(dec.status===403,'decision closed to '+who);
  }
  ck(existsSync(join(temp,'kr',id+'.md')),'nothing changed by refused attempts');
  const listing=await visit('/conta/kr-recebidos',{cookie:admin.cookie}),listHtml=await listing.text();
  ck(listing.status===200&&listHtml.includes(id.slice(0,8))&&listHtml.includes('/api/kr/download/'+id)&&listHtml.includes('Aprovar'),'admin sees the queue');
  ck(!listHtml.includes('validar o contrato'),'queue never renders report content');
  const file=await visit(dl,{cookie:admin.cookie});
  ck(file.status===200&&(await file.text())===first&&/^attachment;/.test(file.headers.get('content-disposition'))&&file.headers.get('x-content-type-options')==='nosniff'&&file.headers.get('content-security-policy')==="default-src 'none'; sandbox"&&file.headers.get('content-type').startsWith('text/markdown'),'admin downloads the exact file as an attachment');
  ck((await visit('/api/kr/download/'+randomUUID(),{cookie:admin.cookie})).status===404&&(await visit('/api/kr/download/..%2f..%2fadd',{cookie:admin.cookie})).status===404&&(await visit(dl+'/x',{cookie:admin.cookie})).status===404,'download of unknown or malformed ids is 404');
  const acc=await visit('/actions/kr-decide',{cookie:admin.cookie,data:{id,mode:'accept'}});
  ck(acc.status===303&&acc.headers.get('location')==='/conta/kr-recebidos?r=accept','admin approves');
  ck((await(await visit('/conta/kr-recebidos?r=accept',{cookie:admin.cookie})).text()).includes('Aprovado para ingestão'),'approval notice');
  const bad=await visit('/actions/kr-decide',{cookie:admin.cookie,data:{id,mode:'accept'}});ck(bad.headers.get('location')==='/conta/kr-recebidos?r=erro','invalid transition reports an error');
  const ing=await visit('/actions/kr-decide',{cookie:admin.cookie,data:{id,mode:'ingested'}});
  ck(ing.status===303&&!existsSync(join(temp,'kr',id+'.md')),'mark as ingested deletes the file');
  const o3=await(await upload(report())).json();
  ck((await visit('/actions/kr-decide',{cookie:admin.cookie,data:{id:o3.submission_id,mode:'reject'}})).status===303&&!existsSync(join(temp,'kr',o3.submission_id+'.md')),'reject deletes the file');
  const o4=await(await upload(report())).json();
  const w=await visit('/api/kr/withdraw',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({submission_id:o4.submission_id})});
  ck(w.status===200&&!existsSync(join(temp,'kr',o4.submission_id+'.md')),'withdraw through the site handler');
  ck((await visit('/actions/kr-decide',{cookie:admin.cookie,data:{id:o4.submission_id,mode:'accept'}})).headers.get('location')==='/conta/kr-recebidos?r=erro','withdrawn item cannot be approved');
  const team=await(await visit('/conta?secao=equipe',{cookie:admin.cookie})).text();
  ck(team.includes('/conta/kr-recebidos'),'link in the team area');
  const allowed=readdirSync(join(temp,'kr')).every(f=>/^[0-9a-f-]{36}\.(md|json)$/.test(f));ck(allowed,'storage holds only generated names');
  ck(!existsSync(join(fileURLToPath(new URL('./public',import.meta.url)),'kr-intake')),'nothing written to public/');
  // ---- ponte HTTP (limite de corpo e host) ----
  const {bridge}=await import('./runtime-bridge.mjs');
  const viaBridge=(path,{method='GET',body,type,pow}={})=>bridge(new Request(ORIGIN+path,{method,headers:{host:'dev.marizverso.com',...(type?{'content-type':type}:{}),...(pow?{'x-kr-pow':pow}:{})},...(body?{body}:{})}));
  const cc=await(await viaBridge('/api/kr/challenge')).json();ck(cc.ok===true,'bridge serves the challenge');
  ck((await viaBridge('/api/kr/submit',{method:'POST',type:'text/markdown',body:'x'.repeat(98305),pow:'x'})).status===413,'bridge limit on submit');
  ck((await viaBridge('/actions/signin',{method:'POST',type:'text/plain',body:'x'.repeat(65537)})).status===413,'other routes keep the 64 KiB limit');
  const mid=await viaBridge('/api/kr/submit',{method:'POST',type:'text/markdown',body:'x'.repeat(70000),pow:'x'});ck(mid.status===413&&(await mid.json()).code==='too_large','between 64 KiB and the bridge limit the file limit answers');
  ck((await bridge(new Request(ORIGIN+'/api/kr/challenge',{headers:{host:'evil.example'}}))).status===400,'bridge refuses another host');
  console.log(JSON.stringify({result:'PASS',checks:checks.length}));
 }
}catch(error){console.error(JSON.stringify({result:'FAIL',after:checks.at(-1),error:error.message}));process.exitCode=1}
finally{
 try{lab.close()}catch{}
 try{if(existsSync(STAGING_DB))renameSync(STAGING_DB,STAGING_DB+'.kr-'+Date.now())}catch{}
 try{rmSync(temp,{recursive:true,force:true})}catch{}
 setTimeout(()=>process.exit(process.exitCode??0),200);
}
