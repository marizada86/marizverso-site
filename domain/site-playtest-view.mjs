// L07 local presentation boundary. Uses the L06 domain only; never issues tokens or downloads.
const signedOut=()=>({state:'signed_out',canRequest:false,download:{eligible:false,available:false}});
export function createSitePlaytestView(domain,{launcherAvailable=false}={}){
 async function view(headers){
  const s=await domain.status(headers);
  if(!s.ok)return signedOut();
  const eligible=s.status==='approved'&&s.launcherEligible===true;
  return {state:s.status,canRequest:s.status==='not_applied',download:{eligible,available:eligible&&launcherAvailable===true}};
 }
 async function request(headers,consent){
  const decision=await domain.apply(headers,consent);
  return {accepted:decision.ok===true,view:await view(headers)};
 }
 return {view,request}; // no catalog/task/build method is exposed by the website boundary
}
// Domain projection for the app fixture only. Central native token authentication is a separate gate.
export async function launcherDomainFixture(domain,headers){
 const status=await domain.status(headers);
 if(!status.ok||status.status!=='approved'||status.launcherEligible!==true)return {available:false,reason:'APPROVAL_REQUIRED'};
 const catalog=await domain.catalog(headers),tasks=await domain.tasks(headers);
 if(!catalog.ok||!tasks.ok)return {available:false,reason:'UNAVAILABLE'};
 return {available:true,scope:'LOCAL_DOMAIN_FIXTURE_ONLY',games:catalog.rows.map(({id,name,version,platform})=>({id,name,version,platform})),tasks:tasks.rows.map(({id,title,cycle})=>({id,title,cycle}))};
}
