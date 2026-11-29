'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

require.extensions['.css'] = module => { module.exports = new Proxy({}, {
  get: (_target, key) => String(key)
}); };

const { ScopedDealOverview, coverageMessage }
  = require('../components/storylines/ScopedDealOverview');
const { SaleProcessShell } = require('../components/storylines/ScopedSaleProcessView');
const { projectScopedDealOverview }
  = require('../lib/storylines/scoped-deal-overview');
const { projectOrdinaryAnalysisReadyResult }
  = require('../lib/server/ordinary-analysis-result-route');

const ids = {
  release: `storyline-release:${'1'.repeat(64)}`,
  snapshot: `analysis-snapshot:${'2'.repeat(64)}`,
  revision: `revision:${'3'.repeat(64)}`,
  lawyerFact: `lawyer-authored-fact:${'4'.repeat(64)}`,
  occurrence1: `occurrence:${'5'.repeat(64)}`,
  occurrence2: `occurrence:${'6'.repeat(64)}`,
  evidence1: `evidence-span:${'7'.repeat(64)}`,
  evidence2: `evidence-span:${'8'.repeat(64)}`,
  job: `ordinary-analysis-job:${'9'.repeat(64)}`,
  candidate: `candidate:${'a'.repeat(64)}`,
  authored: `lawyer-authored-revision:${'b'.repeat(64)}`,
  run: `analysis-run:${'c'.repeat(64)}`,
  reviewed: `reviewed-snapshot:${'d'.repeat(64)}`
};

function releaseView({ empty = false, includeLawyer = !empty, executionNull = false } = {}) {
  const facts = empty ? [] : [{ candidate_id: ids.candidate, revision_id: ids.revision,
    concept_id: 'bid.proposal', evidence_span_id: ids.evidence1,
    occurrence_id: ids.occurrence1, value: { bidder: 'Recorded bidder', target: 'Recorded target',
      proposal_date: '2025-09-21', consideration: '$47.50 cash' },
    evidence_span_ids: [ids.evidence1] }];
  const lawyerFacts = empty ? [] : [{ lawyer_fact_id: ids.lawyerFact,
    effect: 'ADD_MISSING_FACT', prior_lawyer_fact_id: null, reclassified_source: null,
    concept_id: 'process.deal_jump',
    occurrence_id: ids.occurrence2, value: { jump_date: '2025-09-22', actor: 'Recorded target',
      from_subject: 'prior discussions', to_subject: 'renewed discussions' },
    authored_revision_id: ids.authored, prior_authored_revision_id: null,
    primary_evidence_span_id: ids.evidence2, evidence_span_ids: [ids.evidence2],
    reviewed_at: '2026-09-09T12:00:00.000Z', reason: 'The cited source states this fact.',
    review_state: 'ACCEPTED' }];
  return { schema: includeLawyer ? 'storylines-read-scope/2.0.0' : 'storylines-read-scope/1.0.0',
    read_scope: { storyline_release_id: ids.release }, scope_kind: 'STORYLINE_RELEASE',
    transaction_id: 'transaction:recorded', analysis_snapshot_id: ids.snapshot, status: 'ready',
    release: { storyline_release_id: ids.release, release_state: 'REVIEWED',
      transaction_id: 'transaction:recorded', analysis_snapshot_id: ids.snapshot,
      parent_release_id: null, published_at: '2026-09-09T12:01:00.000Z',
      published_by: 'reviewer:one', reviewed_snapshot_id: ids.reviewed },
    facts, ...(includeLawyer ? { lawyer_authored_facts: lawyerFacts } : {}), proposals: [],
    execution_coverage: executionNull ? null : { status: 'PARTIAL', processed_source_unit_ids: [],
      failed_source_unit_ids: [], source_gaps: [] },
    trust: { confirmed_coverage: [], excluded_items: [],
      ...(includeLawyer ? { human_review_scope: {
        schema: 'storylines-selected-human-review-scope/2.0.0',
        included_lawyer_fact_ids: lawyerFacts.map(fact => fact.lawyer_fact_id),
        coverage_state: 'PARTIAL' } } : {}) },
    evidence_span_ids: [...facts.flatMap(row => row.evidence_span_ids),
      ...(includeLawyer ? lawyerFacts.flatMap(row => row.evidence_span_ids) : [])] };
}

function validatedReleaseView(options) {
  const input = releaseView(options);
  return projectOrdinaryAnalysisReadyResult({ state: 'READY',
    ordinary_analysis_job_id: ids.job, analysis_run_id: ids.run,
    analysis_snapshot_id: ids.snapshot, result: input },
  { job_id: ids.job, storyline_release_id: ids.release }).result;
}

function collectElements(node, found = []) {
  if (node == null || typeof node === 'boolean') return found;
  if (Array.isArray(node)) {
    node.forEach(child => collectElements(child, found));
    return found;
  }
  if (typeof node === 'object' && node.$$typeof) {
    found.push(node);
    collectElements(node.props?.children, found);
  }
  return found;
}

test('Overview projects only accepted facts and preserves the exact release and evidence scope', () => {
  const source = validatedReleaseView();
  const overview = projectScopedDealOverview(source);
  assert.deepEqual(overview, {
    schema: 'storylines-scoped-deal-overview/1.0.0',
    transaction_id: 'transaction:recorded', analysis_snapshot_id: ids.snapshot,
    storyline_release_id: ids.release, read_scope: { storyline_release_id: ids.release },
    coverage: { execution_state: 'PARTIAL', human_review_state: 'PARTIAL',
      confirmed_concepts: [], source_gaps_present: false, failed_source_units_present: false },
    facts: [{ fact_kind: 'REVIEWED_REVISION', fact_id: ids.revision,
      concept_id: 'bid.proposal', occurrence_id: ids.occurrence1,
      value: source.facts[0].value, evidence_span_ids: [ids.evidence1] },
    { fact_kind: 'LAWYER_AUTHORED', fact_id: ids.lawyerFact,
      concept_id: 'process.deal_jump', occurrence_id: ids.occurrence2,
      value: source.lawyer_authored_facts[0].value, evidence_span_ids: [ids.evidence2] }]
  });
  overview.facts[0].value.bidder = 'changed';
  overview.read_scope.storyline_release_id = 'changed';
  assert.equal(source.facts[0].value.bidder, 'Recorded bidder');
  assert.equal(source.read_scope.storyline_release_id, ids.release);
});

test('Overview refuses drafts, proposals and mismatched release identities', () => {
  const draft = releaseView();
  draft.scope_kind = 'ANALYSIS_RUN';
  draft.read_scope = { analysis_run_id: `analysis-run:${'a'.repeat(64)}` };
  draft.release = null;
  draft.facts = [];
  draft.lawyer_authored_facts = [];
  draft.proposals = [{ concept_id: 'bid.proposal', value: { bidder: 'Draft bidder' } }];
  assert.throws(() => projectScopedDealOverview(draft), /SCOPED_DEAL_OVERVIEW_RELEASE_INVALID/);
  assert.throws(() => projectScopedDealOverview(releaseView()),
    /SCOPED_DEAL_OVERVIEW_RELEASE_INVALID/);
  const withProposal = validatedReleaseView();
  withProposal.proposals = [{ concept_id: 'bid.proposal', value: { bidder: 'Draft bidder' } }];
  assert.throws(() => projectScopedDealOverview(withProposal),
    /SCOPED_DEAL_OVERVIEW_RELEASE_INVALID/);
  const wrongRelease = validatedReleaseView();
  wrongRelease.release.storyline_release_id = `storyline-release:${'b'.repeat(64)}`;
  assert.throws(() => projectScopedDealOverview(wrongRelease),
    /SCOPED_DEAL_OVERVIEW_RELEASE_INVALID/);
  const outsideEvidence = validatedReleaseView();
  outsideEvidence.evidence_span_ids = [ids.evidence1];
  assert.throws(() => projectScopedDealOverview(outsideEvidence),
    /SCOPED_DEAL_OVERVIEW_RELEASE_INVALID/);
  const duplicate = validatedReleaseView();
  duplicate.facts.push(structuredClone(duplicate.facts[0]));
  assert.throws(() => projectScopedDealOverview(duplicate),
    /SCOPED_DEAL_OVERVIEW_RELEASE_INVALID/);
  const malformedLawyerFacts = validatedReleaseView();
  malformedLawyerFacts.lawyer_authored_facts = null;
  assert.throws(() => projectScopedDealOverview(malformedLawyerFacts),
    /SCOPED_DEAL_OVERVIEW_RELEASE_INVALID/);
});

test('Overview accepts a version two release only after the public release validator', () => {
  const input = releaseView();
  const projected = projectOrdinaryAnalysisReadyResult({ state: 'READY',
    ordinary_analysis_job_id: ids.job, analysis_run_id: ids.run,
    analysis_snapshot_id: ids.snapshot, result: input },
  { job_id: ids.job, storyline_release_id: ids.release });
  assert.equal(Object.hasOwn(projected.result.release, 'published_by'), false);
  const overview = projectScopedDealOverview(projected.result);
  assert.equal(overview.facts.length, 2);
  assert.deepEqual(overview.facts.map(fact => fact.fact_kind),
    ['REVIEWED_REVISION', 'LAWYER_AUTHORED']);
});

test('Overview also accepts a version one release only after the public release validator', () => {
  const input = releaseView({ includeLawyer: false });
  const projected = projectOrdinaryAnalysisReadyResult({ state: 'READY',
    ordinary_analysis_job_id: ids.job, analysis_run_id: ids.run,
    analysis_snapshot_id: ids.snapshot, result: input },
  { job_id: ids.job, storyline_release_id: ids.release });
  const overview = projectScopedDealOverview(projected.result);
  assert.equal(overview.facts.length, 1);
  assert.equal(overview.facts[0].fact_kind, 'REVIEWED_REVISION');
});

test('a validated version one release with no execution coverage remains conservative', () => {
  const overview = projectScopedDealOverview(validatedReleaseView({ includeLawyer: false,
    executionNull: true }));
  assert.deepEqual(overview.coverage, { execution_state: null, human_review_state: null,
    confirmed_concepts: [], source_gaps_present: false, failed_source_units_present: false });
  assert.match(coverageMessage(overview.coverage), /does not record complete coverage/);
});

test('Overview renders accepted process facts, partial coverage and checked evidence controls', () => {
  const html = renderToStaticMarkup(React.createElement(ScopedDealOverview,
    { scopeView: validatedReleaseView(), evidenceLoader: async () => null }));
  assert.match(html, /data-testid="scoped-deal-overview"/);
  assert.match(html, />Overview</);
  assert.match(html, /Immutable reviewed release/);
  assert.match(html, /records partial coverage/);
  assert.match(html, /Recorded bidder acquisition proposal/);
  assert.match(html, /Recorded target/);
  assert.match(html, /Transaction path change/);
  assert.doesNotMatch(html, /evidence-span:/);
  assert.equal((html.match(/Read checked evidence/g) || []).length, 2);
  assert.doesNotMatch(html, /Draft bidder|proposal was saved|Accept as shown|Edit and accept/);
});

test('product Overview renders only records in the verified Background allow-list', () => {
  const source = validatedReleaseView();
  const html = renderToStaticMarkup(React.createElement(ScopedDealOverview, {
    scopeView: source, includedRecordIds: [ids.revision], jobId: ids.job,
    evidenceLoader: async () => null
  }));
  assert.match(html, /Recorded bidder acquisition proposal/);
  assert.doesNotMatch(html, /Transaction path change|Recorded target.*renewed discussions/);
  assert.equal((html.match(/Read checked evidence/g) || []).length, 1);
  assert.match(html, /saved summary covers a wider source scope/);
  assert.doesNotMatch(html, /Loading saved summary/);
});

test('a wholly Background reviewed version retains its original narrative scope', () => {
  const source = validatedReleaseView({ includeLawyer: false });
  const before = structuredClone(source);
  const html = renderToStaticMarkup(React.createElement(ScopedDealOverview, {
    scopeView: source, includedRecordIds: [ids.revision], jobId: ids.job,
    evidenceLoader: async () => null
  }));
  assert.match(html, /Loading saved summary/);
  assert.doesNotMatch(html, /wider source scope/);
  assert.deepEqual(source, before);
});

test('product Overview fails closed when the Background allow-list is malformed', () => {
  const html = renderToStaticMarkup(React.createElement(ScopedDealOverview, {
    scopeView: validatedReleaseView(), includedRecordIds: [ids.revision, ids.revision],
    evidenceLoader: async () => null
  }));
  assert.match(html, /Saved view unavailable/);
  assert.doesNotMatch(html, /Recorded bidder acquisition proposal|Read checked evidence/);
});

test('an empty reviewed release states that no fact was saved without claiming absence', () => {
  const html = renderToStaticMarkup(React.createElement(ScopedDealOverview,
    { scopeView: validatedReleaseView({ empty: true }), evidenceLoader: async () => null }));
  assert.match(html, /No reviewed process fact was saved in this release/);
  assert.match(html, /An unlisted fact is not an absence finding/);
});

test('coverage wording remains conservative when no complete confirmation exists', () => {
  assert.equal(coverageMessage({ execution_state: 'COMPLETE', human_review_state: null,
    confirmed_concepts: [], source_gaps_present: false, failed_source_units_present: false }),
  'This release does not record complete coverage. An unlisted fact is not an absence finding.');
  assert.equal(coverageMessage({ execution_state: 'COMPLETE', human_review_state: null,
    confirmed_concepts: [{ concept_id: 'bid.proposal', coverage_state: 'COMPLETE' }],
    source_gaps_present: false, failed_source_units_present: false }),
  'This release records complete coverage for its confirmed process concepts.');
  assert.equal(coverageMessage({ execution_state: 'COMPLETE', human_review_state: 'COMPLETE',
    confirmed_concepts: [], source_gaps_present: false, failed_source_units_present: false }),
  'This release does not record complete coverage. An unlisted fact is not an absence finding.');
});

test('Overview requires the bound evidence loader and never falls back to another transport', () => {
  assert.throws(() => renderToStaticMarkup(React.createElement(ScopedDealOverview,
    { scopeView: validatedReleaseView() })), /SCOPED_DEAL_OVERVIEW_EVIDENCE_LOADER_REQUIRED/);
});

test('the shell exposes bookmarkable deal subviews and the Inspection tool', () => {
  const selected = [];
  const shell = SaleProcessShell({ jobId: ids.job, transactionId: 'transaction:recorded',
    activeView: 'account',
    accountAvailable: true, overviewAvailable: true, subviewsAvailable: true,
    inspectionAvailable: true,
    onSelectView: value => selected.push(value), children: 'Body' });
  const links = collectElements(shell).filter(element => element.type === 'a'
    && ['Timeline', 'Proposal history', 'Board meetings', 'Documents', 'Advisers', 'Overview', 'Inspection']
      .includes(element.props.children));
  assert.deepEqual(links.map(link => link.props.children),
    ['Timeline', 'Proposal history', 'Board meetings', 'Documents', 'Advisers', 'Overview', 'Inspection']);
  assert.equal(links[0].props['aria-current'], 'page');
  assert.equal(links[1].props['aria-current'], undefined);
  assert.match(links[1].props.href, /view=proposals$/);
  links[1].props.onClick();
  assert.deepEqual(selected, ['proposals']);
  const draftHtml = renderToStaticMarkup(SaleProcessShell({ jobId: ids.job,
    transactionId: 'transaction:recorded',
    activeView: 'account', accountAvailable: true, overviewAvailable: false,
    subviewsAvailable: false,
    inspectionAvailable: true, onSelectView: () => {},
    children: 'Body' }));
  assert.doesNotMatch(draftHtml, />Overview</);
  assert.match(draftHtml, />Inspection</);
});
