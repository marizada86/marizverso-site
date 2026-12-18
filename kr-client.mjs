// Cliente do envio de relatório (roda no navegador). Resolve a prova de trabalho e envia o arquivo escolhido.
// Chamado pela Shell (app/shell.jsx) para formulários com data-kr-form. Nada aqui lê ou guarda o conteúdo além do envio.
const hex=buf=>[...new Uint8Array(buf)].map(b=>b.toString(16).padStart(2,'0')).join('');
const lead=h=>{let n=0;for(const ch of h){const v=parseInt(ch,16);if(v===0){n+=4;continue}n+=Math.clz32(v)-28;break}return n};
export async function solve(challenge,bits,subtle=globalThis.crypto.subtle){
 const enc=new TextEncoder();
 for(let n=0;;n++)if(lead(hex(await subtle.digest('SHA-256',enc.encode(challenge+':'+n))))>=bits)return n;
}
const MESSAGES={
 pt:{working:'Preparando o envio…',sending:'Enviando…',ok:'Recebido. Guarde o identificador de envio para pedir a retirada: ',consent:'Marque o aceite para enviar.',
  extension:'Escolha um arquivo .md.',too_large:'Arquivo maior que o limite.',rate_limited:'Muitos envios agora. Tente mais tarde.',duplicate:'Este relatório já foi enviado.',
  unknown_installation:'A versão da Atena do relatório não é reconhecida.',invalid_report:'O relatório não passou na validação. Rode o comando de verificação da Atena.',
  not_reviewed:'O relatório precisa estar marcado como revisado.',no_consent:'O relatório precisa do aceite do texto de consentimento.',failed:'Não foi possível enviar agora.'},
 en:{working:'Preparing the upload…',sending:'Sending…',ok:'Received. Keep the submission id to ask for withdrawal: ',consent:'Tick the consent box to send.',
  extension:'Choose a .md file.',too_large:'File is larger than the limit.',rate_limited:'Too many submissions right now. Try later.',duplicate:'This report was already sent.',
  unknown_installation:'The report’s Atena version is not recognized.',invalid_report:'The report failed validation. Run the Atena check command.',
  not_reviewed:'The report must be marked as reviewed.',no_consent:'The report needs the consent text accepted.',failed:'Could not send right now.'}
};
export function attachKrForm(form,{lang='pt',fetchImpl=globalThis.fetch,subtle}={}){
 const m=MESSAGES[lang]??MESSAGES.pt,status=form.querySelector('[data-kr-status]'),say=t=>{if(status)status.textContent=t};
 const handler=async ev=>{
  ev.preventDefault();
  const file=form.elements.file?.files?.[0];
  if(!form.elements.consent?.checked)return say(m.consent);
  if(!file||!/\.md$/i.test(file.name))return say(m.extension);
  const button=form.querySelector('button');if(button)button.disabled=true;
  try{
   say(m.working);
   const c=await(await fetchImpl('/api/kr/challenge',{cache:'no-store'})).json();
   if(!c.ok)return say(m[c.code]??m.failed);
   const n=await solve(c.challenge,c.bits,subtle);
   say(m.sending);
   const data=new FormData();data.set('file',file);data.set('website',form.elements.website?.value??'');
   const r=await fetchImpl('/api/kr/submit',{method:'POST',body:data,headers:{'x-kr-pow':c.challenge+':'+n}});
   const out=await r.json().catch(()=>({}));
   say(out.ok?m.ok+out.submission_id:(m[out.code]??m.failed));
  }catch{say(m.failed)}
  finally{if(button)button.disabled=false}
 };
 form.addEventListener('submit',handler);
 return ()=>form.removeEventListener('submit',handler);
}
