'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const React = require('react');
const { webcrypto } = require('node:crypto');
const { renderToStaticMarkup } = require('react-dom/server');

function memoryStorage() {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value) };
}

function hookHarness() {
  const states = [];
  const refs = [];
  const effects = [];
  let stateIndex = 0;
  let refIndex = 0;
  let effectIndex = 0;
  let pending = [];
  const sameDependencies = (left, right) => left && right && left.length === right.length
    && left.every((value, index) => Object.is(value, right[index]));
  const react = { ...React,
    useState(initial) {
      const index = stateIndex++;
      if (!Object.hasOwn(states, index)) states[index] = typeof initial === 'function' ? initial() : initial;
      return [states[index], value => {
        states[index] = typeof value === 'function' ? value(states[index]) : value;
      }];
    },
    useRef(initial) {
      const index = refIndex++;
      if (!Object.hasOwn(refs, index)) refs[index] = { current: initial };
      return refs[index];
    },
    useEffect(effect, dependencies) {
      const index = effectIndex++;
      if (!effects[index] || !sameDependencies(effects[index].dependencies, dependencies)) {
        pending.push({ index, effect, dependencies });
      }
    }
  };
  return { react, states,
    render(View, props) {
      stateIndex = 0; refIndex = 0; effectIndex = 0; pending = [];
      return renderToStaticMarkup(React.createElement(View, props));
    },
    async runEffects() {
      const current = pending; pending = [];
      for (const entry of current) {
        effects[entry.index]?.cleanup?.();
        const cleanup = entry.effect();
        effects[entry.index] = { dependencies: entry.dependencies,
          cleanup: typeof cleanup === 'function' ? cleanup : null };
      }
      await new Promise(resolve => setImmediate(resolve));
      await new Promise(resolve => setImmediate(resolve));
    },
    cleanup() { effects.forEach(entry => entry?.cleanup?.()); }
  };
}

function loadView(reactOverride) {
  const filename = path.resolve(__dirname, '../components/storylines/OrdinaryDraftView.js');
  const previous = require.extensions['.css'];
  require.extensions['.css'] = value => { value.exports = new Proxy({}, {
    get: (_target, key) => String(key)
  }); };
  try {
    const loaded = new Module(filename, module);
    loaded.filename = filename;
    loaded.paths = Module._nodeModulePaths(path.dirname(filename));
    const originalRequire = loaded.require.bind(loaded);
    loaded.require = request => request === 'react' ? reactOverride : originalRequire(request);
    loaded._compile(fs.readFileSync(filename, 'utf8'), filename);
    return loaded.exports.OrdinaryDraftView;
  } finally {
    if (previous) require.extensions['.css'] = previous;
    else delete require.extensions['.css'];
  }
}

const ids = {
  job: `ordinary-analysis-job:${'1'.repeat(64)}`,
  snapshot: `analysis-snapshot:${'2'.repeat(64)}`,
  run: `analysis-run:${'3'.repeat(64)}`,
  batch: `ordinary-selected-review-batch:${'4'.repeat(64)}`,
  unit: `source-unit:${'5'.repeat(64)}`,
  evidence: `evidence-span:${'6'.repeat(64)}`,
  fact: `lawyer-authored-fact:${'7'.repeat(64)}`,
  authored: `lawyer-authored-revision:${'8'.repeat(64)}`
};

const sourceText = 'the Company met Pfizer and renewed discussions.';
const sourceUnit = { document_id: 'synthetic-document', source_unit_id: ids.unit,
  start_byte: 400, end_byte: 400 + Buffer.byteLength(sourceText, 'utf8'),
  text_sha256: '9'.repeat(64), paragraph_ref: 'Synthetic paragraph 1' };
const scopeView = { scope_kind: 'ANALYSIS_RUN', analysis_snapshot_id: ids.snapshot,
  status: 'READY', read_scope: { analysis_run_id: ids.run }, proposals: [],
  execution_coverage: { processed_source_unit_ids: [ids.unit], failed_source_unit_ids: [], source_gaps: [] },
  trust: { source_scope: null, excluded_items: [] } };
const publicationSummary = { status: 'READY', blockers: [], included_accepted_facts: [],
  selected_exclusions: [], unselected_candidate_count: 0, coverage_state: 'PARTIAL',
  legal_coverage_confirmation: 'NONE', absence_confirmation: 'NONE',
  source_scope: { basis: 'SELECTED_STRUCTURAL_RANGES', state: 'PARTIAL',
    whole_filing_complete: false, selected_ranges: [], excluded_ranges: [] },
  source_gaps: [], failed_source_unit_ids: [], relationship_outcomes: [], prior_version: null };

test('an accepted lawyer fact reloads its workspace and the publication summary in the mounted draft view', async () => {
  const hooks = hookHarness();
  const View = loadView(hooks.react);
  let workspaceLoads = 0;
  let acceptanceCalls = 0;
  let publicationRefreshes = 0;
  let acceptedFact = null;
  const selected = { state: 'SAVED', mode: 'CALIBRATION', selectedCandidateIds: [], busy: false,
    message: null, createPending: false, createConflict: false,
    activeSelectedReviewBatchId: ids.batch, displayedSelectedReviewBatchId: ids.batch,
    reviewGroups: [], reviewGroupNavigationBlocked: false, canRetainTerminalDrafts: false,
    batch: { mode: 'CALIBRATION', overlay_head_id: null, items: [] }, draftsByCandidateId: {},
    publication: { state: 'READY', summary: publicationSummary,
      acknowledgement: null, canPublish: true } };
  const props = { jobId: ids.job, scopeView, navigation: null,
    selectedReviewClientFactory: () => ({
      async appendLawyerAuthoredFact(requestJson) {
        acceptanceCalls += 1;
        const request = JSON.parse(requestJson);
        acceptedFact = { job_id: request.job_id, analysis_snapshot_id: request.analysis_snapshot_id,
          selected_review_batch_id: request.selected_review_batch_id,
          authoring_request_id: request.authoring_request_id, effect: request.effect,
          lawyer_fact_id: ids.fact, authored_revision_id: ids.authored,
          prior_lawyer_fact_id: request.previous_lawyer_fact_id, concept_id: request.concept_id,
          value: request.value, primary_evidence_span_id: ids.evidence,
          evidence_span_ids: [ids.evidence], evidence_selection: request.evidence_selection,
          reviewed_at: '2026-09-09T12:00:00.000Z', reason: request.reason,
          review_state: 'ACCEPTED' };
        return acceptedFact;
      }
    }),
    selectedReviewControllerFactory: ({ onChange }) => ({
      initialise() { onChange({ ...selected }); }, dispose() {}, extendVerifiedScope() {},
      setAuthoredWorkBlocked(blocked) {
        selected.publication = { ...selected.publication, canPublish: !blocked };
        onChange({ ...selected });
      },
      async refresh() {
        publicationRefreshes += 1;
        selected.message = 'Synthetic publication summary refreshed.';
        onChange({ ...selected });
      }
    }),
    lawyerFactWorkspaceClientFactory: () => ({
      async loadWorkspace() {
        workspaceLoads += 1;
        return { lawyer_fact_head_id: acceptedFact?.lawyer_fact_id || null,
          lawyer_authored_facts: acceptedFact ? [acceptedFact] : [], source_units: [sourceUnit] };
      },
      async loadSourceUnit() { return { ...sourceUnit, text: sourceText }; }
    })
  };
  const originalWindow = global.window;
  global.window = { localStorage: memoryStorage(), navigator: { locks: {
    request: async (_name, work) => work()
  } }, fetch: async () => { throw new Error('NETWORK_NOT_EXPECTED'); }, crypto: webcrypto };
  try {
    let html = hooks.render(View, props);
    await hooks.runEffects();
    html = hooks.render(View, props);
    await hooks.runEffects();
    html = hooks.render(View, props);
    const authored = hooks.states.find(value => value?.workspace && Array.isArray(value.drafts)
      && typeof value.onCreate === 'function');
    assert.ok(authored);
    assert.equal(workspaceLoads, 1);
    assert.match(html, /Publish reviewed version/);

    const draftId = await authored.onCreate('ADD_MISSING_FACT');
    await new Promise(resolve => setImmediate(resolve));
    html = hooks.render(View, props);
    assert.doesNotMatch(html, /Publish reviewed version/);
    assert.match(html, /Finish or close the current review work before publication/);

    const current = hooks.states.find(value => value?.drafts?.some(row => row.draft_id === draftId));
    const draft = current.drafts.find(row => row.draft_id === draftId).draft;
    await current.onUpdate(draftId, { ...draft, concept_id: 'entity.alias',
      value: { entity_name: 'Metsera', alias: 'the Company' },
      evidence_selection: { kind: 'SOURCE_RANGE', document_id: sourceUnit.document_id,
        source_unit_id: sourceUnit.source_unit_id, start_byte: 400, end_byte: 411 },
      reason: 'The source defines this disclosed alias.' });
    const completed = hooks.states.find(value => value?.drafts?.some(row => row.draft_id === draftId));
    const result = await completed.onAccept(draftId);
    assert.equal(result.review_state, 'ACCEPTED');
    assert.equal(acceptanceCalls, 1);
    assert.equal(workspaceLoads, 2);
    assert.equal(publicationRefreshes, 1);

    html = hooks.render(View, props);
    assert.match(html, /Publish reviewed version/);
    assert.match(html, /Disclosed alias/);
    assert.match(html, /<dt>entity name<\/dt><dd>Metsera<\/dd>/);
    assert.match(html, /<dt>alias<\/dt><dd>the Company<\/dd>/);
    assert.match(html, /The source defines this disclosed alias\./);
    assert.match(html, /Exact source text selected\./);
  } finally {
    hooks.cleanup();
    global.window = originalWindow;
  }
});
