import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { LibraryLayout } from '../../storylines/components/storylines/CompanyProfiles';
import { Limitations, SourceUnit } from '../../storylines/components/storylines/DealTerms';
import styles from '../../storylines/components/storylines/DealTerms.module.css';
import presentation from '../../storylines/lib/storylines/deal-terms-presentation';
import { ResearchLibrary } from './research-library';

// /research/terms: published agreement passages plus historical, draft and
// selected findings. Research-only; the passage rendering is Sale Process's.
export function AgreementWordingSearch({ results = null, query = '', agreements = [], findings }) {
  const router = useRouter();
  const [input, setInput] = useState(query), [pending, setPending] = useState(false), [failed, setFailed] = useState(false);
  const pendingUrl = useRef(null);
  useEffect(() => { setInput(query); setPending(false); setFailed(false); pendingUrl.current = null; }, [query, results]);
  useEffect(() => {
    if (!router.events) return undefined;
    const start = url => {
      if (url.split(/[?#]/)[0] !== '/research/terms') return;
      pendingUrl.current = url; setPending(true); setFailed(false);
    };
    const complete = url => {
      if (pendingUrl.current !== url) return;
      pendingUrl.current = null; setPending(false);
    };
    const error = (reason, url) => {
      if (pendingUrl.current !== url) return;
      complete(url); setFailed(!reason?.cancelled);
    };
    router.events.on('routeChangeStart', start); router.events.on('routeChangeComplete', complete);
    router.events.on('routeChangeError', error);
    return () => {
      router.events.off('routeChangeStart', start); router.events.off('routeChangeComplete', complete);
      router.events.off('routeChangeError', error);
    };
  }, [router.events]);
  function search(event) {
    event.preventDefault();
    void router.push({ pathname: '/research/terms', query: input.trim() ? { q: input.trim() } : {} }, undefined,
      { shallow: false, scroll: false }).catch(() => {});
  }
  const pageHref = (page,findingsPage = findings.page) => '/research/terms?' + new URLSearchParams({
    q:query,...(page>1 ? {page} : {}),...(findingsPage>1 ? {findingsPage} : {})
  });
  const first = results?.rows.length ? (results.page - 1) * results.pageSize + 1 : 0;
  const last = results?.rows.length ? first + results.rows.length - 1 : 0;
  return <ResearchLibrary><LibraryLayout current="search">
    <header className={styles.heading}><h1>Agreement wording</h1>
      <p>Published agreements in this search{agreements.length ? ' · ' : ' · None available'}{agreements.map((row,index)=><React.Fragment key={row.href}>
        {index > 0 && ', '}<Link href={row.href} prefetch={false}>{row.label}</Link></React.Fragment>)}</p>
      <p>{findings.coverage.historical} historical agreements · {findings.coverage.draft} agreements with draft or selected clause readings</p>
    </header>

    <form className={styles.form} onSubmit={search}><label>Words or exact phrase<input type="search" value={input} maxLength={300}
      onChange={event => setInput(event.target.value)} placeholder="Search agreement wording and findings" /></label><button type="submit">Search</button></form>
    {query && <section aria-label="Historical and draft findings">
      <h2>Historical, draft and selected findings</h2>
      <p>{findings.total} matching {findings.total===1?'finding':'findings'}</p>
      {findings.rows.map(row=><article className={styles.claim} key={row.href}>
        <p className={styles.context}>{row.category} · {row.context}</p>
        <h3><Link href={row.href} prefetch={false}>{row.label} · {row.title}</Link></h3>
        <p>{row.summary}</p>
      </article>)}
      {findings.total>findings.pageSize && <nav className={styles.pagination} aria-label="Finding result pages">
        {findings.page>1 && <Link prefetch={false} href={pageHref(results?.page||1,findings.page-1)}>Previous findings</Link>}
        <span>Page {findings.page} of {Math.ceil(findings.total/findings.pageSize)}</span>
        {findings.page*findings.pageSize<findings.total && <Link prefetch={false} href={pageHref(results?.page||1,findings.page+1)}>More findings</Link>}
      </nav>}</section>}
    {query && <h2>Published agreement passages</h2>}
    <p className={styles.context} role="status">{pending ? `Searching…${results ? ' Previous results remain below.' : ''}`
      : results === null ? 'Enter words to search. No search runs until you submit it.'
        : results.rows.length ? `Showing ${first}–${last} of ${results.total} matching ${results.total === 1 ? 'passage' : 'passages'}.`
          : results.total ? `No matching passages on this page. ${results.total} matching passages in total.`
          : 'No published agreement passages match this search.'}</p>
    {failed && <p className={styles.warning} role="alert">The search could not be loaded. Try again.{results && ' Previous results remain below.'}</p>}
    {results !== null && <section aria-label="Agreement wording results" aria-busy={pending}>
      {results.rows.map(result => <article className={styles.claim} key={`${result.dealKey}-${result.unit.node_occurrence_id}`}>
        <h2><Link href={result.href} prefetch={false}>{result.label}</Link></h2>
        <Limitations claims={result.claims} />
        {result.claims.some(claim => claim.state.review_state === 'NO_COMPARISON') && <p className={styles.warning}>This provision is not suitable for cross-deal comparison.</p>}
        <SourceUnit unit={result.unit} query={query} />
        <p className={styles.context}>{result.claims.map(presentation.claimTitle).join(' · ')} · <a href={result.sourceHref} target="_blank" rel="noreferrer">SEC source</a></p>
      </article>)}
      {(results.page > 1 || results.hasMore) && <nav className={styles.pagination} aria-label="Search result pages">
        {results.page > 1 && <Link href={pageHref(results.page - 1)} prefetch={false} scroll={false}>Previous page</Link>}
        <span>Page {results.page}</span>
        {results.hasMore && <Link href={pageHref(results.page + 1)} prefetch={false} scroll={false}>Next page</Link>}
      </nav>}
    </section>}
  </LibraryLayout></ResearchLibrary>;
}
