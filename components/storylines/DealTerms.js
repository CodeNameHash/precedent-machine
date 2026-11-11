import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { LibraryLayout } from './CompanyProfiles';
import SearchSourceQuotation from './SearchSourceQuotation';
import quotationStyles from './CompletedDealLibrary.module.css';
import styles from './DealTerms.module.css';
import presentation from '../../lib/storylines/deal-terms-presentation';

function Limitations({ claims }) {
  const texts = [...new Set(claims.filter(claim => claim.state.review_state === 'APPROVED_LIMITED')
    .map(claim => claim.limitation.text))];
  return texts.map(text => <p className={styles.warning} key={text}>{text}</p>);
}

function SourceUnit({ unit, query = '' }) {
  return <div className={styles.source}>
    <p className={styles.reference}>{unit.heading_or_reference}</p>
    <SearchSourceQuotation text={unit.text} query={query} styles={quotationStyles} />
    {unit.context_spans.length > 0 && <details className={styles.context}><summary>Related source context</summary>
      {unit.context_spans.map(span => <blockquote key={`${span.kind}-${span.node_occurrence_id}`}>{span.text}</blockquote>)}
    </details>}
  </div>;
}

function Claim({ document, claim }) {
  return <article className={styles.claim} id={`claim-${claim.claim_occurrence_id}`}>
    <header><h3>{presentation.claimTitle(claim)}</h3><span>{claim.section_reference}</span></header>
    <Limitations claims={[claim]} />
    {claim.state.review_state === 'NO_COMPARISON' && <p className={styles.warning}>This provision is not suitable for cross-deal comparison.</p>}
    <dl className={styles.fields}>{claim.fields.map(field => <React.Fragment key={field.field_key}>
      <dt>{field.label}</dt><dd>{presentation.fieldText(field)}
        {field.fact_state === 'NOT_APPLICABLE' && <small>Reason: {field.reason_code}</small>}</dd>
    </React.Fragment>)}</dl>
    <details className={styles.evidence}><summary>Source wording</summary>
      {presentation.claimUnits(document, claim).map(unit => <SourceUnit unit={unit} key={unit.node_occurrence_id} />)}
      <a href={presentation.sourceHref(document)} target="_blank" rel="noreferrer">Open SEC document</a>
    </details>
  </article>;
}

export function DealTermsReader({ deal }) {
  const families = [...new Set(deal.documents.flatMap(document => document.claims.filter(presentation.displayClaim).map(claim => claim.family_key)))].sort();
  const [family, setFamily] = useState('');
  const links = [{ href: '/storylines/terms', label: 'Search agreement wording' },
    ...(deal.storyline?.state === 'ready' ? [{ href: deal.storyline.href, label: 'Timeline' },
      { href: deal.storyline.processHref, label: 'Process' }, { href: deal.storyline.searchHref, label: 'Search this deal' }] : [])];
  return <LibraryLayout current="terms" relatedLinks={links}>
    <header className={styles.heading}><p>{deal.label}</p><h1>Agreement terms</h1></header>
    {families.length > 1 && <label className={styles.filter}>Provision type<select value={family} onChange={event => setFamily(event.target.value)}>
      <option value="">All provisions</option>{families.map(key => <option key={key} value={key}>{key.replace(/_/g, ' ')}</option>)}
    </select></label>}
    {deal.documents.map(document => <section key={document.deal_key} className={styles.document}>
      <div className={styles.documentHeading}><h2>{document.deal_identity.document_role_key.replace(/_/g, ' ')}</h2>
        <a href={presentation.sourceHref(document)} target="_blank" rel="noreferrer">SEC source</a></div>
      {document.claims.filter(presentation.displayClaim).filter(claim => !family || claim.family_key === family)
        .map(claim => <Claim key={claim.claim_occurrence_id} document={document} claim={claim} />)}
    </section>)}
    {!families.length && <p>No published provision rows are available in this package.</p>}
  </LibraryLayout>;
}

export function DealTermsSearch({ results = null, query = '' }) {
  const router = useRouter();
  const [input, setInput] = useState(query), [pending, setPending] = useState(false), [failed, setFailed] = useState(false);
  const pendingUrl = useRef(null);
  useEffect(() => { setInput(query); setPending(false); setFailed(false); pendingUrl.current = null; }, [query, results]);
  useEffect(() => {
    if (!router.events) return undefined;
    const start = url => {
      if (url.split(/[?#]/)[0] !== '/storylines/terms') return;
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
    void router.push({ pathname: '/storylines/terms', query: input.trim() ? { q: input.trim() } : {} }, undefined,
      { shallow: false, scroll: false }).catch(() => {});
  }
  const pageHref = page => `/storylines/terms?${new URLSearchParams({ q: query, page: String(page) })}`;
  const first = results?.rows.length ? (results.page - 1) * results.pageSize + 1 : 0;
  const last = results?.rows.length ? first + results.rows.length - 1 : 0;
  return <LibraryLayout current="search" relatedLinks={[{ href: '/storylines/terms', label: 'Agreement wording', current: true }]}>
    <header className={styles.heading}><h1>Agreement wording</h1></header>
    <nav className={styles.modules} aria-label="Search collection"><Link href="/storylines/explore" prefetch={false}>Negotiations and events</Link>
      <span aria-current="page">Agreement wording</span></nav>
    <form className={styles.form} onSubmit={search}><label>Words or exact phrase<input type="search" value={input} maxLength={300}
      onChange={event => setInput(event.target.value)} placeholder="Search the published agreement text" /></label><button type="submit">Search</button></form>
    <p className={styles.context} role="status">{pending ? `Searching…${results ? ' Previous results remain below.' : ''}`
      : results === null ? 'Enter words to search. No search runs until you submit it.'
        : results.rows.length ? `Showing ${first}–${last} of ${results.total} matching ${results.total === 1 ? 'passage' : 'passages'}.`
          : results.total ? `No matching passages on this page. ${results.total} matching passages in total.`
          : 'No agreement wording matches this search.'}</p>
    {failed && <p className={styles.warning} role="alert">The search could not be loaded. Try again.{results && ' Previous results remain below.'}</p>}
    {results !== null && <section aria-label="Agreement wording results" aria-busy={pending}>
      {results.rows.map(result => <article className={styles.claim} key={`${result.dealKey}-${result.unit.node_occurrence_id}`}>
        <h2><Link href={result.href} prefetch={false}>{result.label}</Link></h2>
        <Limitations claims={result.claims} />
        <SourceUnit unit={result.unit} query={query} />
        <p className={styles.context}>{result.claims.map(presentation.claimTitle).join(' · ')} · <a href={result.sourceHref} target="_blank" rel="noreferrer">SEC source</a></p>
      </article>)}
      {(results.page > 1 || results.hasMore) && <nav className={styles.pagination} aria-label="Search result pages">
        {results.page > 1 && <Link href={pageHref(results.page - 1)} prefetch={false} scroll={false}>Previous page</Link>}
        <span>Page {results.page}</span>
        {results.hasMore && <Link href={pageHref(results.page + 1)} prefetch={false} scroll={false}>Next page</Link>}
      </nav>}
    </section>}
  </LibraryLayout>;
}
