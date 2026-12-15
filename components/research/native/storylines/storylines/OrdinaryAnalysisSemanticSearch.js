'use strict';

const React = require('react');
const { SourceEvidence } = require('../../../../../storylines/components/storylines/SourceEvidence');
const { loadOrdinaryAnalysisSemanticSearchAvailability,
  loadOrdinarySemanticSearchEvidence, searchOrdinaryAnalysesSemantically, semanticSearchCoverage }
  = require('../../../../../lib/research/native-storylines/lib/client/ordinary-analysis-semantic-search-client');
const { decodeOrdinaryAnalysisSemanticSearchLocation,
  observeOrdinaryAnalysisSemanticSearchLocation, pushOrdinaryAnalysisSemanticSearchLocation }
  = require('../../../../../lib/research/native-storylines/lib/client/ordinary-analysis-semantic-search-navigation');

const h = React.createElement;

function SemanticSource({ row, availability, fetcher }) {
  const [state, setState] = React.useState({ status: 'IDLE', evidence: null });
  const loading = React.useRef(false);
  async function load() {
    if (loading.current || state.status === 'READY') return;
    loading.current = true; setState({ status: 'LOADING', evidence: null });
    try {
      const evidence = await loadOrdinarySemanticSearchEvidence({ row, availability, fetcher });
      setState({ status: 'READY', evidence });
    } catch { setState({ status: 'ERROR', evidence: null }); }
    finally { loading.current = false; }
  }
  return h('details', { onToggle: event => { if (event.currentTarget.open) void load(); } },
    h('summary', null, 'Exact source'),
    state.status === 'READY' ? h(SourceEvidence, { evidence: state.evidence })
      : state.status === 'ERROR' ? h('div', null,
        h('p', { role: 'alert' }, 'This source could not be verified.'),
        h('button', { type: 'button', onClick: () => void load() }, 'Retry source'))
        : h('p', { role: 'status' }, 'Loading saved source…'));
}

function SemanticResults({ result, availability, styles, fetcher }) {
  if (!result) return null;
  if (result.state === 'UNAVAILABLE') return h('p', { className: styles.notice },
    'Similar passage search is not available for every selected saved deal. Structured search remains available.');
  const lanes = [['reviewed', 'Reviewed precedent',
    'Only lawyer-reviewed saved passages appear here.'], ['draft', 'Draft, not precedent',
    'These passages come from saved analysis proposals. They are not reviewed precedent.']];
  return h('section', { className: styles.results, 'aria-live': 'polite' },
    h('p', { className: styles.coverage }, `${result.coverage.matched_passage_count} similar saved ${
      result.coverage.matched_passage_count === 1 ? 'passage' : 'passages'} across ${
      result.coverage.indexed_passage_count} indexed passages.`),
    semanticSearchCoverage(result).source_examination === 'NOT_ESTABLISHED'
      && h('p', { className: styles.notice },
        'Search covers indexed saved passages, not a complete examination of the Background. Matches may omit relevant events.'),
    result.coverage.matched_passage_count === 0 && h('p', { className: styles.notice },
      'No similar saved passage met the fixed retrieval threshold. This does not prove that no such fact exists.'),
    lanes.map(([key, title, note]) => h('section', { key, className: styles.lane,
      'aria-labelledby': `semantic-${key}-results-title` },
    h('h3', { id: `semantic-${key}-results-title` }, title), h('p', null, note),
    result.lanes[key].length === 0 ? h('p', { className: styles.empty }, result.next_cursor
      ? `No ${key === 'reviewed' ? 'reviewed' : 'draft'} passages on this page. More matches remain.`
      : `No ${key === 'reviewed' ? 'reviewed' : 'draft'} passages matched.`)
      : result.lanes[key].map(row => h('article', {
        key: `${row.scope_key}:${row.record_id}:${row.evidence_span_id}`,
        className: styles.resultCard },
      h('p', { className: styles.resultMeta }, row.deal_label,
        `Similar wording, rank ${row.rank}`),
      h('blockquote', null, row.passage),
      h('div', { className: styles.links }, h('a', { href: row.href }, 'Open saved event'),
        h(SemanticSource, { row, availability, fetcher })))))));
}

function mergeResults(current, next) {
  if (!current || current.state !== 'READY' || next.state !== 'READY') return next;
  const reviewed = [...current.lanes.reviewed, ...next.lanes.reviewed];
  const draft = [...current.lanes.draft, ...next.lanes.draft];
  return { ...next, coverage: { ...next.coverage,
    returned_match_count: reviewed.length + draft.length }, lanes: { reviewed, draft } };
}

function OrdinaryAnalysisSemanticSearch({ catalogue, selected, active, onActivate,
  styles = {}, fetcher = fetch }) {
  const [availability, setAvailability] = React.useState(null);
  const [text, setText] = React.useState('');
  const [result, setResult] = React.useState(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const generation = React.useRef(0);
  const activate = React.useRef(onActivate);
  activate.current = onActivate;

  React.useEffect(() => {
    let live = true;
    loadOrdinaryAnalysisSemanticSearchAvailability({ fetcher }).then(value => {
      if (live) setAvailability(value);
    }).catch(() => { if (live) setError(
      'Similar passage search availability could not be verified. Structured search remains available.'); });
    return () => { live = false; };
  }, [fetcher]);

  React.useEffect(() => {
    if (!catalogue || !availability || typeof window === 'undefined') return undefined;
    async function restore(search) {
      const token = ++generation.current;
      let query;
      try { query = decodeOrdinaryAnalysisSemanticSearchLocation(search, catalogue); }
      catch {
        setResult(null); setBusy(false);
        setError('The saved similar-passage link could not be verified. No search was run.');
        return;
      }
      if (!query) { setResult(null); setBusy(false); setError(''); return; }
      setText(query.text); activate.current(query.scope_keys); setResult(null); setError('');
      if (availability.state !== 'READY') return;
      setBusy(true);
      try {
        const found = await searchOrdinaryAnalysesSemantically({ query, availability, fetcher });
        if (generation.current === token) setResult(found);
      } catch {
        if (generation.current === token) setError(
          'Similar passage search could not verify the selected saved deals.');
      } finally { if (generation.current === token) setBusy(false); }
    }
    const stop = observeOrdinaryAnalysisSemanticSearchLocation({ windowObject: window, catalogue,
      onChange: () => void restore(window.location.search), onInvalid: () => {
        generation.current += 1; setResult(null); setBusy(false);
        setError('The saved similar-passage link could not be verified. No search was run.');
      } });
    void restore(window.location.search);
    return stop;
  }, [availability, catalogue, fetcher]);

  React.useEffect(() => {
    generation.current += 1; setResult(null); setBusy(false); setError('');
  }, [selected.join('\0')]);

  async function run(query, more = false) {
    if (busy || availability?.state !== 'READY') return;
    const token = ++generation.current;
    activate.current(query.scope_keys); setBusy(true); setError('');
    try {
      const found = await searchOrdinaryAnalysesSemantically({ query, availability, fetcher });
      if (generation.current === token) {
        if (!more && typeof window !== 'undefined') {
          pushOrdinaryAnalysisSemanticSearchLocation(query, catalogue, window);
        }
        setResult(current => more ? mergeResults(current, found) : found);
      }
    } catch {
      if (generation.current === token) setError(
        'Similar passage search could not verify the selected saved deals.');
    } finally { if (generation.current === token) setBusy(false); }
  }
  function submit(event) {
    event.preventDefault();
    const query = { schema: 'storylines-ordinary-analysis-semantic-search-query/1.0.0',
      scope_keys: [...selected], text: text.trim(), cursor: null, limit: 20 };
    void run(query);
  }
  return h('section', { className: styles.results, 'aria-labelledby': 'semantic-search-title' },
    h('h2', { id: 'semantic-search-title' }, 'Find similar passages'),
    h('p', null, 'Ranks passages by similarity of meaning. It does not classify an event or confirm a fact.'),
    availability?.state === 'UNAVAILABLE' && h('p', { className: styles.notice },
      'Similar passage search is not available yet. Structured search above remains available.'),
    !availability && !error && h('p', { role: 'status' }, 'Checking similar passage search…'),
    availability?.state === 'READY' && h('form', { className: styles.form, onSubmit: submit },
      h('label', null, h('span', null, 'Passage or idea'), h('input', { value: text,
        minLength: 3, maxLength: 512, onChange: event => {
          generation.current += 1; setText(event.target.value); setResult(null); setError('');
        }, placeholder: 'For example, concerns about closing certainty' })),
      h('button', { type: 'submit', className: styles.primary,
        disabled: busy || selected.length === 0 || text.trim().length < 3 },
      busy ? 'Finding similar passages…' : 'Find similar passages')),
    error && h('p', { role: 'alert', className: styles.error }, error),
    active && h(SemanticResults, { result, availability, styles, fetcher }),
    active && result?.state === 'READY' && result.next_cursor && h('button', { type: 'button',
      className: styles.primary, disabled: busy, onClick: () => void run({ ...result.query,
        cursor: result.next_cursor }, true) }, busy ? 'Loading…' : 'Load more similar passages'));
}

module.exports = { OrdinaryAnalysisSemanticSearch, SemanticResults, SemanticSource };
