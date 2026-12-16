import Link from 'next/link';
import {useRouter} from 'next/router';
import {useEffect,useMemo,useState} from 'react';
import {LawyerReadingAccount} from '../../storylines/components/storylines/LawyerReadingAccount';
import {adviserMatrix} from '../../storylines/components/storylines/LawyerAdvisersView';
import RegisteredProcessSources from './RegisteredProcessSources';
import {CombinedReadingSearch} from '../../storylines/components/storylines/CombinedReadingSearch';
import {VIEW_NAMES} from '../../storylines/lib/storylines/lawyer-reading-views';
import {restoreReadingPreview} from '../../storylines/lib/storylines/reading-page-payload';
import native from '../../storylines/components/storylines/prototype/EventConcepts.module.css';
import detailStyles from '../../storylines/components/storylines/LawyerEventDetails.module.css';
import search from '../../storylines/components/storylines/CombinedReadingSearch.module.css';
import css from './RegisteredProcessSection.module.css';

const styles={...native,root:native.root+' '+css.reader,withPanel:native.withPanel+' '+css.withPanel,
  main:native.main+' '+css.main,panel:native.panel+' '+css.panel,panelTabs:native.panelTabs+' '+css.panelTabs,panelBody:native.panelBody+' '+css.panelBody,pageHeader:native.pageHeader+' '+css.heading,
  healthWarningsMobile:native.healthWarningsMobile+' '+css.health};
const searchStyles={...native,...search,root:styles.root,main:styles.main,pageHeader:styles.pageHeader};
const names={...VIEW_NAMES,search:'Search process records'};

export default function RegisteredProcessSection({deal,view='timeline',event=null,rows=[],onRead,selected,onAdviserMatrix}) {
  const router=useRouter();
  const id=typeof deal==='string'?deal:deal?.id;
  const section=router.query.section==='advisers'?'advisers':'process';
  const kind=view==='search'?'search':'reading';
  const key=id+'-'+kind;
  const [loaded,setLoaded]=useState({});
  const [retry,setRetry]=useState(0);
  const state=loaded[key];
  useEffect(()=>{
    if(!id||state)return;
    const controller=new AbortController();
    async function load(){
      try{
        const response=await fetch('/api/research/storyline?'+new URLSearchParams({mode:'page',deal:id,kind,...(view==='process'?{initial:view}:{})}),
          {credentials:'same-origin',cache:'no-store',signal:controller.signal});
        if(!response.ok)throw Error('Reading unavailable.');
        const data=await response.json();
        const payload=data.reading?{account:restoreReadingPreview(data.reading)}:{metadata:data.metadata};
        if(!controller.signal.aborted)setLoaded(current=>({...current,[key]:payload}));
      }catch(error){
        if(!controller.signal.aborted)setLoaded(current=>({...current,[key]:{error:true}}));
      }
    }
    load();
    return ()=>controller.abort();
  },[id,kind,key,retry,state,view]);

  const account=state?.account;
  const matrix=useMemo(()=>{
    if(view!=='advisers'||!account)return null;
    const parties=account.dealName.split(' / ').map(value=>value.trim());
    return adviserMatrix(account.viewSelections?.advisers||[],parties[0],parties,account.dealName);
  },[account,view]);
  useEffect(()=>{if(matrix)onAdviserMatrix?.(matrix);},[matrix,onAdviserMatrix]);
  if(!Object.hasOwn(names,view))return <p role="alert">This deal view is unavailable.</p>;
  const query={deal:id,section};
  const route={pathname:'/research/seed',query};
  const paragraph=router.query.paragraph;
  const unavailable=event&&account&&!account.draft.events.some(row=>row.id===event);
  const invalidParagraph=paragraph!==undefined&&account&&(view!=='background'||typeof paragraph!=='string'
    ||!/^(?:0|[1-9]\d*)$/.test(paragraph)||Number(paragraph)>=account.demand.source_count);
  const href=next=>({pathname:route.pathname,query:{deal:id,section:'process',view:next}});
  return <section className={css.section} data-deal-view={view} aria-label={view==='advisers'?'Advisers by role and party':'Filing background analysis'}>
    {section!=='advisers'&&<nav className={css.tabs} aria-label="Deal views">{Object.entries(names).filter(([next])=>next!=='advisers'&&(next!=='search'||!account?.hideSearch)).map(([next,label])=>
      <Link key={next} href={href(next)} shallow scroll={false} prefetch={false} aria-current={view===next?'page':undefined}>{label}</Link>)}</nav>}
    {account&&!unavailable&&!invalidParagraph&&<RegisteredProcessSources key={view} rows={rows} view={view} account={account} selected={selected} onRead={onRead}/>}
    {invalidParagraph?<p role="alert">This passage is unavailable in this reading.</p>:!state?<p role="status">Loading {kind==='search'?'deal search':'deal storyline'}…</p>:state.error?<p role="alert">The saved reading could not be loaded. <button type="button"
      onClick={()=>{setLoaded(current=>{const updated={...current};delete updated[key];return updated;});setRetry(n=>n+1);}}>Try again</button></p>:unavailable?<p role="alert">This event is unavailable in this reading.</p>:
      kind==='search'?<CombinedReadingSearch embedded key={state.metadata.indexId} metadata={state.metadata} styles={searchStyles}/>:
      <LawyerReadingAccount embedded key={id} {...account} styles={styles} detailStyles={detailStyles}
        sourceMode="shared" view={view} initialEventId={event} notes={{available:false}} route={route}/>}

  </section>;
}
