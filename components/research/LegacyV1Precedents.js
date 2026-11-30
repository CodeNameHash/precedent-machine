import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import EvidenceDrawer from './EvidenceDrawer';
import styles from './AgreementTerms.module.css';

const groups = {agreement:'Agreement terms', protections:'Deal protection', regulatory:'Antitrust', closing:'Closing conditions'};

export default function LegacyV1Precedents({deal, selected, clearSelection}) {
  const router = useRouter();
  const linked = typeof router.query.legacyFinding === 'string' ? router.query.legacyFinding : '';
  const [query,setQuery] = useState(linked);
  useEffect(() => { if (linked) {setQuery(linked);setPage(1);setGroup('');} },[linked]);
  const [group,setGroup] = useState('');
  const [page,setPage] = useState(1);
  const [attempt,setAttempt] = useState(0);
  const [state,setState] = useState(null);
  const [opened,setOpened] = useState(null);
  const followed = useRef(null);
  const key = new URLSearchParams({view:'legacy-v1',deal:deal.id,q:query,group,page:String(page)}).toString();
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch('/api/research/seed?' + key,{cache:'no-store',signal:controller.signal});
        if (!response.ok) throw Error();
        const result = await response.json();
        if (!controller.signal.aborted) setState({key,result});
      } catch { if (!controller.signal.aborted) setState({key,error:true}); }
    },100);
    return () => { clearTimeout(timer); controller.abort(); };
  },[key,attempt]);
  useEffect(() => { if (selected) setOpened(null); },[selected]);
  const result = state?.key === key ? state.result : null;
  const error = state?.key === key && state.error;
  useEffect(() => {
    if (!linked) { followed.current = null; return; }
    if (followed.current === linked || query !== linked) return;
    const finding = result?.facts.find(item => item.id === linked);
    if (finding) { followed.current = linked; setOpened(finding); }
  },[linked,query,result]);
  return <section className={styles.release} id="historical-agreement-findings" aria-label="Historical agreement findings">
    <h3>Historical agreement findings</h3>
    <p className={styles.coverage}>{deal.precedent.legacyCount} historical coded outcomes. Each citation shows the excerpt attached to that outcome in the original review database.</p>
    <div className={styles.controls}>
      <label>Search historical findings<input type="search" value={query} maxLength={160} onChange={event=>{setPage(1);setQuery(event.target.value);setOpened(null);}}/></label>
      <label>Subject<select value={group} onChange={event=>{setPage(1);setGroup(event.target.value);setOpened(null);}}>
        <option value="">All subjects</option>{Object.entries(groups).map(([id,label])=><option key={id} value={id}>{label}</option>)}
      </select></label>
    </div>
    {error ? <p role="alert">Historical findings could not be loaded. <button type="button" onClick={()=>setAttempt(n=>n+1)}>Try again</button></p>
      : !result ? <p role="status">Loading historical findings…</p> : <>
        <p role="status" className={styles.coverage}>{result.matched} matching findings{result.matched>0 && ` · Page ${result.page} of ${Math.ceil(result.matched/result.pageSize)}`}</p>
        {result.facts.map(fact=><button key={fact.id} type="button" className={styles.term} aria-expanded={opened?.id===fact.id}
          onClick={()=>{clearSelection?.();setOpened(fact);}}>
          <span className={styles.kind}>{groups[fact.group]}{fact.code && ' · '+fact.code}</span>
          <strong>{fact.label}</strong><span className={styles.value}>{fact.value.length>240 ? fact.value.slice(0,237)+'…' : fact.value}</span>
        </button>)}
        {result.matched>result.pageSize && <nav aria-label="Historical finding pages" className={styles.controls}>
          <button type="button" disabled={result.page<=1} onClick={()=>{setPage(result.page-1);setOpened(null);}}>Previous page</button>
          <button type="button" disabled={result.page*result.pageSize>=result.matched} onClick={()=>{setPage(result.page+1);setOpened(null);}}>Next page</button>
        </nav>}
      </>}
    {opened && result && <EvidenceDrawer title="Historical extraction" onClose={()=>setOpened(null)}>
      <h3>{opened.label}</h3><strong>Historical coded outcome</strong><p style={{whiteSpace:'pre-line'}}>{opened.value}</p>
      <section className={styles.passage}><strong>Matched agreement excerpt · {result.signed}</strong><blockquote>{opened.quote}</blockquote>
        <a href={result.url+'#:~:text='+encodeURIComponent(opened.quote)} target="_blank" rel="noopener noreferrer">Read the SEC exhibit ↗</a>
      </section><Link prefetch={false} shallow href={{pathname:'/research/seed',query:{deal:deal.id,section:'legal-summary',legacyFinding:opened.id},hash:'historical-agreement-findings'}}>Link to this finding</Link><details><summary>Original record</summary><p>Provision {opened.provision}</p><p>Extraction {opened.id} · {opened.field}</p></details>
    </EvidenceDrawer>}
  </section>;
}
