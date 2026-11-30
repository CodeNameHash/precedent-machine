import React, { useEffect, useMemo, useRef, useState } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import Router from 'next/router';
import ProductNavigation from '../../../components/research/native/storylines/chrome/ProductNavigation';
import styles from '../../../storylines/components/storylines/CompletedDealLibrary.module.css';
import queries from '../../../lib/research/native-storylines/lib/client/completed-deal-queries';
import patternCatalogue from '../../../storylines/lib/storylines/ordered-query-patterns';
import vocabulary from '../../../storylines/lib/storylines/completed-search-vocabulary';
import wording from '../../../storylines/lib/storylines/search-wording';
import searchResults from '../../../lib/research/native-storylines/lib/client/completed-search-results';
import SearchSourceQuotation from '../../../storylines/components/storylines/SearchSourceQuotation';
import termsPresentation from '../../../lib/research/native-storylines/lib/storylines/deal-terms-presentation';
const EMPTY_FILTERS = Object.freeze({});
const COLLECTION_LABELS = { negotiations: 'Negotiation history', agreements: 'Agreement wording', both: 'Negotiations and agreements' };

export async function getServerSideProps(context) {
  return require('../../../lib/research/storyline-global').loadPage(context, 'explore');
}

function humanLabel(value) { return value.replace(/[_.]/g, ' ').replace(/^./, letter => letter.toUpperCase()); }
function visible(value) {
  if (Array.isArray(value)) return value.map(visible).join('; ');
  if (value && typeof value === 'object') return Object.entries(value).map(([key, item]) => `${humanLabel(key)}: ${visible(item)}`).join('; ');
  return value == null ? '' : String(value);
}

function SavedSearches({ filters, result, catalogue, children }) {
  const [saved, setSaved] = useState([]), [notice, setNotice] = useState('');
  useEffect(() => {
    try { setSaved(queries.readSavedQueries(window.localStorage)); } catch { /* Storage may be disabled by the browser. */ }
  }, []);
  function save() {
    try {
      const dealLabel = filters.deal ? catalogue.deals.find(deal => deal.key === filters.deal)?.label : null;
      const label = [filters.collection && filters.collection !== 'negotiations' && COLLECTION_LABELS[filters.collection], patternCatalogue.getOrderedPattern(filters.pattern)?.label,
        filters.concept && vocabulary.eventLabel(filters.concept),
        !filters.pattern && filters.event1 && `${vocabulary.eventLabel(filters.event1)} then ${vocabulary.eventLabel(filters.event2)}`, filters.q, filters.party,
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
  if (!result && !saved.length) return null;
  return <div className={styles.searchSaved}>
    {result && <div className={styles.resultsToolbar}>{children}<div className={styles.actions}>
      <button className={styles.button} type="button" onClick={save}>Save search</button>
      <button className={styles.button} type="button" onClick={copy}>Copy link</button></div></div>}
    {notice && <p className={styles.notice} role="status">{notice}</p>}
    {saved.length > 0 && <details className={styles.savedSearches}><summary>Saved searches ({saved.length})</summary><ul>{saved.map(row => <li key={queries.searchHref(row.filters)}>
      <Link href={queries.searchHref(row.filters)}>{row.label}</Link>
      <button className={styles.remove} type="button" onClick={() => remove(row.filters)} aria-label={`Remove saved search: ${row.label}`}>Remove</button>
    </li>)}</ul><p className={styles.meta}>Saved in this browser.</p></details>}
  </div>;
}

function PatternMatches({ deal }) {
  const omitted = Object.values(deal.coverage.omitted).reduce((sum, count) => sum + count, 0);
  return <>
    {deal.matches.length === 0 ? <p className={styles.notice}>No matched sequence in the saved facts.</p>
      : deal.matches.map(match => <article className={styles.sequence} key={match.id}>
        <h3>{match.subject || `${match.target} / ${match.party}`}</h3>
        {match.subject && <p className={styles.meta}>{match.target} / {match.party}</p>}
        <p className={styles.duration}>{Number.isFinite(match.elapsedDays)
          ? `${match.elapsedDays} ${deal.pattern.elapsedLabel}` : 'Order established by the source; elapsed days not stated.'}</p>
        {match.comparisonNote && <p className={styles.notice}>{match.comparisonNote}</p>}
        <ol>{match.steps.map(step => {
          const disclosedValue = queries.distinctDisclosedValue(step);
          return <li key={step.record_id}>
          <div className={styles.stepHeading}>{step.date ? <time dateTime={step.date}>{step.date}</time>
            : <span>{step.dateLabel || 'Date not stated'}</span>}<strong>{step.label}</strong></div>
          {disclosedValue && <p><strong>Disclosed value: </strong>{disclosedValue}</p>}
          {step.evidence.map(source => <SourceQuotation key={source.evidence_span_id} text={source.quotation} />)}
          <p className={styles.meta}>{step.participants.length ? step.participants.join(' · ') : `${match.target} · ${match.party}`}</p>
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

function SourceQuotation(props) {
  return <SearchSourceQuotation {...props} styles={styles} />;
}

function Attribution({ items = [] }) {
  const labels = [...new Set(items.map(item => `${item.label}: ${item.actor}`))];
  return labels.length ? <p className={styles.attribution}>{labels.join(' · ')}</p> : null;
}

function WordingResult({ group, query }) {
  const context = [...group.contexts].filter(passage => wording.normal(passage.text).includes(wording.normal(group.text)))
    .sort((a, b) => a.text.length - b.text.length)[0];
  const primary = group.events[0];
  return <article className={styles.result}>
    <SourceQuotation text={group.text} fullText={context?.text || group.text} query={query} />
    <div className={styles.resultContext}>
      <h3>{primary?.href ? <Link href={primary.href} prefetch={false}>{primary.title}</Link>
        : primary?.title || 'Matching source wording'}</h3>
      <Attribution items={group.attributions} />
      {group.events.length > 1 && <details><summary>{group.events.length - 1} related {group.events.length === 2 ? 'event' : 'events'}</summary>
        {group.events.slice(1).map(event => <p key={event.id}>{event.href
          ? <Link href={event.href} prefetch={false}>{event.title}</Link> : event.title}</p>)}
      </details>}
    </div>
  </article>;
}

function AgreementResults({ results, filters, pending }) {
  if (!results) return null;
  const pageHref = page => queries.searchHref({ ...filters, agreementPage: String(page) });
  return <section aria-label="Agreement wording results" aria-busy={pending}>
    <p className={styles.count} role="status">{results.total} matching agreement {results.total === 1 ? 'passage' : 'passages'} from {results.searchedCount} {results.searchedCount === 1 ? 'deal' : 'deals'} searched.</p>
    {results.unavailableCount > 0 && <p className={styles.notice} role="alert">{results.unavailableCount} agreement collections could not be verified and were not searched.</p>}
    {!results.total && <p className={styles.emptyResult}>No agreement wording matches this search.</p>}
    {results.rows.map(row => <article className={styles.result} key={`${row.transactionId}-${row.dealKey}-${row.unit.node_occurrence_id}`}>
      <SourceQuotation text={row.unit.text} query={filters.q} />
      <div className={styles.resultContext}>
        <h3><Link href={row.href} prefetch={false}>{row.label}</Link></h3>
        <p>Agreement wording · {row.unit.heading_or_reference} · <a href={row.sourceHref} target="_blank" rel="noreferrer">SEC source</a></p>
        {[...new Set(row.claims.map(claim => claim.limitation?.text).filter(text => typeof text === 'string' && text.trim()))]
          .map(text => <p className={styles.notice} key={text}>{text}</p>)}
        {row.claims.some(claim => claim.state.review_state === 'NO_COMPARISON') && <p className={styles.notice}>This provision is not suitable for cross-deal comparison.</p>}
        <details><summary>Provision context</summary>
          <p>{[...new Set(row.claims.map(termsPresentation.claimTitle))].join(' · ')}</p>
          {(row.unit.context_spans || []).map(span => <blockquote key={`${span.kind}-${span.node_occurrence_id}`}>{span.text}</blockquote>)}
        </details>
      </div>
    </article>)}
    {(results.page > 1 || results.hasMore) && <nav className={styles.actions} aria-label="Agreement result pages">
      {results.page > 1 && <Link href={pageHref(results.page - 1)} prefetch={false}>Previous agreement results</Link>}
      <span>Page {results.page}</span>
      {results.hasMore && <Link href={pageHref(results.page + 1)} prefetch={false}>More agreement results</Link>}
    </nav>}
  </section>;
}

function SubmittedSearch({ filters, catalogue, onEdit }) {
  const mode = vocabulary.MODES.find(item => item.key === vocabulary.searchMode(filters));
  const subject = patternCatalogue.getOrderedPattern(filters.pattern)?.label
    || (filters.event1 ? `${vocabulary.eventLabel(filters.event1)} then ${vocabulary.eventLabel(filters.event2)}`
      : filters.concept ? vocabulary.eventLabel(filters.concept) : '');
  const scope = catalogue.deals.find(deal => deal.key === filters.deal)?.label || 'All available deals';
  const criteria = [subject, filters.q && `“${filters.q}”`, filters.party && `Party: ${filters.party}`,
    filters.from && `From ${filters.from}`, filters.to && `To ${filters.to}`].filter(Boolean);
  return <section className={styles.submittedSearch} aria-label="Current search">
    <div><span className={styles.submittedMode}>{filters.collection && filters.collection !== 'negotiations' ? COLLECTION_LABELS[filters.collection] : mode.label}</span><strong>{criteria.join(' · ') || 'All matching events'}</strong>
      <span className={styles.submittedScope}>{scope}</span></div>
    <button type="button" onClick={onEdit} aria-expanded="false" aria-controls="search-controls">Edit search</button>
  </section>;
}

export default function ExplorePage({ authenticationRequired = false, catalogue, filters = EMPTY_FILTERS, result: completeResult, agreementResults = null }) {
  const [mode, setMode] = useState(vocabulary.searchMode(filters));
  const [collection, setCollection] = useState(filters.collection || 'negotiations');
  const [events, setEvents] = useState([filters.event1 || '', filters.event2 || '']);
  const [patternKey, setPatternKey] = useState(filters.pattern || '');
  const [dealQuery, setDealQuery] = useState('');
  const [dealNavigationOpen, setDealNavigationOpen] = useState(false);
  const [pending, setPending] = useState(false), [searchError, setSearchError] = useState('');
  const [editing, setEditing] = useState(!completeResult);
  const [typeSelection, setTypeSelection] = useState({ result: completeResult, type: filters.type || '' });
  const formRef = useRef(null);
  const filterNavigation = useRef(null);
  const selectedType = typeSelection.result === completeResult ? typeSelection.type : filters.type || '';
  const result = useMemo(() => completeResult?.dealPagination ? completeResult : searchResults.selectSearchResults(completeResult, selectedType, filters.q),
    [completeResult, selectedType, filters.q]);
  const resultFilters = { ...filters, type: selectedType };
  useEffect(() => {
    setMode(vocabulary.searchMode(filters)); setEvents([filters.event1 || '', filters.event2 || '']);
    setCollection(filters.collection || 'negotiations');
    setPatternKey(filters.pattern || ''); setPending(false); setSearchError('');
    setEditing(!completeResult); setTypeSelection({ result: completeResult, type: filters.type || '' });
  }, [filters, completeResult]);
  useEffect(() => {
    if (editing && completeResult) formRef.current?.querySelector('input[type="search"], select')?.focus();
  }, [editing, completeResult]);
  useEffect(() => {
    const start = (url, options = {}) => {
      if (url.startsWith('/research/storylines/explore') && !(options.shallow && searchResults.localTypeFromHref(url, filters) !== null)) {
        setPending(true); setSearchError('');
      }
    };
    const complete = url => {
      setPending(false);
      const type = searchResults.localTypeFromHref(url, filters);
      if (type !== null && filterNavigation.current === null) setTypeSelection({ result: completeResult, type });
    };
    const failed = error => { setPending(false); if (!error.cancelled) setSearchError('Search could not finish. Please try again.'); };
    Router.events.on('routeChangeStart', start); Router.events.on('routeChangeComplete', complete); Router.events.on('routeChangeError', failed);
    return () => { Router.events.off('routeChangeStart', start); Router.events.off('routeChangeComplete', complete); Router.events.off('routeChangeError', failed); };
  }, [filters, completeResult]);
  async function selectType(type) {
    if (pending || filterNavigation.current !== null || type === selectedType) return;
    const previous = selectedType;
    filterNavigation.current = type;
    setTypeSelection({ result: completeResult, type }); setSearchError('');
    try {
      if (completeResult?.dealPagination) await Router.push(queries.searchHref({...resultFilters,type,dealPage:''}));
      else await searchResults.changeResultType(Router, resultFilters, type);
    }
    catch (error) { if (!error.cancelled) { setTypeSelection({ result: completeResult, type: previous }); setSearchError('The filter link could not be updated. Please try again.'); } }
    finally { filterNavigation.current = null; }
  }
  async function submit(event) {
    event.preventDefault(); setPending(true); setSearchError('');
    const next = searchResults.newSearchFilters(Object.fromEntries(new FormData(event.currentTarget)));
    try { await Router.push(queries.searchHref(next)); } catch { setSearchError('Search could not finish. Please try again.'); }
    finally { setPending(false); }
  }
  function moveMode(event, index) {
    const count = vocabulary.MODES.length;
    const next = event.key === 'ArrowRight' ? (index + 1) % count : event.key === 'ArrowLeft'
      ? (index + count - 1) % count : event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 : null;
    if (next === null) return;
    event.preventDefault(); setMode(vocabulary.MODES[next].key);
    event.currentTarget.parentElement.querySelectorAll('[role="tab"]')[next]?.focus();
  }
  const activeMode = vocabulary.MODES.find(item => item.key === mode);
  const pattern = patternCatalogue.getOrderedPattern(patternKey);
  const deals = catalogue?.deals?.filter(deal => deal.state === 'ready' || deal.state === 'terms_only') || [];
  const searchCollection = mode === 'language' ? collection : 'negotiations';
  const showNegotiations = filters.collection !== 'agreements';
  const searchableDeals = deals.filter(deal => searchCollection !== 'negotiations' || deal.state === 'ready');
  const visibleDeals = deals.filter(deal => deal.label.toLocaleLowerCase().includes(dealQuery.toLocaleLowerCase()));
  const canSearch = mode === 'patterns' ? !!pattern : mode === 'sequence' ? events.every(vocabulary.isEvent) : true;
  return <><Head><title>General search | Deal Storylines</title><meta name="robots" content="noindex,nofollow" /></Head>
    <ProductNavigation pathname="/research/storylines/explore" privateTools />
    <div className={styles.searchLayout}><aside className={styles.searchSidebar} aria-label="Deal navigation">
      <button className={styles.browseDeals} type="button" aria-label="Browse deals" aria-expanded={dealNavigationOpen} aria-controls="search-deal-navigation"
        onClick={() => setDealNavigationOpen(previous => !previous)}>Browse deals</button>
      <div id="search-deal-navigation" className={styles.dealNavigationPanel} data-open={dealNavigationOpen}>
      <p className={styles.sidebarTitle}>Deal library</p>
      <Link className={styles.sidebarAll} href="/research/storylines/deals">All deals</Link>
      <label className={styles.dealFinder}>Find a deal<input type="search" value={dealQuery}
        onChange={event => setDealQuery(event.target.value)} placeholder="Company or buyer" /></label>
      <nav aria-label="Saved deals">{visibleDeals.map(deal =>
        <Link key={deal.key} href={deal.href || deal.termsHref} prefetch={false}>{deal.label}</Link>)}</nav>
      {!visibleDeals.length && <p className={styles.sidebarEmpty}>No deals match that name.</p>}
      </div>
    </aside><main className={`${styles.shell} ${styles.exploreShell}`}>
      <div className={styles.heading}><h1>{authenticationRequired ? 'Reviewer access required' : 'General search'}</h1></div>
      {authenticationRequired ? <p>Reload this page with the saved review credentials.</p> : <>
        {!editing && completeResult && <SubmittedSearch filters={filters} catalogue={catalogue} onEdit={() => setEditing(true)} />}
        <div hidden={!editing}>
        <div className={styles.searchModes} role="tablist" aria-label="Search type">{vocabulary.MODES.map((item, index) =>
          <button type="button" role="tab" id={`tab-${item.key}`} aria-selected={mode === item.key}
            tabIndex={mode === item.key ? 0 : -1} onKeyDown={event => moveMode(event, index)}
            aria-controls="search-controls" key={item.key} onClick={() => setMode(item.key)}>{item.label}</button>)}</div>
        <form ref={formRef} key={queries.searchHref(searchResults.newSearchFilters(filters))}
          action="/research/storylines/explore" method="get" className={styles.form} onSubmit={submit}
          role="tabpanel" id="search-controls" aria-labelledby={`tab-${mode}`}>
          <input type="hidden" name="mode" value={mode} />
          {catalogue.termsAvailable && mode === 'language' ? <label>Search in
            <select name="collection" value={collection} onChange={event => setCollection(event.target.value)}>
              {Object.entries(COLLECTION_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select></label> : null}
          <p className={styles.modeDescription}>{activeMode.description}</p>
          {mode === 'patterns' && <label className={styles.primaryField}>Fact pattern
            <select name="pattern" value={patternKey} onChange={event => setPatternKey(event.target.value)}>
              <option value="">Choose a fact pattern</option>{patternCatalogue.PATTERNS.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
            </select>{pattern && <span className={styles.fieldHelp}>{pattern.description}</span>}
          </label>}
          {mode === 'events' && <label className={styles.primaryField}>Event type
            <select name="concept" defaultValue={filters.concept || ''} required><option value="">Choose an event type</option>
              {vocabulary.EVENTS.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}</select>
          </label>}
          {mode === 'sequence' && <div className={styles.sequenceBuilder}>
            <div className={styles.eventChain}>{[0, 1].map(index => <React.Fragment key={index}>
              {index > 0 && <span className={styles.then} aria-hidden="true">then</span>}
              <label>Event {index + 1}<select name={`event${index + 1}`} value={vocabulary.isEvent(events[index]) ? events[index] : ''}
                onChange={event => setEvents(previous => previous.map((value, position) => position === index ? event.target.value : value))} required>
                <option value="">Choose an event type</option>{vocabulary.EVENTS.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
              </select></label>
            </React.Fragment>)}</div>
            <p className={styles.fieldHelp}>Both events need the same named bidder and source-supported order. Use Fact patterns for rejection, increases and other changes in position.</p>
          </div>}
          <div className={styles.filters}>
            <label>{mode === 'language' ? 'Words or exact phrase' : 'Words or phrase (optional)'}<input name="q" type="search" defaultValue={filters.q} maxLength={300}
              placeholder={mode === 'language' ? 'For example, mutually acceptable definitive agreement' : 'Narrow the matching source wording'} /></label>
            <label>Search within<select name="deal" defaultValue={filters.deal || ''}><option value="">All available deals</option>
              {searchableDeals.map(deal => <option key={deal.key} value={deal.key}>{deal.label}</option>)}</select></label>
          </div>
          {searchCollection === 'negotiations' && <details className={styles.extra} open={!!(filters.party || filters.from || filters.to)}><summary>Party and dates</summary><div>
            <label>Party<input name="party" defaultValue={filters.party} maxLength={300} /></label>
            <label>From<input name="from" type="date" defaultValue={filters.from} /></label>
            <label>To<input name="to" type="date" defaultValue={filters.to} /></label>
          </div></details>}
          <div className={styles.searchActions}><button className={styles.searchButton} type="submit" disabled={!canSearch || pending}>
            {pending && <span className={styles.spinner} aria-hidden="true" />}{pending ? 'Searching…' : 'Search'}</button>
            {completeResult && <button className={styles.cancelEdit} type="button" onClick={() => setEditing(false)} disabled={pending}>Close search controls</button>}
            <span className={styles.fieldHelp}>All entered words must match. Use quotation marks for an exact phrase.</span></div>
        </form>
        </div>
        {searchError && <p role="alert" className={styles.emptyResult}>{searchError}</p>}
        {pending && <div className={styles.searching} role="status" aria-live="polite"><span className={styles.spinner} aria-hidden="true" />
          <div><strong>Searching the selected deals…</strong><p>{completeResult
            ? 'Previous results remain below until the new search finishes.' : 'Checking saved events and source wording.'}</p></div></div>}
        <SavedSearches filters={resultFilters} result={result} catalogue={catalogue}>
          {result && showNegotiations && <p className={styles.count} role="status">{result.matchedCount} matching {result.matchedCount === 1 ? 'deal' : 'deals'} from {result.searchedCount} searched{result.unavailableCount ? ` · ${result.unavailableCount} unavailable` : ''}.{agreementResults && ' Negotiation history.'}</p>}
        </SavedSearches>
        {!result && !pending && <div className={styles.searchEmpty}><h2>Find language for the facts in front of you.</h2>
          <p>Choose a search type above, then select Search. Nothing runs automatically.</p>
          <div className={styles.examples}><div><strong>Language</strong><p>“clinical milestones” or “best and final”</p></div>
            <div><strong>Fact patterns</strong><p>Exclusivity resisted, then granted</p></div>
            <div><strong>Event sequences</strong><p>Exclusivity request, then a proposal</p></div></div></div>}
        {result && <>
          <AgreementResults results={agreementResults} filters={resultFilters} pending={pending} />
          {result.unavailableDeals?.length > 0 && <p role="alert" className={styles.notice}>Not searched: {result.unavailableDeals.map(deal => deal.label).join(', ')}. These readings could not be verified.</p>}
          {showNegotiations && result.mode !== 'pattern' && <nav className={styles.resultFilters} aria-label="Filter search results">
            <span>{agreementResults ? 'Negotiation events' : 'Events'}</span>
            <button type="button" onClick={() => selectType('')} aria-pressed={!selectedType} disabled={pending}>All events</button>
            {wording.RESULT_TYPES.filter(type => result.typeCounts?.[type.key] > 0).map(type =>
              <button key={type.key} type="button" onClick={() => selectType(type.key)} disabled={pending}
                aria-pressed={selectedType === type.key}>{type.label} ({result.typeCounts[type.key]})</button>)}
          </nav>}
          {result.mode === 'pattern' && result.pattern && <details className={styles.scope}><summary>How this search matches events</summary><p>{result.pattern.limitation}</p></details>}
          {catalogue.unavailableCount > 0 && <p className={styles.notice}>{catalogue.unavailableCount} saved readings could not be verified and are outside the available search scope.</p>}
          {showNegotiations && result.deals.length === 0 && <div className={styles.emptyResult}><h2>{agreementResults ? 'No negotiation matches found' : 'No matches found'}</h2>
            {selectedType && completeResult.matchedCount > 0
              ? <p>No matches in {wording.RESULT_TYPES.find(type => type.key === selectedType)?.label.toLowerCase()}. <button type="button" onClick={() => selectType('')} disabled={pending}>Show all events</button></p>
              : <p>Try fewer words, a different event type or a wider date range.</p>}</div>}
          {result.dealPagination?.total > 1 && <nav className={styles.actions} aria-label="Matching deal pages">
            {result.dealPagination.page > 1 && <Link prefetch={false} href={queries.searchHref({...resultFilters,dealPage:String(result.dealPagination.page-1)})}>Previous deal</Link>}
            <span>Deal {result.dealPagination.page} of {result.dealPagination.total}</span>
            {result.dealPagination.page < result.dealPagination.total && <Link prefetch={false} href={queries.searchHref({...resultFilters,dealPage:String(result.dealPagination.page+1)})}>Next deal</Link>}
          </nav>}
          {result.deals.map(deal => <section className={styles.group} key={deal.key}>
            <div className={styles.dealResultHeading}><h2>{deal.label}</h2>
              <Link href={deal.href} prefetch={false}>Explore deal</Link></div>
            {deal.unavailable ? <p role="status">This saved reading could not be searched.</p> : <>
              {result.mode === 'pattern' ? <PatternMatches deal={deal} /> : <>
              {deal.wordingGroups?.map(group => <WordingResult key={group.id} group={group} query={filters.q} />)}
              {(!deal.wordingGroups || !filters.q && !deal.wordingGroups.length) && deal.results.map(row => <article className={styles.result} key={row.id}>
                {[...new Map(row.matched_records.flatMap(record => record.source || [])
                  .map(source => [source.evidence_span_id || source.quotation, source])).values()]
                  .map(source => <SourceQuotation key={source.evidence_span_id} text={source.quotation} />)}
                <div className={styles.resultContext}>
                  <h3>{row.preview_link ? <Link href={row.preview_link} prefetch={false}>{row.title}</Link> : row.title}</h3>
                  <Attribution items={row.matched_records.flatMap(record => record.attributions || [])} />
                <details className={styles.factDetails}><summary>Saved event details</summary>
                {row.matched_records.map(record => <dl className={styles.fields} key={record.record_ref.record_id}>
                  {record.fields.map(([key, value]) => <React.Fragment key={key}><dt>{humanLabel(key)}</dt><dd>{visible(value)}</dd></React.Fragment>)}
                </dl>)}
                </details>
                </div>
              </article>)}
              {deal.passages?.state === 'AVAILABLE' && deal.passages.results.map(passage => <article className={styles.result} key={passage.passage_id}>
                <SourceQuotation text={passage.text} query={filters.q} />
                <p className={styles.resultContext}>Source paragraph {passage.source_index + 1} · <Link href={deal.href} prefetch={false}>Open source search</Link></p>
              </article>)}
              {!deal.results.length && !deal.passages?.results?.length && <p className={styles.notice}>No matches in the searched saved material.</p>}
              </>}
              <details className={styles.meta}><summary>Reading version</summary><code>{deal.revision}</code></details>
            </>}
          </section>)}
        </>}
      </>}
    </main></div></>;
}

ExplorePage.noLayout = true;
