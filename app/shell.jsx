'use client';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {useEffect,useRef} from 'react';
const links=[['/jogos','Jogos','Games'],['/acervo','Acervo','Collection'],['/apps','Apps','Apps'],['/roblox','Roblox','Roblox']];
export default function Shell({view}){
 const router=useRouter(),main=useRef(null),{title,body,me,balance,path,approved,lang}=view,en=lang==='en',prefix=en?'/en':'',theme=path.split('/')[1]||'home';
 useEffect(()=>{document.documentElement.lang=en?'en':'pt-BR'},[en]);
 const nav=approved?[...links,['/playtest','Playtest','Playtest']]:links;
 const active=href=>path===href||(href==='/acervo'&&['hqs','contos','historias','sistemas','modelagens-3d'].includes(theme));
 const ordinaryLink=(href,pt,english)=><Link key={href} href={prefix+href} aria-current={active(href)?'page':undefined} prefetch={false}>{en?english:pt}</Link>;
 function handleClick(ev){
  const b=ev.target.closest('[data-password-toggle]');
  if(b){const input=b.parentElement.querySelector('input');if(input){const show=input.type==='password';input.type=show?'text':'password';b.textContent=en?(show?'Hide':'Show'):(show?'Ocultar':'Mostrar');b.setAttribute('aria-pressed',String(show))}return}
  const a=ev.target.closest('a[href]');if(!a||ev.defaultPrevented||ev.button!==0||ev.metaKey||ev.ctrlKey||ev.shiftKey||ev.altKey||a.target||a.hasAttribute('download'))return;
  const u=new URL(a.href,location.href);if(u.origin!==location.origin||u.hash||u.pathname.startsWith('/api/')||/\.(?:png|webp|svg|glb|pdf)$/.test(u.pathname))return;
  ev.preventDefault();router.push(u.pathname+u.search);
 }
 return <><header className={'site-header theme-'+theme}><Link className="brand" href={prefix+'/'} prefetch={false}><img src="/marizverso-symbol.png" alt=""/>Marizverso</Link><nav aria-label={en?'Main menu':'Menu principal'}>{nav.map(x=>ordinaryLink(...x))}</nav><div className="right">{me&&<Link className="coin-link" href={prefix+'/carteira'} prefetch={false} aria-label="Marizetes"><img className="coin" src="/marizete-oficial.png" alt="Marizetes"/>{balance}</Link>}<span>|</span><Link href={(en?'':'/en')+path} aria-label="Language / Idioma" prefetch={false}>{en?'EN':'PT'}</Link>{ordinaryLink('/conta','Minha Conta','My Account')}</div></header><main ref={main} lang={en?'en':'pt-BR'} className={path==='/conta'&&!me?'account-main':''}><p className="notice">{en?'MARIZVERSO 2.0 • LOCAL CANDIDATE • fictional data only.':'MARIZVERSO 2.0 • CANDIDATO LOCAL • somente dados fictícios.'}</p><h1>{title}</h1><div onClick={handleClick} dangerouslySetInnerHTML={{__html:body}}/></main></>;
}
