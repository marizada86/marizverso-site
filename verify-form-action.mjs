// form-action da Central: Chromium aplica a diretiva aos redirecionamentos pós-formulário (Google, retorno OIDC dos apps).
// Falha se a lista perder o Google ou os apps, se ganhar curinga, ou se proxy.js/site.mjs voltarem a fixar 'self'.
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
const checks=[];function ck(v,l){if(!v)throw Error('Assertion: '+l);checks.push(l)}
const here=new URL('.',import.meta.url);
const run=env=>execFileSync(process.execPath,['--input-type=module','-e',"import('./form-action.mjs').then(m=>console.log(m.FORM_ACTION))"],{cwd:here,env:{PATH:process.env.PATH,...env},encoding:'utf8'}).trim();
try{
 const lab=run({});
 ck(lab.startsWith("form-action 'self' ")&&lab.includes('https://accounts.google.com'),'loopback allows self and Google');
 const stg=run({MZ_RUNTIME_PROFILE:'staging',MZ_PUBLIC_ORIGIN:'https://dev.marizverso.com',MZ_RUTH_ORIGIN:'https://dev-ruth.marizverso.com',MZ_DOTA86_ORIGIN:'https://dota86-dev.marizverso.com'});
 ck(stg==="form-action 'self' https://accounts.google.com https://dev-ruth.marizverso.com https://dota86-dev.marizverso.com",'staging allows self, Google, Ruth and Dota86 QA origins only');
 const prod=run({MZ_RUNTIME_PROFILE:'production',MZ_PUBLIC_ORIGIN:'https://marizverso.com',MZ_RUTH_ORIGIN:'https://ruth.marizverso.com',MZ_DOTA86_ORIGIN:'https://dota86-dev.marizverso.com'});
 ck(prod==="form-action 'self' https://accounts.google.com https://ruth.marizverso.com https://dota86-dev.marizverso.com",'production allows self, Google, Ruth and Dota86 only');
 for(const v of [lab,stg,prod])ck(!/\*|http:\/\/(?!127\.0\.0\.1)|data:|blob:|javascript:/.test(v),'no wildcard or insecure origin');
 for(const f of ['proxy.js','site.mjs']){
  const text=readFileSync(new URL(f,here),'utf8');
  ck(!text.includes("form-action 'self'"),f+' does not hardcode form-action');
  ck(text.includes('FORM_ACTION'),f+' uses the shared FORM_ACTION');
 }
 console.log(JSON.stringify({result:'PASS',checks:checks.length}));
}catch(error){console.error(JSON.stringify({result:'FAIL',after:checks.at(-1),error:error.message}));process.exitCode=1}
