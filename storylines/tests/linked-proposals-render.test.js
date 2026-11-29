'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const cheerio = require('cheerio');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

require.extensions['.css'] = module => { module.exports = new Proxy({}, {
  get: (_target, key) => String(key)
}); };
const { ReadScopeView, LinkedProposalsPage, appendLinkedProposalsPage }
  = require('../components/storylines/ReadScopeView');

const id = (prefix, character) => `${prefix}:${character.repeat(64)}`;
const runId = id('analysis-run', '1');
const snapshotId = id('analysis-snapshot', '2');
const anchorId = id('candidate', '3');
const bidId = id('candidate', '4');
const negotiationId = id('candidate', '5');
const baseId = id('revision', '6');
const laterId = id('revision', '7');
const bidRevisionId = id('revision', '8');
const negotiationRevisionId = id('revision', '9');
const evidenceId = id('evidence-span', 'a');
const expiryEvidenceId = id('evidence-span', 'b');

const reference = evidence_span_id => ({ kind: 'CANDIDATE', candidate_id: bidId,
  concept_id: 'bid.proposal', evidence_span_id });

function proposal(candidate_id, concept_id, value, revision_id, evidence_span_id) {
  return { candidate_id, concept_id, value, disposition: 'review_queue',
    review_state: 'PROPOSED', evidence_span_ids: [evidence_span_id], revisions: [{
      revision_id, candidate_id, proposed_value: structuredClone(value), evidence_span_id,
      disposition: 'review_queue', review_state: 'PROPOSED' }] };
}

test('a later unselected revision exposes the linked-proposal control without replacing the original', () => {
  const original = { approach_description: 'Original October 25 approach', conditions: [],
    related_event_references: [] };
  const anchor = proposal(anchorId, 'process.deal_jump', original, baseId, evidenceId);
  anchor.revisions.push({ revision_id: laterId, candidate_id: anchorId,
    prior_revision_id: baseId, proposed_value: { approach_description: 'November 4 revised bid',
      conditions: [], related_event_references: [reference(evidenceId)] },
    evidence_span_id: evidenceId, disposition: 'review_queue',
    disposition_reason: 'LATER_CONTEXT_CLARIFICATION_PROPOSED', review_state: 'PROPOSED' });
  const view = { schema: 'storylines-read-scope/1.0.0',
    read_scope: { analysis_run_id: runId }, scope_kind: 'ANALYSIS_RUN',
    transaction_id: 'transaction:test', analysis_snapshot_id: snapshotId, status: 'ready',
    release: null, facts: [], proposals: [anchor], execution_coverage: null,
    trust: { legal_meaning_state: 'PROPOSED' }, evidence_span_ids: [evidenceId] };
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView: view, linkedProposalsLoader: async () => { throw new Error('NOT_CALLED'); }
  })));
  assert.match($.root().text(), /Original October 25 approach/);
  assert.match($.root().text(), /November 4 revised bid/);
  assert.equal($('button').filter((_index, element) =>
    $(element).text() === 'Show linked proposals').length, 1);
  assert.match($.root().text(), /unreviewed and has not been selected/i);
});

test('linked page keeps proposal terms, revisions, diagnostics and exact source controls separate', () => {
  const bid = proposal(bidId, 'bid.proposal', { bidder: 'Novo', target: 'Metsera',
    consideration: '$86.25 plus a CVR', conditions: [] }, bidRevisionId, evidenceId);
  const negotiation = proposal(negotiationId, 'negotiation.event', {
    disclosed_position: 'The proposal expired at 10:00 a.m.',
    conditions: ['Acceptance by November 6, 2025 at 10:00 a.m. Eastern Time.'],
    related_event_references: [reference(expiryEvidenceId)]
  }, negotiationRevisionId, expiryEvidenceId);
  const page = { schema: 'storylines-linked-proposals-page/1.0.0',
    ordinary_analysis_job_id: id('ordinary-analysis-job', 'c'),
    read_scope: { analysis_run_id: runId }, analysis_snapshot_id: snapshotId,
    anchor_candidate_id: anchorId, stated_revision_id: laterId,
    referenced_candidate_id: bidId, total_rows: 2, start_ordinal: 0,
    cursor: null, next_cursor: null, rows: [
      { relation: 'STATED_REFERENCED_PROPOSAL', references: [{
        owner_candidate_id: anchorId, owner_revision_id: laterId,
        ...reference(evidenceId) }], proposal: bid, relation_revisions: [],
      diagnostic: { candidate_id: bidId, reason_codes: ['ORIGINAL_AUDIT_FINDING'] } },
      { relation: 'SEPARATE_PROPOSAL_REFERENCING_SAME_BID', references: [{
        owner_candidate_id: negotiationId, owner_revision_id: negotiationRevisionId,
        ...reference(expiryEvidenceId) }], proposal: negotiation,
      relation_revisions: [negotiation.revisions[0]], diagnostic: null }
    ] };
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(LinkedProposalsPage, {
    page, evidence: {}, updateEvidence: () => {}, evidenceLoader: async () => {}
  })));
  assert.match($.root().text(), /Referenced proposal/);
  assert.match($.root().text(), /Separate proposal referencing the same bid/);
  assert.match($.root().text(), /\$86\.25 plus a CVR/);
  assert.match($.root().text(), /Acceptance by November 6, 2025 at 10:00 a\.m\. Eastern Time/);
  assert.match($.root().text(), new RegExp(`Matched referencing revision ${negotiationRevisionId}`));
  assert.match($.root().text(), /exact matching version is shown below.*saved values remain separate/i);
  assert.match($.root().text(), /unreviewed and not selected/);
  assert.match($.root().text(), /Machine-proposed and not accepted or selected/);
  assert.match($.root().text(), /The source check recorded an issue with the original proposal/);
  assert.doesNotMatch($.root().text(), /same merger|merged terms/i);
  assert.equal($('button').filter((_index, element) =>
    $(element).text() === 'Read checked evidence').length >= 2, true);
});

test('a later linked page cannot duplicate a proposal from the verified first page', () => {
  const cursor = `linked-proposals-page-cursor:${'c'.repeat(64)}`;
  const common = { schema: 'storylines-linked-proposals-page/1.0.0',
    ordinary_analysis_job_id: id('ordinary-analysis-job', 'c'),
    read_scope: { analysis_run_id: runId }, analysis_snapshot_id: snapshotId,
    anchor_candidate_id: anchorId, stated_revision_id: laterId,
    referenced_candidate_id: bidId, total_rows: 2 };
  const row = { proposal: { candidate_id: negotiationId } };
  const current = { ...common, start_ordinal: 0, cursor: null, next_cursor: cursor, rows: [row] };
  const duplicate = { ...common, start_ordinal: 1, cursor, next_cursor: null,
    rows: [structuredClone(row)] };
  assert.equal(appendLinkedProposalsPage(current, duplicate, bidId), null);
  assert.deepEqual(current.rows, [row]);
  const distinct = structuredClone(duplicate);
  distinct.rows[0].proposal.candidate_id = id('candidate', 'd');
  const appended = appendLinkedProposalsPage(current, distinct, bidId);
  assert.deepEqual(appended.rows.map(item => item.proposal.candidate_id),
    [negotiationId, id('candidate', 'd')]);
});

test('each explicit bid reference in one revision remains independently reachable', () => {
  const original = { approach_description: 'Original approach', conditions: [],
    related_event_references: [] };
  const anchor = proposal(anchorId, 'process.deal_jump', original, baseId, evidenceId);
  anchor.revisions.push({ revision_id: laterId, candidate_id: anchorId,
    prior_revision_id: baseId, proposed_value: { approach_description: 'Two explicit bids',
      conditions: [], related_event_references: [reference(evidenceId), {
        ...reference(evidenceId), candidate_id: id('candidate', 'd') }] },
    evidence_span_id: evidenceId, disposition: 'review_queue',
    disposition_reason: 'LATER_CONTEXT_CLARIFICATION_PROPOSED', review_state: 'PROPOSED' });
  const view = { schema: 'storylines-read-scope/1.0.0',
    read_scope: { analysis_run_id: runId }, scope_kind: 'ANALYSIS_RUN',
    transaction_id: 'transaction:test', analysis_snapshot_id: snapshotId, status: 'ready',
    release: null, facts: [], proposals: [anchor], execution_coverage: null,
    trust: { legal_meaning_state: 'PROPOSED' }, evidence_span_ids: [evidenceId] };
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView: view, linkedProposalsLoader: async () => { throw new Error('NOT_CALLED'); }
  })));
  assert.deepEqual($('button[aria-label^="Show linked proposals for referenced bid"]')
    .map((_index, element) => $(element).text()).get(),
  ['Show linked proposals for referenced bid 1', 'Show linked proposals for referenced bid 2']);
});
