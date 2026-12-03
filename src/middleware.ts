import {NextRequest,NextResponse} from 'next/server';

// Hindi Tutor addresses people actually type: "Hindi tutor", "hindi-tutor", "HindiTutor", "hindi", with or without /ops.
const HINDI=/^\/(ops\/)?hindi(?:[\s_-]*tutor)?(\/.*)?$/i;
const CANONICAL=/^\/(ops\/)?hinditutor(\/|$)/;

export function middleware(req:NextRequest){
  let path=req.nextUrl.pathname;try{path=decodeURIComponent(path);}catch{/* keep it as it is */}
  const m=path.match(HINDI);
  if(m&&!CANONICAL.test(path)){const url=req.nextUrl.clone();url.pathname=`/${m[1]??''}hinditutor${m[2]??''}`;return NextResponse.redirect(url);}
  const headers=new Headers(req.headers);headers.set('x-page-path',req.nextUrl.pathname);return NextResponse.next({request:{headers}});
}
export const config={matcher:['/((?!_next/static|_next/image|favicon.ico).*)']};
