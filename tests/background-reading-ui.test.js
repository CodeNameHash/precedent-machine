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
  return { calls, pending, loadAllReadingPages };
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
    let pendingEffects = [];
    let tree = null;
    const hooks = {
      useState(initial) {
        const index = cursor++;
        if (!slots[index]) slots[index] = { kind: 'state', value: typeof initial === 'function'
          ? initial() : initial };
        return [slots[index].value, next => {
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
    }
    render();
    return { get tree() { return tree; }, render, settle, unmount };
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
    if (requestPath === '../../lib/client/ordinary-reading-client') {
      return { loadAllReadingPages: controller.loadAllReadingPages };
    }
    if (requestPath === './ChronologicalDealAccount') {
      return { ChronologicalDealAccount: () => null, ChronologicalOccurrence: () => null,
        CompactReading: () => null, ReadingProjection: () => null,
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

test('Background timeline switches scope without a full-filing flash or stale response', async () => {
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

    const scopeSelect = walk(mounted.tree).find(node => node.type === 'select'
      && node.props.value === 'background');
    scopeSelect.props.onChange({ target: { value: 'all' } });
    await mounted.settle();
    assert.equal(controller.calls.length, 2);
    assert.equal(controller.calls[1].timelineScope, null);
    assert.equal(controller.calls[1].initialPage, null);
    assert.match(textContent(mounted.tree), /Loading all events/);
    assert.doesNotMatch(textContent(mounted.tree), /9 saved records/);

    controller.pending[1].resolve(readingPage());
    await mounted.settle();
    assert.match(textContent(mounted.tree), /0 grouped events · 9 saved records/);
    controller.pending[0].resolve(readingPage({ background: true, totalRecords: 1 }));
    await mounted.settle();
    assert.match(textContent(mounted.tree), /0 grouped events · 9 saved records/);
    assert.doesNotMatch(textContent(mounted.tree), /8 records from other sections/);

    const allSelect = walk(mounted.tree).find(node => node.type === 'select'
      && node.props.value === 'all');
    allSelect.props.onChange({ target: { value: 'background' } });
    await mounted.settle();
    assert.equal(controller.calls[2].timelineScope, 'background');
    assert.doesNotMatch(textContent(mounted.tree), /9 saved records/);
    controller.pending[2].resolve(readingPage({ background: true, totalRecords: 1 }));
    await mounted.settle();
    assert.match(textContent(mounted.tree), /Later disclosures are not included/);
    assert.match(textContent(mounted.tree), /8 records from other sections remain available/);
  } finally {
    mounted.unmount();
    global.window = priorWindow;
    global.document = priorDocument;
  }
});

test('an exact outside-Background event hash starts in full saved context', async () => {
  const controller = readingController();
  const { React, ReadingDealAccount } = loadReadingComponent(controller);
  const priorWindow = global.window;
  const priorDocument = global.document;
  let scrolls = 0;
  global.window = browser(`#${encodeURIComponent(occurrenceId)}`);
  global.document = { getElementById: idValue => idValue === occurrenceId
    ? { parentElement: null, scrollIntoView({ block }) {
      assert.equal(block, 'center'); scrolls += 1;
    } } : null };
  const fullPage = readingPage({ groups: [{ group_id: occurrenceId,
    members: [{ occurrence_id: occurrenceId, scope_unknown: false }], topics: [] }] });
  const mounted = React.mount(ReadingDealAccount, { account: account(), jobId,
    initialReadingPage: fullPage, backgroundTimeline: true, styles });
  try {
    await mounted.settle();
    assert.equal(controller.calls.length, 1);
    assert.equal(controller.calls[0].timelineScope, null);
    assert.equal(controller.calls[0].initialPage, fullPage);
    assert.ok(scrolls > 0);
    assert.equal(walk(mounted.tree).find(node => node.type === 'select'
      && ['all', 'background'].includes(node.props.value)).props.value, 'all');
    assert.match(textContent(mounted.tree), /1 grouped events · 9 saved records/);
    assert.doesNotMatch(textContent(mounted.tree), /Later disclosures are not included/);
  } finally {
    mounted.unmount();
    global.window = priorWindow;
    global.document = priorDocument;
  }
});

test('related history and detailed views retain the full saved-account scope', async () => {
  const controller = readingController();
  const { React, RelatedHistory } = loadReadingComponent(controller);
  const mounted = React.mount(RelatedHistory, { topic: { key: 'all-proposals',
    label: 'All proposals' }, binding: { jobId, accountId, snapshotId,
    readScope: { analysis_run_id: runId } }, styles, onClose() {}, onJump() {} });
  try {
    await mounted.settle();
    assert.equal(controller.calls.length, 1);
    assert.equal(Object.hasOwn(controller.calls[0], 'timelineScope'), false);
    controller.pending[0].resolve(readingPage());
    await mounted.settle();
  } finally { mounted.unmount(); }

  const { loadCompleteSubviewReadingPage }
    = require('../components/storylines/DealSubviewContainer.js');
  let detailedInput = null;
  const page = readingPage();
  const loaded = await loadCompleteSubviewReadingPage({ jobId, account: account(),
    loader: async input => { detailedInput = input; input.onPage(page); return page; } });
  assert.equal(loaded, page);
  assert.equal(Object.hasOwn(detailedInput, 'timelineScope'), false);
});
