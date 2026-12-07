// Origem das Marizetes (D1 e D2, 07/12/2026). "Pago" é só o que entrou por pagamento real; todo o resto (renovação
// semanal, crédito manual, pagamento sintético) é "não pago". Nada é gravado: o saldo de cada origem é recalculado do
// extrato, que é imutável, na ordem em que as linhas entraram. paid + free é sempre o saldo da carteira.
const SYNTHETIC_PROVIDER='synthetic-in-process';

export function originBalances(db,userId){
 const rows=db.prepare(`SELECT l.id,l.delta,l.source,l.reference,l.reverses_id,r.provider,f.funding
  FROM wallet_ledger l
  LEFT JOIN payment_receipts r ON r.id=l.receipt_id
  LEFT JOIN dota86_wallet_purchases p ON p.debit_id=l.id
  LEFT JOIN dota86_conversion_funding f ON f.intent_id=p.intent_id
  WHERE l.user_id=? ORDER BY l.rowid`).all(userId);
 let free=0,paid=0;
 const spent=new Map(); // débito -> quanto saiu de cada origem, para o estorno devolver ao mesmo lugar
 for(const row of rows){
  if(row.source==='refund'){
   const back=spent.get(row.reverses_id);
   free+=back.free;paid+=back.paid;
  }else if(row.delta>0){
   if(row.source==='payment'&&row.provider!==SYNTHETIC_PROVIDER)paid+=row.delta;else free+=row.delta;
  }else{
   // Sai primeiro do não pago. Só a conversão paga e o reembolso de um Pix começam pelo pago.
   const amount=-row.delta,paidFirst=row.funding==='paid'||row.reference.startsWith('pix-refund:');
   const fromPaid=paidFirst?Math.min(amount,paid):amount-Math.min(amount,free),fromFree=amount-fromPaid;
   free-=fromFree;paid-=fromPaid;
   spent.set(row.id,{free:fromFree,paid:fromPaid});
  }
 }
 return {free,paid};
}
