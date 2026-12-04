// Página /conta/metricas (admin). HTML no servidor, sem script; o gráfico é um SVG simples.
const esc=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const MMR=[['calibrating','Calibrando','Calibrating'],['arauto','Arauto','Herald'],['guardiao','Guardião','Guardian'],['cruzado','Cruzado','Crusader'],['arconte','Arconte','Archon'],['lenda','Lenda','Legend'],['ancestral','Ancestral','Ancient'],['divino','Divino','Divine'],['imortal','Imortal','Immortal']];
const ELO=[['lt900','< 900'],['900_999','900–999'],['1000_1099','1000–1099'],['1100_1199','1100–1199'],['gte1200','1200+']];

export function flatten(e){
 const out=[];
 for(const [k,v] of Object.entries(e.metrics)){
  if(v===null||typeof v==='number'){out.push({key:k,value:v,suppressed:false});continue;}
  const hidden=new Set(v._suppressed??[]);
  for(const [sub,x] of Object.entries(v))if(sub!=='_suppressed')out.push({key:k+'.'+sub,value:x,suppressed:hidden.has(sub)});
 }
 return out;
}
export const read=(e,path)=>{const [k,sub]=path.split('.');const v=e.metrics[k];if(sub===undefined)return typeof v==='number'?v:null;return typeof v?.[sub]==='number'?v[sub]:null;};
// Faixas do MMR quando o jogo já as manda; senão, as da pontuação antiga (os dias antigos não são convertidos).
export function ranking(e){
 const measured=v=>v&&typeof v==='object'&&Object.keys(v).length>0;
 if(measured(e.metrics.mmr_buckets))return {scale:'mmr',map:e.metrics.mmr_buckets,rows:MMR};
 if(measured(e.metrics.rating_buckets))return {scale:'elo',map:e.metrics.rating_buckets,rows:ELO};
 return null;
}
// Segmentos da linha: quebra em dia sem valor, em dia faltando e quando o data_epoch muda (dados zerados). Dia parcial fica fora.
export function segments(snaps,key){
 const out=[];let current=[],prev=null;
 for(const s of snaps.filter(x=>!x.partial)){
  const value=read(s,key),gap=prev&&(Date.parse(s.period.day)-Date.parse(prev.period.day)>86400_000||(s.data_epoch??'')!==(prev.data_epoch??''));
  if((gap||value===null)&&current.length){out.push(current);current=[];}
  if(value!==null)current.push({day:s.period.day,value});
  prev=s;
 }
 if(current.length)out.push(current);
 return out;
}
function chart(snaps,key,L){
 const parts=segments(snaps,key),all=parts.flat();
 if(!all.length)return '<p class="muted">'+L('Sem medição no período.','Not measured in this period.')+'</p>';
 const w=640,h=140,pad=6,days=all.map(p=>Date.parse(p.day)),first=Math.min(...days),span=Math.max(...days)-first;
 const values=all.map(p=>p.value),lo=Math.min(0,...values),range=Math.max(...values)-lo||1;
 const x=p=>(span?pad+(Date.parse(p.day)-first)*(w-2*pad)/span:w/2).toFixed(1),y=p=>(h-pad-(p.value-lo)*(h-2*pad)/range).toFixed(1);
 const shapes=parts.map(s=>(s.length>1?'<polyline fill="none" stroke="currentColor" stroke-width="2" points="'+s.map(p=>x(p)+','+y(p)).join(' ')+'"/>':'')
  +s.map(p=>'<circle r="3" fill="currentColor" cx="'+x(p)+'" cy="'+y(p)+'"><title>'+p.day+': '+p.value+'</title></circle>').join('')).join('');
 return '<svg class="metrics-chart" viewBox="0 0 '+w+' '+h+'" role="img" aria-label="'+esc(key)+'">'+shapes+'</svg><p class="muted">'+all[0].day+' → '+all.at(-1).day+' · '+L('máximo','maximum')+' '+Math.max(...values)+'</p>';
}
// PLAN-MZ-ADMIN-PAINEL B-002. Discord is counted by the Central itself; players_24h comes from the newest game snapshot
// (a rolling window, so never from the last closed day) and is always shown with the time it was measured.
function peopleCards({latest,L,discord,now}){
 const none='<span class="muted">'+L('sem medição','not measured')+'</span>';
 const count=latest?.metrics.players_24h,measured=typeof count==='number';
 const at=measured?new Date(Date.parse(latest.generated_at)-3*3600_000).toISOString():'';
 const when=measured?'<span class="muted">'+L('medido em ','measured ')+at.slice(8,10)+'/'+at.slice(5,7)+' '+at.slice(11,16)+L(' (Brasília)',' (Brasília time)')+'</span>':'';
 const old=measured&&now-Date.parse(latest.generated_at)>3600_000?'<span class="muted">'+L('Mais de 1 h atrás: use Atualizar agora.','More than 1 h old: use Refresh now.')+'</span>':'';
 const cards=(discord?'<div><dt>'+L('Discord vinculado (conta Marizverso)','Discord linked (Marizverso account)')+'</dt><dd>'+discord.linked+' '+L('de','of')+' '+discord.total+' <span class="muted">'+L('contas confirmadas','verified accounts')+'</span></dd></div>':'')
  +'<div><dt>'+L('Jogaram nas últimas 24 h (Dota86)','Played in the last 24 h (Dota86)')+'</dt><dd>'+(measured?count+' '+when+old:none)+'</dd></div>';
 return '<dl class="metrics-kpis">'+cards+'</dl>';
}
export function metricsBody({snaps,L,configured,metric,notice,refreshForm,now,discord}){
 const closed=snaps.filter(s=>!s.partial),shown=closed.at(-1)??snaps.at(-1),latest=snaps.at(-1);
 const value=(v,hidden)=>hidden?'<span class="muted">'+L('oculto (poucos casos)','hidden (too few cases)')+'</span>':v===null||v===undefined?'<span class="muted">'+L('sem medição','not measured')+'</span>':String(v);
 const note=notice?'<p class="notice" role="status">'+esc(notice)+'</p>':'';
 const head='<p>'+L('Só números agregados. Área da administração.','Aggregated numbers only. Administration area.')+'</p><p class="notice">Dota86 · '+L('ambiente de teste: os dados podem ser zerados.','test environment: data may be reset.')+'</p>'+note
  +(configured?refreshForm:'<p class="muted">'+L('Consulta ao jogo não configurada neste servidor.','Game query is not configured on this server.')+'</p>');
 const people=peopleCards({latest,L,discord,now});
 if(!shown)return '<section>'+head+people+'<p>'+L('Sem dados ainda.','No data yet.')+'</p></section>';
 const hours=Math.round((now-Date.parse(latest.generated_at))/3600_000);
 const freshness=hours>72?L('parado','stopped'):hours>36?L('velho','stale'):L('em dia','fresh');
 const kpis=[['dau',L('Ativos no dia','Daily active')],['matches.pve',L('Combates PvE','PvE matches')],['funnel.first_pve_win',L('Novos que venceram 1 PvE','New players with a PvE win')]];
 const rows=flatten(shown),key=rows.some(r=>r.key===metric)?metric:'dau';
 const rank=ranking(shown);
 const rankHtml=rank?'<h2>'+(rank.scale==='mmr'?L('Faixas do MMR','MMR bands'):L('Faixas da pontuação','Rating bands'))+'</h2><table class="metrics-table"><tbody>'
  +rank.rows.map(([id,pt,en])=>'<tr><th scope="row">'+esc(en?L(pt,en):pt)+'</th><td>'+value(rank.map[id],(rank.map._suppressed??[]).includes(id))+'</td></tr>').join('')+'</tbody></table>':'';
 return '<section>'+head+'<p class="muted">'+L('Dia mostrado: ','Day shown: ')+shown.period.day+(shown.partial?' ('+L('em andamento','in progress')+')':'')+' · '+L('atualizado há ','updated ')+Math.max(0,hours)+' h'+L('',' ago')+' · '+freshness+'</p>'
  +people+'<p class="muted">'+L('Abaixo, os números do dia mostrado.','Below, numbers for the day shown.')+'</p>'
  +'<dl class="metrics-kpis">'+kpis.map(([k,label])=>'<div><dt>'+label+'</dt><dd>'+value(read(shown,k))+'</dd></div>').join('')+'</dl>'
  +'<h2>'+L('Série de 30 dias','30-day series')+': '+esc(key)+'</h2>'+chart(snaps,key,L)+rankHtml
  +'<h2>'+L('Todas as métricas do dia','All metrics for the day')+'</h2><table class="metrics-table"><tbody>'
  +rows.map(r=>'<tr><th scope="row"><a href="/conta/metricas?m='+encodeURIComponent(r.key)+'">'+esc(r.key)+'</a></th><td>'+value(r.value,r.suppressed)+'</td></tr>').join('')+'</tbody></table></section>';
}
