import {NextResponse} from 'next/server';
import {FORM_ACTION} from './form-action.mjs';
export function proxy(request){
 const path=request.nextUrl.pathname;
 if(path.startsWith('/_next/')||path.startsWith('/api/')||path.startsWith('/actions/')||/\.[a-z0-9]+$/i.test(path))return NextResponse.next();
 const nonce=Buffer.from(crypto.randomUUID()).toString('base64');
 const csp="default-src 'none'; script-src 'self' 'nonce-"+nonce+"' 'strict-dynamic'; style-src 'self' 'nonce-"+nonce+"'; img-src 'self' data:; connect-src 'self'; font-src 'self'; "+FORM_ACTION+"; base-uri 'none'; frame-ancestors 'none'";
 const headers=new Headers(request.headers);headers.set('x-nonce',nonce);headers.set('Content-Security-Policy',csp);
 const response=NextResponse.next({request:{headers}});response.headers.set('Content-Security-Policy',csp);response.headers.set('Cache-Control','no-store');return response;
}
export const config={matcher:['/((?!_next/static|_next/image|favicon.ico).*)']};
