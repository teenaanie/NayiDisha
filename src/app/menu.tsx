'use client';
import Link from 'next/link';
import {Icon} from './ops/dashboard-icon';

/** One menu entry: [href, label, icon]. */
export type MenuItem=readonly [string,string,string];
/** A titled group of menu entries. `fold` groups are rarely used: they start closed unless the page you are on is inside. */
export type MenuGroup={title?:string;items:MenuItem[];fold?:boolean};

/**
 * The staff menu (operations and administrators). Every page that was in the old flat list is still here, under one of six
 * names that say what it is for: People, Jobs & hiring, Practice coaches, Money, Trust & safety, and Settings & tools.
 */
export const OPS_MENU:MenuGroup[]=[
 {items:[['/ops','Dashboard','home'],['/ops/reports','Reports','chart']]},
 {title:'People',items:[['/ops/candidates','Candidates','users'],['/ops/employers','Employers','building'],['/ops/partners','Partners','users'],['/ops/whatsapp-invites','WhatsApp invites','link'],['/ops/staff','Staff access','users']]},
 {title:'Jobs & hiring',items:[['/ops/jobs','Jobs','job'],['/ops/matches','Job matches','spark'],['/ops/applications','Applications','file'],['/ops/replacements','Replacements','shield']]},
 {title:'Practice coaches',items:[['/ops/conversations','Conversation coach','spark'],['/ops/hinditutor','Hindi Tutor','spark'],['/ops/simulations','Sales practice','chart'],['/ops/assessments','Assessments','file']]},
 {title:'Money',items:[['/ops/credit-requests','Credit requests','file'],['/ops/attribution','Referrals','link']]},
 {title:'Trust & safety',fold:true,items:[['/ops/exceptions','Exceptions','alert'],['/ops/fraud','Fraud review','alert'],['/ops/data-requests','Data requests','lock'],['/ops/audit','Audit trail','file']]},
 {title:'Settings & tools',fold:true,items:[['/ops/configurations','Configurations','settings'],['/ops/manage','Manage & catalogue','settings'],['/ops/ai-usage','AI usage','chart'],['/ops/ai-training','AI training','spark'],['/ops/simulated-candidates','Simulated candidates','users']]},
];

/** The platform overview menu: which workspace to open. */
export const PLATFORM_MENU:MenuGroup[]=[
 {items:[['/','Platform overview','home']]},
 {title:'Workspaces',items:[['/ops','Operations','settings'],['/employer','Employer','building'],['/partner','Partner','users'],['/finance','Finance','chart'],['/wa','Candidate journey','heart']]},
 {title:'Practice coaches',items:[['/roleplay','Sales practice coach','spark'],['/converse','Conversation coach','spark'],['/ops/hinditutor','Hindi Tutor','spark']]},
 {title:'Help & access',items:[['/demo','Demo identities','users'],['/sign-in','Sign in / out','lock']]},
];

/** How each role's own menu is split. Labels are the tab labels; any tab not listed lands in a last, untitled group so no page is ever lost. */
const SPLITS:Record<string,[string|undefined,string[]][]>={
 employer:[[undefined,['Dashboard']],['Hiring',['Jobs','Interviews & onboarding','Outcomes']],['Account & billing',['My organisation','Billing & credits','Credit requests']]],
 partner:[[undefined,['Dashboard']],['Candidates',['My candidates','QR sites','Job alerts']],['Rewards',['Rewards']],['Account',['My organisation','Conduct rules']]],
 wa:[['Journey',['WhatsApp journey','My profile','My applications','Job suggestions']],['Practice',['Sales practice']],['Messages & settings',['Alerts & messages','Profile & preferences','My data']]],
 roleplay:[['Practise',['Practice','My attempts']],['Review',['Review queue','Team analytics']],['Set up',['Scenario builder','Demo accounts']]],
};
export function groupTabs(section:string,items:MenuItem[]):MenuGroup[]{
 const split=SPLITS[section];if(!split)return [{items}];
 const used=new Set<string>();
 const groups:MenuGroup[]=split.map(([title,labels])=>({title,items:labels.flatMap(l=>{const it=items.find(i=>i[1]===l);if(it)used.add(it[0]);return it?[it]:[];})})).filter(g=>g.items.length);
 const rest=items.filter(i=>!used.has(i[0]));
 return rest.length?[...groups,{items:rest}]:groups;
}

export function flatItems(groups:MenuGroup[]):MenuItem[]{return groups.flatMap(g=>g.items);}

/** The grouped navigation list: a heading per group, then its links. */
export function GroupedNav({groups,label,isActive,href=(h:string)=>h,onNavigate,prefetch}:{groups:MenuGroup[];label:string;isActive:(href:string)=>boolean;href?:(h:string)=>string;onNavigate?:()=>void;prefetch?:boolean}){
 const link=([h,text,icon]:MenuItem)=><Link key={h} {...(prefetch===false?{prefetch:false}:{})} href={href(h)} aria-current={isActive(h)?'page':undefined} onClick={onNavigate}><Icon name={icon}/>{text}</Link>;
 return <nav className="nd-grouped" aria-label={label}>{groups.map((g,i)=>{
  const inside=g.items.some(([h])=>isActive(h));
  if(g.fold&&g.title)return <details key={g.title} className="nd-nav-group nd-nav-fold" open={inside||undefined}><summary>{g.title}</summary><div className="nd-nav-links">{g.items.map(link)}</div></details>;
  return <div key={g.title||i} className="nd-nav-group" role={g.title?'group':undefined} aria-label={g.title}>{g.title&&<div className="nd-nav-title" aria-hidden="true">{g.title}</div>}<div className="nd-nav-links">{g.items.map(link)}</div></div>;
 })}</nav>;
}
