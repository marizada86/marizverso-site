// Only run interactively as the authorized operator on an EMPTY database of a deployed profile.
// staging:    node initialize-qa-admin.mjs --initialize-empty-qa          (fixed qa-admin@example.invalid, link from the private Mailpit)
// production: node initialize-qa-admin.mjs --initialize-empty-production  (operator's real address, link from the real mailbox; B-004 S-408)
import {createInterface} from 'node:readline/promises';
import {Writable} from 'node:stream';
import {STAGING,PRODUCTION,TEST_SMTP,ORIGIN} from './runtime-config.mjs';
import {createAccountLab} from './domain/account-lab.mjs';
const flag=PRODUCTION?'--initialize-empty-production':'--initialize-empty-qa';
if(!(PRODUCTION||(STAGING&&TEST_SMTP))||!process.stdin.isTTY||!process.stdout.isTTY||process.argv.length!==3||process.argv[2]!==flag)throw Error('Dedicated interactive setup required');
const muted=new Writable({write(_c,_e,cb){cb()}});
const rl=createInterface({input:process.stdin,output:muted,terminal:true});
const prompt=async label=>{process.stdout.write(label);const value=await rl.question('');process.stdout.write('\n');return value};
const lab=await createAccountLab({bootstrap:true}),base=ORIGIN+'/api/account-auth';
const req=(path,method='GET',body,cookie='')=>lab.handle(new Request(path.startsWith('https:')?path:base+path,{method,headers:{origin:ORIGIN,...(cookie?{cookie}:{}),...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})}));
const jar=res=>res.headers.getSetCookie().map(x=>x.split(';',1)[0]).filter(x=>!x.endsWith('=')).join('; ');
let stage='initialization';
try{
 console.log(PRODUCTION?'Criação do primeiro administrador da PRODUÇÃO. Use seu e-mail real e uma senha forte só sua; não grave esta sessão.':'Setup inicial exclusivo de QA. Não use conta ou senha real; não grave esta sessão.');
 stage='email-entry';
 const typedEmail=PRODUCTION?(await prompt('E-mail do administrador (entrada oculta): ')).trim().toLowerCase():undefined;
 stage='password-entry';
 const password=await prompt(PRODUCTION?'Nova senha do administrador (8–128 caracteres; entrada oculta): ':'Nova senha sintética (8–128 caracteres; entrada oculta): ');
 if(password.length<8||password.length>128)throw Error('Setup not completed');
 if(await prompt('Confirme iniciar banco vazio escrevendo INICIAR: ')!=='INICIAR')throw Error('Setup cancelled');
 stage='empty-database-check';
 const started=lab.beginInitialQaAdminSetup(typedEmail);if(!started.ok)throw Error('Setup not available');
 const email=started.email;
 stage='signup';
 if(!(await req('/sign-up/email','POST',{name:PRODUCTION?'Administração':'QA Admin',email,password,acceptPrivacy:true})).ok)throw Error('Setup not completed');
 console.log(PRODUCTION?'Abra o e-mail de confirmação que acabou de chegar e copie o link (botão direito → copiar endereço do link). Não abra o link no navegador.':'Abra a caixa Mailpit privada do operador e copie o link de confirmação da conta sintética.');
 stage='email-confirmation';
 const link=new URL((await prompt('Link de confirmação (entrada oculta): ')).trim());
 if(link.origin!==ORIGIN||link.pathname!==base.slice(ORIGIN.length)+'/verify-email'||![200,302,303].includes((await req(link.href)).status))throw Error('Setup not completed');
 stage='sign-in';
 const login=await req('/sign-in/email','POST',{email,password});if(!login.ok)throw Error('Setup not completed');
 let cookie=jar(login);
 stage='mfa-enrollment';
 const enable=await req('/two-factor/enable','POST',{password,method:'totp'},cookie);if(!enable.ok)throw Error('Setup not completed');
 const info=await enable.json();
 console.log(PRODUCTION?'Adicione esta chave ao seu aplicativo autenticador e guarde os códigos de recuperação em local seguro, sem compartilhar:':'Configure o autenticador QA e guarde os códigos em armazenamento seguro, sem compartilhar:');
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
 console.log(PRODUCTION?'PASS: administrador confirmado. Limpe a tela do terminal (clear) e entre pelo site com e-mail, senha e código.':'PASS: admin inicial QA confirmado. Encerre esta sessão e use Minha Conta com MFA.');
 await req('/sign-out','POST',{},cookie);
}catch{console.error('Etapa interrompida: '+stage);console.error('Setup não concluído. Preserve o estado e encaminhe para revisão; não tente reinicializar.');process.exitCode=1}
finally{rl.close();lab.close()}
