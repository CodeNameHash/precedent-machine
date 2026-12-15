'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

require.extensions['.css'] = module => { module.exports = new Proxy({}, {
  get: (_target, key) => String(key)
}); };

const id = (kind, character) => `${kind}:${character.repeat(64)}`;
const occurrenceId = id('occurrence', '1');
const candidateId = id('candidate', '2');
const revisionId = id('revision', '3');
const snapshotId = id('analysis-snapshot', '4');
const primaryId = id('evidence-span', '5');
const otherId = id('evidence-span', '6');
const documentId = '7'.repeat(64);
const sourceUnitId = id('source-unit', '8');
const styles = new Proxy({}, { get: (_target, key) => String(key) });
const tick = () => new Promise(resolve => setImmediate(resolve));

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((accept, fail) => { resolve = accept; reject = fail; });
  return { promise, resolve, reject };
}

function hookReact() {
  let active = null;
  const React = {
    Fragment: Symbol('Fragment'),
    createElement(type, props, ...children) {
      return { type, props: props || {}, children: children.flat(Infinity)
        .filter(value => value !== false && value !== null && value !== undefined) };
    },
    useState(initial) { return active.useState(initial); },
    useRef(initial) { return active.useRef(initial); },
    useEffect(effect, dependencies) { return active.useEffect(effect, dependencies); }
  };
  React.mount = (Component, initialProps) => {
    const slots = [];
    let props = initialProps;
    let cursor = 0;
    let dirty = false;
    let unmounted = false;
    let writesAfterUnmount = 0;
    let stateWrites = 0;
    let pendingEffects = [];
    let tree;
    const hooks = {
      useState(initial) {
        const index = cursor++;
        if (!slots[index]) slots[index] = { value: typeof initial === 'function'
          ? initial() : initial };
        return [slots[index].value, next => {
          stateWrites += 1;
          if (unmounted) writesAfterUnmount += 1;
          slots[index].value = typeof next === 'function' ? next(slots[index].value) : next;
          dirty = true;
        }];
      },
      useRef(initial) {
        const index = cursor++;
        if (!slots[index]) slots[index] = { value: { current: initial } };
        return slots[index].value;
      },
      useEffect(effect, dependencies) {
        const index = cursor++;
        const prior = slots[index];
        const changed = !prior || dependencies.some((value, offset) =>
          !Object.is(value, prior.dependencies?.[offset]))
          || dependencies.length !== prior.dependencies?.length;
        if (changed) pendingEffects.push({ index, effect, dependencies });
      }
    };
    function render() {
      cursor = 0; active = hooks;
      try { tree = Component(props); } finally { active = null; }
      return tree;
    }
    async function settle() {
      for (let round = 0; round < 20; round += 1) {
        const effects = pendingEffects; pendingEffects = [];
        for (const current of effects) {
          slots[current.index]?.cleanup?.();
          slots[current.index] = { dependencies: current.dependencies,
            cleanup: current.effect() };
        }
        await tick();
        if (dirty) { dirty = false; render(); continue; }
        if (pendingEffects.length === 0) break;
      }
      return tree;
    }
    function update(nextProps) { props = nextProps; render(); }
    function unmount() { slots.forEach(slot => slot?.cleanup?.()); unmounted = true; }
    render();
    return { get tree() { return tree; }, get writesAfterUnmount() { return writesAfterUnmount; },
      get stateWrites() { return stateWrites; },
      render, settle, update, unmount };
  };
  return React;
}

function loadChronologicalComponent() {
  const React = hookReact();
  const componentPath = path.resolve(__dirname,
    '../components/storylines/ChronologicalDealAccount.js');
  const originalRequire = Module.prototype.require;
  const componentModule = new Module(componentPath, module);
  componentModule.filename = componentPath;
  componentModule.paths = Module._nodeModulePaths(path.dirname(componentPath));
  componentModule.require = function requireForHarness(requestPath) {
    if (requestPath === 'react') return React;
    if (requestPath === './ItemComments.js') return { ItemComments: () => null };
    if (requestPath === './SourceEvidence.js') return { SourceEvidence: () => null };
    return originalRequire.call(this, requestPath);
  };
  componentModule._compile(fs.readFileSync(componentPath, 'utf8'), componentPath);
  return { React, ...componentModule.exports };
}

function walk(node, output = []) {
  if (!node || typeof node !== 'object') return output;
  if (Array.isArray(node)) { node.forEach(value => walk(value, output)); return output; }
  output.push(node);
  for (const child of node.children || []) walk(child, output);
  return output;
}

function textContent(node) {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  return (node?.children || []).map(textContent).join(' ');
}

function sourceText(tree) {
  const node = walk(tree).find(value => typeof value.type === 'function'
    && value.type.name === 'RecordSources');
  return node ? textContent(node.type(node.props)) : '';
}

function occurrence() {
  return { occurrence_id: occurrenceId, concept_id: 'contact.event', heading: 'Contact',
    lead: 'Counsel exchanged drafts.', reading: { heading: 'Contact',
      lead: 'Counsel exchanged drafts.', bullets: [], derived_values: [] }, qualifiers: [],
    review_states: ['PROPOSED'], evidence_count: 2, record_count: 1,
    later_revision_count: 0, has_review_issue: false };
}

function detail() {
  return { schema: 'storylines-ordinary-chronological-occurrence-page/1.0.0',
    analysis_snapshot_id: snapshotId, occurrence_id: occurrenceId, cursor: null,
    next_cursor: null, total_records: 1, records: [{ record_id: candidateId,
      record_kind: 'DRAFT_PROPOSAL', concept_id: 'contact.event', occurrence_id: occurrenceId,
      selected_revision_id: revisionId, evidence_span_ids: [otherId, primaryId], value: {},
      later_revisions: [], inspection_required: false }] };
}

function attachment(evidenceSpanId, quotation, startByte) {
  return { evidence_span_id: evidenceSpanId, document_id: documentId,
    source_unit_id: sourceUnitId, start_byte: startByte,
    end_byte: startByte + Buffer.byteLength(quotation), quotation,
    context_start_byte: startByte, context_end_byte: startByte + Buffer.byteLength(quotation),
    context_text: quotation };
}

function metadata(quotation, startByte) {
  return { schema: 'storylines-ordinary-source-metadata/1.0.0',
    analysis_snapshot_id: snapshotId,
    candidate_source_audit_id: id('candidate-source-audit', '9'), candidate_id: candidateId,
    revision_id: revisionId, occurrence_id: occurrenceId, primary_evidence_span_id: primaryId,
    selected_value_scope: 'ORIGINAL_AUDITED', field_support: [{ json_pointer: '/actors',
      origin: 'CANDIDATE_QUOTATION', evidence_items: [{
        evidence_span_id: id('candidate-source-audit-evidence', 'a'), document_id: documentId,
        source_unit_id: sourceUnitId, start_byte: startByte,
        end_byte: startByte + Buffer.byteLength(quotation), quotation,
        quotation_sha256: crypto.createHash('sha256').update(quotation).digest('hex'),
        verification_state: 'EXACT_UNIQUE_MATCH' }] }] };
}

function props(overrides = {}) {
  return { occurrence: occurrence(), readScope: { analysis_run_id: id('analysis-run', 'b') },
    styles, draft: true, detailLoader: async () => ({ result: detail() }),
    evidenceLoader: async ({ evidenceSpanId }) => evidenceSpanId === primaryId
      ? attachment(primaryId, 'Counsel exchanged drafts.', 100)
      : attachment(otherId, 'The parties later signed.', 200),
    ...overrides };
}

test('source quotations render before one shared metadata read labels their saved purpose', async () => {
  const { React, ChronologicalOccurrence } = loadChronologicalComponent();
  const source = deferred();
  const calls = [];
  const mounted = React.mount(ChronologicalOccurrence, props({
    sourcePurposeLoader: async input => { calls.push(input); return source.promise; }
  }));
  await mounted.settle();
  const button = walk(mounted.tree).find(node => node.type === 'button'
    && textContent(node).startsWith('Source'));
  await button.props.onClick();
  await mounted.settle();
  assert.deepEqual(calls, [{ candidateId, revisionId, occurrenceId }]);
  assert.match(sourceText(mounted.tree), /Attached quotation 1 of 2/);
  assert.doesNotMatch(sourceText(mounted.tree), /Original quotation|Saved check used this for/);
  source.resolve(metadata('Counsel exchanged drafts.', 100));
  await mounted.settle();
  assert.match(sourceText(mounted.tree), /Original quotation/);
  assert.match(sourceText(mounted.tree), /Other attached quotation/);
  assert.match(sourceText(mounted.tree), /Saved check used this for: Parties/);
});

test('failed or late metadata cannot hide quotations or update an unmounted row', async () => {
  const { React, ChronologicalOccurrence } = loadChronologicalComponent();
  const failed = React.mount(ChronologicalOccurrence, props({
    sourcePurposeLoader: async () => { throw new Error('offline'); } }));
  await failed.settle();
  let button = walk(failed.tree).find(node => node.type === 'button'
    && textContent(node).startsWith('Source'));
  await button.props.onClick(); await failed.settle();
  assert.match(sourceText(failed.tree), /Attached quotation 1 of 2/);
  assert.doesNotMatch(sourceText(failed.tree), /Original quotation|Saved check used this for/);

  const source = deferred();
  const mounted = React.mount(ChronologicalOccurrence, props({
    sourcePurposeLoader: () => source.promise }));
  await mounted.settle();
  button = walk(mounted.tree).find(node => node.type === 'button'
    && textContent(node).startsWith('Source'));
  await button.props.onClick();
  await mounted.settle();
  assert.match(sourceText(mounted.tree), /Attached quotation 1 of 2/);
  mounted.unmount();
  source.reject(new Error('offline'));
  await tick(); await tick();
  assert.equal(mounted.writesAfterUnmount, 0);
});

test('an obsolete Source operation stops before late detail can start child reads or writes', async () => {
  const { React, ChronologicalOccurrence } = loadChronologicalComponent();
  const lateDetail = deferred();
  let evidenceReads = 0;
  let metadataReads = 0;
  const mounted = React.mount(ChronologicalOccurrence, props({
    detailLoader: () => lateDetail.promise,
    evidenceLoader: async () => { evidenceReads += 1; return null; },
    sourcePurposeLoader: async () => { metadataReads += 1; return null; }
  }));
  await mounted.settle();
  const button = walk(mounted.tree).find(node => node.type === 'button'
    && textContent(node).startsWith('Source'));
  const operation = button.props.onClick();
  mounted.unmount();
  lateDetail.resolve({ result: detail() });
  await operation; await tick();
  assert.equal(metadataReads, 0);
  assert.equal(evidenceReads, 0);
  assert.equal(mounted.writesAfterUnmount, 0);
});

test('a scope render invalidates late detail before effect cleanup runs', async () => {
  const { React, ChronologicalOccurrence } = loadChronologicalComponent();
  const lateDetail = deferred();
  let oldEvidenceReads = 0;
  let oldMetadataReads = 0;
  const initial = props({ sourcePurposeScopeKey: 'job-one',
    detailLoader: () => lateDetail.promise,
    evidenceLoader: async () => { oldEvidenceReads += 1; return null; },
    sourcePurposeLoader: async () => { oldMetadataReads += 1; return null; } });
  const mounted = React.mount(ChronologicalOccurrence, initial);
  await mounted.settle();
  const button = walk(mounted.tree).find(node => node.type === 'button'
    && textContent(node).startsWith('Source'));
  const operation = button.props.onClick();
  mounted.update(props({ sourcePurposeScopeKey: 'job-two',
    sourcePurposeLoader: async () => metadata('Counsel exchanged drafts.', 100) }));
  lateDetail.resolve({ result: detail() });
  await operation; await tick();
  assert.equal(oldMetadataReads, 0);
  assert.equal(oldEvidenceReads, 0);
});

test('a scope render blocks pending metadata state writes before effect cleanup runs', async () => {
  const { React, ChronologicalOccurrence } = loadChronologicalComponent();
  const pendingMetadata = deferred();
  const initial = props({ sourcePurposeScopeKey: 'job-one',
    sourcePurposeLoader: () => pendingMetadata.promise });
  const mounted = React.mount(ChronologicalOccurrence, initial);
  await mounted.settle();
  const button = walk(mounted.tree).find(node => node.type === 'button'
    && textContent(node).startsWith('Source'));
  await button.props.onClick(); await mounted.settle();
  mounted.update(props({ sourcePurposeScopeKey: 'job-two',
    sourcePurposeLoader: async () => metadata('Counsel exchanged drafts.', 100) }));
  const writesBeforeLateResult = mounted.stateWrites;
  pendingMetadata.resolve(metadata('Counsel exchanged drafts.', 100));
  await tick(); await tick();
  assert.equal(mounted.stateWrites, writesBeforeLateResult);
});

test('a changed loader scope discards stale metadata and starts with a fresh cache', async () => {
  const { React, ChronologicalOccurrence } = loadChronologicalComponent();
  const stale = deferred();
  const freshCalls = [];
  const initial = props({ sourcePurposeScopeKey: 'job-one',
    sourcePurposeLoader: () => stale.promise });
  const mounted = React.mount(ChronologicalOccurrence, initial);
  await mounted.settle();
  let button = walk(mounted.tree).find(node => node.type === 'button'
    && textContent(node).startsWith('Source'));
  await button.props.onClick(); await mounted.settle();
  const updated = props({ sourcePurposeScopeKey: 'job-two',
    sourcePurposeLoader: async input => { freshCalls.push(input);
      return metadata('Counsel exchanged drafts.', 100); } });
  mounted.update(updated); await mounted.settle();
  stale.resolve(metadata('Counsel exchanged drafts.', 100));
  await tick(); await mounted.settle();
  assert.doesNotMatch(sourceText(mounted.tree), /Original quotation/);
  button = walk(mounted.tree).find(node => node.type === 'button'
    && textContent(node).startsWith('Source'));
  await button.props.onClick(); await mounted.settle();
  assert.deepEqual(freshCalls, [{ candidateId, revisionId, occurrenceId }]);
  assert.match(sourceText(mounted.tree), /Original quotation/);
});

function loadScopedComponent(sourceCalls) {
  const React = require('react');
  const states = [];
  let stateIndex = 0;
  const fakeReact = { ...React,
    useState(initial) {
      const index = stateIndex++;
      states[index] = typeof initial === 'function' ? initial() : initial;
      return [states[index], value => { states[index] = typeof value === 'function'
        ? value(states[index]) : value; }];
    },
    useRef: initial => ({ current: initial }),
    useCallback: value => value,
    useMemo: factory => factory(),
    useEffect() {} };
  const componentPath = path.resolve(__dirname,
    '../components/storylines/ScopedSaleProcessView.js');
  const originalRequire = Module.prototype.require;
  const componentModule = new Module(componentPath, module);
  componentModule.filename = componentPath;
  componentModule.paths = Module._nodeModulePaths(path.dirname(componentPath));
  componentModule.require = function requireForHarness(requestPath) {
    if (requestPath === 'react') return fakeReact;
    if (requestPath === '../../storylines/lib/client/ordinary-inspection-issue-detail-client') {
      const client = originalRequire.call(this, requestPath);
      return { ...client, async loadOrdinarySourceMetadata(input) {
        sourceCalls.push(input); return metadata('Counsel exchanged drafts.', 100);
      } };
    }
    return originalRequire.call(this, requestPath);
  };
  componentModule._compile(fs.readFileSync(componentPath, 'utf8'), componentPath);
  return componentModule.exports.ScopedSaleProcessView;
}

function account(scopeKind = 'ANALYSIS_RUN') {
  return { scope_kind: scopeKind,
    ordinary_chronological_account_id: id('ordinary-chronological-account', 'c'),
    analysis_snapshot_id: snapshotId, transaction_id: 'transaction:test',
    read_scope: scopeKind === 'ANALYSIS_RUN' ? { analysis_run_id: id('analysis-run', 'b') }
      : { storyline_release_id: id('storyline-release', 'd') },
    coverage: { qualification: scopeKind === 'ANALYSIS_RUN'
      ? 'UNQUALIFIED_DRAFT' : 'QUALIFIED', status: 'COMPLETE' },
    occurrences: [], total_occurrences: 0, total_records: 0, next_cursor: null };
}

test('the deal scope binds metadata reads only for the exact draft analysis run', async () => {
  const calls = [];
  const ScopedSaleProcessView = loadScopedComponent(calls);
  const draft = ScopedSaleProcessView({ jobId: id('ordinary-analysis-job', 'e'),
    initialAccountPage: account() });
  const draftAccount = draft.props.children;
  assert.equal(typeof draftAccount.props.sourcePurposeLoader, 'function');
  await draftAccount.props.sourcePurposeLoader({ candidateId, revisionId, occurrenceId });
  assert.deepEqual(calls, [{ jobId: id('ordinary-analysis-job', 'e'),
    analysisRunId: id('analysis-run', 'b'), analysisSnapshotId: snapshotId,
    candidateId, revisionId, occurrenceId }]);

  const release = ScopedSaleProcessView({ jobId: id('ordinary-analysis-job', 'f'),
    initialAccountPage: account('STORYLINE_RELEASE') });
  assert.equal(release.props.children.props.sourcePurposeLoader, null);
  assert.equal(calls.length, 1);
});
