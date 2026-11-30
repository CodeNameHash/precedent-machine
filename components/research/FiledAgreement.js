import Link from 'next/link';
import { useRouter } from 'next/router';
import { useEffect, useRef, useState } from 'react';
import styles from './FiledAgreement.module.css';

export default function FiledAgreement({dealId}) {
  const router = useRouter();
  const {at,end,documentQuery=''} = router.query;
  const params = new URLSearchParams({deal:dealId});
  if (typeof at === 'string') params.set('at',at);
  if (typeof end === 'string') params.set('end',end);
  if (documentQuery) params.set('q',documentQuery);
  const key = params.toString();
  const [state,setState] = useState(null);
  useEffect(()=>{
    const controller = new AbortController();
    fetch('/api/research/agreement?'+key,{signal:controller.signal,cache:'no-store'})
      .then(async response=>({key,record:response.ok ? await response.json():null}))
      .then(value=>{if (!controller.signal.aborted) setState(value);})
      .catch(()=>{if (!controller.signal.aborted) setState({key,record:null});});
    return ()=>controller.abort();
  },[key]);
  if (state?.key !== key) return <p role="status">Loading filed agreement…</p>;
  if (!state.record) return <p role="alert">This filing or passage is unavailable.</p>;
  return <FilingText record={state.record} query={documentQuery}/>;
}

function excerpt(text, query) {
  if(!query) return text;
  const parts=[], lower=text.toLowerCase(), needle=query.toLowerCase();
  let last=0, position=lower.indexOf(needle);
  while(position>=0) {
    parts.push(text.slice(last,position),<mark key={position}>{text.slice(position,position+query.length)}</mark>);
    last=position+query.length;
    position=lower.indexOf(needle,last);
  }
  parts.push(text.slice(last));
  return parts;
}

function name(row) {
  return [row.reference,row.heading,row.part>1 ? '(continued '+row.part+')' : ''].filter(Boolean).join(' ');
}

function FilingText({record,query}) {
  const focusRef=useRef(null);
  const [copied,setCopied]=useState('');
  useEffect(()=>{
    setCopied('');
    if (focusRef.current) focusRef.current.scrollIntoView({block:'center'});
  },[record?.selected.start,record?.focus?.start,record?.document.id,query]);
  const {document:doc,pages,selected,focus,previous,next,body,matches}=record;
  async function copyCitation() {
    const label=selected.reference ? '§ '+selected.reference : selected.heading;
    const text=[doc.target+' / '+doc.buyer,label,focus ? body.slice(focus.start,focus.end) : '',
      doc.sec_url,window.location.href].filter(Boolean).join(' · ');
    try {await navigator.clipboard.writeText(text);setCopied('Citation copied');}
    catch {setCopied('Use the SEC exhibit link to copy the source.');}
  }
  const link=(at,q=query)=>({pathname:'/research/seed',query:{deal:doc.id,section:'sources',document:'agreement',at,...(q?{documentQuery:q}:{})}});
  const groups=[];
  for(const row of pages) {
    const group=row.article;
    if(!groups.length || groups.at(-1).title!==group) groups.push({title:group,rows:[]});
    groups.at(-1).rows.push(row);
  }
  return <div className={styles.embedded}>
      <Link href={{pathname:'/research/seed',query:{deal:doc.id,section:'sources'}}} shallow>All sources</Link>
      <header className={styles.header}><h3>Filed agreement</h3>
        <a href={doc.sec_url} target="_blank" rel="noopener noreferrer" className={styles.filing}>Open SEC exhibit</a></header>
      <form className={styles.search} action="/research/seed"><input type="hidden" name="deal" value={doc.id}/>
        <input type="hidden" name="section" value="sources"/><input type="hidden" name="document" value="agreement"/>
        <label htmlFor="agreement-search">Find wording in this agreement</label><div><input id="agreement-search" name="documentQuery" type="search" maxLength="160" defaultValue={query} key={query} placeholder="e.g. specific performance" /><button>Find wording</button></div></form>
      {query && <section className={styles.matches}><h2>{matches.length} matching {matches.length===1?'passage':'passages'}</h2>
        <details open={matches.length>0 && matches.length<7}><summary>Matches for “{query}”</summary><ol>{matches.map(row=><li key={row.start}>
          <Link href={link(row.start)} prefetch={false}>{name(row)}</Link><p>{excerpt(row.excerpt,query)}</p></li>)}</ol></details></section>}
      <div className={styles.reader}><aside aria-label="Contents"><h2>Contents</h2><div className={styles.contents}>{groups.map((group,i)=>
        <details key={group.title+i} open={group.rows.some(row=>row.start===selected.start)}><summary>{group.title}</summary>
          {group.rows.map(row=><Link key={row.start} href={link(row.start)} prefetch={false} aria-current={row.start===selected.start?'location':undefined}>{name(row)}</Link>)}</details>)}</div></aside>
        <article><div className={styles.source}><span>Exhibit text</span><span>UTF-8 bytes {selected.start.toLocaleString('en-US')}–{selected.end.toLocaleString('en-US')}</span></div>
          <h2>{name(selected)}</h2><div className={styles.prose}>{focus ?
            <>{excerpt(body.slice(0,focus.start),query)}<mark ref={focusRef} tabIndex="-1">{body.slice(focus.start,focus.end)}</mark>{excerpt(body.slice(focus.end),query)}</> :
            excerpt(body,query)}</div>
          <button type="button" className={styles.copy} onClick={copyCitation}>Copy citation</button> <span role="status">{copied}</span>
          <footer>{previous!=null && <Link href={link(previous)} prefetch={false}>← Previous passage</Link>}
            {next!=null && <Link href={link(next)} prefetch={false}>Next passage →</Link>}</footer>
        </article></div>
    </div>;
}
