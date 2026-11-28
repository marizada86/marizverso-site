// Only run interactively as the authorized operator on an EMPTY, isolated QA database.
import {createInterface} from 'node:readline/promises';
import {Writable} from 'node:stream';
import {STAGING,TEST_SMTP,ORIGIN} from './runtime-config.mjs';
import {createAccountLab} from './domain/account-lab.mjs';
if(!STAGING||!TEST_SMTP||!process.stdin.isTTY||!process.stdout.isTTY||process.argv.length!==3||process.argv[2]!=='--initialize-empty-qa')throw Error('Dedicated interactive QA setup required');
const muted=new Writable({write(_c,_e,cb){cb()}});
const rl=createInterface({input:process.stdin,output:muted,terminal:true});
const prompt=async label=>{process.stdout.write(label);const value=await rl.question('');process.stdout.write('\n');return value};
const lab=await createAccountLab({bootstrap:true}),base=ORIGIN+'/api/account-auth';
const req=(path,method='GET',body,cookie='')=>lab.handle(new Request(path.startsWith('https:')?path:base+path,{method,headers:{origin:ORIGIN,...(cookie?{cookie}:{}),...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})}));
const jar=res=>res.headers.getSetCookie().map(x=>x.split(';',1)[0]).filter(x=>!x.endsWith('=')).join('; ');
let stage='initialization';
try{
 console.log('Setup inicial exclusivo de QA. Não use conta ou senha real; não grave esta sessão.');
 stage='password-entry';
 const password=await prompt('Nova senha sintética (8–128 caracteres; entrada oculta): ');
 if(password.length<8||password.length>128)throw Error('Setup not completed');
 if(await prompt('Confirme iniciar banco vazio escrevendo INICIAR: ')!=='INICIAR')throw Error('Setup cancelled');
 stage='empty-database-check';
 const started=lab.beginInitialQaAdminSetup();if(!started.ok)throw Error('Setup not available');
 const email=started.email;
 stage='signup';
 if(!(await req('/sign-up/email','POST',{name:'QA Admin',email,password,acceptPrivacy:true})).ok)throw Error('Setup not completed');
 console.log('Abra a caixa Mailpit privada do operador e copie o link de confirmação da conta sintética.');
 stage='email-confirmation';
 const link=new URL((await prompt('Link de confirmação (entrada oculta): ')).trim());
 if(link.origin!==ORIGIN||link.pathname!==base.slice(ORIGIN.length)+'/verify-email'||![200,302,303].includes((await req(link.href)).status))throw Error('Setup not completed');
 stage='sign-in';
 const login=await req('/sign-in/email','POST',{email,password});if(!login.ok)throw Error('Setup not completed');
 let cookie=jar(login);
 stage='mfa-enrollment';
 const enable=await req('/two-factor/enable','POST',{password,method:'totp'},cookie);if(!enable.ok)throw Error('Setup not completed');
 const info=await enable.json();
 console.log('Configure o autenticador QA e guarde os códigos em armazenamento seguro, sem compartilhar:');
 console.log(info.totpURI);for(const code of info.backupCodes)console.log(code);
 stage='mfa-input';
 let enteredCode='';
 for(let attempt=0;attempt<3;attempt++){enteredCode=(await prompt('Código TOTP de 6 dígitos (entrada oculta): ')).trim();if(/^[0-9]{6}$/.test(enteredCode))break;console.log('Formato inválido: use somente os 6 dígitos atuais do autenticador.');}
 if(!/^[0-9]{6}$/.test(enteredCode))throw Error('Setup not completed');
 stage='mfa-verification';
 const mfa=await req('/two-factor/verify-totp','POST',{code:enteredCode,trustDevice:false},cookie);if(!mfa.ok)throw Error('Setup not completed');
 cookie=jar(mfa);
 stage='admin-finalization';
 if(!(await lab.completeInitialQaAdminSetup({cookie})).ok)throw Error('Setup not completed');
 console.log('PASS: admin inicial QA confirmado. Encerre esta sessão e use Minha Conta com MFA.');
 await req('/sign-out','POST',{},cookie);
}catch{console.error('Etapa interrompida: '+stage);console.error('Setup não concluído. Preserve o estado e encaminhe para revisão; não tente reinicializar.');process.exitCode=1}
finally{rl.close();lab.close()}
