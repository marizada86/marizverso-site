'use client';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {useEffect,useRef} from 'react';
import {attachKrForm} from '../kr-client.mjs';
const links=[['/jogos','Jogos','Games'],['/acervo','Acervo','Collection'],['/apps','Apps','Apps'],['/roblox','Roblox','Roblox']];
const initial=name=>(Array.from(String(name??'').trim())[0]??'?').toUpperCase();
export default function Shell({view}){
 const router=useRouter(),main=useRef(null),menu=useRef(null),{title,body,me,balance,path,approved,lang,lab}=view,en=lang==='en',prefix=en?'/en':'',theme=path.split('/')[1]||'home';
 useEffect(()=>{document.documentElement.lang=en?'en':'pt-BR'},[en]);
 useEffect(()=>{
  const close=ev=>{const d=menu.current;if(!d?.open)return;if(ev.type==='keydown'?ev.key==='Escape':!d.contains(ev.target)){d.open=false;if(ev.type==='keydown')d.querySelector('summary')?.focus()}};
  document.addEventListener('click',close);document.addEventListener('keydown',close);
  return()=>{document.removeEventListener('click',close);document.removeEventListener('keydown',close)};
 },[]);
 useEffect(()=>{if(menu.current)menu.current.open=false},[path]);
 // Keep the current account section visible when the tab bar scrolls sideways on small screens.
 useEffect(()=>{const t=main.current?.querySelector('.account-sections [aria-current]');if(t)t.parentElement.scrollLeft=t.offsetLeft-t.parentElement.offsetLeft-16},[body]);
 // Envio de relatório da Atena (SPEC-034): liga o formulário da página /enviar-relatorio.
 useEffect(()=>{const f=main.current?.querySelector('form[data-kr-form]');if(!f)return;return attachKrForm(f,{lang:en?'en':'pt'})},[body,en]);
 const nav=approved?[...links,['/playtest','Playtest','Playtest']]:links;
 const active=href=>path===href||(href==='/roblox'&&theme==='roblox')||(href==='/acervo'&&['hqs','contos','historias','sistemas','modelagens-3d'].includes(theme));
 const ordinaryLink=(href,pt,english)=><Link key={href} href={prefix+href} aria-current={active(href)?'page':undefined} prefetch={false}>{en?english:pt}</Link>;
 function handleClick(ev){
  const b=ev.target.closest('[data-password-toggle]');
  if(b){const input=b.parentElement.querySelector('input');if(input){const show=input.type==='password';input.type=show?'text':'password';b.textContent=en?(show?'Hide':'Show'):(show?'Ocultar':'Mostrar');b.setAttribute('aria-pressed',String(show))}return}
  const a=ev.target.closest('a[href]');if(!a||ev.defaultPrevented||ev.button!==0||ev.metaKey||ev.ctrlKey||ev.shiftKey||ev.altKey||a.target||a.hasAttribute('download'))return;
  const u=new URL(a.href,location.href);if(u.origin!==location.origin||u.hash||u.pathname.startsWith('/api/')||/\.(?:png|webp|svg|glb|pdf)$/.test(u.pathname))return;
  ev.preventDefault();router.push(u.pathname+u.search);
 }
 const languages=<span className="lang" aria-label="Idioma / Language">{en?<Link href={path} prefetch={false} lang="pt-BR" hrefLang="pt-BR">PT</Link>:<strong aria-current="true">PT</strong>}<span aria-hidden="true">·</span>{en?<strong aria-current="true">EN</strong>:<Link href={'/en'+(path==='/'?'':path)} prefetch={false} lang="en" hrefLang="en">EN</Link>}</span>;
 const account=me?<details className="account-menu" ref={menu}>
  <summary aria-label={(en?'Account of ':'Conta de ')+me.name}><span className="avatar" aria-hidden="true">{initial(me.name)}</span><span className="account-name">{me.name}</span></summary>
  <div className="account-dropdown">
   <p className="who"><strong>{me.name}</strong><span>{me.email}</span></p>
   <Link href={prefix+'/conta'} prefetch={false} aria-current={path==='/conta'?'page':undefined}>{en?'My Account':'Minha Conta'}</Link>
   <Link href={prefix+'/carteira'} prefetch={false}>{en?'Wallet':'Carteira'}</Link>
   <form method="post" action={'/actions/signout'+(en?'?lang=en':'')}><button className="secondary">{en?'Sign out':'Sair'}</button></form>
  </div>
 </details>:<Link className="button primary signin" href={prefix+'/conta'} prefetch={false} aria-current={path==='/conta'?'page':undefined}>{en?'Sign in':'Entrar'}</Link>;
 return <>{lab&&<p className="lab-strip">{en?'Marizverso 2.0 test environment · fictional data only':'Ambiente de teste do Marizverso 2.0 · somente dados fictícios'}</p>}<header className={'site-header theme-'+theme}><Link className="brand" href={prefix+'/'} prefetch={false} aria-label="Marizverso"><img src="/marizverso-symbol.png" alt=""/>Marizverso</Link><nav aria-label={en?'Main menu':'Menu principal'}>{nav.map(x=>ordinaryLink(...x))}</nav><div className="right">{me&&<Link className="coin-link" href={prefix+'/carteira'} prefetch={false} aria-label={balance+' Marizetes'} title={balance+' Marizetes'}><img className="coin" src="/marizete-oficial.png" alt=""/>{balance}</Link>}{languages}{account}</div></header><main ref={main} lang={en?'en':'pt-BR'} className={path==='/conta'&&!me?'account-main':''}><h1>{title}</h1><div onClick={handleClick} dangerouslySetInnerHTML={{__html:body}}/></main></>;
}
