'use strict';

const React = require('react');
const { SourceEvidence } = require('../../../../../storylines/components/storylines/SourceEvidence');
const { loadOrdinaryAnalysisSearchCatalogue, loadOrdinarySearchEvidence, searchOrdinaryAnalyses }
  = require('../../../../../lib/research/native-storylines/lib/client/ordinary-analysis-search-client');
const { decodeOrdinaryAnalysisSearchLocation, observeOrdinaryAnalysisSearchLocation,
  pushOrdinaryAnalysisSearchLocation, reloadOrdinaryAnalysisSearchLocation }
  = require('../../../../../lib/research/native-storylines/lib/client/ordinary-analysis-search-navigation');
const { compileOrdinaryAnalysisTypedSearch }
  = require('../../../../../storylines/lib/client/ordinary-analysis-typed-search');
const { ORDINARY_SEARCH_EVENTS }
  = require('../../../../../storylines/lib/storylines/ordinary-analysis-search-vocabulary');
const { OrdinaryAnalysisSemanticSearch } = require('./OrdinaryAnalysisSemanticSearch');
const { ReviewedSearchFinding } = require('./ReviewedSearchFinding');

const h = React.createElement;
const EVENTS = Object.freeze([Object.freeze(['', 'All events']),
  ...ORDINARY_SEARCH_EVENTS.map(row => Object.freeze([row.concept_id, row.label]))]);
const RESPONSE_CATEGORIES = Object.freeze([
  ['', 'All saved response categories'],
  ['OUTRIGHT_REJECTION', 'Outright rejection'],
  ['CONDITIONAL_REFUSAL', 'Conditional refusal'],
  ['CONCERN_WITHOUT_REJECTION', 'Concern discussed, no refusal stated']
]);
const RESPONSE_CATEGORY_LABELS = Object.freeze(Object.fromEntries(RESPONSE_CATEGORIES));

function SearchSource({ row, link, index, label = null, fetcher = fetch }) {
  const [state, setState] = React.useState({ status: 'IDLE', evidence: null });
  const loading = React.useRef(false);
  async function load() {
    if (loading.current || state.status === 'READY') return;
    loading.current = true; setState({ status: 'LOADING', evidence: null });
    try {
      const evidence = await loadOrdinarySearchEvidence({ row, link, fetcher });
      setState({ status: 'READY', evidence });
    } catch { setState({ status: 'ERROR', evidence: null }); }
    finally { loading.current = false; }
  }
  return h('details', { onToggle: event => { if (event.currentTarget.open) void load(); } },
    h('summary', null, label || `Source ${index + 1}`),
    state.status === 'READY' ? h(SourceEvidence, { evidence: state.evidence })
      : state.status === 'ERROR' ? h('div', null,
        h('p', { role: 'alert' }, 'This source could not be verified.'),
        h('button', { type: 'button', onClick: () => void load() }, 'Retry source'))
        : h('p', { role: 'status' }, 'Loading saved source…'));
}

function ResultRow({ row, styles, fetcher }) {
  function proposalCard(proposal, label, key) {
    return h('section', { key, className: styles.proposalContext, 'aria-label': label },
      h('p', { className: styles.resultMeta }, label, proposal.date && ` · ${proposal.date}`),
      h('h4', null, proposal.heading), proposal.lead && h('p', null, proposal.lead),
      proposal.unresolved_issue && h('p', { className: styles.warning },
        'This linked proposal has an unresolved issue. Do not treat it as confirmed.'),
      h(SearchSource, { row: { ...row, occurrence_id: proposal.occurrence_id,
        source_links: [proposal.source_link] }, link: proposal.source_link, index: 0,
      label: 'Proposal source', fetcher }));
  }
  return h('article', { className: styles.resultCard },
    h('div', { className: styles.resultMeta },
      h('span', null, row.deal_label), h('span', null,
        row.date_state === 'EXACT_DATE' ? row.date : row.date || 'Date not stated')),
    h('h3', null, row.heading), row.lead && h('p', null, row.lead),
    row.match_explanation && h('p', { className: styles.coverage }, row.match_explanation),
    (!row.proposal_responses || row.proposal_responses.length === 0)
      && row.referenced_proposals?.map(proposal => proposalCard(proposal, 'Relevant saved proposal',
        `${proposal.occurrence_id}:${proposal.source_link.evidence_span_id}`)),
    row.proposal_responses?.map(response => h('section', { key: response.record_id,
      className: styles.proposalContext, 'aria-label': 'Saved proposal response' },
    h('h4', null, 'Saved proposal response'),
    h('p', { className: styles.resultMeta }, response.category
      ? `${row.lane === 'REVIEWED' ? 'Reviewed' : 'Draft'} response category: ${
        RESPONSE_CATEGORY_LABELS[response.category]}`
      : 'No saved response category'),
    response.stated_reason && h('p', null, `Stated reason: ${response.stated_reason}`),
    response.action && h('p', null, `Action: ${response.action}`),
    response.conditions.length > 0 && h('div', null, h('p', null, 'Conditions:'),
      h('ul', null, response.conditions.map(condition => h('li', { key: condition }, condition)))),
    response.source_links.map((link, index) => h(SearchSource, {
      key: `${response.record_id}:${link.evidence_span_id}`,
      row: { ...row, source_links: response.source_links }, link, index,
      label: `Response source ${index + 1}`, fetcher })),
    response.referenced_proposals.map(proposal => proposalCard(proposal, 'Referenced proposal',
      `${response.record_id}:${proposal.occurrence_id}:${proposal.source_link.evidence_span_id}`)))),
    row.decision_details?.length > 0 && h('details', null,
      h('summary', null, 'Stated reason or concern, Board action and conditions'),
      h('dl', null, row.decision_details.flatMap((detail, index) => [
        h('dt', { key: `${index}:label` }, detail.label),
        h('dd', { key: `${index}:text` }, detail.text)
      ]))),
    row.unresolved_issue && h('p', { className: styles.warning },
      'This saved event has an unresolved issue. Do not treat it as confirmed.'),
    row.bidders.length > 0 && h('p', { className: styles.resultMeta },
      `Bidder: ${row.bidders.join(', ')}`),
    h('div', { className: styles.links },
      h('a', { href: row.href }, 'Open saved event'),
      row.source_links.map((link, index) => row.evidence_scope
        ? h(SearchSource, { key: `${row.scope_key}:${link.evidence_span_id}`, row, link, index, fetcher })
        : h('a', { key: link.evidence_span_id,
          href: row.href }, `Open source in saved event ${index + 1}`))));
}

function SearchResults({ result, styles = {}, fetcher }) {
  if (!result) return null;
  const coverage = result.coverage;
  const lanes = [
    ['reviewed', 'Reviewed precedent',
      'Only lawyer-reviewed saved facts appear here.'],
    ['draft', 'Draft, not precedent',
      'These are saved analysis proposals. They are not reviewed precedent.']
  ];
  return h('section', { className: styles.results, 'aria-live': 'polite' },
    h('p', { className: styles.coverage },
      `${coverage.matched_occurrence_count} matching saved ${
        coverage.matched_occurrence_count === 1 ? 'event' : 'events'} across ${
        coverage.examined_occurrence_count} saved event records searched.`),
    coverage.excluded_unknown_date_count > 0 && h('p', { className: styles.notice },
      `${coverage.excluded_unknown_date_count} saved events without an exact date were excluded by the date filter.`),
    result.query?.response_category && coverage.matched_occurrence_count === 0
      && h('p', { className: styles.notice },
        'No saved event with this response category matched. This does not prove that no such response occurred.'),
    lanes.map(([key, title, note]) => h('section', { key, className: styles.lane,
      'aria-labelledby': `${key}-results-title` },
    h('h2', { id: `${key}-results-title` }, title), h('p', null, note),
    result.lanes[key].length === 0 ? h('p', { className: styles.empty }, result.next_cursor
      ? `No ${key === 'reviewed' ? 'reviewed facts' : 'saved draft events'} on this page. More matching events remain.`
      : key === 'reviewed' ? 'No reviewed facts match these filters.'
        : 'No saved draft events match these filters.')
      : result.lanes[key].map(row => h(ResultRow, { key: `${row.scope_key}:${row.occurrence_id}`, row, styles, fetcher })))));
}

function mergeResults(current, next) {
  if (!current) return next;
  return { ...next, lanes: { reviewed: [...current.lanes.reviewed, ...next.lanes.reviewed],
    draft: [...current.lanes.draft, ...next.lanes.draft] } };
}

function OrdinaryAnalysisSearch({ initialCatalogue = null, initialResult = null,
  styles = {}, fetcher = fetch }) {
  const [catalogue, setCatalogue] = React.useState(initialCatalogue);
  const [selected, setSelected] = React.useState(() =>
    initialCatalogue?.scopes.map(row => row.scope_key) || []);
  const [bidder, setBidder] = React.useState('');
  const [event, setEvent] = React.useState('');
  const [text, setText] = React.useState('');
  const [topic, setTopic] = React.useState('');
  const [dateFrom, setDateFrom] = React.useState('');
  const [dateTo, setDateTo] = React.useState('');
  const [result, setResult] = React.useState(initialResult);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const [typedInput, setTypedInput] = React.useState('');
  const [typedState, setTypedState] = React.useState(null);
  const [responseCategory, setResponseCategory] = React.useState('');
  const [resultMode, setResultMode] = React.useState('STRUCTURED');
  const generation = React.useRef(0);
  function syncVisibleQuery(query) {
    setSelected(query.scope_keys); setBidder(query.bidder || ''); setEvent(query.event || '');
    setText(query.text || ''); setTopic(query.topic || '');
    setResponseCategory(query.response_category || '');
    setDateFrom(query.date_from || ''); setDateTo(query.date_to || '');
  }
  function clearTyped() { setTypedInput(''); setTypedState(null); }
  React.useEffect(() => {
    if (catalogue) return undefined;
    let live = true;
    loadOrdinaryAnalysisSearchCatalogue({ fetcher }).then(value => {
      if (!live) return;
      setCatalogue(value); setSelected(value.scopes.map(row => row.scope_key));
    }).catch(() => { if (live) setError('Saved deals could not be verified. Retry this page.'); });
    return () => { live = false; };
  }, [catalogue, fetcher]);

  React.useEffect(() => {
    if (!catalogue || typeof window === 'undefined') return undefined;
    function applyQuery(query) {
      syncVisibleQuery(query); clearTyped(); setResultMode('STRUCTURED'); setResult(null); setError('');
    }
    function refuseLocation() {
      generation.current += 1; clearTyped(); setResultMode('STRUCTURED'); setResult(null); setBusy(false);
      setError('The saved search link could not be verified. No search was run.');
    }
    async function restoreLocation(search) {
      const token = ++generation.current;
      let query;
      try { query = decodeOrdinaryAnalysisSearchLocation(search, catalogue); }
      catch { refuseLocation(); return; }
      if (!query) {
        setSelected(catalogue.scopes.map(row => row.scope_key));
        setBidder(''); setEvent(''); setText(''); setTopic(''); setResponseCategory('');
        setDateFrom(''); setDateTo('');
        clearTyped(); setResult(null); setBusy(false); setError('');
        if (!new URLSearchParams(search).has('semantic')) setResultMode('STRUCTURED');
        return;
      }
      applyQuery(query); setBusy(true);
      try {
        const restored = await reloadOrdinaryAnalysisSearchLocation({ search, catalogue,
          searcher: submitted => searchOrdinaryAnalyses({ query: submitted, catalogue, fetcher }),
          isCurrent: () => generation.current === token });
        if (restored && !restored.stale) setResult(restored.result);
      } catch {
        if (generation.current === token) {
          setError('Search could not verify every selected saved deal. Retry the search.');
        }
      } finally { if (generation.current === token) setBusy(false); }
    }
    const stop = observeOrdinaryAnalysisSearchLocation({ windowObject: window, catalogue,
      onChange: () => void restoreLocation(window.location.search), onInvalid: refuseLocation });
    void restoreLocation(window.location.search);
    return stop;
  }, [catalogue, fetcher]);

  function makeQuery(cursor = null) {
    const responseQuery = topic === 'PROPOSAL_RESPONSE' || Boolean(responseCategory);
    return { schema: responseQuery
      ? 'storylines-ordinary-analysis-search-query/1.2.0'
      : 'storylines-ordinary-analysis-search-query/1.1.0', scope_keys: selected,
      bidder: bidder.trim() || null, event: event || null, date_from: dateFrom || null,
      date_to: dateTo || null, cursor, limit: 20, text: text.trim() || null, topic: topic || null,
      ...(responseQuery ? { response_category: responseCategory || null } : {}) };
  }
  function change(setter, value) {
    generation.current += 1; clearTyped(); setResultMode('STRUCTURED'); setter(value);
    setResult(null); setBusy(false); setError('');
  }
  async function runSearch(cursor = null, priorQuery = null, directQuery = null) {
    if (selected.length === 0 || busy) return;
    const token = ++generation.current;
    const submitted = directQuery || (priorQuery ? { ...priorQuery, cursor } : makeQuery(cursor));
    setResultMode('STRUCTURED'); setBusy(true); setError('');
    try {
      const next = await searchOrdinaryAnalyses({ query: submitted, catalogue, fetcher });
      if (generation.current === token) {
        if (!cursor && typeof window !== 'undefined') {
          pushOrdinaryAnalysisSearchLocation(submitted, window);
        }
        setResult(cursor ? current => mergeResults(current, next) : next);
      }
    } catch {
      if (generation.current === token) {
        setError('Search could not verify every selected saved deal. Retry the search.');
      }
    }
    finally { if (generation.current === token) setBusy(false); }
  }
  function runTypedSearch() {
    if (busy) return;
    const compilation = compileOrdinaryAnalysisTypedSearch({ input: typedInput,
      scopeKeys: selected });
    if (!compilation.ok) {
      generation.current += 1; setResultMode('STRUCTURED'); setResult(null); setBusy(false); setError('');
      setTypedState({ mode: 'REFUSED', compilation });
      return;
    }
    syncVisibleQuery(compilation.query); setResultMode('STRUCTURED'); setResult(null); setError('');
    setTypedState({ mode: 'COMPILED', compilation });
    void runSearch(null, null, compilation.query);
  }
  function runBroaderTypedSearch() {
    if (busy || typedState?.mode !== 'REFUSED') return;
    const query = typedState.compilation.broader_search?.query;
    if (!query) return;
    syncVisibleQuery(query); setResultMode('STRUCTURED'); setResult(null); setError('');
    setTypedState({ mode: 'BROADER', compilation: typedState.compilation });
    void runSearch(null, null, query);
  }
  function toggle(key) {
    generation.current += 1; clearTyped(); setResultMode('STRUCTURED');
    setResult(null); setBusy(false); setError('');
    setSelected(values => values.includes(key) ? values.filter(value => value !== key)
      : [...values, key]);
  }
  return h('main', { className: styles.shell },
    h('header', { className: styles.header }, h('p', { className: styles.eyebrow }, 'Deal storylines'),
      h('h1', null, 'Search saved deal histories'),
      h('p', null, 'Find the relevant discussion or decision, then inspect its context and source. This searches saved detail without starting a new analysis.'),
      h('p', { className: styles.notice },
        'Search is limited to verified Background sections in the selected saved filings. Other filing sections and later disclosures that have not been processed are not included.')),
    h('form', { className: styles.form, onSubmit: eventObject => {
      eventObject.preventDefault(); clearTyped(); void runSearch(); } },
    h('fieldset', null, h('legend', null, 'Saved deals'),
      catalogue?.scopes.length === 0 && h('p', {className:styles.notice},
        'No verified earlier analysis is available in this collection. ',
        h('a', {href:'/research/storylines/explore'}, 'Search the registered deal histories')),
      catalogue?.scopes.map(scope => h('label', { key: scope.scope_key, className: styles.check },
        h('input', { type: 'checkbox', checked: selected.includes(scope.scope_key),
          onChange: () => toggle(scope.scope_key) }), h('span', null, scope.label)))
      || h('p', null, 'Loading saved deals…')),
    h('details', { className: styles.notice },
      h('summary', null, 'Ask about saved events'),
      h('p', null, 'Ask one supported ordinary question about a saved event type. You can name one bidder, use an inclusive date range and put search words in quotation marks. All quoted words must appear, but their order can differ.'),
      h('p', null, 'Example: Which Board decisions involve Pfizer between 2025-01-01 and 2025-09-30 mentioning "closing certainty"?'),
      h('p', null, 'You can also use exact filters: Proposal responses; response category: conditional refusal; bidder: Pfizer'),
      h('p', null, 'Search includes the saved Background event records. It may omit events not captured in those records.'),
      h('p', null, 'Search can filter a saved response category. It cannot classify a response as a rejection from other wording.'),
      h('label', null, h('span', null, 'Typed filters or ordinary question'), h('input', { value: typedInput,
        maxLength: 512, onChange: value => { setTypedInput(value.target.value); setTypedState(null); },
        onKeyDown: eventObject => {
          if (eventObject.key === 'Enter') { eventObject.preventDefault(); runTypedSearch(); }
        }, placeholder: 'Which Board decisions mention "regulatory concerns"?' })),
      h('button', { type: 'button', className: styles.primary,
        disabled: busy || selected.length === 0 || !typedInput.trim(), onClick: runTypedSearch },
      busy ? 'Checking saved deals…' : 'Search question or filters'),
      typedState?.mode === 'COMPILED' && h('p', { className: styles.coverage },
        `Interpreted as: ${typedState.compilation.interpretation}`),
      typedState?.mode === 'REFUSED' && h('p', { role: 'alert', className: styles.error },
        typedState.compilation.failure.message),
      typedState?.compilation.broader_search && h('p', { className: styles.warning },
        typedState.compilation.broader_search.note),
      typedState?.mode === 'REFUSED' && typedState.compilation.broader_search
        && h('button', { type: 'button', className: styles.primary, disabled: busy,
          onClick: runBroaderTypedSearch }, typedState.compilation.broader_search.label),
      typedState?.mode === 'BROADER' && h('p', { className: styles.coverage },
        'Interpreted as: Board responses to proposals with the supported typed filters shown below.')),
    h('div', { className: styles.filters },
      h('label', null, h('span', null, 'Topic'), h('select', { value: topic,
        onChange: value => { change(setTopic, value.target.value);
          if (value.target.value !== 'PROPOSAL_RESPONSE') setResponseCategory(''); } },
        h('option', { value: '' }, 'All topics'),
        h('option', { value: 'PROPOSAL_RESPONSE' }, 'Proposal responses'))),
      h('label', null, h('span', null, 'Saved response category'),
        h('select', { value: responseCategory,
          onChange: value => { change(setResponseCategory, value.target.value);
            if (value.target.value) setTopic('PROPOSAL_RESPONSE'); } },
        RESPONSE_CATEGORIES.map(([value, label]) => h('option', { key: value, value }, label)))),
      h('label', null, h('span', null, 'Words in saved detail'), h('input', { value: text,
        maxLength: 200, onChange: value => change(setText, value.target.value),
        placeholder: 'For example, insufficient or regulatory concerns' })),
      h('label', null, h('span', null, 'Bidder'), h('input', { value: bidder,
        onChange: value => change(setBidder, value.target.value), placeholder: 'For example, Pfizer' })),
      h('label', null, h('span', null, 'Event'), h('select', { value: event,
        onChange: value => change(setEvent, value.target.value) }, EVENTS.map(([value, label]) =>
        h('option', { key: value, value }, label)))),
      h('label', null, h('span', null, 'From date'), h('input', { type: 'date', value: dateFrom,
        onChange: value => change(setDateFrom, value.target.value) })),
      h('label', null, h('span', null, 'To date'), h('input', { type: 'date', value: dateTo,
        onChange: value => change(setDateTo, value.target.value) }))),
    topic === 'PROPOSAL_RESPONSE' && h('p', { className: styles.notice },
      'A response category appears only when the saved record has an exact proposal link and source quotation. Read the stated reason, action, conditions and source. No classified match does not prove that no such response occurred.'),
    responseCategory && h('p', { className: styles.notice },
      'For this category filter, bidder means a bidder on the same linked proposal. Words must appear in that same response\'s saved action, reason or conditions.'),
    h('button', { type: 'submit', className: styles.primary,
      disabled: busy || selected.length === 0 }, busy ? 'Checking saved deals…' : 'Search saved deals')),
    catalogue?.scopes.filter(scope=>scope.lane==='REVIEWED'&&selected.includes(scope.scope_key)).map(scope=>
      h(ReviewedSearchFinding,{key:JSON.stringify(scope),scope,styles,fetcher})),
    error && h('p', { role: 'alert', className: styles.error }, error),
    resultMode === 'STRUCTURED' && h(SearchResults, { result, styles, fetcher }),
    resultMode === 'STRUCTURED' && result?.next_cursor && h('button', { type: 'button', className: styles.primary,
      disabled: busy, onClick: () => void runSearch(result.next_cursor, result.query) },
    busy ? 'Loading…' : 'Load more results'),
    h(OrdinaryAnalysisSemanticSearch, { catalogue, selected, active: resultMode === 'SEMANTIC',
      styles, fetcher, onActivate: scopeKeys => {
        generation.current += 1; setSelected([...scopeKeys]); setResult(null); setBusy(false);
        setError(''); clearTyped(); setResultMode('SEMANTIC');
      } }));
}

module.exports = { OrdinaryAnalysisSearch, SearchResults, SearchSource, EVENTS,
  RESPONSE_CATEGORIES };
