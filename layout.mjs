import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {LAB_NOTICE} from './runtime-config.mjs';
const h=React.createElement;
// Same header as app/shell.jsx, for pages rendered outside Next (e.g. authenticator setup).
const links=[['/jogos','Jogos','Games'],['/acervo','Acervo','Collection'],['/apps','Apps','Apps'],['/roblox','Roblox','Roblox']];
const initial=name=>(Array.from(String(name??'').trim())[0]??'?').toUpperCase();
export function page(title,body,me,balance,path,approved,lang){
 const en=lang==='en',suffix=en?'/en':'',theme=path.split('/')[1]||'home';
 const nav=approved?[...links,['/playtest','Playtest','Playtest']]:links;
 const link=(href,pt,english)=>h('a',{key:href,href:suffix+href,'aria-current':(path===href||(href==='/roblox'&&theme==='roblox')||(href==='/acervo'&&['hqs','contos','historias','sistemas','modelagens-3d'].includes(theme)))?'page':undefined},en?english:pt);
 const languages=h('span',{className:'lang','aria-label':'Idioma / Language'},en?h('a',{href:path,hrefLang:'pt-BR'},'PT'):h('strong',{'aria-current':'true'},'PT'),h('span',{'aria-hidden':'true'},'·'),en?h('strong',{'aria-current':'true'},'EN'):h('a',{href:'/en'+(path==='/'?'':path),hrefLang:'en'},'EN'));
 const account=me?h('details',{className:'account-menu'},
  h('summary',{'aria-label':(en?'Account of ':'Conta de ')+me.name},h('span',{className:'avatar','aria-hidden':'true'},initial(me.name)),h('span',{className:'account-name'},me.name)),
  h('div',{className:'account-dropdown'},h('p',{className:'who'},h('strong',null,me.name),h('span',null,me.email)),h('a',{href:suffix+'/conta'},en?'My Account':'Minha Conta'),h('a',{href:suffix+'/carteira'},en?'Wallet':'Carteira'),h('form',{method:'post',action:'/actions/signout'+(en?'?lang=en':'')},h('button',{className:'secondary'},en?'Sign out':'Sair')))):h('a',{className:'button primary signin',href:suffix+'/conta'},en?'Sign in':'Entrar');
 const top=h('header',{className:'site-header theme-'+theme},h('a',{className:'brand',href:suffix+'/','aria-label':'Marizverso'},h('img',{src:'/marizverso-symbol.png',alt:''}),'Marizverso'),h('nav',{'aria-label':en?'Main menu':'Menu principal'},nav.map(x=>link(...x))),h('div',{className:'right'},me&&h('a',{className:'coin-link',href:suffix+'/carteira','aria-label':balance+' Marizetes',title:balance+' Marizetes'},h('img',{className:'coin',src:'/marizete-oficial.png',alt:''}),String(balance)),languages,account));
 const strip=LAB_NOTICE&&h('p',{className:'lab-strip'},en?'Marizverso 2.0 test environment · fictional data only':'Ambiente de teste do Marizverso 2.0 · somente dados fictícios');
 return '<!doctype html>'+renderToStaticMarkup(h('html',{lang:en?'en':'pt-BR'},h('head',null,h('meta',{charSet:'utf-8'}),h('meta',{name:'viewport',content:'width=device-width,initial-scale=1'}),h('title',null,title+' | Marizverso'),h('link',{rel:'stylesheet',href:'/local.css'}),h('script',{src:'/local.js',defer:true})),h('body',null,strip,top,h('main',{className:path==='/conta'&&!me?'account-main':''},h('h1',null,title),h('div',{dangerouslySetInnerHTML:{__html:body}})))));
}
