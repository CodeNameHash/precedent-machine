'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createOrdinaryAnalysisResultFixture } = require('./helpers/ordinary-analysis-result-fixture');
const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');
const { loadLocalSourceBundle } = require('../lib/storylines/local-source-bundle');
const { createSavedStorylineReadScopeReader } = require('../lib/server/storyline-read-scope');
const { projectOrdinaryChronologicalAccount } = require('../lib/client/ordinary-chronological-account');
const { readSavedCombinedFactAccount } = require('../lib/server/saved-combined-fact-account');
const { prepareSavedSourceAuditHolds } = require('../lib/server/combined-source-audit-holds');
const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE } = require('../lib/storylines/phase1c-candidate-source-audit');
const { buildCombinedGroupingPacketRequest, validateCombinedGroupingPacket } = require('../lib/server/combined-event-grouping-packet');
const { createCombinedEventAccount } = require('../lib/server/combined-event-account');
const { buildCombinedReadingGenerationRequest } = require('../lib/server/combined-reading-generation');
const { buildCombinedReferenceLimitations } = require('../lib/server/combined-reference-limitations');

// Exact excerpts from QTS Background source units 2, 22 and 26. Responses below are synthetic.
const announcement = 'This process culminated in the announcement in February 2019 of a joint venture between the Partnership and Alinda pursuant to which the Partnership contributed a hyperscale data center under development in Manassas, Virginia in exchange for cash and a 50% interest in the unconsolidated';
const risks = 'These potential risks and considerations included: the impediments to raising necessary capital during a lengthy, non-public sale process (which would continue to be required during such a lengthy process due to the Company’s funding needs); concerns about market leaks and rumors regarding a potential transaction disrupting customer relationships, jeopardizing customer deals currently in the pipeline and risking customer attrition and employee turnover, as well as leading to turnover in the Company’s stockholder base and potential stock price volatility; negative effects experienced by another data center company that had recently explored a sale process that was ultimately unsuccessful, which the board of directors believed had resulted in a number of the above-described negative impacts on that company; the limited universe of potential third parties with the financial ability to acquire the Company in light of the size of the Company (including';
const restriction = 'During this discussion, it was agreed that neither Mr. Williams nor any other members of the management team should have any discussions with Blackstone regarding the roles or compensation, if any, of management following the closing of a negotiated transaction, or have any separate discussions with Blackstone regarding Mr. Williams’ units in the Partnership or existing arrangements in connection therewith, in each case, unless and only after the Company’s board of directors decided to pursue a potential transaction and reached agreement on price and other material terms of a transaction with Blackstone.';
const event = description => ({ event_date: 'February 2019', relative_time: null,
  actors: ['Partnership', 'Alinda'], subject: 'Joint venture announcement', description,
  conditions: [], related_event_references: [] });
const decision = condition => ({ decision_date: 'May 5, 2021', relative_time: null,
  decision_body: 'the Company’s board of directors',
  decision_action: 'Management should not have the specified discussions with Blackstone unless and only after the Board decided to pursue a potential transaction and reached agreement on price and other material terms.',
  subject: 'Restrictions on management discussions', conditions: [condition], related_event_references: [] });
const cases = [
  { name: 'mixed factual description and extraction commentary', source: announcement,
    concept: 'process.material_event', pointer: '/description',
    value: event('The Partnership and Alinda announced a joint venture; the supplied text cuts off before identifying the entity in which the interest was held.') },
  { name: 'passage-ending commentary presented as a condition', source: risks,
    concept: 'process.material_event', pointer: '/conditions/0',
    value: { ...event('The directors considered risks to raising necessary capital during a lengthy, non-public sale process.'),
      event_date: null, relative_time: 'During the process discussion', actors: ['the directors'],
      conditions: ['The supplied passage ends during the discussion of the limited universe of potential acquirers.'] } },
  { name: 'condition attached to restrictions instead of permitted discussions', source: restriction,
    concept: 'governance.decision', pointer: '/conditions/0',
    value: decision('The restrictions applied unless and only after the Board decided to pursue a potential transaction and reached agreement on price and other material terms.') },
  { name: 'missing cumulative agreement prerequisite', source: restriction,
    concept: 'governance.decision', pointer: '/conditions/0',
    value: decision('The discussions were permitted once the Board decided to pursue a potential transaction.') },
  { name: 'alternative rather than cumulative prerequisites', source: restriction,
    concept: 'governance.decision', pointer: '/conditions/0',
    value: decision('The discussions were permitted after a decision to pursue a transaction or agreement on price and other material terms.') }
];

async function fixture(t, sample, unsupported) {
  const saved = await createOrdinaryAnalysisResultFixture(t, {
    sourceText: sample.source,
    extractionCandidateFactory: request => request.source_unit.text.includes(sample.source) ? [{
      concept_id: sample.concept, value: sample.value, quotation: sample.source,
      field_evidence: Object.fromEntries(Object.keys(sample.value).map(field =>
        [field, { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }]))
    }] : [],
    sourceAuditFindingFactory: finding => ({ ...finding,
      concept_fit: { ...finding.concept_fit, state: 'SUPPORTED' },
      field_support: finding.field_support.map(row => unsupported && row.json_pointer === sample.pointer
        ? { ...row, origin: 'UNSUPPORTED', citations: [] } : row)
    })
  });
  const directory = saved.sourceDirectory;
  const source = loadLocalSourceBundle({ directory });
  const snapshot = createFilePhase1AStore({ directory: directory + '/analysis', readOnly: true })
    .getSnapshot(saved.job.outcome.analysis_snapshot_id);
  const reviewStore = { readByStorylineReleaseId: async () => null };
  const scope = { analysis_run_id: snapshot.analysis_run_id };
  const reader = createSavedStorylineReadScopeReader({ directory, reviewStore });
  const source_account = projectOrdinaryChronologicalAccount(await reader.read(scope));
  const input = { directory, read_scope: scope, reviewStore };
  const original = await readSavedCombinedFactAccount(input);
  const holds = prepareSavedSourceAuditHolds({ directory, snapshot, source_account,
    fact_account: original, sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE });
  const fact_account = await readSavedCombinedFactAccount({ ...input, model_assessments: holds.model_assessments });
  return { source, snapshot, source_account, fact_account, holds };
}

for (const sample of cases) test(`${sample.name}: unsupported field stays held despite supported concept`, async t => {
  const f = await fixture(t, sample, true);
  assert.equal(f.fact_account.records.length, 1);
  assert.equal(f.holds.observations[0].concept_fit_state, 'SUPPORTED');
  assert.equal(f.holds.observations[0].evidence_state, 'PARTIAL');
  assert(f.holds.model_assessments[0].issue_codes.includes('FIELD_SUPPORT_INCOMPLETE'));
  const row = f.fact_account.records[0];
  assert.equal(row.checks.model.state, 'UNRESOLVED');
  assert.deepEqual(row.record.value, sample.value, 'No raw correction or silent text removal');
  const units = f.source.bundle.source_units.map(({ source_unit_id, text }, index) => ({ index, source_unit_id, text }));
  const sourceIndex = units.find(unit => unit.text.includes(sample.source)).index;
  const request = buildCombinedGroupingPacketRequest({ fact_account: f.fact_account,
    source_account: f.source_account, source_units: units,
    reference_limitations: buildCombinedReferenceLimitations({ snapshot: f.snapshot, fact_account: f.fact_account,
      source_units: units, canonical_bytes: f.source.readCanonicalBytes() }),
    cases: [{ case_id: 'source-field-meaning', record_ids: [row.record_ref.record_id], source_indices: [sourceIndex] }] });
  assert.equal(request.records[0].required_unresolved, true);
  const span = request.evidence.find(item => row.selected_evidence_span_ids.includes(item.evidence_span_id));
  const output = { schema: 'combined-event-grouping-output/3', request_id: request.request_id,
    decisions: [{ record_id: row.record_ref.record_id, disposition: 'UNRESOLVED', owner_record_id: null,
      evidence: [{ record_id: row.record_ref.record_id, evidence_span_id: span.evidence_span_id,
        source_unit_id: span.source_unit_id, quotation: span.quotation }],
      rationale: 'Synthetic negative field finding remains unresolved.', uncertainty: ['Unsupported field meaning'] }],
    context_edges: [], reference_resolutions: [], source_examination: 'MODEL_REPORTED_ONLY',
    human_review: 'NOT_REVIEWED', fact_acceptance: false };
  assert.doesNotThrow(() => validateCombinedGroupingPacket(output, request));
  const promoted = structuredClone(output);
  promoted.decisions[0].disposition = 'SEPARATE';
  promoted.decisions[0].uncertainty = [];
  assert.throws(() => validateCombinedGroupingPacket(promoted, request), /REQUIRED_UNRESOLVED/);
  const ref = { record_ref: row.record_ref, evidence_span_ids: row.selected_evidence_span_ids };
  const account = createCombinedEventAccount({ fact_account: f.fact_account, source_account: f.source_account,
    event_draft: { fact_account_id: f.fact_account.account_id,
      events: [{ anchor: ref, members: [], context: [], claims: [] }] } });
  assert.throws(() => buildCombinedReadingGenerationRequest({ event_account: account,
    fact_account: f.fact_account, source_account: f.source_account,
    canonical_bytes: f.source.readCanonicalBytes(), source_units: f.source.bundle.source_units,
    event_ids: account.events.map(item => item.event_id) }), /HELD_RECORD|EVENT_INVALID/);
});

test('an exact quotation plus a semantically false supported answer is not deterministic entailment verification', async t => {
  const f = await fixture(t, cases[2], false);
  assert.equal(f.holds.observations[0].evidence_state, 'SUPPORTED');
  assert.equal(f.holds.observations[0].concept_fit_state, 'SUPPORTED');
  assert.deepEqual(f.holds.model_assessments, []);
  assert.equal(f.fact_account.records[0].checks.model.state, 'NOT_CHECKED');
  assert.deepEqual(f.fact_account.records[0].record.value, cases[2].value);
  assert.equal(f.holds.fact_acceptance, false);
});
