import {RUTH_ORIGIN} from './runtime-config.mjs';
import {readFileSync} from 'node:fs';
const story=JSON.parse(readFileSync(new URL('./story-public.json',import.meta.url),'utf8'));
const d=JSON.parse(readFileSync(new URL('./public-content.json',import.meta.url),'utf8'));
const e=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const img=(src,name,cls='')=>src?'<img class="'+cls+'" src="'+e(src)+'" alt="'+e(name)+'" loading="lazy">':'<div class="type-cover" aria-hidden="true">'+e(name)+'</div>';
const locale=(p,lang)=>lang==='en'?'/en'+p:p;
const link=(href,text)=>'<a href="'+e(href)+'">'+e(text)+'</a>';
const labels={pt:{all:'Todos',hqs:'HQs',contos:'Contos',sistemas:'Sistemas RPG',impressao:'Modelos para Impressão 3D',modelos:'Modelos 3D'},en:{all:'All',hqs:'Comics',contos:'Stories',sistemas:'RPG Systems',impressao:'Models for 3D Printing',modelos:'3D Models'}};
function card(x,lang){return '<article class="catalog-card"><a href="'+e(locale(x.href,lang))+'">'+img(x.image,x.name)+'<h2>'+e(x.name)+'</h2><span>'+e(labels[lang][x.category])+'</span></a></article>'}
export function content(path,lang,query){
 const en=lang==='en',L=(pt,eng)=>en?eng:pt,back=link(locale('/acervo/',lang),L('Voltar ao Acervo','Back to Collection'));
 if(path==='/apps')return {title:'Apps',body:'<div class="public-grid apps-grid"><article class="catalog-card"><a href="'+RUTH_ORIGIN+'/"><img src="/apps/ruth.png" alt="Ruth" loading="lazy"><h2>Ruth</h2><span>'+L('Gestão de campanhas e fichas de RPG','RPG campaign and character sheet management')+'</span></a></article></div><p>'+L('Entre na Ruth com a sua conta Marizverso.','Sign in to Ruth with your Marizverso account.')+'</p>'};
 if(path==='/jogos')return {title:L('Jogos','Games'),body:'<div class="public-grid games-grid">'+d.games.map(g=>'<article class="catalog-card">'+img(g.image,g.name)+'<h2>'+e(g.name)+'</h2><span>PC · Windows</span><p>'+link(g.url,'GitHub')+'</p></article>').join('')+'</div>'};
 if(path==='/acervo'||['/hqs','/contos','/historias','/sistemas','/modelagens-3d'].includes(path)){
  const alias={'/hqs':'hqs','/contos':'contos','/historias':'contos','/sistemas':'sistemas','/modelagens-3d':'all-models'}[path];
  const selected=alias??(Object.hasOwn(labels[lang],query.get('categoria'))?query.get('categoria'):'all');
  const filters=Object.entries(labels[lang]).map(([k,v])=>'<a class="filter'+(k===selected?' active':'')+'" '+(k===selected?'aria-current="page"':'')+' href="'+e(locale('/acervo/',lang)+(k==='all'?'':'?categoria='+k))+'">'+e(v)+'</a>').join('');
  return {title:L('Acervo','Collection'),body:'<nav class="filters" aria-label="'+L('Categorias','Categories')+'">'+filters+'</nav><div class="public-grid">'+(selected==='all-models'?[...d.silmarillionModels,...d.acervo.filter(x=>x.category==='modelos')]:d.acervo.filter(x=>selected==='all'||x.category===selected)).map(x=>card(x,lang)).join('')+'</div>'};
 }
 if(path==='/roblox')return {title:'Roblox',body:'<div class="public-grid games-grid">'+d.robloxGames.map(g=>'<article class="catalog-card">'+img(g.image[lang],g.name)+'<h2>'+e(g.name)+'</h2><span>'+e(g.meta[lang])+'</span><p>'+link(g.url,g.link[lang])+'</p>'+(g.extras?'<p class="card-extras">'+g.extras.map(x=>link(x.url,x.label)).join(' · ')+'</p>':'')+'</article>').join('')+'</div>'};
 if(path==='/roblox/nottblox'){
  const t=d.roblox.copy[lang],gallery=(heading,entries)=>'<section class="portfolio"><h2>'+e(heading)+'</h2><div class="portfolio-grid">'+entries.map(([f,n])=>'<figure class="portfolio-card">'+img('/roblox-assets/'+f,n)+'<figcaption>'+e(n)+'</figcaption></figure>').join('')+'</div></section>';
  return {title:'Nottblox',body:link(locale('/roblox/',lang),L('Voltar ao Roblox','Back to Roblox'))+'<section class="roblox-hero"><p>'+e(t.intro)+'</p>'+img('/roblox-assets/capa.png',t.coverAlt)+'</section>'+gallery(t.characters,d.roblox.models)+gallery(t.places,t.entries)};
 }
 if(path==='/hqs/nottgard')return {title:'Nottgard — Uma Noite Sem Fim',body:back+'<section><img class="detail-cover" src="/hqs/nottgard/cover.webp" alt="Nottgard"><p>'+L('Arco 01. Índice da edição existente; leitores completos permanecem na coleção original.','Arc 01. Existing edition index; full readers remain in the original collection.')+'</p><ol>'+d.chapters.map(c=>'<li>'+link(locale('/hqs/nottgard/'+c.slug+'/',lang),c.label+' — '+c.title)+'</li>').join('')+'</ol></section>'};
 if(path.startsWith('/hqs/nottgard/')){
  const slug=path.slice('/hqs/nottgard/'.length),item=d.chapters.find(c=>c.slug===slug);
  if(item||['prologo-r3','acervo-anterior'].includes(slug))return {title:item?.title??slug,body:link(locale('/hqs/nottgard/',lang),L('Todos os capítulos','All chapters'))+'<section><p>'+L('O leitor completo deste capítulo chega em breve.','The full reader for this chapter is coming soon.')+'</p>'+link('https://marizverso.com'+locale('/hqs/nottgard/'+slug+'/',lang),L('Abrir edição existente','Open existing edition'))+'</section>'};
 }
 if(path==='/historias/lucas-e-pampas'||path==='/contos/lucas-e-pampas'){
  const pov=query.get('pov')==='lucas'?'lucas':'pampas',base=locale('/historias/lucas-e-pampas/',lang);
  return {title:'Lucas e Pampas',body:back+'<section><img class="detail-cover" src="/pampas-e-lucas-cover.png" alt="Lucas e Pampas"><p>'+L('Texto original em português.','Original story in Portuguese.')+'</p><nav class="filters">'+link(base+'?pov=pampas','Pampas')+link(base+'?pov=lucas','Lucas')+'</nav><article lang="pt-BR" class="story">'+story[pov].map(line=>'<p>'+(line.speaker?'<strong>'+e(line.speaker)+': </strong>':'')+e(line.text)+'</p>').join('')+'</article></section>'};
 }

 if(path==='/sistemas/a-vontade-do-fogo')return {title:'A Vontade do Fogo',body:back+'<section><h2>'+L('Livro do Jogador','Player’s book')+'</h2><p>'+L('Aqui serão organizados os materiais, regras e referências do sistema para jogadores e mestres.','This is where the system’s materials, rules and references for players and game masters will be organized.')+'</p>'+link('https://marizverso.com'+locale('/sistemas/a-vontade-do-fogo/',lang),L('Página existente','Existing page'))+'</section>'};
 if(path==='/modelagens-3d/silmarillion-rpg')return {title:'Silmarillion RPG',body:back+'<div class="public-grid">'+d.silmarillionModels.map(x=>card(x,lang)).join('')+'</div>'};
 if(path.startsWith('/modelagens-3d/')){
  const item=d.models.find(m=>m.id===path.slice('/modelagens-3d/'.length));
  if(item)return {title:item.name,body:back+'<div class="portfolio-grid">'+item.views.map((v,i)=>'<figure class="portfolio-card">'+img(v,item.name)+'<figcaption>'+L(['Frente','Costas','Esquerda','Direita'][i],['Front','Back','Left','Right'][i])+'</figcaption></figure>').join('')+'</div><p>'+link('https://marizverso.com'+locale('/modelagens-3d/'+item.id+'/',lang),L('Visualizador 3D existente','Existing 3D viewer'))+'</p>'};
 }
 return null;
}
