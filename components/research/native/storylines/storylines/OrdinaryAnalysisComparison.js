'use strict';

const React = require('react');
const { SourceEvidence } = require('../../../../../storylines/components/storylines/SourceEvidence');
const { decodeOrdinaryAnalysisComparisonAvailability, compareOrdinaryAnalyses,
  loadOrdinaryComparisonEvidence, loadOrdinaryComparisonEvent, decodeOrdinaryAnalysisComparisonLocation,
  observeOrdinaryAnalysisComparisonLocation, pushOrdinaryAnalysisComparisonLocation,
  replaceOrdinaryAnalysisComparisonLocation }
  = require('../../../../../lib/research/native-storylines/lib/client/ordinary-analysis-comparison');

const h = React.createElement;
const CONCEPTS = Object.freeze([
  ['governance.decision', 'Board decisions'], ['bid.proposal', 'Proposals'],
  ['bid.change', 'Changes to proposals'], ['meeting.occurrence', 'Meetings'],
  ['contact.event', 'Calls and other contacts'], ['negotiation.event', 'Negotiations'],
  ['process.material_event', 'Material process events'],
  ['process.important_event', 'Other important events'], ['process.signing', 'Signing'],
  ['process.deal_jump', 'Deal jumps'], ['exclusivity.request', 'Exclusivity requests'],
  ['exclusivity.entered', 'Exclusivity entered'],
  ['exclusivity.extension', 'Exclusivity extensions'],
  ['exclusivity.termination', 'Exclusivity terminations'], ['adviser.advice', 'Adviser advice'],
  ['adviser.opinion', 'Adviser opinions'], ['adviser.engagement', 'Adviser engagements'],
  ['adviser.fee', 'Adviser fees'], ['process.disclosed_interest', 'Disclosed interests']
]);
const CONCEPT_IDS = Object.freeze(CONCEPTS.map(([value]) => value));
const VERIFIED_AVAILABILITIES = new WeakMap();

function verifiedAvailability(value) {
  if (value && typeof value === 'object' && VERIFIED_AVAILABILITIES.has(value)) {
    return VERIFIED_AVAILABILITIES.get(value);
  }
  const verified = decodeOrdinaryAnalysisComparisonAvailability(value);
  if (value && typeof value === 'object') VERIFIED_AVAILABILITIES.set(value, verified);
  return verified;
}

function ComparisonSource({ release, fact, link, index, fetcher }) {
  const [state, setState] = React.useState({ status: 'IDLE', evidence: null });
  const loading = React.useRef(false);
  async function load() {
    if (loading.current || state.status === 'READY') return;
    loading.current = true; setState({ status: 'LOADING', evidence: null });
    try {
      const evidence = await loadOrdinaryComparisonEvidence({ release, fact, link, fetcher });
      setState({ status: 'READY', evidence });
    } catch { setState({ status: 'ERROR', evidence: null }); }
    finally { loading.current = false; }
  }
  return h('details', { onToggle: event => { if (event.currentTarget.open) void load(); } },
    h('summary', null, `Source ${index + 1}`),
    state.status === 'READY' ? h(SourceEvidence, { evidence: state.evidence })
      : state.status === 'ERROR' ? h('div', null,
        h('p', { role: 'alert' }, 'This source could not be verified.'),
        h('button', { type: 'button', onClick: () => void load() }, 'Retry source'))
        : h('p', { role: 'status' }, 'Loading saved source…'));
}

function SavedComparisonEvent({ release, fact, fetcher }) {
  const [state, setState] = React.useState({ status: 'IDLE', result: null });
  const loading = React.useRef(false);
  async function load() {
    if (loading.current || state.status === 'READY') return;
    loading.current = true; setState({ status: 'LOADING', result: null });
    try {
      const result = await loadOrdinaryComparisonEvent({ release, fact, fetcher });
      setState({ status: 'READY', result });
    } catch { setState({ status: 'ERROR', result: null }); }
    finally { loading.current = false; }
  }
  return h('details', { onToggle: event => { if (event.currentTarget.open) void load(); } },
    h('summary', null, 'Open saved event'),
    state.status === 'READY' ? h('section', { 'aria-label': 'Saved reviewed event facts' },
      h('p', null, 'Reviewed facts in this saved set. This is not a full account of the event.'),
      state.result.facts.map(row => h('article', { key: row.record_id },
        h('p', null, row.date || 'Exact timing not stated'), h('h4', null, row.heading),
        row.lead && h('p', null, row.lead),
        row.details.length > 0 && h('ul', null,
          row.details.map((detail, index) => h('li', { key: index }, detail))),
        row.source_links.map((link, index) => h(ComparisonSource,
          { key: link.evidence_span_id, release, fact: row, link, index, fetcher })))))
      : state.status === 'ERROR' ? h('div', null,
        h('p', { role: 'alert' }, 'This saved event could not be verified.'),
        h('button', { type: 'button', onClick: () => void load() }, 'Retry event'))
        : h('p', { role: 'status' }, 'Loading saved event…'));
}

function ComparisonResults({ result, availability, styles, fetcher }) {
  if (!result) return null;
  const members = new Map(availability.eligible_releases
    .map(row => [row.storyline_release_id, row]));
  return h('section', { className: styles.results, 'aria-live': 'polite' },
    h('p', { className: styles.coverage }, `${result.coverage.matching_fact_count} matching reviewed ${
      result.coverage.matching_fact_count === 1 ? 'fact' : 'facts'} across ${
      result.coverage.selected_release_count} deals.`),
    h('p', { className: styles.notice }, result.qualification),
    result.releases.map(release => h('section', { key: release.storyline_release_id,
      className: styles.lane }, h('h2', null, release.label),
    release.release_coverage.source_gaps_present && h('p', { className: styles.warning },
      'This reviewed deal records source gaps.'),
    release.release_coverage.status !== 'COMPLETE' && h('p', { className: styles.warning },
      ({ NOT_RECORDED: 'Source coverage is not recorded.', NOT_RUN: 'Source coverage was not run.',
        PARTIAL: 'Source coverage is partial.', FAILED: 'Source coverage failed.' }
        [release.release_coverage.status])),
    release.facts.length === 0 ? h('p', { className: styles.empty },
      'No reviewed facts match this filter. This does not show that the event did not happen.')
      : release.facts.map(fact => h('article', { key: fact.record_id,
        className: styles.resultCard },
      h('div', { className: styles.resultMeta },
        h('span', null, fact.date || 'Exact timing not stated')),
      h('h3', null, fact.heading), fact.lead && h('p', null, fact.lead),
      fact.details.length > 0 && h('ul', { 'aria-label': 'Saved details and qualifications' },
        fact.details.map((detail, index) => h('li', { key: `${fact.record_id}:${index}` }, detail))),
      h('div', { className: styles.links },
        members.get(release.storyline_release_id).member_kind === 'SAVED_RELEASE'
          ? h(SavedComparisonEvent, { key: `${release.storyline_release_id}:${fact.record_id}`,
            release: members.get(release.storyline_release_id), fact, fetcher })
          : h('a', { href: fact.event_href }, 'Open saved event'),
        fact.source_links.map((link, index) => h(ComparisonSource, {
          key: link.evidence_span_id, release: members.get(release.storyline_release_id),
          fact, link, index, fetcher }))))))));
}

function BlockedComparison({ styles, availability }) {
  if (availability.state === 'INSUFFICIENT_ELIGIBLE_DEALS') {
    const release = availability.eligible_releases[0];
    return h('section', null,
      h('h2', null, `${availability.comparison_universe.name}, version ${availability.comparison_universe.version}`),
      h('p', null, 'One deal is eligible. Comparison needs at least two eligible deals.'),
      h('h3', null, release.label),
      h('p', null, `${release.eligible_positive_fact_count} eligible reviewed facts are included. Selected source processing: ${release.release_coverage.status.toLowerCase().replaceAll('_', ' ')}.`),
      h('p', null, 'This processing status does not mean the reviewed facts cover the complete deal history.'),
      h('p', null, release.release_coverage.source_gaps_present ? 'Source gaps are recorded.' : 'No source gaps are recorded. This is not a finding that other events did not occur.'),
      h('p', null, `Saved version: ${release.storyline_release_id}`),
      h('p', null, `Search index version: ${availability.search_index.version}`),
      h('p', null, 'No cross-deal result or absence finding has been produced.'));
  }
  return h(React.Fragment, null,
    h('p', { className: styles.notice }, 'Comparison is not available yet.'),
    h('p', null, 'Comparison will become available after at least two reviewed deals have been checked and fixed into one saved comparison set.'),
    h('p', null, 'Until then, inspect each saved deal separately.'),
    h('div', { className: styles.links },
      h('a', { href: '/research/storylines/search' }, 'Inspect saved deals separately')));
}

function OrdinaryAnalysisComparison({ initialAvailability, styles = {}, fetcher = fetch,
  windowObject }) {
  const availability = verifiedAvailability(initialAvailability);
  const defaultSelected = availability.eligible_releases.map(row => row.storyline_release_id);
  const navigationWindow = windowObject
    || (typeof window === 'undefined' ? null : window);
  const [selected, setSelected] = React.useState(() => defaultSelected);
  const [concept, setConcept] = React.useState(CONCEPTS[0][0]);
  const [result, setResult] = React.useState(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const generation = React.useRef(0);
  const mounted = React.useRef(false);
  async function runQuery(query) {
    const token = ++generation.current;
    setBusy(true); setError(''); setResult(null);
    try {
      const found = await compareOrdinaryAnalyses({ query, availability, fetcher });
      if (mounted.current && generation.current === token) setResult(found);
    } catch {
      if (mounted.current && generation.current === token) {
        setError('Comparison could not verify every selected deal version. Retry the comparison.');
      }
    } finally {
      if (mounted.current && generation.current === token) setBusy(false);
    }
  }
  React.useEffect(() => {
    mounted.current = true;
    let stop = () => {};
    if (availability.comparison_enabled && navigationWindow) {
      const reset = queryError => {
        generation.current += 1;
        setSelected(availability.eligible_releases.map(row => row.storyline_release_id));
        setConcept(CONCEPTS[0][0]); setResult(null); setBusy(false);
        setError(queryError || '');
      };
      const restore = async query => {
        if (!query) { reset(); return; }
        setSelected(query.selected_storyline_release_ids);
        setConcept(query.concept_id); setResult(null); setError(''); setBusy(true);
        const token = ++generation.current;
        try {
          const found = await compareOrdinaryAnalyses({ query, availability, fetcher });
          if (mounted.current && generation.current === token) setResult(found);
        } catch {
          if (mounted.current && generation.current === token) {
            setError('Comparison could not verify every selected deal version. Retry the comparison.');
          }
        } finally {
          if (mounted.current && generation.current === token) setBusy(false);
        }
      };
      const invalid = () => {
        reset('This saved comparison link is not valid for the current reviewed set. Choose deals and compare again.');
        try {
          replaceOrdinaryAnalysisComparisonLocation(null, availability, CONCEPT_IDS,
            navigationWindow);
        } catch {}
      };
      try {
        void restore(decodeOrdinaryAnalysisComparisonLocation(navigationWindow.location.search,
          availability, CONCEPT_IDS));
      } catch { invalid(); }
      stop = observeOrdinaryAnalysisComparisonLocation({ windowObject: navigationWindow,
        availability, conceptIds: CONCEPT_IDS, onChange: query => void restore(query),
        onInvalid: invalid });
    }
    return () => { stop(); mounted.current = false; generation.current += 1; };
  }, [availability, fetcher, navigationWindow]);
  async function compare(event) {
    event.preventDefault();
    if (busy || selected.length < 2) return;
    const query = { schema: 'storylines-ordinary-analysis-comparison-query/1.0.0',
      corpus_read_scope: availability.corpus_read_scope,
      selected_storyline_release_ids: selected, concept_id: concept };
    try {
      if (navigationWindow) pushOrdinaryAnalysisComparisonLocation(query, availability,
        CONCEPT_IDS, navigationWindow);
    } catch {
      if (mounted.current) setError('This comparison could not be saved in browser history.');
      return;
    }
    await runQuery(query);
  }
  function toggle(releaseId, checked) {
    generation.current += 1;
    setResult(null); setError('');
    setBusy(false);
    setSelected(current => checked ? [...current, releaseId]
      : current.filter(id => id !== releaseId));
  }
  return h('main', { className: styles.shell },
    h('header', { className: styles.header }, h('p', { className: styles.eyebrow },
      'Deal storylines'), h('h1', null, 'Compare reviewed deal histories'),
    h('p', null, 'Compare reviewed facts from a fixed set of saved deal versions.')),
    !availability.comparison_enabled ? h(BlockedComparison, { styles, availability })
      : h(React.Fragment, null,
        h('p', { className: styles.coverage }, `${availability.comparison_universe.name}, version ${
          availability.comparison_universe.version}.`),
        h('form', { className: styles.form, onSubmit: compare },
          h('fieldset', null, h('legend', null, 'Reviewed deals'),
            availability.eligible_releases.map(release => h('label', {
              className: styles.check, key: release.storyline_release_id },
            h('input', { type: 'checkbox', checked: selected.includes(release.storyline_release_id),
              onChange: event => toggle(release.storyline_release_id, event.target.checked) }),
            h('span', null, release.label, h('small', null,
              ` Reviewed facts: ${release.eligible_positive_fact_count}.`))))),
          h('div', { className: styles.filters }, h('label', null,
            'Event type', h('select', { value: concept,
              onChange: event => { generation.current += 1; setConcept(event.target.value);
                setResult(null); setError(''); setBusy(false); } },
            CONCEPTS.map(([value, label]) => h('option', { key: value, value }, label))))),
          selected.length < 2 && h('p', { className: styles.notice },
            'Select at least two reviewed deals.'),
          error && h('p', { className: styles.error, role: 'alert' }, error),
          h('button', { className: styles.primary, type: 'submit',
            disabled: busy || selected.length < 2 }, busy ? 'Comparing…' : 'Compare selected deals')),
        h(ComparisonResults, { result, availability, styles, fetcher })));
}

module.exports = { OrdinaryAnalysisComparison, ComparisonResults };
