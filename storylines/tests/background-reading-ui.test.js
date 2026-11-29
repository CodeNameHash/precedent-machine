'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

require.extensions['.css'] = module => { module.exports = new Proxy({}, {
  get: (_target, key) => String(key)
}); };

const id = (kind, digit) => `${kind}:${digit.repeat(64)}`;
const jobId = id('ordinary-analysis-job', '1');
const accountId = id('ordinary-chronological-account', '2');
const snapshotId = id('analysis-snapshot', '3');
const runId = id('analysis-run', '4');
const occurrenceId = id('occurrence', '5');
const EMPTY_FILTER = { bidder: '', event: '', topic: '' };

function account() {
  return { scope_kind: 'ANALYSIS_RUN', ordinary_chronological_account_id: accountId,
    analysis_snapshot_id: snapshotId, transaction_id: 'transaction:metsera',
    read_scope: { analysis_run_id: runId }, coverage: { status: 'COMPLETE',
      source_gaps_present: false, source_scope: null, qualification: 'UNQUALIFIED_DRAFT' } };
}

function readingPage({ background = false, totalRecords = 9, groups = [] } = {}) {
  return { schema: background ? 'storylines-reading-page/1.3.0'
    : 'storylines-reading-page/1.2.0', ordinary_chronological_account_id: accountId,
  analysis_snapshot_id: snapshotId, transaction_id: 'transaction:metsera',
  read_scope: { analysis_run_id: runId }, coverage: structuredClone(account().coverage),
  cursor: null, start_ordinal: 0, next_cursor: null, filter: structuredClone(EMPTY_FILTER),
  filter_options: { bidders: [], events: [] }, matching_groups: groups.length,
  total_groups: groups.length, total_records: totalRecords, groups,
  ...(background ? { timeline_scope: { basis: 'VERIFIED_BACKGROUND_RANGE',
    included_record_ids: [],
    qualification: 'SELECTED_BASE_FILING_ONLY', latest_disclosure_complete: false,
    outside_background_record_count: 8, unknown_scope_record_count: 0,
    background_range: { range_id: 'background-range:test', start_byte: 0, end_byte: 100,
      text_sha256: 'a'.repeat(64) } } } : {}) };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((accept, fail) => { resolve = accept; reject = fail; });
  return { promise, resolve, reject };
}

function readingController() {
  const calls = [];
  const pending = [];
  const previewCalls = [];
  const previewPending = [];
  async function loadAllReadingPages(input) {
    calls.push(input);
    if (input.initialPage && input.initialPage.next_cursor === null) return input.initialPage;
    const request = deferred();
    pending.push(request);
    const page = await request.promise;
    if (!input.isCurrent()) return null;
    input.onPage(page);
    return page;
  }
  async function loadReadingPage(input) {
    previewCalls.push(input);
    const request = deferred();
    previewPending.push(request);
    return request.promise;
  }
  return { calls, pending, previewCalls, previewPending, loadAllReadingPages, loadReadingPage };
}

function hookReact() {
  let active = null;
  const React = {
    Fragment: Symbol('Fragment'),
    createElement(type, props, ...children) {
      return { type, props: { ...(props || {}), children } };
    },
    useState(initial) { return active.useState(initial); },
    useRef(initial) { return active.useRef(initial); },
    useEffect(effect, dependencies) { return active.useEffect(effect, dependencies); },
    useCallback(value) { return value; },
    useMemo(factory) { return factory(); }
  };
  React.mount = (Component, props) => {
    const slots = [];
    let cursor = 0;
    let dirty = false;
    let unmounted = false;
    let writesAfterUnmount = 0;
    let pendingEffects = [];
    let tree = null;
    const hooks = {
      useState(initial) {
        const index = cursor++;
        if (!slots[index]) slots[index] = { kind: 'state', value: typeof initial === 'function'
          ? initial() : initial };
        return [slots[index].value, next => {
          if (unmounted) writesAfterUnmount += 1;
          slots[index].value = typeof next === 'function' ? next(slots[index].value) : next;
          dirty = true;
        }];
      },
      useRef(initial) {
        const index = cursor++;
        if (!slots[index]) slots[index] = { kind: 'ref', value: { current: initial } };
        return slots[index].value;
      },
      useEffect(effect, dependencies) {
        const index = cursor++;
        const prior = slots[index];
        const changed = !prior || dependencies === undefined
          || dependencies.some((value, offset) => !Object.is(value, prior.dependencies?.[offset]))
          || dependencies.length !== prior.dependencies?.length;
        if (changed) pendingEffects.push({ index, effect, dependencies });
      }
    };
    function render() {
      cursor = 0;
      active = hooks;
      try { tree = Component(props); } finally { active = null; }
      return tree;
    }
    async function settle() {
      for (let round = 0; round < 30; round += 1) {
        const effects = pendingEffects;
        pendingEffects = [];
        for (const current of effects) {
          slots[current.index]?.cleanup?.();
          const cleanup = current.effect();
          slots[current.index] = { kind: 'effect', dependencies: current.dependencies, cleanup };
        }
        await new Promise(resolve => setImmediate(resolve));
        if (dirty) {
          dirty = false;
          render();
          continue;
        }
        if (pendingEffects.length === 0) break;
      }
      return tree;
    }
    function unmount() {
      slots.forEach(slot => slot?.cleanup?.());
      unmounted = true;
    }
    render();
    return { get tree() { return tree; }, get writesAfterUnmount() { return writesAfterUnmount; },
      render, settle, unmount };
  };
  return React;
}

function loadReadingComponent(controller) {
  const React = hookReact();
  const componentPath = path.resolve(__dirname,
    '../components/storylines/ReadingDealAccount.js');
  const originalRequire = Module.prototype.require;
  const componentModule = new Module(componentPath, module);
  componentModule.filename = componentPath;
  componentModule.paths = Module._nodeModulePaths(path.dirname(componentPath));
  componentModule.require = function requireForHarness(requestPath) {
    if (requestPath === 'react') return React;
    if (requestPath === '../../storylines/lib/client/ordinary-reading-client') {
      return { loadAllReadingPages: controller.loadAllReadingPages,
        loadReadingPage: controller.loadReadingPage };
    }
    if (requestPath === './ChronologicalDealAccount') {
      return { ChronologicalDealAccount: () => null, ChronologicalOccurrence: () => null,
        CompactReading: () => null, ReadingProjection: () => null,
        activateRelatedHistoryPreview() {}, deactivateRelatedHistoryPreview() {},
        readableDate: value => value?.label || '',
        dealDisplay: metadata => ({ title: metadata?.title || 'Deal account' }) };
    }
    if (requestPath === './ProposalHistory') {
      return { ProposalHistory: () => null, proposalHistoryRows: () => [] };
    }
    if (requestPath === './InspectionIssueDetail') {
      return { InspectionIssueDetail: () => null };
    }
    return originalRequire.call(this, requestPath);
  };
  componentModule._compile(fs.readFileSync(componentPath, 'utf8'), componentPath);
  return { React, ...componentModule.exports };
}

function walk(node, output = []) {
  if (node === null || node === undefined || typeof node === 'boolean') return output;
  if (Array.isArray(node)) {
    node.forEach(child => walk(child, output));
    return output;
  }
  if (typeof node === 'string' || typeof node === 'number') return output;
  output.push(node);
  walk(node.props?.children, output);
  return output;
}

function textContent(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (Array.isArray(node)) return node.map(textContent).join(' ');
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  return textContent(node.props?.children);
}

function browser(hash = '') {
  const listeners = new Map();
  return { location: { hash }, history: { state: null, pushState() {} },
    addEventListener(name, listener) { listeners.set(name, listener); },
    removeEventListener(name) { listeners.delete(name); } };
}

const styles = new Proxy({}, { get: (_target, key) => String(key) });

test('Background timeline has no full-filing toggle or error fallback', async () => {
  const controller = readingController();
  const { React, ReadingDealAccount } = loadReadingComponent(controller);
  const priorWindow = global.window;
  const priorDocument = global.document;
  global.window = browser();
  global.document = { getElementById: () => null };
  const mounted = React.mount(ReadingDealAccount, { account: account(), jobId,
    initialReadingPage: readingPage(), backgroundTimeline: true, styles });
  try {
    await mounted.settle();
    assert.equal(controller.calls.length, 1);
    assert.equal(controller.calls[0].timelineScope, 'background');
    assert.equal(controller.calls[0].initialPage, null);
    assert.match(textContent(mounted.tree), /Checking which saved events belong to the Background section/);
    assert.match(textContent(mounted.tree), /Loading Background events/);
    assert.doesNotMatch(textContent(mounted.tree), /9 saved records/);

    assert.doesNotMatch(textContent(mounted.tree), /All saved sections/);
    controller.pending[0].reject(new Error('Scope unavailable'));
    await mounted.settle();
    assert.match(textContent(mounted.tree), /could not be loaded/);
    assert.doesNotMatch(textContent(mounted.tree), /Show all saved sections/);
    assert.doesNotMatch(textContent(mounted.tree), /9 saved records/);
    walk(mounted.tree).find(node => node.type === 'button'
      && textContent(node) === 'Retry').props.onClick();
    await mounted.settle();
    assert.equal(controller.calls[1].timelineScope, 'background');
    assert.equal(controller.calls[1].initialPage, null);
    controller.pending[1].resolve(readingPage({ background: true, totalRecords: 1 }));
    await mounted.settle();
    assert.match(textContent(mounted.tree), /Later disclosures are not included/);
    assert.match(textContent(mounted.tree), /All deal views and search are limited to Background/);
    assert.doesNotMatch(textContent(mounted.tree), /remain available/);
  } finally {
    mounted.unmount();
    global.window = priorWindow;
    global.document = priorDocument;
  }
});

test('an exact outside-Background event hash cannot switch to full saved context', async () => {
  const controller = readingController();
  const { React, ReadingDealAccount } = loadReadingComponent(controller);
  const priorWindow = global.window;
  const priorDocument = global.document;
  global.window = browser(`#${encodeURIComponent(occurrenceId)}`);
  global.document = { getElementById: () => null };
  const fullPage = readingPage({ groups: [{ group_id: occurrenceId,
    members: [{ occurrence_id: occurrenceId, scope_unknown: false }], topics: [] }] });
  const mounted = React.mount(ReadingDealAccount, { account: account(), jobId,
    initialReadingPage: fullPage, backgroundTimeline: true, styles });
  try {
    await mounted.settle();
    assert.equal(controller.calls.length, 1);
    assert.equal(controller.calls[0].timelineScope, 'background');
    assert.equal(controller.calls[0].initialPage, null);
    assert.doesNotMatch(textContent(mounted.tree), /1 grouped events · 9 saved records/);
    controller.pending[0].resolve(readingPage({ background: true }));
    await mounted.settle();
    assert.match(textContent(mounted.tree), /Later disclosures are not included/);
    assert.equal(controller.calls.length, 1);
  } finally {
    mounted.unmount();
    global.window = priorWindow;
    global.document = priorDocument;
  }
});

test('related history retains the Background boundary supplied by the account', async () => {
  const controller = readingController();
  const { React, RelatedHistory } = loadReadingComponent(controller);
  const mounted = React.mount(RelatedHistory, { topic: { key: 'all-proposals',
    label: 'All proposals' }, binding: { jobId, accountId, snapshotId,
    readScope: { analysis_run_id: runId }, timelineScope: 'background' }, styles, onClose() {}, onJump() {} });
  try {
    await mounted.settle();
    assert.equal(controller.calls.length, 1);
    assert.equal(controller.calls[0].timelineScope, 'background');
    controller.pending[0].resolve(readingPage({ background: true }));
    await mounted.settle();
  } finally { mounted.unmount(); }

});

test('hover then immediate click shares and renders one bound preview request in the persistent sidebar', async () => {
  const controller = readingController();
  const { React, ReadingDealAccount, RelatedHistory } = loadReadingComponent(controller);
  const priorWindow = global.window;
  const priorDocument = global.document;
  global.window = browser();
  global.document = { getElementById: () => null };
  const topic = { key: 'cvr-efforts', label: 'CVR efforts', group_count: 2,
    occurrence_ids: [occurrenceId] };
  const member = { occurrence_id: occurrenceId, concept_id: 'negotiation.event',
    has_review_issue: false, scope_unknown: false, reading: { heading: 'Negotiation',
      lead: 'No efforts commitment.', bullets: [], tags: ['Negotiation'] } };
  const group = { group_id: occurrenceId, members: [member], topics: [topic],
    summary_links: [], timing: { state: 'EXACT_DATE', label: '2025-08-16' } };
  const initial = readingPage({ groups: [group], totalRecords: 1 });
  const mounted = React.mount(ReadingDealAccount, { account: account(), jobId,
    initialReadingPage: initial, styles });
  try {
    await mounted.settle();
    const event = walk(mounted.tree).find(node => node.type?.name === 'ReadingEventGroup');
    const first = event.props.onPreviewTopic(topic);
    const second = event.props.onPreviewTopic(topic);
    assert.equal(first, second);
    assert.equal(controller.previewCalls.length, 1);
    assert.deepEqual(controller.previewCalls[0], { jobId, accountId, snapshotId,
      readScope: { analysis_run_id: runId }, filter: { bidder: '', event: '',
        topic: 'cvr-efforts' }, cursor: null });
    event.props.onTopic(topic);
    await mounted.settle();
    const sidebar = walk(mounted.tree).find(node => node.type?.name === 'RelatedHistory');
    assert.equal(sidebar.props.topic.previewPromise, first);
    const mountedSidebar = React.mount(RelatedHistory, sidebar.props);
    await mountedSidebar.settle();
    controller.previewPending[0].resolve(initial);
    await first;
    await mountedSidebar.settle();
    await mounted.settle();
    assert.equal(controller.previewCalls.length, 1);
    assert.match(textContent(mountedSidebar.tree), /No efforts commitment/);
    mountedSidebar.unmount();
  } finally {
    mounted.unmount();
    global.window = priorWindow;
    global.document = priorDocument;
  }
});

test('an unmounted related sidebar cannot adopt a late hover preview', async () => {
  const controller = readingController();
  const { React, RelatedHistory } = loadReadingComponent(controller);
  const preview = deferred();
  const mounted = React.mount(RelatedHistory, { topic: { key: 'cvr-efforts',
    label: 'CVR efforts', previewPromise: preview.promise }, binding: { jobId, accountId,
    snapshotId, readScope: { analysis_run_id: runId } }, styles, onClose() {}, onJump() {} });
  await mounted.settle();
  mounted.unmount();
  preview.resolve(readingPage());
  await preview.promise;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(mounted.writesAfterUnmount, 0);
});

test('opening a mixed occurrence keeps only Background records and their sources', async () => {
  const { backgroundDetailLoader } = require('../components/storylines/ReadingDealAccount');
  const insideId = id('candidate', '6'); const outsideId = id('candidate', '7');
  const first = { schema: 'storylines-ordinary-chronological-occurrence-page/1.0.0',
    ordinary_chronological_account_id: accountId, analysis_snapshot_id: snapshotId,
    read_scope: { analysis_run_id: runId }, occurrence_id: occurrenceId,
    timing: { state: 'UNSTATED' }, total_records: 2, start_ordinal: 0, cursor: null,
    next_cursor: id('ordinary-chronological-occurrence-page-cursor', '8'),
    records: [{ record_id: outsideId, value: { secret: 'Outside text' },
      evidence_span_ids: [id('evidence-span', '7')] }] };
  const second = { ...first, start_ordinal: 1, cursor: first.next_cursor, next_cursor: null,
    records: [{ record_id: insideId, value: { description: 'Inside text' },
      evidence_span_ids: [id('evidence-span', '6')] }] };
  const before = structuredClone([first, second]);
  const binding = { accountId, snapshotId, readScope: first.read_scope };
  const load = backgroundDetailLoader(async ({ cursor }) => ({ result: cursor ? second : first }),
    binding, [insideId]);
  const body = await load({ occurrenceId });
  assert.deepEqual(body.result.records, second.records);
  assert.equal(body.result.total_records, 1);
  assert.equal(body.result.cursor, null);
  assert.equal(body.result.start_ordinal, 0);
  assert.equal(body.result.next_cursor, null);
  assert.doesNotMatch(JSON.stringify(body), /Outside text/);
  assert.deepEqual([first, second], before);
  await assert.rejects(backgroundDetailLoader(async () => ({ result: first }),
    { ...binding, snapshotId: id('analysis-snapshot', '9') }, [insideId])({ occurrenceId }),
  /BACKGROUND_DETAIL_SCOPE_INVALID/);
});
