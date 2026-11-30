import {headers} from 'next/headers';
import {notFound,redirect} from 'next/navigation';
import {site,ORIGIN,EXPECTED_HOST} from '../../runtime-bridge.mjs';
import {RUTH_ORIGIN} from '../../runtime-config.mjs';
import Shell from '../shell.jsx';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export default async function Page({params,searchParams}){
 const p=await params,q=await searchParams,h=await headers();
 if(h.get('host')!==EXPECTED_HOST)notFound();
 const pathname='/'+(p.path??[]).map(encodeURIComponent).join('/');
 const query=new URLSearchParams();for(const [k,v] of Object.entries(q))for(const x of Array.isArray(v)?v:[v])if(typeof x==='string')query.append(k,x);
 const view=await(await site()).handle(new Request(ORIGIN+pathname+(query.size?'?'+query:''),{headers:h}),{viewOnly:true});
 // A route may answer with a redirect (e.g. production /ruth -> the real Ruth). Follow only internal paths or the fixed Ruth origin.
 if(view instanceof Response){const to=view.headers.get('location')??'';if((to.startsWith('/')&&!to.startsWith('//'))||to===RUTH_ORIGIN+'/')redirect(to);notFound();}
 if(!view?.title||view.status===404)notFound();
 return <Shell view={view}/>;
}
