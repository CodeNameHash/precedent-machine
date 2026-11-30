import { useEffect, useMemo, useState } from 'react';
import { fieldHits, fold, searchSources } from '../../lib/research/deal-record-search';
import styles from './SeedDealDetail.module.css';

const cached = new Map();
const sources = [['agreement','Signed agreement'],['events','Filing events'],['passages','Filing passages']];

function ResultGroup({title, items, onOpen}) {
  const [limit,setLimit] = useState(8);
  if (!items.length) return null;
  return <section className={styles.group} aria-label={title}>
    <h3>{title} <small>({items.length})</small></h3>
    <div className={styles.rows}>{items.slice(0,limit).map(item => {
      const body = <><span className={styles.fieldName}>{item.title}<small className={styles.synopsis}>{item.context}</small></span>
        <span className={styles.rowValue}>{item.summary}</span><span className={styles.rowEnd} aria-hidden="true">›</span></>;
      return item.href
        ? <a key={item.id} href={item.href} className={styles.fieldRow} onClick={event => {
          if (onOpen && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && event.button === 0) {
            event.preventDefault(); onOpen(item.href);
          }
        }}>{body}</a>
        : <button key={item.id} type="button" className={styles.fieldRow} onClick={() => onOpen(item.row)}>{body}</button>;
    })}</div>
    {limit < items.length && <button type="button" onClick={() => setLimit(limit+12)}>Show more {title.toLowerCase()}</button>}
  </section>;
}

export function DealRecordSearchResults({deal,rows,term,onRead,onNavigate}) {
  const needle = fold(term);
  const id = deal.id;
  const available = searchSources(id);
  const remote = (available.agreement || available.process) && needle.length >= 2 && needle.length <= 160;
  const key = id + '\u001f' + needle;
  const [response,setResponse] = useState(null);
  const [retry,setRetry] = useState(0);
  useEffect(() => {
    if (!remote || cached.has(key)) return undefined;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch('/api/research/deal-search?' + new URLSearchParams({deal:id,q:needle}),{signal:controller.signal});
        if (!res.ok) throw Error('Search unavailable');
        const data = await res.json();
        if (controller.signal.aborted) return;
        if (!data.unavailable.length) {
          if (cached.size >= 32) cached.delete(cached.keys().next().value);
          cached.set(key,data);
        }
        setResponse({key,data});
      } catch {
        if (!controller.signal.aborted) setResponse({key,error:true});
      }
    },220);
    return () => { clearTimeout(timer); controller.abort(); };
  },[remote,id,needle,key,retry]);
  const state = response?.key === key ? response : null;
  const data = remote && (cached.get(key) || state?.data);
  const fields = useMemo(() => fieldHits(rows,needle).filter(row => {
    if (row.sourceId !== 'precedent' || !data?.agreement?.length) return true;
    const legacy = row.id?.startsWith('legacy-v1-') && row.id.slice(10);
    return !data.agreement.some(hit => (legacy && hit.id.endsWith(legacy)) ||
      (fold(hit.title) === fold(row.label) && (fold(hit.summary) === fold(row.value) ||
        row.evidence?.some(e => e.quote && fold(e.quote).startsWith(fold(hit.summary).replace(/…$/,''))))));
  }).map(row => ({id:row.id,title:row.label,context:row.category,summary:row.value,row})),[rows,needle,data]);
  const pending = remote && !state?.error && !data;
  const unavailable = state?.error ? ['Additional deal sources'] : data?.unavailable || [];
  const total = fields.length + sources.reduce((n,[code]) => n + (data?.[code]?.length || 0),0);
  return <div aria-label="Deal search results">
    <ResultGroup key={key+'fields'} title="Recorded fields" items={fields} onOpen={onRead}/>
    {sources.map(([code,title]) => <ResultGroup key={key+code} title={title} items={data?.[code] || []} onOpen={onNavigate}/>)}
    {pending && <p role="status">Searching deal sources…</p>}
    {!remote && (available.agreement || available.process) && (needle.length < 2 || needle.length > 160) &&
      <p>Use 2–160 characters to search the signed agreement or filing record.</p>}
    {!!unavailable.length && <p role="status">{unavailable.join(' and ')} temporarily unavailable.{' '}
      <button type="button" onClick={() => {setResponse(null);setRetry(retry+1);}}>Retry</button></p>}
    {!pending && !unavailable.length && !total && <p>No matching deal records.</p>}
  </div>;
}

export default DealRecordSearchResults;
