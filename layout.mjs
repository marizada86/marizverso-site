import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
const h=React.createElement;
const links=[['/jogos','Jogos','Games'],['/acervo','Acervo','Collection'],['/apps','Apps','Apps'],['/roblox','Roblox','Roblox']];
export function page(title,body,me,balance,path,approved,lang){
 const en=lang==='en',suffix=en?'/en':'',theme=path.split('/')[1]||'home';
 const nav=approved?[...links,['/playtest','Playtest','Playtest']]:links;
 const link=(href,pt,english)=>h('a',{key:href,href:suffix+href,'aria-current':(path===href||(href==='/acervo'&&['hqs','contos','historias','sistemas','modelagens-3d'].includes(theme)))?'page':undefined},en?english:pt);
 const top=h('header',{className:'site-header theme-'+theme},h('a',{className:'brand',href:suffix+'/'},h('img',{src:'/marizverso-symbol.png',alt:''}),'Marizverso'),h('nav',{'aria-label':en?'Menu':'Menu principal'},nav.map(x=>link(...x))),h('div',{className:'right'},me&&h('a',{className:'coin-link',href:suffix+'/carteira','aria-label':'Marizetes'},h('img',{className:'coin',src:'/marizete-oficial.png',alt:'Marizetes'}),String(balance)),h('span',null,'|'),h('a',{href:(en?'':'/en')+path,'aria-label':'Language / Idioma'},en?'EN':'PT'),link('/conta','Minha Conta','My Account')));
 return '<!doctype html>'+renderToStaticMarkup(h('html',{lang:en?'en':'pt-BR'},h('head',null,h('meta',{charSet:'utf-8'}),h('meta',{name:'viewport',content:'width=device-width,initial-scale=1'}),h('title',null,title+' | Marizverso'),h('link',{rel:'stylesheet',href:'/local.css'}),h('script',{src:'/local.js',defer:true})),h('body',null,top,h('main',{className:path==='/conta'&&!me?'account-main':''},h('p',{className:'notice'},'MARIZVERSO 2.0 • CANDIDATO LOCAL • somente dados fictícios.'),h('h1',null,title),h('div',{dangerouslySetInnerHTML:{__html:body}})))));
}
