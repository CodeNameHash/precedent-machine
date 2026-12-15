const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const swc = require('next/dist/build/swc');
const { planOrdinaryAnalysisDraftPages }
  = require('../lib/server/ordinary-analysis-draft-pages');
const { selectionResponse } = require('../lib/client/ordinary-analysis-client');

function loadPage(reactOverride = null) {
  const filename = path.resolve(__dirname, '../../pages/storylines/admin/storyline-analysis.js');
  const { code } = swc.transformSync(fs.readFileSync(filename, 'utf8'), {
    filename, jsc: { parser: { syntax: 'ecmascript', jsx: true },
      transform: { react: { runtime: 'automatic' } }, target: 'es2020' },
    module: { type: 'commonjs' }
  });
  const prior = require.extensions['.css'];
  require.extensions['.css'] = module => { module.exports = new Proxy({}, {
    get: (_target, key) => String(key)
  }); };
  try {
    const loaded = new Module(filename, module);
    loaded.filename = filename;
    loaded.paths = Module._nodeModulePaths(path.dirname(filename));
    if (reactOverride) {
      const originalRequire = loaded.require.bind(loaded);
      loaded.require = request => request === 'react' ? reactOverride : originalRequire(request);
    }
    loaded._compile(code, filename);
    return loaded.exports;
  } finally {
    if (prior) require.extensions['.css'] = prior;
    else delete require.extensions['.css'];
  }
}

async function mountLinkedPage({ linkedJobId, fetcher, strictEffects = false }) {
  const effects = [];
  const states = [];
  const transitions = [];
  const refs = [];
  let stateIndex = 0;
  const react = { ...React,
    useCallback: value => value,
    useMemo: value => value(),
    useEffect: effect => { effects.push(effect); },
    useRef: initial => { const ref = { current: initial }; refs.push(ref); return ref; },
    useState(initial) {
      const index = stateIndex++;
      states[index] = typeof initial === 'function' ? initial() : initial;
      transitions[index] = [];
      return [states[index], value => {
        states[index] = typeof value === 'function' ? value(states[index]) : value;
        transitions[index].push(states[index]);
      }];
    } };
  const page = loadPage(react);
  const originalWindow = global.window;
  let storageCalls = 0;
  global.window = { fetch: fetcher };
  Object.defineProperty(global.window, 'localStorage', { get() {
    storageCalls += 1;
    throw new Error('LOCAL_STORAGE_MUST_NOT_BE_READ');
  } });
  const cleanups = [];
  try {
    page.StorylineAnalysisSession({ unavailable: null, linkedJobId });
    for (const effect of effects) {
      let cleanup = effect();
      if (strictEffects) {
        if (typeof cleanup === 'function') cleanup();
        cleanup = effect();
      }
      if (typeof cleanup === 'function') cleanups.push(cleanup);
    }
    await new Promise(resolve => setTimeout(resolve, 25));
    return { states, transitions, storageCalls, mountedBeforeCleanup: refs[0]?.current };
  } finally {
    cleanups.forEach(cleanup => cleanup());
    global.window = originalWindow;
  }
}

test('client page compilation excludes the server authentication dependency', () => {
  const filename = path.resolve(__dirname, '../../pages/storylines/admin/storyline-analysis.js');
  const { code } = swc.transformSync(fs.readFileSync(filename, 'utf8'), {
    filename, jsc: { parser: { syntax: 'ecmascript', jsx: true },
      transform: { react: { runtime: 'automatic' } }, target: 'es2020' },
    module: { type: 'commonjs' }
  });
  assert.doesNotMatch(code, /phase1b-review-route|resolveServerPage/);
});

test('linked analysis loads source labels without reading browser state or starting work', async () => {
  const jobId = `ordinary-analysis-job:${'a'.repeat(64)}`;
  const rows = [{ selection_key: 'kcs-evaluation', label: 'Kansas City Southern / Canadian Pacific' }];
  const calls = [];
  const opened = await mountLinkedPage({ linkedJobId: jobId, fetcher: async (url, options) => {
    calls.push({ url, options });
    if (url === '/api/storylines/analysis-jobs') return { ok: true,
      json: async () => ({ selections: rows }) };
    return { ok: false, status: 404, json: async () => ({ error: 'job_not_found' }) };
  } });
  assert.deepEqual(opened.states[0], rows);
  assert.equal(opened.storageCalls, 0);
  assert.equal(calls.some(row => row.options?.method === 'POST'), false);
});

test('linked analysis title follows its job, not the first or browser-selected deal', () => {
  const { analysisSelectionLabel } = loadPage();
  const selections = [{ selection_key: 'metsera', label: 'Metsera / Pfizer' },
    { selection_key: 'kcs', label: 'Kansas City Southern / Canadian Pacific' }];
  const input = { linkedJobId: 'linked', selections, job: { selection_key: 'kcs' },
    saved: { selection_key: 'metsera' }, selectedSelectionKey: 'metsera' };
  assert.equal(analysisSelectionLabel(input), selections[1].label);
  assert.equal(analysisSelectionLabel({ ...input, job: null }), 'Saved analysis');
  assert.equal(analysisSelectionLabel({ ...input, job: { selection_key: 'missing' } }), 'Saved analysis');
  assert.equal(analysisSelectionLabel({ ...input, linkedJobId: null }), selections[0].label);
});

test('held jobs retain exact labels without becoming startable selections', () => {
  const { analysisSelectionLabel } = loadPage();
  const jobs = [
    ['db2102f292ac8d710881d67cec39d87c6dca35ad17287b87a724a11b4be1d6e3',
      'kcs-cp-2021-evaluation-first-pass-v1', 'Kansas City Southern / Canadian Pacific (2021)'],
    ['fdc749d1aff9a5a517edb89d8eabf6bd9ea08d1019a9d56ce9b9d7c298c22bdf',
      'qts-blackstone-2021-proxy-evaluation-first-pass-v1', 'QTS / Blackstone (2021), proxy only'],
    ['509224edcea6bf3b02b6b537c0a772a72a2d05bc080f6b9de0f7e1bc0fef06c1',
      'inphi-marvell-2020-evaluation-first-pass-v1', 'Inphi / Marvell (2020)']
  ];
  for (const [id, selection_key, label] of jobs) {
    const job = { ordinary_analysis_job_id: `ordinary-analysis-job:${id}`, selection_key };
    assert.equal(analysisSelectionLabel({ linkedJobId: job.ordinary_analysis_job_id,
      job, selections: [] }), label);
    assert.equal(analysisSelectionLabel({ linkedJobId: job.ordinary_analysis_job_id,
      job: { ...job, selection_key: 'different' }, selections: [] }), 'Saved analysis');
  }
});

test('ordinary page has one human source action and no review workflow', () => {
  const { AnalysisPageView } = loadPage();
  const html = renderToStaticMarkup(React.createElement(AnalysisPageView, {
    selections: [{ selection_key: 'metsera-disclosure-2.1', label: 'Metsera / Pfizer filing' }],
    job: null, message: 'Ready to start.', busy: false, requestStateReady: true,
    hasSavedRequest: false, onStart() {}, onCheck() {}
  }));
  assert.match(html, /Metsera \/ Pfizer filing/);
  assert.match(html, />Start analysis</);
  assert.equal((html.match(/<button/g) || []).length, 1);
  for (const text of ['Accept', 'Reject', 'Review each fact', 'profile', 'model']) {
    assert.doesNotMatch(html, new RegExp(text, 'i'));
  }
});

test('ordinary page accepts two exact sources and starts only the selected source', () => {
  const { AnalysisPageView } = loadPage();
  const selections = [
    { selection_key: 'metsera-development-v12', label: 'Metsera development source' },
    { selection_key: 'metsera-combined-deal-jump-v13', label: 'Metsera combined deal jump' }
  ];
  let started = null;
  const view = AnalysisPageView({ selections, selectedSelectionKey: selections[1].selection_key,
    job: null, message: 'Ready to start.', error: '', busy: false, stopped: false,
    requestStateReady: true, hasSavedRequest: false, onSelectSelection() {},
    onStart: selectionKey => { started = selectionKey; }, onCheck() {} });
  const children = React.Children.toArray(view.props.children);
  const card = children.find(child => child.type === 'section');
  const cardChildren = React.Children.toArray(card.props.children);
  const select = cardChildren.find(child => child.type === 'select');
  assert.equal(select.props.value, selections[1].selection_key);
  assert.deepEqual(React.Children.toArray(select.props.children).map(option => option.props.value),
    selections.map(row => row.selection_key));
  const actions = cardChildren.find(child => child.type === 'div');
  const start = React.Children.toArray(actions.props.children).find(child => child?.type === 'button');
  start.props.onClick();
  assert.equal(started, selections[1].selection_key);
});

test('source catalogue decoder refuses duplicate and malformed rows', () => {
  const row = { selection_key: 'metsera-development-v12', label: 'Metsera development source' };
  assert.deepEqual(selectionResponse({ selections: [row, {
    selection_key: 'metsera-combined-deal-jump-v13', label: 'Metsera combined deal jump'
  }] }).map(item => item.selection_key),
  ['metsera-development-v12', 'metsera-combined-deal-jump-v13']);
  for (const selections of [[row, row], [{ ...row, extra: true }],
    [{ ...row, label: '' }], Array.from({ length: 101 }, (_, index) => ({
      selection_key: `selection-${index}`, label: `Selection ${index}` }))]) {
    assert.throws(() => selectionResponse({ selections }), /SELECTION_RESPONSE_INVALID/);
  }
});

test('source preference does not alter a pending saved request', () => {
  const { resolveBrowserSelection, persistBrowserSelection, selectBrowserSource } = loadPage();
  const selections = [
    { selection_key: 'metsera-development-v12', label: 'Metsera development source' },
    { selection_key: 'metsera-combined-deal-jump-v13', label: 'Metsera combined deal jump' }
  ];
  const pending = JSON.stringify({ schema: 'storylines-ordinary-analysis-browser-request/1.0.0',
    selection_key: selections[0].selection_key,
    request_nonce: '11111111-1111-4111-8111-111111111111', job_id: null });
  const values = new Map([['storylines:ordinary-analysis-request:v1', pending],
    ['storylines:ordinary-analysis-selection:v1', selections[1].selection_key]]);
  const storage = { getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value) };
  const restored = JSON.parse(pending);
  assert.equal(resolveBrowserSelection(storage, selections, restored), selections[0].selection_key);
  assert.equal(selectBrowserSource({ storage, selections, selectionKey: selections[1].selection_key,
    busy: false, saved: restored, job: null }), null);
  assert.equal(values.get('storylines:ordinary-analysis-selection:v1'), selections[1].selection_key);
  assert.equal(values.get('storylines:ordinary-analysis-request:v1'), pending);
  assert.equal(selectBrowserSource({ storage, selections, selectionKey: selections[0].selection_key,
    busy: false, saved: null, job: null }), null);
  assert.equal(values.get('storylines:ordinary-analysis-selection:v1'), selections[1].selection_key);
  const unlisted = JSON.stringify({ ...restored, selection_key: 'retired-selection' });
  values.set('storylines:ordinary-analysis-request:v1', unlisted);
  assert.equal(selectBrowserSource({ storage, selections, selectionKey: selections[0].selection_key,
    busy: false, saved: null, job: null }), null);
  assert.equal(values.get('storylines:ordinary-analysis-request:v1'), unlisted);
  values.delete('storylines:ordinary-analysis-request:v1');
  const recovered = selectBrowserSource({ storage, selections,
    selectionKey: selections[1].selection_key, busy: false, saved: null, job: null });
  assert.deepEqual(recovered, { selectedSelectionKey: selections[1].selection_key,
    requestStateReady: true, resetInvalid: false, storageReadFailed: false, error: '' });
  assert.equal(values.has('storylines:ordinary-analysis-request:v1'), false);
  assert.equal(persistBrowserSelection(storage, selections[0].selection_key, selections),
    selections[0].selection_key);
});

test('manual source recovery cannot bypass corrupt or unreadable pending storage', () => {
  const { selectBrowserSource } = loadPage();
  const selections = [
    { selection_key: 'metsera-development-v12', label: 'Metsera development source' },
    { selection_key: 'metsera-combined-deal-jump-v13', label: 'Metsera combined deal jump' }
  ];
  let writes = 0;
  const corrupt = { getItem: key => key === 'storylines:ordinary-analysis-request:v1'
    ? '{' : 'metsera-development-v12', setItem() { writes += 1; } };
  assert.throws(() => selectBrowserSource({ storage: corrupt, selections,
    selectionKey: selections[1].selection_key, busy: false, saved: null, job: null }),
  /BROWSER_STATE_INVALID/);
  const unreadable = { getItem() { throw new Error('blocked'); }, setItem() { writes += 1; } };
  assert.throws(() => selectBrowserSource({ storage: unreadable, selections,
    selectionKey: selections[1].selection_key, busy: false, saved: null, job: null }),
  /STORAGE_READ_FAILED/);
  assert.equal(writes, 0);
});

test('replaceable status authorises only the exact durable saved job', () => {
  const { selectBrowserSource } = loadPage();
  const selections = [
    { selection_key: 'metsera-development-v12', label: 'Metsera development source' },
    { selection_key: 'metsera-combined-deal-jump-v13', label: 'Metsera combined deal jump' }
  ];
  const jobId = `ordinary-analysis-job:${'a'.repeat(64)}`;
  const saved = { schema: 'storylines-ordinary-analysis-browser-request/1.0.0',
    selection_key: selections[0].selection_key,
    request_nonce: '11111111-1111-4111-8111-111111111111', job_id: jobId };
  let durable = JSON.stringify(saved);
  let writes = 0;
  let preference = selections[0].selection_key;
  const storage = { getItem: key => key === 'storylines:ordinary-analysis-request:v1'
    ? durable : preference, setItem(key, value) {
      assert.equal(key, 'storylines:ordinary-analysis-selection:v1');
      writes += 1; preference = value;
    } };
  const select = (selectedSaved, job) => selectBrowserSource({ storage, selections,
    selectionKey: selections[1].selection_key, busy: false, saved: selectedSaved, job });
  assert.equal(select(saved, { ordinary_analysis_job_id: `ordinary-analysis-job:${'b'.repeat(64)}`,
    selection_key: saved.selection_key, status: 'FAILED' }), null);
  assert.equal(select(saved, { ordinary_analysis_job_id: jobId,
    selection_key: selections[1].selection_key, status: 'FAILED' }), null);
  const pending = { ...saved, job_id: null };
  durable = JSON.stringify(pending);
  assert.equal(select(pending, { ordinary_analysis_job_id: jobId,
    selection_key: pending.selection_key, status: 'RECOVERY_REQUIRED' }), null);
  assert.equal(writes, 0);
  durable = JSON.stringify(saved);
  assert.deepEqual(select(saved, { ordinary_analysis_job_id: jobId,
    selection_key: saved.selection_key, status: 'FAILED' }), {
    selectedSelectionKey: selections[1].selection_key, requestStateReady: true,
    resetInvalid: false, storageReadFailed: false, error: '' });
  assert.equal(preference, selections[1].selection_key);
  assert.equal(durable, JSON.stringify(saved));
  assert.equal(writes, 1);
});

test('a partial draft starts optional review, reports progress and retains a failed next-page action', () => {
  const { PagedDraftView } = loadPage();
  const scope = linkedResult(linkedJob('a', 'READY')).result;
  scope.proposals = [{ candidate_id: `candidate:${'1'.repeat(64)}`,
    concept_id: 'contact.event', value: { contact_date: null, relative_time: 'Later',
      actors: ['Party 1'], contact_form: 'call', subject: 'the proposal' },
    review_state: 'PROPOSED', disposition: 'resolved', evidence_span_ids: [], revisions: [] }];
  const html = renderToStaticMarkup(React.createElement(PagedDraftView, {
    assembly: { loaded: 1, total: 447, complete: false, result: scope }, busy: false,
    error: 'The next saved page could not be verified. Loaded proposals remain open.',
    title: 'Saved analysis', evidenceLoader: async () => {}, onLoadMore() {} }));
  assert.match(html, /Loaded 1 of 447 proposals/);
  assert.match(html, /Load more/);
  assert.match(html, /could not be verified/);
  assert.match(html, /Loading optional selected review/);
  assert.equal((html.match(/>Load more</g) || []).length, 1);
  assert.equal((html.match(/>Load all remaining rows</g) || []).length, 1);
  assert(html.indexOf('Load all remaining rows') < html.indexOf('<article'));
});

test('paged draft wrapper passes the linked proposal loader to the progressive draft', () => {
  const { PagedDraftView } = loadPage();
  const linkedProposalsLoader = async () => {};
  const view = PagedDraftView({ assembly: {}, jobId: `ordinary-analysis-job:${'a'.repeat(64)}`,
    busy: false, error: '', title: 'Saved analysis', evidenceLoader: async () => {},
    linkedProposalsLoader, onLoadMore() {}, onLoadAll() {} });
  assert.equal(view.props.linkedProposalsLoader, linkedProposalsLoader);
});

test('a corrupt final page cannot replace the retryable partial assembly', async () => {
  const { acceptDraftPage } = loadPage();
  const ready = linkedJob('a', 'READY');
  const original = linkedResult(ready);
  original.result.execution_coverage = { status: 'COMPLETE', processed_source_unit_ids: [],
    failed_source_unit_ids: [], source_gaps: [] };
  original.result.trust = { legal_meaning_state: 'PROPOSED' };
  original.result.proposals = [0, 1].map(index => ({
    candidate_id: `candidate:${index.toString(16).padStart(64, '0')}`,
    concept_id: 'process.material_event', value: { description: 'x'.repeat(9000) },
    review_state: 'PROPOSED', disposition: 'resolved', evidence_span_ids: [], revisions: []
  }));
  const pages = planOrdinaryAnalysisDraftPages(original, { targetBytes: 12000 }).pages;
  const partial = await acceptDraftPage(null, pages[0], ready.ordinary_analysis_job_id);
  assert.equal(partial.scopeView, null);
  const retained = structuredClone(partial.assembly);
  const corrupt = structuredClone(pages[1]);
  corrupt.result.proposals[0].value.description = 'changed';
  await assert.rejects(acceptDraftPage(partial.assembly, corrupt,
    ready.ordinary_analysis_job_id), /DRAFT_PAGE_INVALID/);
  assert.deepEqual(partial.assembly, retained);
  const retried = await acceptDraftPage(partial.assembly, pages[1], ready.ordinary_analysis_job_id);
  assert.equal(retried.scopeView.proposals.length, 2);
  assert.deepEqual(partial.assembly, retained);
});

test('a wrong final page-set digest retains the last verified cursor for exact retry', async () => {
  const { acceptDraftPage, loadRemainingDraftPages } = loadPage();
  const { ready, pages } = remainingPagesFixture();
  const wrongSet = `ordinary-analysis-draft-page-set:${'f'.repeat(64)}`;
  const altered = pages.map(page => ({ ...structuredClone(page), result: {
    ...structuredClone(page.result), page_set_id: wrongSet } }));
  const first = await acceptDraftPage(null, altered[0], ready.ordinary_analysis_job_id);
  const transport = remainingPagesFetcher(altered);
  let retained = first.assembly;
  await assert.rejects(loadRemainingDraftPages({ assembly: first.assembly, job: ready,
    jobId: ready.ordinary_analysis_job_id, fetcher: transport.fetcher, loadAll: true,
    onProgress: next => { retained = next; } }), /DRAFT_PAGE_INVALID/);
  assert.equal(retained.loaded, altered.length - 1);
  assert.equal(retained.state.next_cursor, altered.at(-1).result.cursor);
  assert.equal(first.assembly.loaded, 1);
});

function remainingPagesFixture({ retainedExclusion = false } = {}) {
  const ready = linkedJob('a', 'READY');
  const original = linkedResult(ready);
  original.result.execution_coverage = { status: 'COMPLETE', processed_source_unit_ids: [],
    failed_source_unit_ids: [], source_gaps: [] };
  original.result.trust = { legal_meaning_state: 'PROPOSED' };
  original.result.proposals = [0, 1, 2, 3].map(index => ({
    candidate_id: `candidate:${index.toString(16).padStart(64, '0')}`,
    concept_id: 'process.material_event', value: { description: 'x'.repeat(9000) },
    review_state: 'PROPOSED', disposition: 'resolved', evidence_span_ids: [], revisions: []
  }));
  if (retainedExclusion) {
    const evidenceSpanId = `evidence-span:${'d'.repeat(64)}`;
    const sourceUnitId = `source-unit:${'e'.repeat(64)}`;
    const candidateExclusionId = `candidate-exclusion:${'f'.repeat(64)}`;
    original.result.evidence_span_ids = [evidenceSpanId];
    original.result.candidate_exclusions = [{ candidate_exclusion_id: candidateExclusionId,
      output_candidate_index: 7, concept_id: 'governance.decision',
      validation_error: 'PHASE2_PROCESS_VALUE_INVALID:governance.decision',
      validation_stage: 'PROFILE_VALUE_VALIDATION', raw_value: { decision: 'UNSUPPORTED' },
      evidence_span_id: evidenceSpanId, evidence_span_ids: [evidenceSpanId],
      source_unit_id: sourceUnitId, candidate_identity_state: 'NOT_MINTED',
      occurrence_identity_state: 'NOT_MINTED', source_audit_scope: 'NOT_AUDITED' }];
    original.result.semantic_coverage = { state: 'PARTIAL',
      basis: 'PROFILE_VALUE_EXCLUSIONS', candidate_exclusion_ids: [candidateExclusionId],
      affected_source_unit_ids: [sourceUnitId], absence_of_other_exclusions: 'NOT_CLAIMED' };
    original.result.trust.semantic_coverage_state = 'PARTIAL';
    original.result.trust.candidate_exclusion_ids = [candidateExclusionId];
  }
  return { ready, pages: planOrdinaryAnalysisDraftPages(original, { targetBytes: 12000 }).pages };
}

function remainingPagesFetcher(pages, corruptIndex = -1) {
  const calls = [];
  const fetcher = async url => {
    const cursor = new URL(url, 'https://preview.example').searchParams.get('cursor');
    const index = pages.findIndex(page => page.result.cursor === cursor);
    calls.push(index);
    const body = structuredClone(pages[index]);
    if (index === corruptIndex) {
      if (index < pages.length - 1) body.result.proposals[0].candidate_id = 'candidate:bad';
      else body.result.proposals[0].value.description = 'changed';
    }
    return { status: 200, json: async () => body };
  };
  return { calls, fetcher };
}

test('load all verifies each page in sequence without changing the progressive review scope', async () => {
  const { acceptDraftPage, loadRemainingDraftPages } = loadPage();
  const { ready, pages } = remainingPagesFixture();
  assert.equal(pages.length, 4);
  const first = await acceptDraftPage(null, pages[0], ready.ordinary_analysis_job_id);
  const transport = remainingPagesFetcher(pages);
  const progress = [];
  const loaded = await loadRemainingDraftPages({ assembly: first.assembly, job: ready,
    jobId: ready.ordinary_analysis_job_id, fetcher: transport.fetcher, loadAll: true,
    onProgress: next => progress.push(next.loaded) });
  assert.deepEqual(transport.calls, [1, 2, 3]);
  assert.deepEqual(progress, [2, 3]);
  assert.equal(loaded.scopeView.proposals.length, 4);
  assert.equal(loaded.assembly.loaded, 4);
});

test('load all preserves retained exclusions through the final ready result contract', async () => {
  const { acceptDraftPage, loadRemainingDraftPages } = loadPage();
  const { ready, pages } = remainingPagesFixture({ retainedExclusion: true });
  assert.equal(pages.length, 4);
  const first = await acceptDraftPage(null, pages[0], ready.ordinary_analysis_job_id);
  const transport = remainingPagesFetcher(pages);
  const loaded = await loadRemainingDraftPages({ assembly: first.assembly, job: ready,
    jobId: ready.ordinary_analysis_job_id, fetcher: transport.fetcher, loadAll: true });
  assert.deepEqual(transport.calls, [1, 2, 3]);
  assert.deepEqual(loaded.scopeView.candidate_exclusions,
    pages[0].result.candidate_exclusions);
  assert.deepEqual(loaded.scopeView.semantic_coverage,
    pages[0].result.semantic_coverage);
  assert.equal(loaded.scopeView.trust.semantic_coverage_state, 'PARTIAL');
  assert.deepEqual(loaded.scopeView.trust.candidate_exclusion_ids,
    pages[0].result.semantic_coverage.candidate_exclusion_ids);
});

for (const [label, corruptIndex, retained] of [
  ['intermediate', 2, 2], ['final', 3, 3]
]) {
  test(`load all retains the latest verified page after a ${label} failure`, async () => {
    const { acceptDraftPage, loadRemainingDraftPages } = loadPage();
    const { ready, pages } = remainingPagesFixture();
    const first = await acceptDraftPage(null, pages[0], ready.ordinary_analysis_job_id);
    const transport = remainingPagesFetcher(pages, corruptIndex);
    let latest = first.assembly;
    await assert.rejects(loadRemainingDraftPages({ assembly: first.assembly, job: ready,
      jobId: ready.ordinary_analysis_job_id, fetcher: transport.fetcher, loadAll: true,
      onProgress: next => { latest = next; } }), /DRAFT_PAGE_INVALID/);
    assert.equal(latest.loaded, retained);
    assert.equal(latest.state.next_cursor, pages[retained].result.cursor);
    assert.deepEqual(transport.calls, Array.from({ length: corruptIndex }, (_, index) => index + 1));
  });
}

test('load all stops after an unmount without changing the original assembly', async () => {
  const { acceptDraftPage, loadRemainingDraftPages } = loadPage();
  const { ready, pages } = remainingPagesFixture();
  const first = await acceptDraftPage(null, pages[0], ready.ordinary_analysis_job_id);
  const before = structuredClone(first.assembly);
  const transport = remainingPagesFetcher(pages);
  let current = true;
  const fetcher = async url => {
    const response = await transport.fetcher(url);
    current = false;
    return response;
  };
  let progress = 0;
  const loaded = await loadRemainingDraftPages({ assembly: first.assembly, job: ready,
    jobId: ready.ordinary_analysis_job_id, fetcher, loadAll: true,
    isCurrent: () => current, onProgress: () => { progress += 1; } });
  assert.equal(loaded.cancelled, true);
  assert.deepEqual(loaded.assembly, before);
  assert.deepEqual(first.assembly, before);
  assert.equal(progress, 0);
  assert.deepEqual(transport.calls, [1]);
});

test('load all stops before another request when a verified progress update becomes stale', async () => {
  const { acceptDraftPage, loadRemainingDraftPages } = loadPage();
  const { ready, pages } = remainingPagesFixture();
  const first = await acceptDraftPage(null, pages[0], ready.ordinary_analysis_job_id);
  const transport = remainingPagesFetcher(pages);
  let current = true;
  let latest = first.assembly;
  const loaded = await loadRemainingDraftPages({ assembly: first.assembly, job: ready,
    jobId: ready.ordinary_analysis_job_id, fetcher: transport.fetcher, loadAll: true,
    isCurrent: () => current, onProgress: next => { latest = next; current = false; } });
  assert.equal(loaded.cancelled, true);
  assert.equal(latest.loaded, 2);
  assert.deepEqual(loaded.assembly, latest);
  assert.deepEqual(transport.calls, [1]);
});

test('uncertain and invalid saved requests cannot silently mint a new request', () => {
  const { AnalysisPageView } = loadPage();
  const base = { selections: [{ selection_key: 'metsera-disclosure-2.1',
    label: 'Metsera / Pfizer filing' }], job: null, busy: false, stopped: true,
  onStart() {}, onCheck() {} };
  const uncertain = renderToStaticMarkup(React.createElement(AnalysisPageView, { ...base,
    requestStateReady: true, hasSavedRequest: true,
    message: '', error: 'The submission result is uncertain.' }));
  assert.doesNotMatch(uncertain, />Start analysis</);
  assert.doesNotMatch(uncertain, /Clear saved request/);
  assert.match(uncertain, />Retry saved request</);
  const statusRetry = renderToStaticMarkup(React.createElement(AnalysisPageView, { ...base,
    requestStateReady: true, hasSavedRequest: true,
    savedJobId: `ordinary-analysis-job:${'a'.repeat(64)}`,
    message: '', error: 'Saved analysis status is unavailable.' }));
  assert.match(statusRetry, />Check status</);
  assert.doesNotMatch(statusRetry, />Retry saved request</);
  const invalid = renderToStaticMarkup(React.createElement(AnalysisPageView, { ...base,
    requestStateReady: false, hasSavedRequest: false, stopped: false,
    message: '', error: 'Saved browser state is invalid.', onClear() {} }));
  assert.doesNotMatch(invalid, />Start analysis</);
  assert.match(invalid, />Reset invalid saved state</);
  const unreadable = renderToStaticMarkup(React.createElement(AnalysisPageView, { ...base,
    requestStateReady: false, hasSavedRequest: false, stopped: false,
    message: '', error: 'Saved browser state could not be read.', onRetryStorage() {} }));
  assert.doesNotMatch(unreadable, />Start analysis</);
  assert.match(unreadable, />Retry saved state</);
  const ready = renderToStaticMarkup(React.createElement(AnalysisPageView, { ...base,
    requestStateReady: true, hasSavedRequest: true,
    savedJobId: `ordinary-analysis-job:${'a'.repeat(64)}`,
    job: { status: 'READY' }, message: 'The saved result has not been delivered yet.' }));
  assert.doesNotMatch(ready, />Start new analysis</);
  assert.match(ready, />Check status</);
  const failed = renderToStaticMarkup(React.createElement(AnalysisPageView, { ...base,
    requestStateReady: true, hasSavedRequest: true, stopped: false,
    job: { status: 'FAILED' }, message: 'Analysis failed.' }));
  assert.match(failed, />Start new analysis</);
  const linkedFailed = renderToStaticMarkup(React.createElement(AnalysisPageView, { ...base,
    selections: [{ selection_key: 'linked', label: 'Saved analysis' }],
    requestStateReady: false, hasSavedRequest: true, stopped: true, linkedMode: true,
    savedJobId: `ordinary-analysis-job:${'a'.repeat(64)}`,
    job: { status: 'FAILED' }, message: 'Analysis failed.' }));
  assert.match(linkedFailed, /Saved analysis/);
  assert.match(linkedFailed, />Check status</);
  assert.doesNotMatch(linkedFailed, />Start new analysis</);
});

test('browser storage helpers fail closed, retain saved bytes and recover', () => {
  const { persistNewBrowserRequest, readStoredBrowserRequest, removeStoredBrowserRequest,
    removeStoredBrowserSelection } = loadPage();
  let value = null;
  let setFailures = 1;
  let getFailures = 1;
  let removeFailures = 1;
  const storage = {
    getItem() { if (getFailures-- > 0) throw new Error('blocked'); return value; },
    setItem(_key, next) { if (setFailures-- > 0) throw new Error('full'); value = next; },
    removeItem() { if (removeFailures-- > 0) throw new Error('blocked'); value = null; }
  };
  const nonceFactory = () => '11111111-1111-4111-8111-111111111111';
  assert.throws(() => persistNewBrowserRequest(storage, 'metsera-disclosure-2.1', nonceFactory),
    /STORAGE_WRITE_FAILED/);
  assert.equal(value, null);
  const saved = persistNewBrowserRequest(storage, 'metsera-disclosure-2.1', nonceFactory);
  assert.equal(JSON.parse(value).request_nonce, saved.request_nonce);
  assert.throws(() => readStoredBrowserRequest(storage), /STORAGE_READ_FAILED/);
  assert.deepEqual(readStoredBrowserRequest(storage), saved);
  assert.throws(() => removeStoredBrowserRequest(storage), /STORAGE_REMOVE_FAILED/);
  assert.equal(value, JSON.stringify(saved));
  removeStoredBrowserRequest(storage);
  assert.equal(value, null);
  value = 'poisoned-selection';
  removeStoredBrowserSelection(storage);
  assert.equal(value, null);
});

test('persisted request and polling helpers fail closed and use capped backoff', () => {
  const { parseStoredRequest, pollDelay, statusMessage } = loadPage();
  const saved = { schema: 'storylines-ordinary-analysis-browser-request/1.0.0',
    selection_key: 'metsera-disclosure-2.1',
    request_nonce: '11111111-1111-4111-8111-111111111111', job_id: null };
  assert.deepEqual(parseStoredRequest(JSON.stringify(saved)), saved);
  assert.throws(() => parseStoredRequest(JSON.stringify({ ...saved, extra: true })),
    /BROWSER_STATE_INVALID/);
  assert.throws(() => parseStoredRequest('{'), /BROWSER_STATE_INVALID/);
  assert.deepEqual([0, 1, 2, 3, 4, 40].map(pollDelay), [1000, 2000, 4000, 8000, 15000, 15000]);
  assert.equal(statusMessage({ status: 'PAUSED', outcome: { completed_source_units: 7,
    total_source_units: 120 } }), 'Paused after 7 of 120 source passages.');
  assert.equal(statusMessage({ status: 'RECOVERY_REQUIRED' }), 'Recovery is needed before this analysis can continue.');
});

test('restored job polling refuses a different selection before any result read', async () => {
  const { loadSavedJob } = loadPage();
  const jobId = `ordinary-analysis-job:${'a'.repeat(64)}`;
  const request = { schema: 'storylines-ordinary-analysis-browser-request/1.0.0',
    selection_key: 'metsera-disclosure-2.1',
    request_nonce: '11111111-1111-4111-8111-111111111111', job_id: jobId };
  const savedBytes = JSON.stringify(request);
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push({ url, options });
    return { ok: true, json: async () => ({ ordinary_analysis_job_id: jobId,
      selection_key: 'another-valid-selection', status: 'QUEUED', version: 0,
      created_at: '2026-09-06T10:00:00.000Z',
      updated_at: '2026-09-06T10:00:00.000Z', outcome: null }) };
  };
  await assert.rejects(loadSavedJob(request, fetcher), /JOB_SCOPE_MISMATCH/);
  assert.deepEqual(calls, [{ url: `/api/storylines/analysis-jobs?job_id=${encodeURIComponent(jobId)}`,
    options: { credentials: 'same-origin' } }]);
  assert.equal(JSON.stringify(request), savedBytes);
  assert.equal(calls.some(call => call.url.includes('analysis-result')
    || call.options?.method === 'POST'), false);
});

function linkedJob(character, status, retryOf = null, version = 1) {
  const outcome = status === 'PAUSED'
    ? { code: 'ORDINARY_ANALYSIS_CLEAN_PAUSE', completed_source_units: 62,
      total_source_units: 229 }
    : status === 'FAILED' ? { code: 'ORDINARY_ANALYSIS_RUN_FAILED' }
      : status === 'READY' ? { analysis_run_id: `analysis-run:${'d'.repeat(64)}`,
        analysis_snapshot_id: `analysis-snapshot:${'e'.repeat(64)}`,
        completed_source_units: 229, total_source_units: 229 } : null;
  return { ordinary_analysis_job_id: `ordinary-analysis-job:${character.repeat(64)}`,
    selection_key: `intake/${'9'.repeat(64)}`, status, version,
    created_at: '2026-09-07T12:00:00.000Z', updated_at: '2026-09-07T12:05:00.000Z', outcome,
    ...(retryOf ? { retry_of_job_id: retryOf } : {}) };
}

function linkedResult(job) {
  const { analysis_run_id: runId, analysis_snapshot_id: snapshotId } = job.outcome;
  return { status: 'ready', ordinary_analysis_job_id: job.ordinary_analysis_job_id,
    analysis_run_id: runId, analysis_snapshot_id: snapshotId,
    result: { schema: 'storylines-read-scope/1.0.0', read_scope: { analysis_run_id: runId },
      scope_kind: 'ANALYSIS_RUN', transaction_id: 'transaction:test',
      analysis_snapshot_id: snapshotId, status: 'ready', release: null, facts: [], proposals: [],
      execution_coverage: null, trust: null, evidence_span_ids: [] } };
}

function linkedFetcher(history, { onCall, chain = history, result = null } = {}) {
  return async (url, options) => {
    onCall?.(url, options);
    const parsed = new URL(url, 'https://preview.example');
    if (parsed.pathname === '/api/storylines/analysis-jobs') {
      if (parsed.searchParams.has('job_id')) {
        const selected = history.find(job =>
          job.ordinary_analysis_job_id === parsed.searchParams.get('job_id'));
        return { ok: Boolean(selected), status: selected ? 200 : 404,
          json: async () => structuredClone(selected || { error: 'job_not_found' }) };
      }
      return { ok: true, status: 200, json: async () => ({ jobs: structuredClone(chain) }) };
    }
    const selectedResult = parsed.searchParams.get('draft_page') === '1' && result
      ? planOrdinaryAnalysisDraftPages(result).pages[0] : result;
    return { ok: true, status: 200, json: async () => structuredClone(selectedResult) };
  };
}

test('a linked job resolves the exact current recovery attempt and refuses broken lineage', async () => {
  const { loadLinkedAnalysis } = loadPage();
  const root = linkedJob('a', 'FAILED');
  const current = linkedJob('b', 'PAUSED', root.ordinary_analysis_job_id);
  const loaded = await loadLinkedAnalysis({ job_id: root.ordinary_analysis_job_id },
    linkedFetcher([root, current]));
  assert.equal(loaded.linked_job_id, root.ordinary_analysis_job_id);
  assert.equal(loaded.root_job_id, root.ordinary_analysis_job_id);
  assert.deepEqual(loaded.job, current);
  assert.deepEqual(loaded.recovery_history, [root, current]);
  assert.equal(loaded.scope_view, null);

  const reorderedRoot = Object.fromEntries(Object.entries(root).reverse());
  const reorderedCurrent = Object.fromEntries(Object.entries(current).reverse());
  const reordered = await loadLinkedAnalysis({ job_id: current.ordinary_analysis_job_id },
    linkedFetcher([reorderedRoot, reorderedCurrent], { chain: [root, current] }));
  assert.equal(reordered.job.ordinary_analysis_job_id, current.ordinary_analysis_job_id);

  const changed = { ...current, version: 2, updated_at: '2026-09-07T12:06:00.000Z' };
  await assert.rejects(loadLinkedAnalysis({ job_id: current.ordinary_analysis_job_id },
    linkedFetcher([root, current], { chain: [root, changed] })), /JOB_RECHECK_REQUIRED/);
  await assert.rejects(loadLinkedAnalysis({ job_id: current.ordinary_analysis_job_id },
    linkedFetcher([root, current], { chain: [root, { ...current, version: '1' }] })),
  /JOB_RESPONSE_INVALID/);
  await assert.rejects(loadLinkedAnalysis({ job_id: root.ordinary_analysis_job_id },
    linkedFetcher([root, current], { chain: [root, { ...current,
      selection_key: `intake/${'8'.repeat(64)}` }] })), /JOB_SCOPE_MISMATCH/);
  await assert.rejects(loadLinkedAnalysis({ job_id: root.ordinary_analysis_job_id },
    linkedFetcher([root, current], { chain: [root, { ...current,
      retry_of_job_id: `ordinary-analysis-job:${'c'.repeat(64)}` }] })),
  /JOB_SCOPE_MISMATCH/);
  await assert.rejects(loadLinkedAnalysis({ job_id: current.ordinary_analysis_job_id },
    linkedFetcher([current])), /JOB_UNAVAILABLE/);

  const cyclicRoot = { ...root, retry_of_job_id: current.ordinary_analysis_job_id };
  await assert.rejects(loadLinkedAnalysis({ job_id: cyclicRoot.ordinary_analysis_job_id },
    linkedFetcher([cyclicRoot, current])), /JOB_SCOPE_MISMATCH/);
  const fork = linkedJob('c', 'PAUSED', root.ordinary_analysis_job_id);
  await assert.rejects(loadLinkedAnalysis({ job_id: root.ordinary_analysis_job_id },
    linkedFetcher([root, current, fork])), /JOB_SCOPE_MISMATCH/);
  const duplicateCurrent = { ...current, retry_of_job_id: current.ordinary_analysis_job_id };
  await assert.rejects(loadLinkedAnalysis({ job_id: root.ordinary_analysis_job_id },
    linkedFetcher([root], { chain: [root, current, duplicateCurrent] })),
  /JOB_SCOPE_MISMATCH/);
  await assert.rejects(loadLinkedAnalysis({ job_id: root.ordinary_analysis_job_id },
    linkedFetcher([root], { chain: [{ ...root,
      retry_of_job_id: `ordinary-analysis-job:${'d'.repeat(64)}` }] })),
  /JOB_SCOPE_MISMATCH/);
  const long = Array.from({ length: 18 }, (_, index) => ({ ...linkedJob('a',
    index === 17 ? 'PAUSED' : 'FAILED', index === 0 ? null
      : `ordinary-analysis-job:${index.toString(16).padStart(64, '0')}`),
  ordinary_analysis_job_id: `ordinary-analysis-job:${(index + 1).toString(16).padStart(64, '0')}` }));
  await assert.rejects(loadLinkedAnalysis({ job_id: long.at(-1).ordinary_analysis_job_id },
    linkedFetcher(long)), /JOB_SCOPE_MISMATCH/);
});

test('a linked READY result must match the selected job outcome', async () => {
  const { loadLinkedAnalysis } = loadPage();
  const ready = linkedJob('a', 'READY');
  const valid = linkedResult(ready);
  assert.equal((await loadLinkedAnalysis({ job_id: ready.ordinary_analysis_job_id },
    linkedFetcher([ready], { result: valid }))).scope_view.analysis_snapshot_id,
  ready.outcome.analysis_snapshot_id);
  const auditDeclared = { ...ready, outcome: { ...ready.outcome,
    candidate_source_audit_id: `candidate-source-audit:${'f'.repeat(64)}` } };
  await assert.rejects(loadLinkedAnalysis({ job_id: auditDeclared.ordinary_analysis_job_id },
    linkedFetcher([auditDeclared], { result: valid })), /RESULT_RESPONSE_INVALID/);
  for (const changed of [{ ...valid, analysis_run_id: `analysis-run:${'1'.repeat(64)}`,
    result: { ...valid.result, read_scope: { analysis_run_id: `analysis-run:${'1'.repeat(64)}` } } },
  { ...valid, analysis_snapshot_id: `analysis-snapshot:${'2'.repeat(64)}`,
    result: { ...valid.result, analysis_snapshot_id: `analysis-snapshot:${'2'.repeat(64)}` } },
  { ...valid, result: { ...valid.result, diagnostics: { candidate_source_audit_id:
    `candidate-source-audit:${'3'.repeat(64)}` } } }]) {
    await assert.rejects(loadLinkedAnalysis({ job_id: ready.ordinary_analysis_job_id },
      linkedFetcher([ready], { result: changed })), /RESULT_RESPONSE_INVALID/);
  }
});

test('linked PAUSED, recheck and READY browser paths never access analysis-request storage', async () => {
  const { loadLinkedPageState } = loadPage();
  const root = linkedJob('a', 'PAUSED');
  let history = [root];
  const calls = [];
  const originalWindow = global.window;
  global.window = { fetch: (...args) => linkedFetcher(history, {
    onCall: (...call) => calls.push(call),
    result: history.at(-1).status === 'READY' ? linkedResult(history.at(-1)) : null
  })(...args) };
  Object.defineProperty(global.window, 'localStorage', { get() {
    throw new Error('LOCAL_STORAGE_MUST_NOT_BE_READ');
  } });
  try {
    const paused = await loadLinkedPageState(root.ordinary_analysis_job_id);
    assert.equal(paused.job.status, 'PAUSED');
    assert.equal(paused.scopeView, null);
    history = [linkedJob('a', 'FAILED'),
      linkedJob('b', 'READY', root.ordinary_analysis_job_id)];
    const ready = await loadLinkedPageState(root.ordinary_analysis_job_id);
    assert.equal(ready.job.ordinary_analysis_job_id, history[1].ordinary_analysis_job_id);
    assert.equal(ready.scopeView, null);
    assert.equal(ready.draftPage.result.read_scope.analysis_run_id,
      history[1].outcome.analysis_run_id);
    assert.equal(ready.recoveryHistory.length, 2);
    assert.equal(calls.some(([, options]) => options?.method === 'POST'), false);
  } finally {
    global.window = originalWindow;
  }
});

test('a reviewed link verifies the bounded job page then returns only the exact release', async () => {
  const { loadLinkedPageState } = loadPage();
  const ready = linkedJob('a', 'READY');
  const releaseId = `storyline-release:${'b'.repeat(64)}`;
  const reviewed = { status: 'ready', ordinary_analysis_job_id: ready.ordinary_analysis_job_id,
    analysis_run_id: ready.outcome.analysis_run_id,
    analysis_snapshot_id: ready.outcome.analysis_snapshot_id,
    result: { schema: 'storylines-read-scope/1.0.0',
      read_scope: { storyline_release_id: releaseId }, scope_kind: 'STORYLINE_RELEASE',
      transaction_id: 'transaction:test', analysis_snapshot_id: ready.outcome.analysis_snapshot_id,
      status: 'ready', release: { analysis_snapshot_id: ready.outcome.analysis_snapshot_id,
        parent_release_id: null, published_at: '2026-09-12T12:00:00.000Z',
        release_state: 'REVIEWED', reviewed_snapshot_id: `reviewed-snapshot:${'c'.repeat(64)}`,
        storyline_release_id: releaseId, transaction_id: 'transaction:test' },
      facts: [], proposals: [], execution_coverage: {}, trust: {}, evidence_span_ids: [] } };
  const urls = [];
  const fetcher = linkedFetcher([ready], { result: linkedResult(ready),
    onCall(url) { urls.push(url); } });
  const releaseFetcher = async (url, options) => {
    if (new URL(url, 'https://preview.example').searchParams.has('storyline_release_id')) {
      urls.push(url);
      return { ok: true, status: 200, json: async () => structuredClone(reviewed) };
    }
    return fetcher(url, options);
  };
  const loaded = await loadLinkedPageState(ready.ordinary_analysis_job_id, releaseId, releaseFetcher);
  assert.equal(loaded.scopeView.scope_kind, 'STORYLINE_RELEASE');
  assert.equal(loaded.scopeView.release.storyline_release_id, releaseId);
  assert.equal(loaded.draftPage, null);
  assert.equal(urls.filter(url => url.includes('draft_page=1')).length, 1);
  assert.equal(urls.filter(url => url.includes('storyline_release_id=')).length, 1);

  for (const mutate of [
    value => { value.analysis_run_id = `analysis-run:${'1'.repeat(64)}`; },
    value => { value.analysis_snapshot_id = `analysis-snapshot:${'2'.repeat(64)}`; },
    value => { value.result.release.storyline_release_id = `storyline-release:${'3'.repeat(64)}`; }
  ]) {
    const invalid = structuredClone(reviewed); mutate(invalid);
    await assert.rejects(loadLinkedPageState(ready.ordinary_analysis_job_id, releaseId,
      async (url, options) => new URL(url, 'https://preview.example').searchParams
        .has('storyline_release_id')
        ? { ok: true, status: 200, json: async () => invalid } : fetcher(url, options)),
    /RELEASE_NOT_VERIFIED/);
  }
});

test('the mounted linked page loads, rechecks and opens READY without browser request storage', async () => {
  const root = linkedJob('a', 'PAUSED');
  const paused = await mountLinkedPage({ linkedJobId: root.ordinary_analysis_job_id,
    fetcher: linkedFetcher([root]) });
  assert.equal(paused.storageCalls, 0);
  assert.deepEqual(paused.transitions[9], [true, false]);
  assert.equal(paused.states[2].status, 'PAUSED');
  assert.equal(paused.states[3], null);

  const ready = linkedJob('a', 'READY');
  const opened = await mountLinkedPage({ linkedJobId: ready.ordinary_analysis_job_id,
    fetcher: linkedFetcher([ready], { result: linkedResult(ready) }) });
  assert.equal(opened.storageCalls, 0);
  assert.equal(opened.states[2].status, 'READY');
  assert.equal(opened.states[3], null);
  assert.equal(opened.states[4].result.analysis_snapshot_id, ready.outcome.analysis_snapshot_id);

  const current = linkedJob('b', 'PAUSED', root.ordinary_analysis_job_id);
  const changed = { ...current, version: 2, updated_at: '2026-09-07T12:06:00.000Z' };
  const recheck = await mountLinkedPage({ linkedJobId: current.ordinary_analysis_job_id,
    fetcher: linkedFetcher([root, current], { chain: [root, changed] }) });
  assert.equal(recheck.storageCalls, 0);
  assert.match(recheck.states[8], /changed while it was opening/i);
  assert.equal(recheck.states[3], null);
});

test('Strict Mode effect replay keeps asynchronous page commits enabled', async () => {
  const ready = linkedJob('a', 'READY');
  const opened = await mountLinkedPage({ linkedJobId: ready.ordinary_analysis_job_id,
    fetcher: linkedFetcher([ready], { result: linkedResult(ready) }), strictEffects: true });
  assert.equal(opened.mountedBeforeCleanup, true);
});

test('a changed link creates a new mounted page session before old state can render', () => {
  const hooks = { ...React,
    useCallback: value => value, useMemo: value => value(), useEffect: () => {},
    useState: initial => [typeof initial === 'function' ? initial() : initial, () => {}] };
  const page = loadPage(hooks);
  const firstId = `ordinary-analysis-job:${'a'.repeat(64)}`;
  const secondId = `ordinary-analysis-job:${'b'.repeat(64)}`;
  const first = page.default({ unavailable: null, linkedJobId: firstId });
  const second = page.default({ unavailable: null, linkedJobId: secondId });
  const manual = page.default({ unavailable: null, linkedJobId: null });
  assert.equal(first.type, page.StorylineAnalysisSession);
  assert.equal(first.key, `job:${firstId}`);
  assert.equal(second.key, `job:${secondId}`);
  assert.equal(manual.key, 'new-analysis');
  assert.notEqual(first.key, second.key);
  assert.notEqual(manual.key, first.key);
});

test('result decoders accept only the exact public pending and ready grammar', () => {
  const { decodeResultResponse } = loadPage();
  const jobId = `ordinary-analysis-job:${'a'.repeat(64)}`;
  const runId = `analysis-run:${'b'.repeat(64)}`;
  const snapshotId = `analysis-snapshot:${'c'.repeat(64)}`;
  const pending = { status: 'pending', ordinary_analysis_job_id: jobId,
    analysis_status: 'RUNNING', reason: 'ANALYSIS_NOT_READY' };
  assert.deepEqual(decodeResultResponse(202, pending, jobId), pending);
  const ready = { status: 'ready', ordinary_analysis_job_id: jobId,
    analysis_run_id: runId, analysis_snapshot_id: snapshotId,
    result: { schema: 'storylines-read-scope/1.0.0', read_scope: { analysis_run_id: runId },
      scope_kind: 'ANALYSIS_RUN', transaction_id: 'transaction:test',
      analysis_snapshot_id: snapshotId, status: 'ready', release: null, facts: [], proposals: [],
      execution_coverage: null, trust: null, evidence_span_ids: [] } };
  assert.deepEqual(decodeResultResponse(200, ready, jobId), ready);
  const candidateId = `candidate:${'d'.repeat(64)}`;
  const sourceUnitId = `source-unit:${'e'.repeat(64)}`;
  const evidenceSpanId = `evidence-span:${'f'.repeat(64)}`;
  const baseRevisionId = `revision:${'1'.repeat(64)}`;
  const corrected = structuredClone(ready);
  corrected.result.proposals = [{ candidate_id: candidateId, source_unit_id: sourceUnitId,
    evidence_span_ids: [evidenceSpanId], revisions: [{ candidate_id: candidateId,
      revision_id: baseRevisionId }] }];
  corrected.result.evidence_span_ids = [evidenceSpanId];
  corrected.result.reference_followup = {
    schema: 'storylines-public-reference-followup/1.0.0',
    process_reference_followup_id: `process-reference-followup:${'3'.repeat(64)}`,
    status: 'partial', successor_revision_ids: [], unresolved_results: [{
      candidate_id: candidateId, prior_revision_ids: [baseRevisionId],
      reason: 'NO_EXACT_SOURCE_SUPPORT', source_unit_id: sourceUnitId,
      evidence_span_id: evidenceSpanId }] };
  assert.deepEqual(decodeResultResponse(200, corrected, jobId), corrected);
  const forged = structuredClone(corrected);
  forged.result.reference_followup.successor_revision_ids.push(`revision:${'4'.repeat(64)}`);
  assert.throws(() => decodeResultResponse(200, forged, jobId), /RESULT_RESPONSE_INVALID/);
  const nullResult = structuredClone(corrected);
  nullResult.result.reference_followup.unresolved_results = [null];
  assert.throws(() => decodeResultResponse(200, nullResult, jobId), /RESULT_RESPONSE_INVALID/);
  for (const [status, body] of [[202, { ...pending, analysis_status: 'READY' }],
    [202, { ...pending, reason: 'RESULT_NOT_DELIVERED' }],
    [200, { ...ready, extra: true }],
    [200, { ...ready, result: { ...ready.result, analysis_snapshot_id:
      `analysis-snapshot:${'d'.repeat(64)}` } }]]) {
    assert.throws(() => decodeResultResponse(status, body, jobId), /RESULT_RESPONSE_INVALID/);
  }
});

async function diagnosticResponse(t) {
  const { createOrdinaryAnalysisResultFixture } = require('./helpers/ordinary-analysis-result-fixture');
  const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');
  const { createSavedStorylineReadScopeReader } = require('../lib/server/storyline-read-scope');
  const { readSavedCandidateSourceAudit } = require('../lib/server/phase1c-saved-source-audit');
  const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }
    = require('../lib/storylines/phase1c-candidate-source-audit');
  const { projectOrdinaryDraftDiagnostics } = require('../lib/storylines/ordinary-draft-diagnostics');
  const saved = await createOrdinaryAnalysisResultFixture(t);
  const snapshot = createFilePhase1AStore({ directory: path.join(saved.sourceDirectory, 'analysis'),
    readOnly: true }).getSnapshot(saved.job.outcome.analysis_snapshot_id);
  const audit = readSavedCandidateSourceAudit({ snapshot, directory: saved.sourceDirectory,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }).audit;
  const result = await createSavedStorylineReadScopeReader({ directory: saved.sourceDirectory,
    reviewStore: { readByStorylineReleaseId: async () => null } })
    .read({ analysis_run_id: saved.job.outcome.analysis_run_id });
  result.diagnostics = projectOrdinaryDraftDiagnostics({ snapshot, audit, draft: result });
  return { status: 'ready', ordinary_analysis_job_id: saved.job.ordinary_analysis_job_id,
    analysis_run_id: saved.job.outcome.analysis_run_id,
    analysis_snapshot_id: saved.job.outcome.analysis_snapshot_id, result };
}

test('the ready decoder accepts actual saved draft diagnostics without changing them', async t => {
  const { readyResult } = loadPage();
  const body = await diagnosticResponse(t);
  const before = structuredClone(body);
  assert.deepEqual(readyResult(body, body.ordinary_analysis_job_id), before);
  assert.deepEqual(body, before);
});

test('a linked READY job binds an actual diagnostic audit to its saved outcome', async t => {
  const { loadLinkedAnalysis } = loadPage();
  const body = await diagnosticResponse(t);
  const ready = { ...linkedJob('a', 'READY'),
    ordinary_analysis_job_id: body.ordinary_analysis_job_id,
    outcome: { analysis_run_id: body.analysis_run_id,
      analysis_snapshot_id: body.analysis_snapshot_id,
      candidate_source_audit_id: body.result.diagnostics.candidate_source_audit_id,
      completed_source_units: 229, total_source_units: 229 } };
  const loaded = await loadLinkedAnalysis({ job_id: ready.ordinary_analysis_job_id },
    linkedFetcher([ready], { result: body }));
  assert.equal(loaded.scope_view.diagnostics.candidate_source_audit_id,
    ready.outcome.candidate_source_audit_id);

  const missingDiagnostics = structuredClone(body);
  delete missingDiagnostics.result.diagnostics;
  await assert.rejects(loadLinkedAnalysis({ job_id: ready.ordinary_analysis_job_id },
    linkedFetcher([ready], { result: missingDiagnostics })), /RESULT_RESPONSE_INVALID/);

  const wrongOutcome = { ...ready, outcome: { ...ready.outcome,
    candidate_source_audit_id: `candidate-source-audit:${'f'.repeat(64)}` } };
  await assert.rejects(loadLinkedAnalysis({ job_id: wrongOutcome.ordinary_analysis_job_id },
    linkedFetcher([wrongOutcome], { result: body })), /RESULT_RESPONSE_INVALID/);
});

test('paged linked READY data stays bound to the selected job outcome', async t => {
  const { loadLinkedAnalysis } = loadPage();
  const body = await diagnosticResponse(t);
  const ready = { ...linkedJob('a', 'READY'),
    ordinary_analysis_job_id: body.ordinary_analysis_job_id,
    outcome: { analysis_run_id: body.analysis_run_id,
      analysis_snapshot_id: body.analysis_snapshot_id,
      candidate_source_audit_id: body.result.diagnostics.candidate_source_audit_id,
      completed_source_units: 229, total_source_units: 229 } };
  const open = value => loadLinkedAnalysis({ job_id: ready.ordinary_analysis_job_id,
    draft_page: true }, linkedFetcher([ready], { result: value }));
  const loaded = await open(body);
  assert.equal(loaded.draft_page.analysis_run_id, ready.outcome.analysis_run_id);
  assert.equal(loaded.draft_page.result.diagnostics.candidate_source_audit_id,
    ready.outcome.candidate_source_audit_id);

  for (const mutate of [
    value => { value.analysis_run_id = `analysis-run:${'1'.repeat(64)}`;
      value.result.read_scope.analysis_run_id = value.analysis_run_id; },
    value => { value.analysis_snapshot_id = `analysis-snapshot:${'2'.repeat(64)}`;
      value.result.analysis_snapshot_id = value.analysis_snapshot_id;
      value.result.diagnostics.analysis_snapshot_id = value.analysis_snapshot_id; },
    value => { delete value.result.diagnostics; },
    value => { value.result.diagnostics.candidate_source_audit_id
      = `candidate-source-audit:${'3'.repeat(64)}`; }
  ]) {
    const changed = structuredClone(body); mutate(changed);
    await assert.rejects(open(changed), /RESULT_RESPONSE_INVALID/);
  }

  const noAuditJob = { ...ready, outcome: { ...ready.outcome } };
  delete noAuditJob.outcome.candidate_source_audit_id;
  await assert.rejects(loadLinkedAnalysis({ job_id: noAuditJob.ordinary_analysis_job_id,
    draft_page: true }, linkedFetcher([noAuditJob], { result: body })),
  /RESULT_RESPONSE_INVALID/);
});

test('saved READY paging validates the job outcome before returning a displayable page', async t => {
  const { loadSavedReadyDraftPage } = loadPage();
  const body = await diagnosticResponse(t);
  const ready = { ...linkedJob('a', 'READY'),
    ordinary_analysis_job_id: body.ordinary_analysis_job_id,
    outcome: { analysis_run_id: body.analysis_run_id,
      analysis_snapshot_id: body.analysis_snapshot_id,
      candidate_source_audit_id: body.result.diagnostics.candidate_source_audit_id,
      completed_source_units: 229, total_source_units: 229 } };
  const request = { selection_key: ready.selection_key,
    job_id: ready.ordinary_analysis_job_id };
  const open = (job, value) => loadSavedReadyDraftPage(request,
    linkedFetcher([job], { result: value }));
  const loaded = await open(ready, body);
  assert.equal(loaded.page.analysis_snapshot_id, ready.outcome.analysis_snapshot_id);

  for (const mutate of [
    value => { value.analysis_run_id = `analysis-run:${'1'.repeat(64)}`;
      value.result.read_scope.analysis_run_id = value.analysis_run_id; },
    value => { value.analysis_snapshot_id = `analysis-snapshot:${'2'.repeat(64)}`;
      value.result.analysis_snapshot_id = value.analysis_snapshot_id;
      value.result.diagnostics.analysis_snapshot_id = value.analysis_snapshot_id; },
    value => { delete value.result.diagnostics; },
    value => { value.result.diagnostics.candidate_source_audit_id
      = `candidate-source-audit:${'3'.repeat(64)}`; }
  ]) {
    const changed = structuredClone(body); mutate(changed);
    await assert.rejects(open(ready, changed), /RESULT_RESPONSE_INVALID/);
  }
  const noAuditJob = { ...ready, outcome: { ...ready.outcome } };
  delete noAuditJob.outcome.candidate_source_audit_id;
  await assert.rejects(open(noAuditJob, body), /RESULT_RESPONSE_INVALID/);
});

test('diagnostics cannot hide items, change their scope or imply acceptance', async t => {
  const { readyResult } = loadPage();
  const original = await diagnosticResponse(t);
  const changes = [
    body => { body.result.diagnostics = null; },
    body => { body.result.diagnostics.schema = 'unknown'; },
    body => { body.result.diagnostics.analysis_snapshot_id = `analysis-snapshot:${'f'.repeat(64)}`; },
    body => { body.result.diagnostics.candidate_source_audit_id = 'not-an-audit'; },
    body => { body.result.diagnostics.receipt = {}; },
    body => { body.result.diagnostics.items.pop(); },
    body => { body.result.diagnostics.items.reverse(); },
    body => { body.result.diagnostics.items[1] = structuredClone(body.result.diagnostics.items[0]); },
    body => { body.result.diagnostics.items[0].candidate_id = `candidate:${'f'.repeat(64)}`; },
    body => { body.result.diagnostics.items[0].selected_revision_id = `revision:${'f'.repeat(64)}`; },
    body => { body.result.diagnostics.items[0].selected_value_id = 'incorrect'; },
    body => { body.result.diagnostics.items[0].qualification = 'AUTO_CHECKED'; },
    body => { body.result.diagnostics.items[0].stage = 'ACCEPTED'; },
    body => { body.result.diagnostics.items[0].reviewer_id = 'private'; },
    body => { body.result.diagnostics.items[0].reason_codes = ['UNKNOWN_REASON']; },
    body => { body.result.diagnostics.items[0].reason_codes = ['ORIGINAL_AUDIT_FINDING', 'CONCEPT_FIT_NOT_SUPPORTED']; },
    body => { body.result.diagnostics.items[0].reason_codes = ['CONCEPT_FIT_NOT_SUPPORTED', 'CONCEPT_FIT_NOT_SUPPORTED']; },
    body => { body.result.diagnostics.items[0].exception_state = 'NONE_RECORDED'; },
    body => { body.result.diagnostics.items[0].reason_codes = []; },
    body => { body.result.proposals[0].value.subject = 'Unbound edited value'; },
    body => { body.result.proposals[0].revisions = []; },
    body => { body.result.proposals[0].revisions.push(structuredClone(body.result.proposals[0].revisions[0])); },
    body => { body.result.proposals[0].revisions[0].candidate_id = `candidate:${'f'.repeat(64)}`; },
    body => { body.result.diagnostics.items = new Array(body.result.proposals.length); },
    body => {
      body.result.proposals[0].review_state = 'ACCEPTED';
      body.result.proposals[0].revisions[0].review_state = 'ACCEPTED';
    }
  ];
  for (const [index, change] of changes.entries()) {
    const body = structuredClone(original);
    change(body);
    assert.throws(() => readyResult(body, original.ordinary_analysis_job_id),
      /RESULT_RESPONSE_INVALID/, `diagnostic change ${index}`);
  }
  const legacy = structuredClone(original);
  delete legacy.result.diagnostics;
  legacy.result.proposals[0].review_state = 'ACCEPTED';
  legacy.result.proposals[0].revisions[0].review_state = 'ACCEPTED';
  assert.deepEqual(readyResult(legacy, original.ordinary_analysis_job_id), legacy);
});

test('diagnostic-bearing drafts refuse reviewer metadata throughout revision data', async t => {
  const { readyResult } = loadPage();
  const original = await diagnosticResponse(t);
  for (const key of ['reviewer_id', 'sealed_by', 'published_by', 'activated_by']) {
    for (const location of ['base', 'nested-producer', 'later-revision']) {
      const body = structuredClone(original);
      const revisions = body.result.proposals[0].revisions;
      if (location === 'base') revisions[0][key] = 'private-reviewer';
      else if (location === 'nested-producer') {
        revisions[0].producer_model_run_id = { producer: { records: [{ [key]: 'private-reviewer' }] } };
      } else {
        revisions.push({ ...structuredClone(revisions[0]),
          revision_id: `revision:${'f'.repeat(64)}`, prior_revision_id: revisions[0].revision_id,
          producer: [{ metadata: { [key]: 'private-reviewer' } }] });
      }
      assert.throws(() => readyResult(body, body.ordinary_analysis_job_id),
        /RESULT_RESPONSE_INVALID/, `${location}: ${key}`);
      const legacy = structuredClone(body);
      delete legacy.result.diagnostics;
      assert.deepEqual(readyResult(legacy, legacy.ordinary_analysis_job_id), legacy);
    }
  }
});

test('ordinary evidence loader binds exact public identities without key-order assumptions', async () => {
  const { loadOrdinaryEvidence } = loadPage();
  const jobId = `ordinary-analysis-job:${'a'.repeat(64)}`;
  const runId = `analysis-run:${'b'.repeat(64)}`;
  const snapshotId = `analysis-snapshot:${'c'.repeat(64)}`;
  const evidenceId = `evidence-span:${'d'.repeat(64)}`;
  let requested;
  const result = { context_text: 'Context.', quotation: 'Exact.', end_byte: 6,
    context_end_byte: 8, source_unit_id: `source-unit:${'e'.repeat(64)}`,
    schema: 'storylines-scoped-evidence/1.0.0', start_byte: 0,
    evidence_span_id: evidenceId, document_id: 'f'.repeat(64),
    context_start_byte: 0, read_scope: { analysis_run_id: runId } };
  const fetcher = async (url, options) => {
    requested = { url, options };
    return { ok: true, status: 200, json: async () => ({ result,
      analysis_snapshot_id: snapshotId, status: 'ready', analysis_run_id: runId,
      ordinary_analysis_job_id: jobId }) };
  };
  assert.equal((await loadOrdinaryEvidence({ jobId, readScope: { analysis_run_id: runId },
    evidenceSpanId: evidenceId, fetcher })).quotation, 'Exact.');
  assert.deepEqual(requested, { url: `/api/storylines/analysis-result?job_id=${encodeURIComponent(jobId)
    }&evidence_span_id=${encodeURIComponent(evidenceId)}`, options: { credentials: 'same-origin' } });
  await assert.rejects(loadOrdinaryEvidence({ jobId, readScope: { analysis_run_id: runId },
    evidenceSpanId: evidenceId, fetcher: async () => ({ ok: true, status: 200,
      json: async () => ({ status: 'ready', ordinary_analysis_job_id: jobId,
        analysis_run_id: runId, analysis_snapshot_id: snapshotId,
        result: { ...result, extra: true } }) }) }), /EVIDENCE_NOT_VERIFIED/);
  await assert.rejects(loadOrdinaryEvidence({ jobId: 'bad', readScope: { analysis_run_id: runId },
    evidenceSpanId: evidenceId, fetcher }), /EVIDENCE_NOT_VERIFIED/);

  const occurrenceId = `occurrence:${'1'.repeat(64)}`;
  const recordId = `candidate:${'2'.repeat(64)}`;
  const contextual = await loadOrdinaryEvidence({ jobId, readScope: { analysis_run_id: runId },
    evidenceSpanId: evidenceId, analysisSnapshotId: snapshotId, occurrenceId, recordId,
    sourceContext: true, fetcher });
  assert.equal(contextual.quotation, 'Exact.');
  assert.equal(requested.url,
    `/api/storylines/analysis-result?job_id=${encodeURIComponent(jobId)
    }&evidence_span_id=${encodeURIComponent(evidenceId)}&source_context=1&analysis_snapshot_id=${
      encodeURIComponent(snapshotId)}&occurrence_id=${encodeURIComponent(occurrenceId)
    }&record_id=${encodeURIComponent(recordId)}`);
});

test('ordinary evidence loader accepts the canonical shared-source document identity', async t => {
  const { createOrdinaryAnalysisResultFixture }
    = require('./helpers/ordinary-analysis-result-fixture');
  const { createSavedStorylineReadScopeReader }
    = require('../lib/server/storyline-read-scope');
  const { loadOrdinaryEvidence } = loadPage();
  const saved = await createOrdinaryAnalysisResultFixture(t);
  const reader = createSavedStorylineReadScopeReader({ directory: saved.sourceDirectory,
    reviewStore: { readByStorylineReleaseId: async () => null } });
  const readScope = { analysis_run_id: saved.job.outcome.analysis_run_id };
  const draft = await reader.read(readScope);
  const evidenceSpanId = draft.evidence_span_ids[0];
  const evidence = await reader.readEvidence(readScope, evidenceSpanId);
  assert.match(evidence.document_id, /^[a-f0-9]{64}$/);
  const body = { status: 'ready', ordinary_analysis_job_id: saved.job.ordinary_analysis_job_id,
    analysis_run_id: saved.job.outcome.analysis_run_id,
    analysis_snapshot_id: saved.job.outcome.analysis_snapshot_id, result: evidence };
  const loaded = await loadOrdinaryEvidence({ jobId: saved.job.ordinary_analysis_job_id,
    readScope, evidenceSpanId, fetcher: async () => ({ ok: true, status: 200,
      json: async () => structuredClone(body) }) });
  assert.deepEqual(loaded, evidence);
});

test('ordinary loaders bind one reviewed release and its evidence to the exact job scope', async () => {
  const { loadOrdinaryEvidence } = loadPage();
  const { loadOrdinaryReviewedRelease }
    = require('../lib/client/ordinary-analysis-client');
  const jobId = `ordinary-analysis-job:${'a'.repeat(64)}`;
  const runId = `analysis-run:${'b'.repeat(64)}`;
  const snapshotId = `analysis-snapshot:${'c'.repeat(64)}`;
  const storylineReleaseId = `storyline-release:${'d'.repeat(64)}`;
  const evidenceSpanId = `evidence-span:${'e'.repeat(64)}`;
  const readScope = { storyline_release_id: storylineReleaseId };
  const release = { analysis_snapshot_id: snapshotId, parent_release_id: null,
    published_at: '2026-09-06T12:00:00.000Z', release_state: 'REVIEWED',
    reviewed_snapshot_id: `reviewed-snapshot:${'f'.repeat(64)}`,
    storyline_release_id: storylineReleaseId, transaction_id: 'transaction:test' };
  const result = { schema: 'storylines-read-scope/1.0.0', read_scope: readScope,
    scope_kind: 'STORYLINE_RELEASE', transaction_id: 'transaction:test',
    analysis_snapshot_id: snapshotId, status: 'ready', release, facts: [], proposals: [],
    execution_coverage: {}, trust: {}, evidence_span_ids: [evidenceSpanId] };
  const body = { status: 'ready', ordinary_analysis_job_id: jobId,
    analysis_run_id: runId, analysis_snapshot_id: snapshotId, result };
  const requested = [];
  const fetcher = async (url, options) => {
    requested.push({ url, options });
    return { ok: true, status: 200, json: async () => structuredClone(body) };
  };
  const loaded = await loadOrdinaryReviewedRelease({ jobId, storylineReleaseId, fetcher });
  assert.deepEqual(loaded, body);
  const evidence = { schema: 'storylines-scoped-evidence/1.0.0', read_scope: readScope,
    evidence_span_id: evidenceSpanId, document_id: '1'.repeat(64),
    source_unit_id: `source-unit:${'2'.repeat(64)}`, start_byte: 0, end_byte: 5,
    quotation: 'Exact', context_start_byte: 0, context_end_byte: 5,
    context_text: 'Exact' };
  const loadedEvidence = await loadOrdinaryEvidence({ jobId, readScope, evidenceSpanId,
    fetcher: async (url, options) => {
      requested.push({ url, options });
      return { ok: true, status: 200, json: async () => ({ ...body, result: evidence }) };
    } });
  assert.deepEqual(loadedEvidence, evidence);
  assert.deepEqual(requested.map(row => row.url), [
    `/api/storylines/analysis-result?job_id=${encodeURIComponent(jobId)
    }&storyline_release_id=${encodeURIComponent(storylineReleaseId)}`,
    `/api/storylines/analysis-result?job_id=${encodeURIComponent(jobId)
    }&storyline_release_id=${encodeURIComponent(storylineReleaseId)
    }&evidence_span_id=${encodeURIComponent(evidenceSpanId)}`
  ]);
  const altered = structuredClone(body);
  altered.result.release.published_by = 'private-reviewer';
  await assert.rejects(loadOrdinaryReviewedRelease({ jobId, storylineReleaseId,
    fetcher: async () => ({ ok: true, status: 200,
      json: async () => altered }) }), /RELEASE_NOT_VERIFIED/);
  const nested = structuredClone(body);
  nested.result.facts.push({ reviewer_id: 'private-reviewer' });
  await assert.rejects(loadOrdinaryReviewedRelease({ jobId, storylineReleaseId,
    fetcher: async () => ({ ok: true, status: 200,
      json: async () => nested }) }), /RELEASE_NOT_VERIFIED/);
});

test('reviewed release loader accepts only the exact version two authored-fact scope', async () => {
  const { loadOrdinaryReviewedRelease } = require('../lib/client/ordinary-analysis-client');
  const jobId = `ordinary-analysis-job:${'1'.repeat(64)}`;
  const storylineReleaseId = `storyline-release:${'2'.repeat(64)}`;
  const snapshotId = `analysis-snapshot:${'3'.repeat(64)}`;
  const evidenceSpanId = `evidence-span:${'4'.repeat(64)}`;
  const lawyerFactId = `lawyer-authored-fact:${'5'.repeat(64)}`;
  const fact = { lawyer_fact_id: lawyerFactId, effect: 'ADD_MISSING_FACT',
    prior_lawyer_fact_id: null, reclassified_source: null, concept_id: 'entity.alias',
    value: { entity_name: 'Metsera', alias: 'the Company' }, occurrence_id: `occurrence:${'6'.repeat(64)}`,
    authored_revision_id: `lawyer-authored-revision:${'7'.repeat(64)}`,
    prior_authored_revision_id: null, primary_evidence_span_id: evidenceSpanId,
    evidence_span_ids: [evidenceSpanId], reviewed_at: '2026-09-09T12:00:00.000Z',
    reason: 'Exact source support.', review_state: 'ACCEPTED' };
  const result = { schema: 'storylines-read-scope/2.0.0',
    read_scope: { storyline_release_id: storylineReleaseId }, scope_kind: 'STORYLINE_RELEASE',
    transaction_id: 'transaction:test', analysis_snapshot_id: snapshotId, status: 'ready',
    release: { analysis_snapshot_id: snapshotId, parent_release_id: null,
      published_at: '2026-09-09T12:01:00.000Z', release_state: 'REVIEWED',
      reviewed_snapshot_id: `reviewed-snapshot:${'8'.repeat(64)}`,
      storyline_release_id: storylineReleaseId, transaction_id: 'transaction:test' },
    facts: [], proposals: [], execution_coverage: {}, trust: { human_review_scope: {
      schema: 'storylines-selected-human-review-scope/2.0.0', included_lawyer_fact_ids: [lawyerFactId] } },
    evidence_span_ids: [evidenceSpanId], lawyer_authored_facts: [fact] };
  const body = { status: 'ready', ordinary_analysis_job_id: jobId,
    analysis_run_id: `analysis-run:${'9'.repeat(64)}`, analysis_snapshot_id: snapshotId, result };
  const load = value => loadOrdinaryReviewedRelease({ jobId, storylineReleaseId,
    fetcher: async () => ({ ok: true, status: 200, json: async () => structuredClone(value) }) });
  assert.deepEqual(await load(body), body);
  for (const mutate of [
    value => { value.result.trust.human_review_scope.schema = 'storylines-selected-human-review-scope/1.0.0'; },
    value => { value.result.trust.human_review_scope.included_lawyer_fact_ids = []; },
    value => { value.result.evidence_span_ids = []; },
    value => { value.result.lawyer_authored_facts.push(structuredClone(fact)); }
  ]) {
    const invalid = structuredClone(body); mutate(invalid);
    await assert.rejects(load(invalid), /RELEASE_NOT_VERIFIED/);
  }
});

test('server page hides production before authentication and always disables caching', async () => {
  const { resolveOrdinaryAnalysisPage } = require('../lib/server/ordinary-analysis-page');
  const credentials = [{ login: 'ben', reviewer_id: 'reviewer-ben',
    secret: 'a-long-test-only-secret-for-review' }];
  const env = { VERCEL_ENV: 'production', NODE_ENV: 'production',
    STORYLINES_REVIEWER_CREDENTIALS_JSON: JSON.stringify(credentials) };
  const makeRes = () => ({ headers: {}, setHeader(key, value) { this.headers[key] = value; } });
  const deniedRes = makeRes();
  const denied = await resolveOrdinaryAnalysisPage({ req: { headers: {} }, res: deniedRes, env });
  assert.deepEqual(denied, { notFound: true });
  assert.equal(deniedRes.headers['WWW-Authenticate'], undefined);
  assert.equal(deniedRes.headers['Cache-Control'], 'private, no-store, max-age=0');
  const authorisedRes = makeRes();
  const authorised = await resolveOrdinaryAnalysisPage({ req: { headers: { authorization:
    `Basic ${Buffer.from(`${credentials[0].login}:${credentials[0].secret}`).toString('base64')}` } },
  res: authorisedRes, env });
  assert.deepEqual(authorised, { notFound: true });
  const previewRes = makeRes();
  const preview = await resolveOrdinaryAnalysisPage({ req: { headers: {} }, res: previewRes,
    env: { ...env, VERCEL_ENV: 'preview' } });
  assert.equal(previewRes.statusCode, 401);
  assert.match(preview.props.unavailable, /Sign in/);
});

test('server page authenticates before accepting one exact job link', async () => {
  const { resolveOrdinaryAnalysisPage } = require('../lib/server/ordinary-analysis-page');
  const credentials = [{ login: 'ben', reviewer_id: 'reviewer-ben',
    secret: 'a-long-test-only-secret-for-review' }];
  const env = { VERCEL_ENV: 'preview', NODE_ENV: 'production',
    STORYLINES_REVIEWER_CREDENTIALS_JSON: JSON.stringify(credentials) };
  const auth = `Basic ${Buffer.from(`${credentials[0].login}:${credentials[0].secret}`).toString('base64')}`;
  const jobId = `ordinary-analysis-job:${'a'.repeat(64)}`;
  const releaseId = `storyline-release:${'b'.repeat(64)}`;
  const makeRes = () => ({ statusCode: null, headers: {},
    setHeader(key, value) { this.headers[key] = value; } });

  const deniedRes = makeRes();
  const denied = await resolveOrdinaryAnalysisPage({ req: { headers: {} }, res: deniedRes,
    query: { job_id: jobId, extra: 'x' }, env }, { allowJobLink: true });
  assert.equal(deniedRes.statusCode, 401);
  assert.match(denied.props.unavailable, /Sign in/);

  const linkedRes = makeRes();
  const linked = await resolveOrdinaryAnalysisPage({ req: { headers: { authorization: auth } },
    res: linkedRes, query: { job_id: jobId }, env }, { allowJobLink: true });
  assert.deepEqual(linked, { props: { unavailable: null, linkedJobId: jobId } });
  assert.equal(linkedRes.headers['Cache-Control'], 'private, no-store, max-age=0');

  const reviewed = await resolveOrdinaryAnalysisPage({ req: { headers: { authorization: auth } },
    res: makeRes(), query: { job_id: jobId, storyline_release_id: releaseId }, env },
  { allowJobLink: true });
  assert.deepEqual(reviewed, { props: { unavailable: null, linkedJobId: jobId,
    linkedStorylineReleaseId: releaseId } });

  for (const query of [{ job_id: [jobId, jobId] }, { job_id: jobId, extra: 'x' },
    { job_id: 'bad' }, { job_id: jobId, storyline_release_id: 'bad' },
    { storyline_release_id: releaseId }, { extra: 'x' }]) {
    const result = await resolveOrdinaryAnalysisPage({ req: { headers: { authorization: auth } },
      res: makeRes(), query, env }, { allowJobLink: true });
    assert.deepEqual(result, { notFound: true });
  }
  const disabled = await resolveOrdinaryAnalysisPage({ req: { headers: { authorization: auth } },
    res: makeRes(), query: { job_id: jobId }, env });
  assert.deepEqual(disabled, { notFound: true });
});
