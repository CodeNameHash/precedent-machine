'use strict';

const React = require('react');
const { loadOrdinaryAnalysisSearchCatalogue, searchOrdinaryAnalyses }
  = require('../../lib/client/ordinary-analysis-search-client');

const h = React.createElement;
const EVENTS = Object.freeze([
  ['', 'All events'], ['bid.proposal', 'Proposals'], ['bid.change', 'Changes to proposals'],
  ['bid.collective_offer_label', 'Collective offer labels'], ['entity.alias', 'Party aliases'],
  ['meeting.occurrence', 'Meetings'], ['contact.event', 'Calls and other contacts'],
  ['meeting.attendance', 'Meeting attendees'],
  ['negotiation.event', 'Negotiating positions'], ['governance.decision', 'Board decisions'],
  ['process.material_event', 'Material process events'], ['process.signing', 'Signing'],
  ['process.deal_jump', 'Deal jumps'], ['process.important_event', 'Other important events'],
  ['exclusivity.request', 'Exclusivity requests'], ['exclusivity.entered', 'Exclusivity entered'],
  ['exclusivity.conditional_authorisation', 'Conditional exclusivity authority'],
  ['exclusivity.proposed_term_change', 'Proposed exclusivity changes'],
  ['exclusivity.extension', 'Exclusivity extensions'],
  ['exclusivity.termination', 'Exclusivity terminations'],
  ['adviser.advice', 'Adviser advice'], ['adviser.opinion', 'Adviser opinions'],
  ['adviser.engagement', 'Adviser engagements'], ['adviser.fee', 'Adviser fees'],
  ['process.disclosed_interest', 'Disclosed interests'],
  ['projection.version_count', 'Projection versions'],
  ['process.consideration_calculation', 'Consideration calculations']
]);

function ResultRow({ row, styles }) {
  return h('article', { className: styles.resultCard },
    h('div', { className: styles.resultMeta },
      h('span', null, row.deal_label), h('span', null,
        row.date_state === 'EXACT_DATE' ? row.date : row.date || 'Date not stated')),
    h('h3', null, row.heading), row.lead && h('p', null, row.lead),
    row.unresolved_issue && h('p', { className: styles.warning },
      'This proposal has an unresolved issue. Do not treat it as confirmed.'),
    row.bidders.length > 0 && h('p', { className: styles.resultMeta },
      `Bidder: ${row.bidders.join(', ')}`),
    h('div', { className: styles.links },
      h('a', { href: row.href }, 'Open saved event'),
      row.source_links.map((link, index) => h('a', { key: link.evidence_span_id,
        href: link.href, target: '_blank', rel: 'noreferrer' }, `Exact source ${index + 1}`))));
}

function SearchResults({ result, styles = {} }) {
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
        coverage.examined_occurrence_count} examined events.`),
    coverage.excluded_unknown_date_count > 0 && h('p', { className: styles.notice },
      `${coverage.excluded_unknown_date_count} saved events without an exact date were excluded by the date filter.`),
    lanes.map(([key, title, note]) => h('section', { key, className: styles.lane,
      'aria-labelledby': `${key}-results-title` },
    h('h2', { id: `${key}-results-title` }, title), h('p', null, note),
    result.lanes[key].length === 0 ? h('p', { className: styles.empty }, result.next_cursor
      ? `No ${key === 'reviewed' ? 'reviewed facts' : 'saved draft events'} on this page. More matching events remain.`
      : key === 'reviewed' ? 'No reviewed facts match these filters.'
        : 'No saved draft events match these filters.')
      : result.lanes[key].map(row => h(ResultRow, { key: row.occurrence_id, row, styles })))));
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
  const [dateFrom, setDateFrom] = React.useState('');
  const [dateTo, setDateTo] = React.useState('');
  const [result, setResult] = React.useState(initialResult);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const generation = React.useRef(0);
  React.useEffect(() => {
    if (catalogue) return undefined;
    let live = true;
    loadOrdinaryAnalysisSearchCatalogue({ fetcher }).then(value => {
      if (!live) return;
      setCatalogue(value); setSelected(value.scopes.map(row => row.scope_key));
    }).catch(() => { if (live) setError('Saved deals could not be verified. Retry this page.'); });
    return () => { live = false; };
  }, [catalogue, fetcher]);

  function makeQuery(cursor = null) {
    return { schema: 'storylines-ordinary-analysis-search-query/1.0.0', scope_keys: selected,
      bidder: bidder.trim() || null, event: event || null, date_from: dateFrom || null,
      date_to: dateTo || null, cursor, limit: 20 };
  }
  function change(setter, value) {
    generation.current += 1; setter(value); setResult(null); setError('');
  }
  async function runSearch(cursor = null, priorQuery = null) {
    if (selected.length === 0 || busy) return;
    const token = ++generation.current;
    const submitted = priorQuery ? { ...priorQuery, cursor } : makeQuery(cursor);
    setBusy(true); setError('');
    try {
      const next = await searchOrdinaryAnalyses({ query: submitted, catalogue, fetcher });
      if (generation.current === token) {
        setResult(cursor ? current => mergeResults(current, next) : next);
      }
    } catch {
      if (generation.current === token) {
        setError('Search could not verify every selected saved deal. Retry the search.');
      }
    }
    finally { setBusy(false); }
  }
  function toggle(key) {
    generation.current += 1; setResult(null); setError('');
    setSelected(values => values.includes(key) ? values.filter(value => value !== key)
      : [...values, key]);
  }
  return h('main', { className: styles.shell },
    h('header', { className: styles.header }, h('p', { className: styles.eyebrow }, 'Deal storylines'),
      h('h1', null, 'Search saved deal histories'),
      h('p', null, 'Filter events already saved in the selected deal analyses. This does not start a new analysis.')),
    h('form', { className: styles.form, onSubmit: eventObject => {
      eventObject.preventDefault(); void runSearch(); } },
    h('fieldset', null, h('legend', null, 'Saved deals'),
      catalogue?.scopes.map(scope => h('label', { key: scope.scope_key, className: styles.check },
        h('input', { type: 'checkbox', checked: selected.includes(scope.scope_key),
          onChange: () => toggle(scope.scope_key) }), h('span', null, scope.label)))
      || h('p', null, 'Loading saved deals…')),
    h('div', { className: styles.filters },
      h('label', null, h('span', null, 'Bidder'), h('input', { value: bidder,
        onChange: value => change(setBidder, value.target.value), placeholder: 'For example, Pfizer' })),
      h('label', null, h('span', null, 'Event'), h('select', { value: event,
        onChange: value => change(setEvent, value.target.value) }, EVENTS.map(([value, label]) =>
        h('option', { key: value, value }, label)))),
      h('label', null, h('span', null, 'From date'), h('input', { type: 'date', value: dateFrom,
        onChange: value => change(setDateFrom, value.target.value) })),
      h('label', null, h('span', null, 'To date'), h('input', { type: 'date', value: dateTo,
        onChange: value => change(setDateTo, value.target.value) }))),
    h('button', { type: 'submit', className: styles.primary,
      disabled: busy || selected.length === 0 }, busy ? 'Checking saved deals…' : 'Search saved deals')),
    error && h('p', { role: 'alert', className: styles.error }, error),
    h(SearchResults, { result, styles }),
    result?.next_cursor && h('button', { type: 'button', className: styles.primary,
      disabled: busy, onClick: () => void runSearch(result.next_cursor, result.query) },
    busy ? 'Loading…' : 'Load more results'));
}

module.exports = { OrdinaryAnalysisSearch, SearchResults, EVENTS };
