// Nome legível das linhas do extrato. `product` só vem preenchido quando a linha é uma compra do Dota86 ou o estorno dela.
import {PERK_NAMES} from './dota86-perks.mjs';
const DOTA86_DAYS=Object.freeze({dota86_vip:30,dota86_vip_3m:90,dota86_vip_6m:180});
export function ledgerLabel(row,L){
 if(row.product==='dota86_diamonds'){
  const diamonds='Dotinha86 · '+L('Diamantes','Diamonds');
  return row.source==='refund'?L('Estorno','Refund')+' '+diamonds:diamonds;
 }
 if(Object.hasOwn(PERK_NAMES,row.product)){
  const perk='Dotinha86 · '+L(...PERK_NAMES[row.product]);
  return row.source==='refund'?L('Estorno','Refund')+' '+perk:perk;
 }
 if(!Object.hasOwn(DOTA86_DAYS,row.product))return row.source;
 const name=row.source==='refund'?L('Estorno Dotinha+','Dotinha+ refund'):'Dotinha+';
 return name+' · '+DOTA86_DAYS[row.product]+' '+L('dias','days');
}
