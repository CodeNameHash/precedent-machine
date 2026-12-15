import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { LibraryLayout } from './CompanyProfiles';
import SearchSourceQuotation from '../../../../../storylines/components/storylines/SearchSourceQuotation';
import quotationStyles from '../../../../../storylines/components/storylines/CompletedDealLibrary.module.css';
import styles from '../../../../../storylines/components/storylines/DealTerms.module.css';
import presentation from '../../../../../storylines/lib/storylines/deal-terms-presentation';
import { queries } from '../../../../../lib/research/process-search-queries';

function readableLabel(value) {
  const text = String(value || '').replace(/_/g, ' ');
  return /^[A-Z0-9 /-]+$/.test(text) ? text.toLowerCase().replace(/^./, letter => letter.toUpperCase()) : text;
}

function Limitations({ claims }) {
  const texts = [...new Set(claims.map(claim => claim.limitation?.text).filter(text => typeof text === 'string' && text.trim()))];
  return texts.map(text => <p className={styles.warning} key={text}>{text}</p>);
}

function uniqueContext(spans, excludedText) {
  return [...new Map(spans.filter(span => span.text && span.text !== excludedText).map(span => [span.text, span])).values()];
}

function ContextPassage({ span }) {
  const [open, setOpen] = useState(false);
  const start = (span.heading_or_reference || span.text).replace(/\s+/g, ' ').trim();
  const sentence = start.split(/(?<=[.!?])\s+/)[0];
  const heading = sentence.length > 110 ? `${sentence.slice(0, 107).trimEnd()}…` : sentence;
  return <details className={styles.contextPassage} open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{readableLabel(span.kind || 'Source context')} · {heading}</summary>
    {open && <blockquote>{span.text}</blockquote>}
  </details>;
}

function claimSourceUnits(document, claim) {
  const units = presentation.claimUnits(document, claim);
  if (claim.state.producer_state !== 'PUBLISHED') return units;
  const closure = (document.source_context_groups || []).find(group => group.source_closure_id === claim.producer_fact?.source_closure_id);
  const ids = closure ? new Set(closure.context_span_ids) : null;
  const context = uniqueContext(ids ? (document.source_context_units || []).filter(span => ids.has(span.node_occurrence_id))
    : units.flatMap(unit => presentation.sourceContext(document, unit).context_spans || []));
  const sections = context.filter(span => span.kind === 'FULL_SECTION');
  if (!sections.length) return units;
  return sections.map(section => ({ ...section, heading_or_reference: claim.section_reference || 'Agreement section',
    context_spans: context.filter(span => span.kind !== 'FULL_SECTION' && !section.text.includes(span.text)) }));
}

function SourceUnit({ unit, document, query = '' }) {
  const [contextOpen, setContextOpen] = useState(false);
  const hasContext = unit.context_spans?.length > 0 || unit.context_group_ids?.length > 0 || unit.context_span_ids?.length > 0;
  const context = contextOpen ? (document ? presentation.sourceContext(document, unit).context_spans : unit.context_spans) || [] : [];
  return <div className={styles.source}>
    <p className={styles.reference}>{unit.heading_or_reference}</p>
    <SearchSourceQuotation text={unit.text} query={query} styles={quotationStyles} />
    {hasContext && <details className={styles.context} open={contextOpen} onToggle={event => setContextOpen(event.currentTarget.open)}><summary>Related source context</summary>
      {contextOpen && uniqueContext(context, unit.text).map(span => <ContextPassage span={span} key={`${span.kind}-${span.node_occurrence_id}`} />)}
    </details>}
  </div>;
}

function Components({ rows }) {
  return <dl className={styles.fields}>{rows.map(row => <ComponentRow row={row} key={row.component_id} />)}</dl>;
}

function ComponentRow({ row }) {
  const [open, setOpen] = useState(false);
  return <>
    <dt>{readableLabel(row.label || row.kind || 'Provision')}</dt><dd>{row.text}
      {row.children?.length > 0 && <details className={styles.context} open={open} onToggle={event => setOpen(event.currentTarget.open)}>
        <summary>Further detail</summary>{open && <Components rows={row.children} />}</details>}
    </dd>
  </>;
}

function SourceDetails({ document }) {
  const source = document.provenance || {};
  if (source.producer !== 'CORPUS_PRODUCT') return null;
  const published = source.published_at && Number.isFinite(Date.parse(source.published_at))
    ? new Date(source.published_at).toISOString().slice(0, 10) : null;
  return <details className={styles.publication}><summary>Source and version</summary>
    <p>Imported from published Corpus data. Publication does not establish human legal review. Check the source wording.</p>
    <dl className={styles.fields}>
      {published && <><dt>Published in Corpus</dt><dd><time dateTime={source.published_at}>{published}</time></dd></>}
      {source.publication_version != null && <><dt>Publication version</dt><dd>{source.publication_version}</dd></>}
      {source.sec_document_name && <><dt>SEC document</dt><dd>{source.sec_document_name}</dd></>}
    </dl>
  </details>;
}

function Claim({ document, claim }) {
  const producer = claim.state.producer_state === 'PUBLISHED' ? claim.producer_fact : null;
  const breakdown = producer?.components || [];
  const [breakdownOpen, setBreakdownOpen] = useState(false), [sourceOpen, setSourceOpen] = useState(false);
  return <article className={styles.claim} id={`claim-${claim.claim_occurrence_id}`}>
    <header><h3>{readableLabel(presentation.claimTitle(claim))}</h3>{claim.section_reference && <span>{claim.section_reference}</span>}</header>
    <Limitations claims={[claim]} />
    {claim.state.review_state === 'NO_COMPARISON' && <p className={styles.warning}>This provision is not suitable for cross-deal comparison.</p>}
    {producer ? <>
      <p className={styles.provision}>{producer.statement}</p>
      {breakdown.length > 0 && <details className={styles.breakdown} open={breakdownOpen} onToggle={event => setBreakdownOpen(event.currentTarget.open)}>
        <summary>Term breakdown</summary>{breakdownOpen && <Components rows={breakdown} />}</details>}
    </> : <dl className={styles.fields}>{claim.fields.map(field => <React.Fragment key={field.field_key}>
      <dt>{readableLabel(field.label)}</dt><dd>{presentation.fieldText(field)}
        {field.fact_state === 'NOT_APPLICABLE' && <small>Reason: {field.reason_code}</small>}</dd>
    </React.Fragment>)}</dl>}
    <details className={styles.evidence} open={sourceOpen} onToggle={event => setSourceOpen(event.currentTarget.open)}><summary>Source wording</summary>
      {sourceOpen && <>{claimSourceUnits(document, claim).map(unit => <SourceUnit document={document} unit={unit} key={unit.node_occurrence_id} />)}
      {presentation.sourceHref(document) && <a href={presentation.sourceHref(document)} target="_blank" rel="noreferrer">Open SEC document</a>}</>}
    </details>
  </article>;
}

export function DealTermsReader({ deal }) {
  const router = useRouter();
  const families = deal.families || [...new Set(deal.documents.flatMap(document => document.claims.filter(presentation.displayClaim).map(claim => claim.family_key)))].sort();
  const paged = Number.isInteger(deal.page) && Number.isInteger(deal.pageSize);
  const [family, setFamily] = useState(deal.family || '');
  const selectedFamily = paged ? deal.family || '' : family;
  const [pending, setPending] = useState(false), [failed, setFailed] = useState(false);
  const pendingUrl = useRef(null);
  const baseHref = presentation.termsHref(deal.transactionId, undefined, '/research/storylines/terms');
  useEffect(() => { setFamily(deal.family || ''); setPending(false); setFailed(false); pendingUrl.current = null; }, [deal]);
  useEffect(() => {
    if (!router.events || !paged) return undefined;
    const start = url => {
      if (url.split(/[?#]/)[0] !== baseHref) return;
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
    router.events.on('routeChangeStart', start); router.events.on('routeChangeComplete', complete); router.events.on('routeChangeError', error);
    return () => {
      router.events.off('routeChangeStart', start); router.events.off('routeChangeComplete', complete); router.events.off('routeChangeError', error);
    };
  }, [router.events, paged, baseHref]);
  const pageHref = (page, selectedFamily = deal.family || '') => `${baseHref}?${new URLSearchParams({ ...(selectedFamily ? { family: selectedFamily } : {}), page: String(page) })}`;
  function selectFamily(event) {
    const next = event.target.value;
    if (!paged) { setFamily(next); return; }
    setPending(true); setFailed(false);
    void router.push(pageHref(1, next), undefined, { shallow: false, scroll: false }).catch(error => {
      setPending(false); setFailed(!error?.cancelled);
    });
  }
  const shown = deal.documents.reduce((sum, document) => sum + document.claims.length, 0);
  const first = shown ? (deal.page - 1) * deal.pageSize + 1 : 0;
  const last = shown ? first + shown - 1 : 0;
  const searchHref = queries.searchHref({ mode: 'language', collection: 'agreements', deal: deal.storyline?.key || `terms-${deal.transactionId}` });
  const links = [{ href: deal.href || presentation.termsHref(deal.transactionId, undefined, '/research/storylines/terms'), label: 'Agreement terms', current: true },
    { href: searchHref, label: 'Search this agreement' },
    ...(deal.storyline?.state === 'ready' ? [{ href: deal.storyline.href, label: 'Timeline' },
      { href: deal.storyline.processHref, label: 'Process' }, { href: deal.storyline.searchHref, label: 'Search this deal' }] : [])];
  return <LibraryLayout current="terms" relatedLinks={links}>
    <header className={styles.heading}><p>{deal.label}</p><h1>Agreement terms</h1></header>
    {families.length > 1 && <label className={styles.filter}>Provision type<select value={selectedFamily} onChange={selectFamily} disabled={pending}>
      <option value="">All provisions</option>{families.map(key => <option key={key} value={key}>{readableLabel(key)}</option>)}
    </select></label>}
    {paged && <p role="status" className={styles.context}>{pending ? 'Loading provisions… Current provisions remain below.'
      : `Showing ${first}–${last} of ${deal.total} provisions.`}</p>}
    {failed && <p className={styles.warning} role="alert">The provisions could not be loaded. Try again. Current provisions remain below.</p>}
    {deal.documents.filter(document => document.claims.some(claim => presentation.displayClaim(claim) && (!selectedFamily || claim.family_key === selectedFamily))).map(document => <section key={document.deal_key} className={styles.document}>
      <div className={styles.documentHeading}><h2>{readableLabel(document.deal_identity.document_role_key)}</h2>
        {presentation.sourceHref(document) && <a href={presentation.sourceHref(document)} target="_blank" rel="noreferrer">SEC source</a>}</div>
      <SourceDetails document={document} />
      {document.provenance?.released_with_warning && typeof document.provenance.release_warning === 'string' && document.provenance.release_warning.trim()
        ? <p className={styles.warning}>{document.provenance.release_warning}</p> : null}
      {document.claims.filter(presentation.displayClaim).filter(claim => !selectedFamily || claim.family_key === selectedFamily)
        .map(claim => <Claim key={claim.claim_occurrence_id} document={document} claim={claim} />)}
    </section>)}
    {!families.length && <p>No agreement terms are available for this deal.</p>}
    {paged && (deal.page > 1 || deal.hasMore) && <nav className={styles.pagination} aria-label="Agreement provision pages">
      {deal.page > 1 && <Link href={pageHref(deal.page - 1)} prefetch={false} scroll={false}>Previous provisions</Link>}
      <span>Page {deal.page}</span>
      {deal.hasMore && <Link href={pageHref(deal.page + 1)} prefetch={false} scroll={false}>More provisions</Link>}
    </nav>}
  </LibraryLayout>;
}

export function DealTermsSearch({ results = null, query = '', agreements = [], findings }) {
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
  return <LibraryLayout current="search">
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
  </LibraryLayout>;
}
