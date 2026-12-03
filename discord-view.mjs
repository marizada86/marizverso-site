// HTML da página /discord/dotinha (SPEC-DISCORD-DOTINHA-20261203). O estilo vem de public/local.css.
const e=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const form=(action,button,variant)=>'<form method="post" action="'+action+'"><button class="'+variant+'">'+button+'</button></form>';

// account: null (sem sessão) | {state, name}. result: código de retorno do OAuth ou do desvínculo (?r=).
export function discordPage({L,account,result,inviteUrl}){
 const title=L('Discord do Dotinha86','Dotinha86 Discord');
 const privacy='<p class="muted">'+L('Guardamos só o ID e o nome do seu Discord, para liberar o cargo Membro no servidor Dotinha86 e permitir um Discord por conta. Desvincular apaga esses dados e tira o cargo.','We only keep your Discord ID and name, to give you the Membro role in the Dotinha86 server and to allow one Discord per account. Unlinking deletes that data and removes the role.')+' <a href="/privacidade">'+L('Política de Privacidade','Privacy Policy')+'</a></p>';
 const wrap=body=>({title,body:'<section class="auth-card">'+body+privacy+'</section>'});
 const alert=text=>'<p class="auth-error" role="alert">'+text+'</p>';
 const invite=inviteUrl
  ?'<p><a class="button secondary" href="'+e(inviteUrl)+'" rel="noreferrer">'+L('Entrar no servidor Dotinha86','Join the Dotinha86 server')+'</a></p>'
  :'<p>'+L('Peça o convite do servidor Dotinha86 à equipe.','Ask the team for the Dotinha86 server invite.')+'</p>';
 const intro='<p>'+L('Ligue sua conta Marizverso ao seu Discord para ver os canais da comunidade no servidor Dotinha86. O jogo não precisa disso.','Link your Marizverso account to your Discord to see the community channels in the Dotinha86 server. The game does not require this.')+'</p>';

 if(!account)return wrap(intro+'<p>'+L('Entre com a conta Marizverso (a mesma do jogo). Se ainda não tem, crie uma, confirme o e-mail e volte a este endereço.','Sign in with your Marizverso account (the one you use in the game). If you do not have one, create it, confirm your email and come back to this address.')+'</p><p><a class="button primary" href="/conta?tab=login">'+L('Entrar','Sign in')+'</a> <a class="button secondary" href="/conta?tab=register">'+L('Criar conta','Create account')+'</a></p>');
 if(account.state==='unverified')return wrap(intro+alert(L('Confirme o e-mail da sua conta para continuar.','Confirm your account email to continue.'))+'<p><a class="button primary" href="/conta">'+L('Minha Conta','My Account')+'</a></p>');

 const messages={
  cancelled:L('A autorização do Discord foi cancelada.','Discord authorization was cancelled.'),
  expired:L('A autorização expirou. Tente de novo na mesma aba.','The authorization expired. Try again in the same tab.'),
  failed:L('Não conseguimos falar com o Discord para confirmar seu acesso. Tente de novo em instantes.','We could not reach Discord to confirm your access. Try again shortly.'),
  too_many:L('Muitas tentativas seguidas. Aguarde alguns minutos.','Too many attempts. Wait a few minutes.'),
  in_use:L('Este Discord já está ligado a outra conta Marizverso. Desvincule lá primeiro, ou fale com a equipe.','This Discord account is already linked to another Marizverso account. Unlink it there first, or contact the team.'),
  other_discord:L('Sua conta já está ligada a outro Discord. Desvincule antes de ligar um novo.','Your account is already linked to another Discord account. Unlink it before linking a new one.'),
  unlink_failed:L('Não conseguimos tirar o cargo no Discord, então o vínculo continua. Tente de novo em instantes.','We could not remove the role in Discord, so the link is still there. Try again shortly.'),
 };
 const outside=alert(L('Você ainda não está no servidor Dotinha86. Entre, aceite as regras e volte aqui.','You are not in the Dotinha86 server yet. Join, accept the rules and come back.'))+invite;
 const rules=alert(L('Falta aceitar as regras no Discord. Abra o servidor Dotinha86, aceite as regras e volte aqui.','You still need to accept the rules in Discord. Open the Dotinha86 server, accept the rules and come back.'));
 const retry='<p><a class="button primary" href="/discord/dotinha">'+L('Conferir de novo','Check again')+'</a></p>';
 const message=messages[result]?alert(messages[result]):'';

 if(account.state==='unlinked'){
  const hint=result==='outside'?outside:result==='rules'?rules:message;
  const done=result==='unlinked'?'<p class="notice">'+L('Vínculo removido e cargo retirado.','Link removed and role taken away.')+'</p>':'';
  return wrap(intro+done+hint+'<p>'+L('Você já precisa estar no servidor e ter aceitado as regras.','You need to be in the server and to have accepted the rules.')+'</p>'+form('/actions/discord-link',L('Autorizar o Discord','Authorize Discord'),'primary'));
 }

 const who='<p>Discord: <strong>'+e(account.name)+'</strong></p>';
 const unlink=form('/actions/discord-unlink',L('Desvincular','Unlink'),'secondary');
 // O aviso do retorno só aparece quando acrescenta algo ao estado conferido agora.
 const extra=['other_discord','unlink_failed','in_use','cancelled','expired','too_many'].includes(result)?message:'';
 if(account.state==='linked')return wrap(extra+'<p class="notice"><strong>'+L('Vinculado.','Linked.')+'</strong> '+L('Você tem o cargo Membro no servidor Dotinha86.','You have the Membro role in the Dotinha86 server.')+'</p>'+who+unlink);
 const problem=account.state==='outside'?outside:account.state==='rules'?rules:account.state==='too_many'?alert(messages.too_many):alert(messages.failed);
 return wrap(extra+problem+who+retry+unlink);
}
