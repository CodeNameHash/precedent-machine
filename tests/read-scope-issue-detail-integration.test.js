'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const cheerio = require('cheerio');
const { renderToStaticMarkup } = require('react-dom/server');

const id = (kind, character) => `${kind}:${character.repeat(64)}`;
const runId = id('analysis-run', '1');
const snapshotId = id('analysis-snapshot', '2');
const auditId = id('candidate-source-audit', '3');
const candidateId = id('candidate', '4');
const revisionId = id('revision', '5');
const occurrenceId = id('occurrence', '6');
const evidenceId = id('candidate-source-audit-evidence', '7');
const sourceUnitId = id('source-unit', '8');
const styles = new Proxy({}, { get: (_target, key) => String(key) });

function loadReadScopeView() {
  const prior = require.extensions['.css'];
  require.extensions['.css'] = module => { module.exports = styles; };
  try {
    const filename = require.resolve('../components/storylines/ReadScopeView');
    delete require.cache[filename];
    return require(filename).ReadScopeView;
  } finally {
    if (prior) require.extensions['.css'] = prior;
    else delete require.extensions['.css'];
  }
}

function scopeView() {
  const value = { meeting_date: '2025-08-11', meeting_body: 'Metsera Board',
    decision: 'Continue discussions' };
  return { schema: 'storylines-read-scope/1.0.0', read_scope: { analysis_run_id: runId },
    scope_kind: 'ANALYSIS_RUN', transaction_id: 'transaction:metsera',
    analysis_snapshot_id: snapshotId, status: 'ready', release: null, facts: [],
    proposals: [{ candidate_id: candidateId, concept_id: 'governance.decision', value,
      disposition: 'review_queue', review_state: 'PROPOSED', evidence_span_ids: [],
      revisions: [{ revision_id: revisionId, candidate_id: candidateId,
        occurrence_id: occurrenceId, proposed_value: value, disposition: 'review_queue',
        disposition_reason: 'KNOWN_CONCEPT_INADEQUATE_PROOF', review_state: 'PROPOSED' }] }],
    diagnostics: { schema: 'storylines-ordinary-draft-diagnostics/1.0.0',
      analysis_snapshot_id: snapshotId, candidate_source_audit_id: auditId, items: [{
        candidate_id: candidateId, selected_revision_id: revisionId,
        selected_value_id: id('ordinary-draft-value', '9'), qualification: 'UNQUALIFIED',
        stage: 'DRAFT', exception_state: 'FLAGGED', reason_codes: [
          'ORIGINAL_EXTRACTION_FINDING', 'UNVERIFIED_CANDIDATE'] }] },
    execution_coverage: { status: 'COMPLETE', processed_source_unit_ids: [],
      failed_source_unit_ids: [], source_gaps: [] }, trust: { legal_meaning_state: 'PROPOSED' },
    evidence_span_ids: [] };
}

test('actual Inspection renders the saved reason and exact comment identity without an eager audit read', () => {
  const ReadScopeView = loadReadScopeView();
  let auditReads = 0;
  let commentReads = 0;
  const html = renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView: scopeView(), navigation: null, issueDetailLoader: async () => { auditReads++; },
    loadComments: async () => { commentReads++; return { comments: [], next_cursor: null }; },
    saveComment: async () => {}, commentStyles: styles,
    evidenceLoader: async () => { throw new Error('no evidence read expected'); }
  }));
  const $ = cheerio.load(html);
  assert.equal(auditReads, 0);
  assert.equal(commentReads, 0);
  assert.match($.root().text(), /original extraction flagged this event record/i);
  assert.match($.root().text(), /recognised this event type but marked its proof as inadequate/i);
  assert.equal($('[aria-label="Review issue details"]').length, 1);
  assert.equal($('button').filter((_index, node) => $(node).text()
    === 'Open full saved issue detail').length, 1);
  assert.equal($(`#item-comments-${occurrenceId.split(':')[1]}`).length, 1);
  assert.equal($(`#item-comments-${occurrenceId.split(':')[1]}-text`).length, 1);
});

function disclosureHarness() {
  let active;
  const reactPath = require.resolve('react');
  const cached = require.cache[reactPath];
  const original = cached.exports;
  const fake = { Fragment: Symbol('Fragment'),
    createElement(type, props, ...children) { if (typeof type === 'function') return type(props || {});
      return { type, props: props || {},
      children: children.flat(Infinity).filter(value => value !== null && value !== false
        && value !== undefined) }; },
    useState(initial) { return active.useState(initial); } };
  cached.exports = fake;
  const detailPath = require.resolve('../components/storylines/InspectionIssueDetail');
  const disclosurePath = require.resolve('../components/storylines/InspectionIssueDetailDisclosure');
  delete require.cache[detailPath]; delete require.cache[disclosurePath];
  const Component = require(disclosurePath).InspectionIssueDetailDisclosure;
  cached.exports = original;
  delete require.cache[detailPath]; delete require.cache[disclosurePath];
  const states = [];
  const harness = { useState(initial) { const index = harness.cursor++;
    if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial;
    return [states[index], value => { states[index] = typeof value === 'function'
      ? value(states[index]) : value; }]; },
  render(props) { harness.cursor = 0; active = harness;
    try { return Component(props); } finally { active = null; } }, cursor: 0 };
  return harness;
}
function nodes(root, predicate, found = []) {
  if (!root || typeof root !== 'object') return found;
  if (predicate(root)) found.push(root);
  for (const child of root.children || []) nodes(child, predicate, found);
  return found;
}
function text(root) {
  if (typeof root === 'string' || typeof root === 'number') return String(root);
  return (root?.children || []).map(text).join('');
}
const tick = () => new Promise(resolve => setImmediate(resolve));

test('the on-demand Inspection disclosure shows the exact saved reason with its cited quotation', async () => {
  const sourceReason = 'The saved source says the Board continued discussions. The record omits the stated condition.';
  const quotation = 'The Board directed management to continue discussions subject to the stated condition.';
  const revision = { revision_id: revisionId, candidate_id: candidateId,
    occurrence_id: occurrenceId, disposition: 'review_queue',
    disposition_reason: 'KNOWN_CONCEPT_INADEQUATE_PROOF' };
  let reads = 0;
  const loadDetail = async input => { reads++;
    assert.deepEqual(input, { candidateId, revisionId, occurrenceId });
    return { candidate_id: candidateId, concept_id: 'governance.decision', revision_id: revisionId,
      occurrence_id: occurrenceId, extraction: { disposition: 'review_queue',
        disposition_reason: 'KNOWN_CONCEPT_INADEQUATE_PROOF' }, source_audit: {
        selected_value_scope: 'ORIGINAL_AUDITED', field_support_state: 'SUPPORTED',
        field_support: [{ json_pointer: '/decision', origin: 'CANDIDATE_QUOTATION',
          evidence_items: [{ evidence_span_id: evidenceId, source_unit_id: sourceUnitId,
            quotation, verification_state: 'EXACT_UNIQUE_MATCH' }] }], validation_errors: [],
        concept_fit: { state: 'SUPPORTED', reason: sourceReason, evidence_items: [{
          evidence_span_id: evidenceId, source_unit_id: sourceUnitId, quotation,
          verification_state: 'EXACT_UNIQUE_MATCH' }] }, concept_fit_validation_errors: [],
        source_findings: [], issue_codes: [], normalisation_summaries: [],
        dependency_issues: [], derived_warnings: [] } };
  };
  const view = disclosureHarness();
  const props = { candidateId, conceptId: 'governance.decision', revision,
    occurrenceId, loadDetail, styles };
  let tree = view.render(props);
  assert.equal(reads, 0);
  nodes(tree, node => node.type === 'button'
    && text(node) === 'Open full saved issue detail')[0].props.onClick();
  await tick();
  tree = view.render(props);
  assert.equal(reads, 1);
  assert.match(text(tree), new RegExp(sourceReason.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(text(tree), new RegExp(quotation.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});
