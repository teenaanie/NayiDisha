'use client';
import Link from 'next/link';
import {usePathname} from 'next/navigation';
import {useEffect,useState} from 'react';
import {Icon,SeedlingArt} from './dashboard-icon';
import {GroupedNav,OPS_MENU,flatItems} from '../menu';
const links = flatItems(OPS_MENU);
const isActive=(path:string,href:string)=>href==='/ops'?path===href:(path.startsWith(href)||(href==='/ops/employers'&&path==='/ops/new-employer')||(href==='/ops/partners'&&path==='/ops/new-partner'));
export function OpsShell({children,role}:{children:React.ReactNode;role:string}) {
 const path=usePathname(); const [open,setOpen]=useState(false);const [query,setQuery]=useState('');
 useEffect(()=>{setOpen(false);setQuery('');},[path]);
 const results=query.trim()?links.filter(([,label])=>label.toLowerCase().includes(query.trim().toLowerCase())):[];
 return <div className="nd-shell"><a className="nd-skip" href="#ops-content">Skip to content</a><aside id="ops-mobile-nav" className={`nd-sidebar ${open?'is-open':''}`}><Link href="/ops" className="nd-brand"><span className="nd-sun">☀</span><strong>NayiDisha</strong><small>Jobs. Skills. Better Futures.</small></Link><GroupedNav groups={OPS_MENU} label="Operations navigation" isActive={h=>isActive(path,h)} onNavigate={()=>setOpen(false)}/><Link className="nd-help" href="/demo"><SeedlingArt/><p>Inclusive talent.<br/>Brighter tomorrows.</p></Link></aside><div className="nd-workspace"><header className="nd-topbar"><button className="btn nd-menu" aria-expanded={open} aria-controls="ops-mobile-nav" onClick={()=>setOpen(!open)}>{open?'Close menu':'Menu'}</button><div className="nd-search"><Icon name="search"/><input aria-label="Find an operations page" placeholder="Find employers, candidates, jobs, reports…" value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Escape')setQuery('');}}/>{query&&<div className="nd-search-results" role="region" aria-label="Page search results">{results.length?results.map(([href,label])=><Link href={href} key={href} onClick={()=>setQuery('')}>{label} <span>→</span></Link>):<p>No pages found. Try “jobs” or “candidates”.</p>}</div>}</div><Link className="nd-notifications" href="/ops#attention" aria-label="View items needing attention"><Icon name="bell"/></Link><Link href="/demo" className="nd-profile" aria-label="Open demo identities and account controls"><span className="nd-avatar">{role==='ADMIN'?'A':'O'}</span><span><strong>{role==='ADMIN'?'Administrator':'Operations'}</strong><small>Operations workspace</small></span><span>⌄</span></Link></header><div id="ops-content" tabIndex={-1}>{children}</div></div></div>;
}
