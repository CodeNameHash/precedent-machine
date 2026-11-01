import React, { useEffect, useState } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import ProductNavigation from '../../components/chrome/ProductNavigation';
import styles from '../../components/storylines/CompletedDealLibrary.module.css';
import queries from '../../lib/client/completed-deal-queries';
import patternCatalogue from '../../lib/storylines/ordered-query-patterns';

export async function getServerSideProps(context) {
  return require('../../lib/server/completed-deal-search').loadCompletedDealSearchPage(context);
}

function humanLabel(value) { return value.replace(/[_.]/g, ' ').replace(/^./, letter => letter.toUpperCase()); }
function visible(value) {
  if (Array.isArray(value)) return value.map(visible).join('; ');
  if (value && typeof value === 'object') return Object.entries(value).map(([key, item]) => `${humanLabel(key)}: ${visible(item)}`).join('; ');
  return value == null ? '' : String(value);
}

function SavedSearches({ filters, result, catalogue }) {
  const [saved, setSaved] = useState([]), [notice, setNotice] = useState('');
  useEffect(() => {
    try { setSaved(queries.readSavedQueries(window.localStorage)); } catch { /* Storage may be disabled by the browser. */ }
  }, []);
  function save() {
    try {
      const dealLabel = filters.deal ? catalogue.deals.find(deal => deal.key === filters.deal)?.label : null;
      const label = [patternCatalogue.getOrderedPattern(filters.pattern)?.label, filters.q, filters.party,
        filters.from && `From ${filters.from}`, filters.to && `To ${filters.to}`, dealLabel].filter(Boolean).join(' · ');
      setSaved(queries.saveQuery(window.localStorage, filters, label)); setNotice('Saved in this browser.');
    } catch { setNotice('Browser storage is unavailable. Bookmark this page to keep the search.'); }
  }
  function remove(filters) {
    try { setSaved(queries.removeQuery(window.localStorage, filters)); setNotice(''); }
    catch { setNotice('Browser storage is unavailable.'); }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(window.location.origin + queries.searchHref(filters)); setNotice('Search link copied.'); }
    catch { setNotice('Copy this page’s address to keep the search.'); }
  }
  return <div className={styles.saved}>
    {result && <div className={styles.actions}><button className={styles.button} type="button" onClick={save}>Save search</button>
      <button className={styles.button} type="button" onClick={copy}>Copy search link</button></div>}
    {notice && <p className={styles.notice} role="status">{notice}</p>}
    {saved.length > 0 && <><p className={styles.meta}>Saved in this browser</p><ul>{saved.map(row => <li key={queries.searchHref(row.filters)}>
      <Link href={queries.searchHref(row.filters)}>{row.label}</Link>
      <button className={styles.remove} type="button" onClick={() => remove(row.filters)} aria-label={`Remove saved search: ${row.label}`}>Remove</button>
    </li>)}</ul></>}
  </div>;
}

function PatternMatches({ deal }) {
  const omitted = Object.values(deal.coverage.omitted).reduce((sum, count) => sum + count, 0);
  return <>
    {deal.matches.length === 0 ? <p className={styles.notice}>No matched sequence in the saved facts.</p>
      : deal.matches.map(match => <article className={styles.sequence} key={match.id}>
        <h3>{match.subject || `${match.target} / ${match.party}`}</h3>
        {match.subject && <p className={styles.meta}>{match.target} / {match.party}</p>}
        <p className={styles.duration}>{match.elapsedDays} {deal.pattern.elapsedLabel}</p>
        {match.comparisonNote && <p className={styles.notice}>{match.comparisonNote}</p>}
        <ol>{match.steps.map(step => {
          const disclosedValue = queries.distinctDisclosedValue(step);
          return <li key={step.record_id}>
          <div className={styles.stepHeading}><time dateTime={step.date}>{step.date}</time><strong>{step.label}</strong></div>
          <p>{step.statement}</p>
          {disclosedValue && <p><strong>Disclosed value: </strong>{disclosedValue}</p>}
          <p className={styles.meta}>Named participants: {step.participants.length ? step.participants.join('; ') : `${match.target}; ${match.party}`}</p>
          <details className={styles.passage}><summary>Source quotations</summary>
            {step.evidence.map(source => <blockquote key={source.evidence_span_id}>{source.quotation}</blockquote>)}
            <details><summary>Supporting date and party context</summary>{step.supportingSources
              .filter(source => !step.evidence.some(evidence => evidence.evidence_span_id === source.evidence_span_id))
              .map(source => <blockquote key={source.evidence_span_id}>{source.quotation}</blockquote>)}</details>
          </details>
          <Link href={step.href} prefetch={false}>Open source event</Link>
        </li>;
        })}</ol>
      </article>)}
    <details className={styles.meta}><summary>Search scope and limits</summary>
      <p>{deal.coverage.recordCount} saved facts checked. {deal.coverage.stageFactCount} dated, party-linked stage facts found.</p>
      {omitted > 0 && <p>Excluded from ordering: {deal.coverage.omitted.date} without an exact date;
        {' '}{deal.coverage.omitted.party} without one clear bidder;
        {' '}{deal.coverage.omitted.held} with withheld fields;
        {' '}{deal.coverage.omitted.source} without a supporting quotation.
        {deal.coverage.omitted.value > 0 && <> {deal.coverage.omitted.value} without comparable disclosed values.</>}</p>}
      {deal.coverage.sameDayOrderUnresolved && <p>Some stages share a date. Their order cannot be established from dates alone.</p>}
    </details>
  </>;
}

export default function ExplorePage({ authenticationRequired = false, catalogue, filters = {}, result }) {
  const [pattern, setPattern] = useState(filters.pattern || '');
  useEffect(() => { setPattern(filters.pattern || ''); }, [filters.pattern]);
  return <><Head><title>Search across deals | Deal Storylines</title><meta name="robots" content="noindex,nofollow" /></Head>
    <ProductNavigation pathname="/storylines/explore" privateTools />
    <main className={styles.shell}>
      <div className={styles.heading}><h1>{authenticationRequired ? 'Reviewer access required' : 'Search across deals'}</h1></div>
      {authenticationRequired ? <p>Reload this page with the saved review credentials.</p> : <>
        <form action="/storylines/explore" method="get" className={styles.form}>
          <div className={styles.filters}><label>Find<select name="pattern" value={pattern} onChange={event => setPattern(event.target.value)}>
            <option value="">Words or phrase</option>{patternCatalogue.PATTERNS.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
          </select></label>
            <label>Deal<select name="deal" defaultValue={filters.deal}><option value="">All available deals</option>
              {catalogue.deals.map(deal => <option key={deal.key} value={deal.key}>{deal.label}{deal.state !== 'ready' ? ' (unavailable)' : ''}</option>)}
            </select></label>
            <label>{pattern ? 'Additional phrase (optional)' : 'Words or phrase'}<input name="q" type="search" defaultValue={filters.q} maxLength={300} placeholder={pattern ? 'Optional words in the matched sequence' : 'For example, exclusivity or best and final'} /></label>
          </div>
          <details className={styles.extra} open={!!(filters.party || filters.from || filters.to)}><summary>Party and dates</summary><div>
            <label>Party<input name="party" defaultValue={filters.party} maxLength={300} /></label>
            <label>From<input name="from" type="date" defaultValue={filters.from} /></label>
            <label>To<input name="to" type="date" defaultValue={filters.to} /></label>
          </div></details>
          <button className={styles.button} type="submit">Search</button>
        </form>
        <p className={styles.notice}>{pattern
          ? `${patternCatalogue.getOrderedPattern(pattern)?.description || ''} The date range must include both steps.`
          : 'Searches saved facts and original Background text by literal words. Party and date filters apply to facts. Matches are evidence to read, not a legal conclusion.'}</p>
        <SavedSearches filters={filters} result={result} catalogue={catalogue} />
        {!result && <p className={styles.notice}>Choose a pattern, or enter words, a party or a date range. Search links reopen these filters against the latest available readings.</p>}
        {result && <>
          <p className={styles.count}>{result.searchedCount} deals searched{result.unavailableCount ? ` · ${result.unavailableCount} unavailable` : ''}.
            {' '}{result.mode === 'pattern' ? 'Every saved fact is checked for the selected sequence.'
              : 'Up to 10 fact results and 10 source passages per deal. Open a deal’s search for all matches.'}</p>
          {result.mode === 'pattern' && <p className={styles.notice}>{result.pattern.limitation}</p>}
          {catalogue.unavailableCount > 0 && <p className={styles.notice}>{catalogue.unavailableCount} saved readings could not be verified and are outside the available search scope.</p>}
          {result.deals.map(deal => <section className={styles.group} key={deal.key}>
            <h2>{deal.label}</h2>
            {deal.unavailable ? <p role="status">This saved reading could not be searched.</p> : <>
              {result.mode === 'pattern' ? <PatternMatches deal={deal} /> : <>
              <p className={styles.meta}>{deal.coverage?.matched_result_count ?? 0} fact results
                {deal.passages?.state === 'AVAILABLE' ? ` · ${deal.passages.matched_passage_count} source passages` : ''}.
                {' '}<Link href={deal.href} prefetch={false}>Open this deal’s search</Link></p>
              {deal.results.map(row => <article className={styles.result} key={row.id}>
                <h3>{row.preview_link ? <Link href={row.preview_link} prefetch={false}>{row.title}</Link> : row.title}</h3>
                {row.matched_records.map(record => <dl className={styles.fields} key={record.record_ref.record_id}>
                  {record.fields.map(([key, value]) => <React.Fragment key={key}><dt>{humanLabel(key)}</dt><dd>{visible(value)}</dd></React.Fragment>)}
                </dl>)}
              </article>)}
              {deal.passages?.state === 'AVAILABLE' && deal.passages.results.map(passage => <details className={styles.passage} key={passage.passage_id}>
                <summary>Source passage {passage.source_index + 1}</summary><blockquote>{passage.text}</blockquote>
                <Link href={deal.href} prefetch={false}>Open saved source search</Link>
              </details>)}
              {!deal.results.length && !deal.passages?.results?.length && <p className={styles.notice}>No matches in the searched saved material.</p>}
              </>}
              <details className={styles.meta}><summary>Reading version</summary><code>{deal.revision}</code></details>
            </>}
          </section>)}
        </>}
      </>}
    </main></>;
}
