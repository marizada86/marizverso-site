// Diretiva form-action da Central.
// Os navegadores Chromium (Chrome, Edge, Opera, Brave) aplicam form-action também aos redirecionamentos que vêm
// DEPOIS do envio de um formulário; o Firefox não. Os formulários de login terminam em redirecionamentos para fora
// da Central (Google; retorno OIDC ao Dota86 e ao Ruth). Com `form-action 'self'` esses navegadores bloqueiam o envio
// ("Sending form data ... violates ... form-action 'self'"). Por isso a lista é explícita e fechada: só o próprio site,
// o Google e as origens dos aplicativos que fazem login pela Central. Nada de curinga.
// Import por namespace: versões da Central sem DOTA86_ORIGIN (ex.: o QA) simplesmente não listam o Dota86.
import * as rc from './runtime-config.mjs';
const origins=[...new Set(["'self'",'https://accounts.google.com',rc.RUTH_ORIGIN,rc.DOTA86_ORIGIN].filter(Boolean))];
export const FORM_ACTION='form-action '+origins.join(' ');
