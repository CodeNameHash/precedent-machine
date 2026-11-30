import Link from 'next/link';
import { useEffect, useState } from 'react';
import EvidenceDrawer from './EvidenceDrawer';
import styles from './AgreementTerms.module.css';

const familyName = key => key.toLowerCase().split('_').map(word => word === 'mae' ? 'MAE' : word).join(' ').replace(/^./, letter => letter.toUpperCase());

export default function PublishedPrecedent({ deal, selected, clearSelection, initialFamily, initialQuery }) {
  const [query, setQuery] = useState(initialQuery);
  const [filters, setFilters] = useState({q:initialQuery, family:initialFamily, page:1});
  const [response, setResponse] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [opened, setOpened] = useState(null);
  const params = new URLSearchParams({deal:deal.id, ...filters});
  const key = params.toString();
  const result = response?.key === key ? response.result : null;
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/research/published-agreement?' + key, {signal:controller.signal})
      .then(async res => {
        if (!res.ok) throw Error('Unavailable');
        const result = await res.json();
        if (!controller.signal.aborted) setResponse({key,result});
      })
      .catch(() => { if (!controller.signal.aborted) setResponse({key,result:{error:true}}); });
    return () => controller.abort();
  }, [key, attempt]);
  useEffect(() => { if (selected) setOpened(null); }, [selected]);
  function update(changes) {
    setOpened(null);
    setFilters(current => ({...current, page:1, ...changes}));
  }
  const pages = result && !result.error ? Math.ceil(result.matched/result.pageSize) : 0;
  return <section className={styles.release} aria-label="Published agreement analysis">
    <h3>Published agreement analysis</h3>
    <p className={styles.coverage}>{deal.precedent.publishedCount} published findings from the original Precedent Machine release.</p>
    <form className={styles.controls} onSubmit={event=>{event.preventDefault();update({q:query.trim()});}}>
      <label>Find a published finding<input type="search" value={query} maxLength={160} onChange={event=>setQuery(event.target.value)} /></label>
      <button type="submit">Search</button>
      <label>Provision family<select value={filters.family} onChange={event=>update({family:event.target.value})}>
        <option value="">All provision families</option>
        {(result?.families || response?.result?.families || []).filter(item=>item.count > 0).map(item=><option key={item.key} value={item.key}>{familyName(item.key)} ({item.count})</option>)}
      </select></label>
    </form>
    {!result ? <p role="status">Loading published findings…</p> : result.error ?
      <p role="alert">Published findings could not be loaded. <button type="button" onClick={()=>{setResponse(null);setAttempt(value=>value+1);}}>Try again</button></p>
      : <>
        <p className={styles.coverage} role="status">{result.matched} matching findings{pages > 0 && ' · Page ' + result.page + ' of ' + pages}</p>
        {result.facts.map(fact=><button type="button" className={styles.term} key={fact.id}
          aria-expanded={opened?.id === fact.id} onClick={()=>{clearSelection?.();setOpened(fact);}}>
          <span className={styles.kind}>{familyName(fact.family)} · {fact.section}</span>
          <strong>{fact.label}</strong><span className={styles.value}>{fact.statement}</span>
        </button>)}
        {pages > 1 && <nav aria-label="Published findings pages" className={styles.controls}>
          <button type="button" disabled={result.page<=1} onClick={()=>update({page:result.page-1})}>Previous page</button>
          <button type="button" disabled={result.page>=pages} onClick={()=>update({page:result.page+1})}>Next page</button>
        </nav>}
      </>}
    {opened && result?.url && <EvidenceDrawer title="Published finding" onClose={()=>setOpened(null)}>
      <h3>{opened.label}</h3><p>{opened.statement}</p>
      {opened.components.map((part,index)=><section className={styles.passage} key={part.id || index}>
        <strong>{part.label ? part.label + ' · ' : ''}Section {opened.section}</strong>
        <blockquote>{part.text}</blockquote>
        <small>UTF-8 bytes {part.start}–{part.end}</small>
         {Number.isSafeInteger(part.clauseOffset) && <Link prefetch={false}
          href={{pathname:'/research/agreement',query:{deal:deal.id,at:part.clauseOffset,end:part.end}}}>Read clause in context →</Link>}
        <a href={result.url + '#:~:text=' + encodeURIComponent(part.text)} target="_blank" rel="noopener noreferrer">Read SEC exhibit ↗</a>
      </section>)}
    </EvidenceDrawer>}
  </section>;
}
