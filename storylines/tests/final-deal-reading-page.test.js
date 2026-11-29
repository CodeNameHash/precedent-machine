'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

require.extensions['.css'] = module => { module.exports = new Proxy({}, {
  get: (_target, key) => String(key)
}); };

const { ChronologicalDealAccount, loadAllOccurrenceEvidence, loadFirstOccurrenceEvidence,
  loadNextOccurrenceEvidencePage, noSourceNotice, retryOccurrenceEvidence }
  = require('../components/storylines/ChronologicalDealAccount');

const suffix = character => character.repeat(64);
const occurrenceId = `occurrence:${suffix('1')}`;
const evidenceId = `evidence-span:${suffix('2')}`;
const readScope = { analysis_run_id: `analysis-run:${suffix('3')}` };

function record(ordinal, evidenceSpanIds) {
  return { record_id: `candidate:${String(ordinal).padStart(64, '0')}`,
    record_kind: 'DRAFT_PROPOSAL', concept_id: 'bid.proposal', occurrence_id: occurrenceId,
    selected_revision_id: `revision:${String(ordinal).padStart(64, '0')}`,
    review_state: 'PROPOSED', qualification: 'UNQUALIFIED', exception_state: null,
    automation_outcome: 'EXCLUDED', value: { bidder: 'Recorded bidder',
      target: 'Recorded target', proposal_date: '2025-09-21', consideration: '$47.50 cash' },
    evidence_span_ids: evidenceSpanIds, later_revisions: [] };
}

function detailPage(records, { start = 0, cursor = null, next = null } = {}) {
  return { schema: 'storylines-ordinary-chronological-occurrence-page/1.0.0',
    ordinary_chronological_account_id: `ordinary-chronological-account:${suffix('4')}`,
    analysis_snapshot_id: `analysis-snapshot:${suffix('5')}`, read_scope: readScope,
    occurrence_id: occurrenceId,
    timing: { state: 'EXACT_DATE', field: 'proposal_date', label: '2025-09-21',
      sort_key: '2025-09-21' }, total_records: 2, start_ordinal: start, cursor,
    records, next_cursor: next };
}

function fakeChronologicalHarness() {
  let active = null;
  const reactPath = require.resolve('react');
  const original = require('react');
  const cached = require.cache[reactPath];
  cached.exports = { ...original,
    createElement(type, props, ...children) {
      const flatChildren = children.flat(Infinity)
        .filter(value => value !== false && value !== null && value !== undefined);
      if (typeof type === 'function' && type.name !== 'ItemComments') {
        return type({ ...(props || {}), children: flatChildren });
      }
      return { type, props: props || {}, children: flatChildren };
    },
    useState(initial) { return active.useState(initial); },
    useRef(initial) { return active.useRef(initial); },
    useEffect(callback, dependencies) { return active.useEffect(callback, dependencies); }
  };
  const componentPath = require.resolve('../components/storylines/ChronologicalDealAccount');
  delete require.cache[componentPath];
  const loaded = require(componentPath);
  cached.exports = original;
  delete require.cache[componentPath];
  function create(Component, props) {
    const states = [];
    const effects = [];
    let pending = [];
    let effectCursor = 0;
    let cursor = 0;
    const harness = { useState(initial) {
      const index = cursor++;
      if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial;
      return [states[index], value => { states[index] = typeof value === 'function'
        ? value(states[index]) : value; }];
    }, useRef(initial) {
      const index = cursor++;
      if (!(index in states)) states[index] = { current: initial };
      return states[index];
    }, useEffect(callback, dependencies) {
      const index = effectCursor++;
      if (!effects[index] || dependencies.some((value, ordinal) => value !== effects[index][ordinal])) {
        effects[index] = dependencies; pending.push(callback);
      }
    }, render() { cursor = 0; effectCursor = 0; active = harness;
      try {
        const tree = Component(props);
        const callbacks = pending; pending = []; callbacks.forEach(callback => callback());
        return tree;
      } finally { active = null; } } };
    return harness;
  }
  return { ...loaded, create };
}

function nodes(root, predicate, found = []) {
  if (!root || typeof root !== 'object') return found;
  if (predicate(root)) found.push(root);
  for (const child of root.children || []) nodes(child, predicate, found);
  return found;
}

function nodeText(root) {
  if (typeof root === 'string' || typeof root === 'number') return String(root);
  const children = root?.children || (Array.isArray(root?.props?.children)
    ? root.props.children : root?.props?.children == null ? [] : [root.props.children]);
  return children.map(nodeText).join('');
}

test('one Source action loads one detail page and stops when it has no source', async () => {
  const next = `ordinary-chronological-occurrence-page-cursor:${suffix('6')}`;
  const calls = [];
  const result = await loadFirstOccurrenceEvidence({ occurrence: { occurrence_id: occurrenceId },
    readScope, detailLoader: async input => { calls.push(['detail', input.cursor]); return {
      result: detailPage([record(1, [])], { next }) }; },
    evidenceLoader: async input => { calls.push(['evidence', input.evidenceSpanId]);
      return { quotation: 'The exact recorded quotation.',
        context_text: 'The exact recorded quotation.' }; } });
  assert.deepEqual(calls, [['detail', null]]);
  assert.equal(result.detail.next_cursor, next);
  assert.equal(result.evidenceSpanId, null);
  assert.equal(result.evidence, null);
  assert.equal(result.evidenceError, null);
});

test('a visible record requests wider source context with its exact saved identity', async () => {
  let evidenceInput;
  const savedRecord = record(1, [evidenceId]);
  const result = await loadAllOccurrenceEvidence({ occurrence: { occurrence_id: occurrenceId },
    readScope, detail: detailPage([savedRecord]), detailLoader: async () => {
      throw new Error('detail reread');
    }, evidenceLoader: async input => { evidenceInput = input; return {
      quotation: 'Exact source.', context_text: 'Before. Exact source. After.' }; },
    sourceContext: true });
  assert.equal(result.evidence[evidenceId].quotation, 'Exact source.');
  assert.deepEqual(evidenceInput, { readScope, evidenceSpanId: evidenceId,
    sourceContext: true, analysisSnapshotId: `analysis-snapshot:${suffix('5')}`,
    occurrenceId, recordId: savedRecord.record_id });
});

test('each later Source action loads only the next page and its first exact quotation', async () => {
  const second = `ordinary-chronological-occurrence-page-cursor:${suffix('6')}`;
  const third = `ordinary-chronological-occurrence-page-cursor:${suffix('7')}`;
  const calls = [];
  const loaders = { detailLoader: async input => {
    calls.push(['detail', input.cursor]);
    if (input.cursor === second) return { result: { ...detailPage([record(2, [])],
      { start: 1, cursor: second, next: third }), total_records: 3 } };
    return { result: { ...detailPage([record(3, [evidenceId])],
      { start: 2, cursor: third }), total_records: 3 } };
  }, evidenceLoader: async input => { calls.push(['evidence', input.evidenceSpanId]);
    return { quotation: 'The exact recorded quotation.',
      context_text: 'The exact recorded quotation.' }; }, readScope };
  const first = { ...detailPage([record(1, [])], { next: second }), total_records: 3 };
  const afterSecond = await loadNextOccurrenceEvidencePage({
    occurrence: { occurrence_id: occurrenceId }, detail: first, ...loaders });
  assert.deepEqual(calls, [['detail', second]]);
  assert.equal(afterSecond.detail.records.length, 2);
  assert.equal(afterSecond.detail.next_cursor, third);
  assert.equal(afterSecond.evidenceSpanId, null);
  const afterThird = await loadNextOccurrenceEvidencePage({
    occurrence: { occurrence_id: occurrenceId }, detail: afterSecond.detail, ...loaders });
  assert.deepEqual(calls, [['detail', second], ['detail', third], ['evidence', evidenceId]]);
  assert.equal(afterThird.detail.records.length, 3);
  assert.equal(afterThird.evidenceSpanId, evidenceId);
  assert.equal(afterThird.evidence.quotation, 'The exact recorded quotation.');
});

test('a failed later quotation retries that exact evidence without rereading detail', async () => {
  const next = `ordinary-chronological-occurrence-page-cursor:${suffix('6')}`;
  const calls = [];
  const failed = await loadNextOccurrenceEvidencePage({
    occurrence: { occurrence_id: occurrenceId },
    detail: detailPage([record(1, [])], { next }), readScope,
    detailLoader: async input => { calls.push(['detail', input.cursor]); return {
      result: detailPage([record(2, [evidenceId])], { start: 1, cursor: next }) }; },
    evidenceLoader: async input => { calls.push(['evidence-failed', input.evidenceSpanId]);
      throw new Error('unavailable'); } });
  assert.equal(failed.evidenceSpanId, evidenceId);
  assert.equal(failed.evidence, null);
  assert.match(failed.evidenceError.message, /unavailable/);
  const retried = await retryOccurrenceEvidence({ evidenceSpanId: failed.evidenceSpanId,
    readScope, evidenceLoader: async input => {
      calls.push(['evidence-retried', input.evidenceSpanId]);
      return { quotation: 'The retried exact quotation.' };
    } });
  assert.deepEqual(calls, [['detail', next], ['evidence-failed', evidenceId],
    ['evidence-retried', evidenceId]]);
  assert.equal(retried.evidence.quotation, 'The retried exact quotation.');
});

test('a source-free later page does not deny an earlier exact quotation', () => {
  assert.equal(noSourceNotice({ hasReadyEvidence: true, nextCursor: null }),
    'No source is attached to the newly loaded records.');
  assert.doesNotMatch(noSourceNotice({ hasReadyEvidence: true, nextCursor: null }),
    /saved row/);
  const component = fs.readFileSync(require.resolve(
    '../components/storylines/ChronologicalDealAccount'), 'utf8');
  assert.match(component, /Open Inspection/);
  assert.doesNotMatch(component, /Open Review data/);
});

test('the reading page uses verified display metadata and keeps a generic fallback', () => {
  const account = { read_scope: readScope, total_records: 1, total_occurrences: 1,
    occurrences: [{ occurrence_id: occurrenceId,
      timing: { state: 'EXACT_DATE', field: 'proposal_date', label: '2025-09-21',
        sort_key: '2025-09-21' }, record_count: 1, concept_id: 'bid.proposal',
      heading: 'Proposal', lead: 'Recorded bidder made a proposal to Recorded target.',
      qualifiers: [], summary_requires_details: true, evidence_count: 1,
      later_revision_count: 0, review_states: ['PROPOSED'], qualifications: [],
      automation_outcomes: ['EXCLUDED'] }], next_cursor: null,
    coverage: { status: 'COMPLETE', source_gaps_present: false, source_scope: null,
      qualification: 'UNQUALIFIED_DRAFT' } };
  const props = { account, busy: false, error: '', onLoadMore() {}, async detailLoader() {},
    async evidenceLoader() {}, onOpenInspection() {}, styles: new Proxy({}, {
      get: (_target, key) => String(key) }) };
  const labelled = renderToStaticMarkup(React.createElement(ChronologicalDealAccount,
    { ...props, displayMetadata: { sourceSelectionKey: 'saved-source',
      title: 'Metsera / Pfizer · Schedule 14D-9' } }));
  assert.match(labelled, /Metsera \/ Pfizer · Schedule 14D-9/);
  assert.doesNotMatch(labelled, /saved-source/);
  assert.match(labelled, />Details<.*>Source</s);
  assert.match(labelled, /aria-label="Show labelled details"/);
  assert.doesNotMatch(labelled, /Show labelled details and sources/);
  assert.match(labelled, /Details required: material fields appear in the labelled record\./);
  assert.match(labelled, /Machine draft/);
  assert.doesNotMatch(labelled, /Material qualifications are available|separate saved descriptions/);
  const fallback = renderToStaticMarkup(React.createElement(ChronologicalDealAccount, props));
  assert.match(fallback, />Deal account</);
});

test('one Source action loads every detail page and each unique extract with concurrency four', async () => {
  const ids = Array.from({ length: 6 }, (_value, index) =>
    `evidence-span:${String(index + 10).padStart(64, '0')}`);
  const firstCursor = `ordinary-chronological-occurrence-page-cursor:${suffix('6')}`;
  const secondCursor = `ordinary-chronological-occurrence-page-cursor:${suffix('7')}`;
  const detailCalls = [];
  let active = 0;
  let maximum = 0;
  const evidenceCalls = [];
  const loaded = await loadAllOccurrenceEvidence({ occurrence: { occurrence_id: occurrenceId },
    readScope, detailLoader: async ({ cursor }) => {
      detailCalls.push(cursor);
      if (cursor === null) return { result: { ...detailPage([record(1, [ids[0], ids[1]])],
        { next: firstCursor }), total_records: 3 } };
      if (cursor === firstCursor) return { result: { ...detailPage([record(2,
        [ids[1], ids[2]])], { start: 1, cursor: firstCursor, next: secondCursor }),
        total_records: 3 } };
      return { result: { ...detailPage([record(3, ids.slice(3))],
        { start: 2, cursor: secondCursor }), total_records: 3 } };
    }, evidenceLoader: async ({ evidenceSpanId }) => {
      evidenceCalls.push(evidenceSpanId);
      active += 1;
      maximum = Math.max(maximum, active);
      await new Promise(resolve => setImmediate(resolve));
      active -= 1;
      return { quotation: `Quotation for ${evidenceSpanId}.`,
        context_text: `Quotation for ${evidenceSpanId}.` };
    } });
  assert.deepEqual(detailCalls, [null, firstCursor, secondCursor]);
  assert.deepEqual(evidenceCalls.sort(), ids.slice().sort());
  assert.equal(maximum, 4);
  assert.equal(loaded.detail.records.length, 3);
  assert.deepEqual(Object.keys(loaded.evidence).sort(), ids.slice().sort());
  assert.deepEqual(loaded.failedEvidenceSpanIds, []);
  assert.equal(loaded.detailError, null);
});

test('Source keeps successful extracts and retries only failed evidence', async () => {
  const ids = Array.from({ length: 3 }, (_value, index) =>
    `evidence-span:${String(index + 20).padStart(64, '0')}`);
  const page = { ...detailPage([record(1, ids)]), total_records: 1 };
  const firstCalls = [];
  const first = await loadAllOccurrenceEvidence({ occurrence: { occurrence_id: occurrenceId },
    detail: page, readScope, async detailLoader() { throw new Error('detail reread'); },
    evidenceLoader: async ({ evidenceSpanId }) => {
      firstCalls.push(evidenceSpanId);
      if (evidenceSpanId === ids[1]) throw new Error('temporary');
      return { quotation: evidenceSpanId, context_text: evidenceSpanId };
    } });
  assert.deepEqual(firstCalls.sort(), ids.slice().sort());
  assert.deepEqual(Object.keys(first.evidence).sort(), [ids[0], ids[2]].sort());
  assert.deepEqual(first.failedEvidenceSpanIds, [ids[1]]);
  const retryCalls = [];
  const retried = await loadAllOccurrenceEvidence({ occurrence: { occurrence_id: occurrenceId },
    detail: first.detail, existingEvidence: Object.fromEntries(Object.entries(first.evidence)
      .map(([id, value]) => [id, { state: 'ready', evidence: value }])), readScope,
    async detailLoader() { throw new Error('detail reread'); },
    evidenceLoader: async ({ evidenceSpanId }) => {
      retryCalls.push(evidenceSpanId);
      return { quotation: evidenceSpanId, context_text: evidenceSpanId };
    } });
  assert.deepEqual(retryCalls, [ids[1]]);
  assert.deepEqual(Object.keys(retried.evidence), [ids[1]]);
  assert.deepEqual(retried.failedEvidenceSpanIds, []);
});

test('an occurrence is independently collapsible and uses its supplied reading projection', async () => {
  const { ChronologicalOccurrence, create } = fakeChronologicalHarness();
  const calls = [];
  const styles = new Proxy({}, { get: (_target, key) => String(key) });
  const occurrence = { occurrence_id: occurrenceId,
    timing: { state: 'EXACT_DATE', field: 'proposal_date', label: '2025-09-21',
      sort_key: '2025-09-21' }, record_count: 1, concept_id: 'bid.proposal',
    heading: 'Legacy heading', lead: 'Legacy lead.', qualifiers: [{ field: 'modality',
      text: 'Subject to diligence' }], summary_requires_details: false, evidence_count: 2,
    later_revision_count: 0, review_states: ['PROPOSED'], qualifications: [],
    automation_outcomes: ['EXCLUDED'], reading: { heading: 'Readable event heading',
      lead: 'Readable event lead.', bullets: ['First point.', 'Second point.'],
      tags: ['Board', 'Bid'], relative_time: 'Two days later', participants: ['Board', 'Bidder A'],
      topic: 'Proposal review', derived_values: [{ text: '$48.00 per share',
        explanation: 'Calculated from the saved exchange ratio and reference price.' }] } };
  const page = { ...detailPage([{ ...record(1, [evidenceId,
    `evidence-span:${suffix('8')}`]), value: { description: 'First step; second step; final step',
      source_unit_id: `source-unit:${suffix('9')}` } }]), total_records: 1 };
  const loadComments = async () => ({ comments: [], next_cursor: null });
  const saveComment = async () => null;
  const view = create(ChronologicalOccurrence, { occurrence, readScope, styles, draft: true,
    onOpenInspection() {}, loadComments, saveComment,
    detailLoader: async input => { calls.push(['detail', input.cursor]); return { result: page }; },
    evidenceLoader: async input => { calls.push(['evidence', input.evidenceSpanId]); return {
      quotation: `Exact ${input.evidenceSpanId}`, context_text: `Exact ${input.evidenceSpanId}` }; } });
  let tree = view.render();
  assert.deepEqual(calls, []);
  assert.match(nodeText(tree), /Readable event heading/);
  assert.match(nodeText(tree), /Readable event lead/);
  assert.doesNotMatch(nodeText(tree), /Legacy heading|Legacy lead/);
  assert.match(nodeText(tree), /First point\.Second point\./);
  assert.match(nodeText(tree), /BoardBid/);
  assert.match(nodeText(tree), /Two days later/);
  const calculated = nodes(tree, node => node.props?.title
    === 'Calculated from the saved exchange ratio and reference price.')[0];
  assert.equal(calculated.props.tabIndex, 0);
  assert.match(calculated.props['aria-label'], /\$48\.00 per share.*Calculated/);
  const comments = nodes(tree, node => node.type?.name === 'ItemComments')[0];
  assert.equal(comments.props.occurrenceId, occurrenceId);
  assert.equal(comments.props.loadComments, loadComments);
  assert.equal(comments.props.saveComment, saveComment);
  const collapse = nodes(tree, node => node.type === 'button'
    && node.props['aria-label'] === 'Collapse event')[0];
  collapse.props.onClick();
  tree = view.render();
  assert.equal(nodes(tree, node => node.props?.['aria-label'] === 'Event body')[0].props.hidden, true);
  const other = create(ChronologicalOccurrence, { occurrence: { ...occurrence,
    occurrence_id: `occurrence:${suffix('a')}` }, readScope, styles, draft: true,
    onOpenInspection() {}, detailLoader: async () => ({ result: page }),
    evidenceLoader: async () => null });
  assert.equal(nodes(other.render(), node => node.props?.['aria-label'] === 'Event body')[0]
    .props.hidden, false);
});

test('Source opens all extracts without per-extract actions and Details hides raw IDs', async () => {
  const { ChronologicalOccurrence, create } = fakeChronologicalHarness();
  const secondEvidence = `evidence-span:${suffix('8')}`;
  const quotations = new Map([[evidenceId, 'The first exact quotation.'],
    [secondEvidence, 'The second exact quotation.']]);
  const styles = new Proxy({}, { get: (_target, key) => String(key) });
  const occurrence = { occurrence_id: occurrenceId,
    timing: { state: 'EXACT_DATE', field: 'proposal_date', label: '2025-09-21',
      sort_key: '2025-09-21' }, record_count: 1, concept_id: 'bid.proposal',
    heading: 'Proposal', lead: 'Lead.', qualifiers: [], summary_requires_details: false,
    evidence_count: 2, later_revision_count: 0, review_states: ['PROPOSED'],
    qualifications: [], automation_outcomes: ['EXCLUDED'] };
  const page = { ...detailPage([{ ...record(1, [evidenceId, secondEvidence]), value: {
    description: 'First step; second step; final step',
    source_unit_id: `source-unit:${suffix('9')}` } }]), total_records: 1 };
  const calls = [];
  const view = create(ChronologicalOccurrence, { occurrence, readScope, styles, draft: true,
    onOpenInspection() {}, detailLoader: async input => { calls.push(['detail', input.cursor]);
      return { result: page }; }, evidenceLoader: async input => {
      calls.push(['evidence', input.evidenceSpanId]); return {
        quotation: quotations.get(input.evidenceSpanId),
        context_text: quotations.get(input.evidenceSpanId) }; } });
  let tree = view.render();
  const source = nodes(tree, node => node.type === 'button' && /^Source/.test(nodeText(node)))[0];
  await source.props.onClick();
  tree = view.render();
  assert.deepEqual(calls, [['detail', null], ['evidence', evidenceId],
    ['evidence', secondEvidence]]);
  assert.doesNotMatch(nodeText(tree), /Read checked evidence|Retry checked evidence/);
  assert.match(nodeText(tree), /Attached quotation 1 of 2.*The first exact quotation/);
  assert.match(nodeText(tree), /Attached quotation 2 of 2.*The second exact quotation/);
  assert.doesNotMatch(nodeText(tree), /(?:evidence-span|source-unit):/);
  const details = nodes(tree, node => node.type === 'button' && nodeText(node) === 'Details')[0];
  await details.props.onClick();
  tree = view.render();
  assert.match(nodeText(tree), /DescriptionFirst step; second step; final step/);
  const technical = nodes(tree, node => node.type === 'details'
    && nodeText(node).includes('Technical references'))[0];
  assert.ok(technical);
  assert.equal(technical.props.open, undefined);
  assert.match(nodeText(technical), new RegExp(`source-unit:${suffix('9')}`));
  const mainValues = nodes(tree, node => node.type === 'dl'
    && node.props.className === 'accountReadableValues');
  assert.ok(mainValues.every(value => !nodeText(value).includes('source-unit:')));
});

test('an embedded occurrence leaves group metadata outside and preserves it in Details', async () => {
  const { ChronologicalOccurrence, create } = fakeChronologicalHarness();
  const styles = new Proxy({}, { get: (_target, key) => String(key) });
  const bullet = 'The board reviewed the proposal.';
  const occurrence = { occurrence_id: occurrenceId,
    timing: { state: 'EXACT_DATE', field: 'proposal_date', label: '2025-09-21',
      sort_key: '2025-09-21' }, record_count: 1, concept_id: 'bid.proposal',
    heading: 'Proposal', lead: 'Lead.', qualifiers: [
      { field: 'source_characterisation', text: bullet },
      { field: 'condition', text: 'Subject to confirmatory diligence.' }],
    summary_requires_details: false, evidence_count: 0, later_revision_count: 0,
    review_states: ['PROPOSED'], qualifications: [], automation_outcomes: ['EXCLUDED'],
    reading: { heading: 'Board review', lead: 'The board considered the bid.',
      bullets: [bullet], tags: ['Board'], relative_time: 'Two days later',
      topic: 'Proposal review', participants: ['Board', 'Bidder A'],
      derived_values: [{ text: '$48.00 per share', explanation: 'Saved calculation.' }] } };
  const page = { ...detailPage([record(1, [])]), total_records: 1 };
  const view = create(ChronologicalOccurrence, { occurrence, readScope, styles, draft: true,
    embedded: true, onOpenInspection() {}, detailLoader: async () => ({ result: page }),
    evidenceLoader: async () => null });
  let tree = view.render();
  assert.match(nodeText(tree), /The board reviewed the proposal\./);
  assert.equal((nodeText(tree).match(/The board reviewed the proposal\./g) || []).length, 1);
  assert.match(nodeText(tree), /Subject to confirmatory diligence\./);
  assert.doesNotMatch(nodeText(tree), /Two days later|Proposal review|Bidder A/);
  assert.equal(nodes(tree, node => node.props?.['aria-label'] === 'Event tags').length, 0);
  const details = nodes(tree, node => node.type === 'button' && nodeText(node) === 'Details')[0];
  await details.props.onClick();
  tree = view.render();
  assert.match(nodeText(tree), /Relative timeTwo days later/);
  assert.match(nodeText(tree), /TopicProposal review/);
  assert.match(nodeText(tree), /ParticipantsBoardBidder A/);
  assert.match(nodeText(tree), /Original qualifiers/);
  assert.match(nodeText(tree), /Source characterisationThe board reviewed the proposal\./);
});
