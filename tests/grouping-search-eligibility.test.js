'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), { gunzipSync } = require('node:zlib');
const { groupingSearchEligibility } = require('../lib/server/grouping-search-eligibility');
const { contentId } = require('../lib/storylines/phase0-analysis');
test('coverage requires its exact frozen review, every selected revision, zero pending work and unchanged holds', () => {
  const ref = { record_id: 'one', selected_revision_id: 'r1' }, facts = { account_id: 'f1', records: [{ record_ref: ref }] };
  const coverage = { schema: 'existing-deal-grouping-coverage/1', fact_account_id: 'f1', source_account_id: 's1',
    preparation_id: 'p1', event_account_id: 'e1', records: [{ record_ref: ref, state: 'UNRESOLVED_HELD' }],
    counts: { OWNED: 0, CONTEXT_ONLY: 0, UNRESOLVED_HELD: 1, PENDING: 0 }, human_review: 'NOT_REVIEWED', fact_acceptance: false };
  const bindingBody = { fact_account_id: 'f1', source_account_id: 's1', grouping_preparation_id: 'p1', event_account_id: 'e1',
    coverage_audit_id: contentId('existing-deal-grouping-coverage', coverage) };
  const input = { fact_account: facts, grouping_coverage: coverage,
    reviewed_grouping_binding: { ...bindingBody, binding_id: contentId('reviewed-grouping-reading-basis', bindingBody) } };
  assert.deepEqual(groupingSearchEligibility(input).held_record_refs, [ref]);
  for (const mutate of [v => v.grouping_coverage.records[0].state = 'OWNED',
    v => v.fact_account.records[0].record_ref.selected_revision_id = 'other',
    v => v.reviewed_grouping_binding.coverage_audit_id = 'other', v => delete v.grouping_coverage]) {
    const changed = structuredClone(input); mutate(changed); assert.throws(() => groupingSearchEligibility(changed));
  }
});
test('historical Metsera coverage keeps its exact schema namespace and all source guards', () => {
  const ref = { record_id: 'historical', selected_revision_id: 'r1' };
  const coverage = { schema: 'metsera-cumulative-grouping-coverage/1', fact_account_id: 'f1', source_account_id: 's1',
    preparation_id: 'p1', event_account_id: 'e1', records: [{ record_ref: ref, state: 'UNRESOLVED_HELD' }],
    counts: { OWNED: 0, CONTEXT_ONLY: 0, UNRESOLVED_HELD: 1, PENDING: 0 }, human_review: 'NOT_REVIEWED', fact_acceptance: false };
  const reseal = (input, namespace = 'metsera-cumulative-grouping-coverage') => {
    const body = { fact_account_id: 'f1', source_account_id: 's1', grouping_preparation_id: 'p1', event_account_id: 'e1',
      coverage_audit_id: contentId(namespace, input.grouping_coverage) };
    input.reviewed_grouping_binding = { ...body, binding_id: contentId('reviewed-grouping-reading-basis', body) };
    return input;
  };
  const input = reseal({ fact_account: { account_id: 'f1', records: [{ record_ref: ref }] }, grouping_coverage: coverage });
  assert.deepEqual(groupingSearchEligibility(input).held_record_refs, [ref]);
  const wrongNamespace = reseal(structuredClone(input), 'existing-deal-grouping-coverage');
  assert.throws(() => groupingSearchEligibility(wrongNamespace), /COVERAGE_CHANGED/);
  const unknown = structuredClone(input); unknown.grouping_coverage.schema = 'other-grouping-coverage/1';
  assert.throws(() => groupingSearchEligibility(reseal(unknown, 'other-grouping-coverage')), /SCHEMA_INVALID/);
  const altered = structuredClone(input); altered.grouping_coverage.records[0].state = 'OWNED';
  assert.throws(() => groupingSearchEligibility(altered), /COVERAGE_CHANGED/);
  const revision = structuredClone(input); revision.fact_account.records[0].record_ref = { ...ref, selected_revision_id: 'r2' };
  assert.throws(() => groupingSearchEligibility(revision), /RECORD_CHANGED/);
  const pending = structuredClone(input); pending.grouping_coverage.records[0].state = 'PENDING';
  pending.grouping_coverage.counts = { OWNED: 0, CONTEXT_ONLY: 0, UNRESOLVED_HELD: 0, PENDING: 1 };
  assert.throws(() => groupingSearchEligibility(reseal(pending)), /PENDING/);
  const source = structuredClone(input); source.grouping_coverage.source_account_id = 'different';
  assert.throws(() => groupingSearchEligibility(reseal(source)));
});
test('real reviewed Momenta retains originals but excludes held Latham advice from coded literal and every pattern search', async t => {
  const root = path.resolve(__dirname, '..'), file = path.join(root, 'server-data/completed-reading-packages.json');
  const descriptor = JSON.parse(fs.readFileSync(file)).packages.find(row => row.key === 'momenta');
  if (!descriptor) return t.skip('Private Momenta package unavailable');
  const receipt = JSON.parse(fs.readFileSync(path.join(root, descriptor.directory, 'receipt.json')));
  const read = name => JSON.parse(gunzipSync(fs.readFileSync(path.join(root, descriptor.directory, receipt.objects[receipt.files[name]].path))));
  const basis = read('reviewed/basis.json'), beforeBasis = structuredClone(basis);
  const coverage = JSON.parse(fs.readFileSync(path.join(root, '.extract-runs/jnj-momenta-reading-sol-20261101/coverage.json')));
  const sourceDirectory = basis.reviewed_grouping_binding.existing_deal_inputs.config.product_directory;
  const snapshot = require('../lib/storylines/phase1a-store').createFilePhase1AStore({directory:path.join(sourceDirectory,'analysis'),readOnly:true})
    .getSnapshot(basis.fact_account.source_binding.analysis_snapshot_id);
  const canonical_bytes = require('../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory:sourceDirectory}).readCanonicalBytes();
  const prepare = require('../scripts/experiments/prepare-existing-deal-search.cjs').prepareExistingDealSearch;
  assert.throws(() => prepare({basis,snapshot,canonical_bytes}), /COVERAGE_REQUIRED/);
  const { index } = prepare({basis,snapshot,canonical_bytes,grouping_coverage:coverage});
  assert.deepEqual(basis, beforeBasis);
  const held = new Set(coverage.records.filter(row => row.state === 'UNRESOLVED_HELD').map(row => row.record_ref.record_id));
  assert.equal(held.size, 9);
  assert.equal(index.records.length, 191);
  for (const row of index.records) assert.equal(row.coded_search_eligible, !held.has(row.record_ref.record_id));
  const latham = 'candidate:65daf51d3615e5486ba1877cb8ea4ed4685b4160830dc9c0f151f396cb76e6e2';
  assert.equal(index.records.find(row => row.record_ref.record_id === latham).value.substance_disclosure, 'SUBSTANCE_STATED');
  const query = text => require('../lib/server/combined-search').searchCombinedAccount({index,expected_index_id:index.index_id,
    query:{text,concept_id:null,party:null,date_from:null,date_to:null,limit:50,cursor:null}});
  const matches = query('Latham');
  assert(!matches.results.flatMap(row => row.matched_record_refs).some(ref => held.has(ref.record_id)));
  assert(query('$52.50').coverage.matched_record_count > 0);
  for (const pattern of require('../lib/storylines/ordered-query-patterns').PATTERNS) {
    const collected = require('../lib/server/ordered-pattern-query').collectStageFacts({index,pattern,label:descriptor.label});
    assert(!collected.facts.some(row => held.has(row.record_id)));
  }
  const changed = structuredClone(coverage); changed.records.find(row => held.has(row.record_ref.record_id)).state = 'OWNED';
  assert.throws(() => prepare({basis,snapshot,canonical_bytes,grouping_coverage:changed}), /COVERAGE_CHANGED/);
  const verify = value => require('../lib/server/grouping-search-eligibility').verifyGroupingSearchIndex({basis,grouping_coverage:coverage,index:value});
  verify(index);
  const replayTamper = structuredClone(index);
  replayTamper.records.find(row => row.record_ref.record_id === latham).coded_search_eligible = true;
  assert.throws(() => verify(replayTamper), /HELD_RECORD_EXPOSED/);
  const listTamper = structuredClone(index); listTamper.grouping_search_eligibility.held_record_refs.pop();
  assert.throws(() => verify(listTamper), /PROJECTION_CHANGED/);
  const previous = structuredClone(index); delete previous.grouping_search_eligibility;
  for (const row of previous.records) if (held.has(row.record_ref.record_id)) row.coded_search_eligible = true;
  const verifySuccessor = value => require('../lib/server/grouping-search-eligibility').verifySearchEligibilitySuccessor(previous, value);
  verifySuccessor(index);
  const unrelated = structuredClone(index); unrelated.records.find(row => !held.has(row.record_ref.record_id)).coded_search_eligible = false;
  assert.throws(() => verifySuccessor(unrelated), /FACTS_CHANGED/);
  const changedValue = structuredClone(index); changedValue.records[0].value.description = 'Changed factual content';
  assert.throws(() => verifySuccessor(changedValue), /FACTS_CHANGED/);
});
