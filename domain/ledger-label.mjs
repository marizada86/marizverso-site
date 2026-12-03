// Nome legível das linhas do extrato. `product` só vem preenchido quando a linha é uma compra do Dota86 ou o estorno dela.
const DOTA86_DAYS=Object.freeze({dota86_vip:30,dota86_vip_3m:90,dota86_vip_6m:180});
export function ledgerLabel(row,L){
 if(!Object.hasOwn(DOTA86_DAYS,row.product))return row.source;
 const name=row.source==='refund'?L('Estorno Dotinha+','Dotinha+ refund'):'Dotinha+';
 return name+' · '+DOTA86_DAYS[row.product]+' '+L('dias','days');
}
