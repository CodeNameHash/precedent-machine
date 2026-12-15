import React, { useEffect, useMemo, useRef, useState } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import Router from 'next/router';
import ResearchShell from '../../components/research/ResearchShell';
import styles from '../../storylines/components/storylines/CompletedDealLibrary.module.css';
import queries from '../../lib/research/native-storylines/lib/client/completed-deal-queries';
import patternCatalogue from '../../storylines/lib/storylines/ordered-query-patterns';
import vocabulary from '../../storylines/lib/storylines/completed-search-vocabulary';
import wording from '../../storylines/lib/storylines/search-wording';
import searchResults from '../../lib/research/native-storylines/lib/client/completed-search-results';
import SearchSourceQuotation from '../../storylines/components/storylines/SearchSourceQuotation';
const EMPTY_FILTERS = Object.freeze({});

export async function getServerSideProps(context) {
  return require('../../lib/research/storyline-global').loadPage(context, 'explore');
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
      const label = [patternCatalogue.getOrderedPattern(filters.pattern)?.label,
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

function SubmittedSearch({ filters, catalogue, onEdit }) {
  const mode = vocabulary.MODES.find(item => item.key === vocabulary.searchMode(filters));
  const subject = patternCatalogue.getOrderedPattern(filters.pattern)?.label
    || (filters.event1 ? `${vocabulary.eventLabel(filters.event1)} then ${vocabulary.eventLabel(filters.event2)}`
      : filters.concept ? vocabulary.eventLabel(filters.concept) : '');
  const scope = catalogue.deals.find(deal => deal.key === filters.deal)?.label || 'All available deals';
  const criteria = [subject, filters.q && `“${filters.q}”`, filters.party && `Party: ${filters.party}`,
    filters.from && `From ${filters.from}`, filters.to && `To ${filters.to}`].filter(Boolean);
  return <section className={styles.submittedSearch} aria-label="Current search">
    <div><span className={styles.submittedMode}>{mode.label}</span><strong>{criteria.join(' · ') || 'All matching events'}</strong>
      <span className={styles.submittedScope}>{scope}</span></div>
    <button type="button" onClick={onEdit} aria-expanded="false" aria-controls="search-controls">Edit search</button>
  </section>;
}

export default function ExplorePage({ authenticationRequired = false, catalogue, filters = EMPTY_FILTERS, result: completeResult, seedProcess, agreementHref = null }) {
  const [mode, setMode] = useState(vocabulary.searchMode(filters));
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
    setPatternKey(filters.pattern || ''); setPending(false); setSearchError('');
    setEditing(!completeResult); setTypeSelection({ result: completeResult, type: filters.type || '' });
  }, [filters, completeResult]);
  useEffect(() => {
    if (editing && completeResult) formRef.current?.querySelector('input[type="search"], select')?.focus();
  }, [editing, completeResult]);
  useEffect(() => {
    const start = (url, options = {}) => {
      if (url.startsWith('/research/process-search') && !(options.shallow && searchResults.localTypeFromHref(url, filters) !== null)) {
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
  const deals = catalogue?.deals?.filter(deal => deal.state === 'ready') || [];
  const scopeCatalogue = {...catalogue,deals:[...deals,...seedProcess.deals]};
  const readingCount = deals.filter(deal => deal.state === 'ready').length;
  const includeRecords = mode==='language';
  const searchableDeals = [...deals, ...(includeRecords ? seedProcess.deals : [])];
  const visibleDeals = deals.filter(deal => deal.label.toLocaleLowerCase().includes(dealQuery.toLocaleLowerCase()));
  const canSearch = mode === 'patterns' ? !!pattern : mode === 'sequence' ? events.every(vocabulary.isEvent) : true;
  return <ResearchShell active="processSearch"><Head><title>Process search · Corpus</title><meta name="robots" content="noindex,nofollow" /></Head>
    <div className={styles.searchLayout}><aside className={styles.searchSidebar} aria-label="Deal navigation">
      <button className={styles.browseDeals} type="button" aria-label="Browse deals" aria-expanded={dealNavigationOpen} aria-controls="search-deal-navigation"
        onClick={() => setDealNavigationOpen(previous => !previous)}>Browse deals</button>
      <div id="search-deal-navigation" className={styles.dealNavigationPanel} data-open={dealNavigationOpen}>
      <p className={styles.sidebarTitle}>Search coverage</p>
      <Link className={styles.sidebarAll} href="/research/seed">Deal directory</Link>
      <label className={styles.dealFinder}>Find a deal<input type="search" value={dealQuery}
        onChange={event => setDealQuery(event.target.value)} placeholder="Company or buyer" /></label>
      <nav aria-label="Filing readings">{visibleDeals.map(deal =>
        <Link key={deal.key} href={deal.href || deal.termsHref} prefetch={false}>{deal.label}</Link>)}</nav>
      {!visibleDeals.length && <p className={styles.sidebarEmpty}>No deals match that name.</p>}
      </div>
    </aside><main className={`${styles.shell} ${styles.exploreShell}`}>
      <div className={styles.heading}><h1>Process search</h1><p>{readingCount} filing {readingCount === 1 ? 'background' : 'backgrounds'} · {seedProcess.publicCount} other public deals · {seedProcess.privateCount} private acquisitions with sourced dates</p></div>
      {authenticationRequired ? <p>Reload this page with the saved review credentials.</p> : <>
        {!editing && completeResult && <SubmittedSearch filters={filters} catalogue={scopeCatalogue} onEdit={() => setEditing(true)} />}
        <div hidden={!editing}>
        <div className={styles.searchModes} role="tablist" aria-label="Search type">{vocabulary.MODES.map((item, index) =>
          <button type="button" role="tab" id={`tab-${item.key}`} aria-selected={mode === item.key}
            tabIndex={mode === item.key ? 0 : -1} onKeyDown={event => moveMode(event, index)}
            aria-controls="search-controls" key={item.key} onClick={() => setMode(item.key)}>{item.label}</button>)}</div>
        <form ref={formRef} key={queries.searchHref(searchResults.newSearchFilters(filters))}
          action="/research/process-search" method="get" className={styles.form} onSubmit={submit}
          role="tabpanel" id="search-controls" aria-labelledby={`tab-${mode}`}>
          <input type="hidden" name="mode" value={mode} />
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
          <details className={styles.extra} open={!!(filters.party || filters.from || filters.to)}><summary>Party and dates</summary><div>
            <label>Party<input name="party" defaultValue={filters.party} maxLength={300} /></label>
            <label>From<input name="from" type="date" defaultValue={filters.from} /></label>
            <label>To<input name="to" type="date" defaultValue={filters.to} /></label>
          </div></details>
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
        {agreementHref && <p><Link prefetch={false} href={agreementHref}>See agreement wording matches{filters.q ? ' for “'+filters.q+'”' : ''}</Link></p>}
        <SavedSearches filters={resultFilters} result={result} catalogue={scopeCatalogue}>
          {result && result.searchedCount>0 && <p className={styles.count} role="status">{result.matchedCount} matching {result.matchedCount === 1 ? 'deal' : 'deals'} from {result.searchedCount} searched{result.unavailableCount ? ` · ${result.unavailableCount} unavailable` : ''}.</p>}
        </SavedSearches>
        {!result && !pending && <div className={styles.searchEmpty}><h2>Find language for the facts in front of you.</h2>
          <p>Choose a search type above, then select Search. Nothing runs automatically.</p>
          <div className={styles.examples}><div><strong>Language</strong><p>“clinical milestones” or “best and final”</p></div>
            <div><strong>Fact patterns</strong><p>Exclusivity resisted, then granted</p></div>
            <div><strong>Event sequences</strong><p>Exclusivity request, then a proposal</p></div></div></div>}
        {result && <>
          {seedProcess.total>0 && <section aria-label="Sourced process records">
            <h2>Sourced process records</h2><p>{seedProcess.total} matching records</p>
            {seedProcess.rows.map(row=><article key={row.href} className={styles.sequence}>
              <p className={styles.meta}>{row.category} · {row.source}</p>
              <h3><Link prefetch={false} href={row.href}>{row.deal} · {row.title}</Link></h3><p>{row.summary}</p>
            </article>)}
            {seedProcess.total>seedProcess.pageSize && <nav className={styles.actions} aria-label="Process record pages">
              {seedProcess.page>1 && <Link prefetch={false} href={queries.searchHref({...resultFilters,recordPage:String(seedProcess.page-1)})}>Previous records</Link>}
              <span>Page {seedProcess.page} of {Math.ceil(seedProcess.total/seedProcess.pageSize)}</span>
              {seedProcess.page*seedProcess.pageSize<seedProcess.total && <Link prefetch={false} href={queries.searchHref({...resultFilters,recordPage:String(seedProcess.page+1)})}>More records</Link>}
            </nav>}</section>}

          {result.unavailableDeals?.length > 0 && <p role="alert" className={styles.notice}>Not searched: {result.unavailableDeals.map(deal => deal.label).join(', ')}. These readings could not be verified.</p>}
          {result.mode !== 'pattern' && <nav className={styles.resultFilters} aria-label="Filter search results">
            <span>Events</span>
            <button type="button" onClick={() => selectType('')} aria-pressed={!selectedType} disabled={pending}>All events</button>
            {wording.RESULT_TYPES.filter(type => result.typeCounts?.[type.key] > 0).map(type =>
              <button key={type.key} type="button" onClick={() => selectType(type.key)} disabled={pending}
                aria-pressed={selectedType === type.key}>{type.label} ({result.typeCounts[type.key]})</button>)}
          </nav>}
          {result.mode === 'pattern' && result.pattern && <details className={styles.scope}><summary>How this search matches events</summary><p>{result.pattern.limitation}</p></details>}
          {catalogue.unavailableCount > 0 && <p className={styles.notice}>{catalogue.unavailableCount} saved readings could not be verified and are outside the available search scope.</p>}
          {(result.searchedCount>0 || !seedProcess.total) && result.deals.length === 0 && <div className={styles.emptyResult}><h2>{result.searchedCount ? 'No registered event matches' : 'No matching process records'}</h2>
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
              <Link href={deal.href} prefetch={false}>Open deal</Link></div>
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
    </main></div></ResearchShell>;
}

ExplorePage.noLayout = true;
