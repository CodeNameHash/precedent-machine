import Head from 'next/head';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import ResearchShell from '../../components/research/ResearchShell';
import { seedAccessStatus } from '../../lib/research/seed-access';
import { resolveSeedDatabase } from '../../lib/research/seed-database';
import { readAgreement, readerQuery } from '../../lib/research/agreement-reader';
import styles from './agreement.module.css';

export async function getServerSideProps({req,res,query}) {
  res.setHeader('Cache-Control','private, no-store');
  if (await seedAccessStatus(req)!==200) return {notFound:true};
  const selection=readerQuery(query);
  if (!selection) return {notFound:true};
  try {
    const path=await resolveSeedDatabase();
    const record=path && readAgreement(path,selection);
    return record ? {props:{record,query:selection.q}} : {notFound:true};
  } catch {res.statusCode=503; return {props:{record:null,query:''}};}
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

export default function Agreement({record,query}) {
  const focusRef=useRef(null);
  const [copied,setCopied]=useState('');
  useEffect(()=>{
    setCopied('');
    if (focusRef.current) focusRef.current.scrollIntoView({block:'center'});
  },[record?.selected.start,record?.focus?.start,record?.document.id,query]);
  if(!record) return <ResearchShell active="deals"><main className={styles.wrap}><h1>Filing temporarily unavailable</h1><Link href="/">Return to the deal directory</Link></main></ResearchShell>;
  const {document:doc,pages,selected,focus,previous,next,body,matches}=record;
  async function copyCitation() {
    const label=selected.reference ? '§ '+selected.reference : selected.heading;
    const text=[doc.target+' / '+doc.buyer,label,focus ? body.slice(focus.start,focus.end) : '',
      doc.sec_url,window.location.href].filter(Boolean).join(' · ');
    try {await navigator.clipboard.writeText(text);setCopied('Citation copied');}
    catch {setCopied('Use the SEC exhibit link to copy the source.');}
  }
  const link=(at,q=query)=>({pathname:'/research/agreement',query:{deal:doc.id,at,...(q?{q}:{})}});
  const groups=[];
  for(const row of pages) {
    const group=row.article;
    if(!groups.length || groups.at(-1).title!==group) groups.push({title:group,rows:[]});
    groups.at(-1).rows.push(row);
  }
  return <ResearchShell active="deals"><Head><title>{doc.target + ' · Filed agreement · Corpus'}</title><meta name="robots" content="noindex,nofollow"/></Head>
    <main className={styles.wrap}>
      <Link href={{pathname:'/research/seed',query:{deal:doc.id}}} className={styles.back}>← {doc.target} deal record</Link>
      <header className={styles.header}><div><p className={styles.label}>Filed agreement</p>
        <h1>{doc.target}</h1><div className={styles.parties}>{doc.buyer}<span>Buyer</span></div></div>
        <a href={doc.sec_url} target="_blank" rel="noopener noreferrer" className={styles.filing}>Open SEC exhibit</a></header>
      <form className={styles.search} action="/research/agreement"><input type="hidden" name="deal" value={doc.id}/>
        <label htmlFor="agreement-search">Find wording in this agreement</label><div><input id="agreement-search" name="q" type="search" maxLength="160" defaultValue={query} key={query} placeholder="e.g. specific performance" /><button>Find wording</button></div></form>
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
    </main></ResearchShell>;
}
Agreement.noLayout=true;
