'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { contentId } = require('../lib/storylines/phase0-analysis');
const api = require('../scripts/experiments/local-observation-reading-runtime.cjs');
const id = (kind, n) => `${kind}:${n.toString(16).padStart(64, '0')}`;
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
function fixture() {
  const unit = { index: 0, source_unit_id: id('source-unit', 1),
    text: 'The board met. It discussed a possible transaction.' };
  Object.assign(unit, { document_id: 'a'.repeat(64), start_byte: 0,
    end_byte: Buffer.byteLength(unit.text), text_sha256: sha(unit.text) });
  const rows = ['meeting.occurrence', 'process.material_event'].map((concept, i) => {
    const ref = { record_id: id('candidate', i + 1), concept_id: concept, record_kind: 'DRAFT_PROPOSAL',
      occurrence_id: id('occurrence', i + 1), selected_revision_id: id('revision', i + 1) };
    const value = i === 0 ? { meeting_date: '2021-05-05' } : {
      occurrence_scope: 'MEETING_DETAIL', description: 'It discussed a possible transaction.',
      meeting_reference: { kind: 'CANDIDATE', candidate_id: id('candidate', 1),
        concept_id: 'meeting.occurrence', evidence_span_id: id('evidence-span', 1) },
      related_event_references: [] };
    return { record_ref: ref, record: { ...ref, value, evidence_span_ids: [id('evidence-span', i + 1)], later_revisions: [] },
      selected_evidence_span_ids: [id('evidence-span', i + 1)],
      checks: { structural: { state: 'PASS' }, model: { state: i ? 'CONFLICTING' : 'NOT_CHECKED' },
        human: { state: 'NOT_REVIEWED' } } };
  });
  const source_account = { schema: 'storylines-ordinary-chronological-account/1.0.0', scope_kind: 'ANALYSIS_RUN',
    read_scope: { analysis_run_id: id('analysis-run', 1) }, analysis_snapshot_id: id('analysis-snapshot', 1),
    record_count: 2, occurrence_count: 2, uncertain_occurrences: [],
    dated_occurrences: rows.map(row => ({ occurrence_id: row.record_ref.occurrence_id,
      timing: { state: 'EXACT_DATE', sort_key: '2021-05-05', label: 'May 5, 2021' }, records: [row.record] })) };
  const fact_account = { schema: 'storylines-combined-fact-account/1.0.0',
    source_account_id: contentId('ordinary-chronological-account', source_account),
    source_binding: { analysis_snapshot_id: source_account.analysis_snapshot_id,
      document_id: unit.document_id, canonical_sha256: sha(unit.text),
      background_range: { source_unit_ids: [unit.source_unit_id], start_byte: 0,
        end_byte: unit.end_byte, text_sha256: sha(unit.text) } },
    records: rows, held_records: [], coverage: { source_examination: 'NOT_ESTABLISHED' },
    evidence_catalog: rows.map((row, i) => ({ evidence_span_id: id('evidence-span', i + 1),
      source_unit_id: unit.source_unit_id, document_id: unit.document_id,
      start_byte: i ? 15 : 0, end_byte: i ? unit.end_byte : 14,
      quotation: i ? 'It discussed a possible transaction.' : 'The board met.' })) };
  fact_account.account_id = contentId('combined-fact-account', fact_account);
  return { fact_account, source_account, source_units: [unit],
    record_origins: rows.map(row => ({ record_ref: row.record_ref, source_unit_id: unit.source_unit_id })),
    structural_groups: [{ structural_group_id: id('structural-group', 1), members: [{ source_unit_id: unit.source_unit_id }] }] };
}
function frozen(t) {
  const directory = path.resolve('.extract-runs', `observation-reading-runtime-test-${crypto.randomUUID()}`);
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return api.freezeObservationReadingRuntime({ directory });
}
test('checked bootstrap refuses changed helper before any entry code executes', t => {
  const directory = fs.mkdtempSync(path.resolve('.extract-runs/reading-bootstrap-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const entry = path.join(directory, 'entry.cjs'), helper = path.join(directory, 'helper.cjs');
  fs.writeFileSync(entry, `process.stdout.write('ENTRY_EXECUTED:');if(require.main!==module)throw Error('NOT_MAIN');require('./helper.cjs');`);
  fs.writeFileSync(helper, `process.stdout.write('HELPER_EXECUTED');`);
  const pins = Object.fromEntries([entry, helper].map(file => [file, sha(fs.readFileSync(file))]));
  const run = () => spawnSync(process.execPath, ['-e', `(${api.checkedCodeBootstrap.toString()})()`,
    '--', JSON.stringify(pins), entry], { encoding: 'utf8' });
  const valid = run();
  assert.equal(valid.status, 0, valid.stderr);
  assert.equal(valid.stdout, 'ENTRY_EXECUTED:HELPER_EXECUTED');
  fs.appendFileSync(helper, '\n');
  const changed = run();
  assert.notEqual(changed.status, 0);
  assert.equal(changed.stdout, '');
  assert.match(changed.stderr, /READING_ENTRY_CHANGED/);
});
test('explicit frozen reading code preserves negative meeting detail without changing original facts', t => {
  const descriptor = frozen(t), input = fixture(), before = JSON.stringify(input);
  const receipt = api.verifyObservationReadingRuntime(descriptor);
  assert(receipt.files['lib/server/combined-event-account.js']);
  assert(receipt.files['lib/storylines/ordinary-reading-display-groups.js']);
  assert(receipt.files['scripts/experiments/run-reviewed-grouping-reading.cjs']);
  const plan = api.prepareObservationGroupingPlan(descriptor, input);
  assert.equal(JSON.stringify(input), before);
  assert.equal(input.fact_account.records[1].checks.model.state, 'CONFLICTING');
  assert.deepEqual(api.prepareObservationGroupingPlan(descriptor, input), plan);
  assert.equal(plan.coverage.held_record_count, 1);
  assert.equal(plan.packets[0].input.records.find(row => row.record_ref.record_id === id('candidate', 2))
    .typed_owner_record_id, null);
  const child = spawnSync(process.execPath, ['-e', `
    const api=require(${JSON.stringify(require.resolve('../scripts/experiments/local-observation-reading-runtime.cjs'))});
    const input=JSON.parse(require('node:fs').readFileSync(0));
    process.stdout.write(JSON.stringify(api.prepareObservationGroupingPlan(input.descriptor,input.input)));`],
  { input: JSON.stringify({ descriptor, input }), encoding: 'utf8' });
  assert.equal(child.status, 0, child.stderr);
  assert.deepEqual(JSON.parse(child.stdout), plan);
});
test('historical all-record projector invariant fails on the same held detail; explicit current copy succeeds', t => {
  const descriptor = frozen(t), input = fixture();
  const file = path.join(descriptor.directory, 'lib/server/combined-event-account.js');
  const current = fs.readFileSync(file, 'utf8');
  const start = current.indexOf('  const displayRecords=facts.records.filter(');
  const end = current.indexOf('  const byTarget=new Map();', start);
  assert(start > 0 && end > start);
  const prior = `  projectOrdinaryReadingDisplayGroups(source,facts.records.map(row=>row.record_ref.record_id),{
    schema:DISPLAY_GROUP_LIST_SCHEMA,ordinary_chronological_account_id:facts.source_account_id,
    analysis_snapshot_id:facts.source_binding.analysis_snapshot_id,read_scope:source.read_scope,display_groups:groups},anchors,
  {records:facts.records.map(row=>({...row.record,evidence_span_ids:row.selected_evidence_span_ids})),groups:selectedGroups,
    ...(verifiedReferences?{fact_account:facts}:{})},{draft_correction_input});\n`;
  fs.writeFileSync(file, current.slice(0, start) + prior + current.slice(end));
  const probe = spawnSync(process.execPath, ['-e', `
    require(${JSON.stringify(path.join(descriptor.directory, 'lib/server/combined-event-grouping-plan'))})
      .prepareCombinedGroupingPlan(JSON.parse(require('node:fs').readFileSync(0)));`],
  { input: JSON.stringify(input), encoding: 'utf8' });
  assert.notEqual(probe.status, 0);
  assert.match(probe.stderr, /ORDINARY_READING_DISPLAY_GROUPS_INVALID/);
  assert.throws(() => api.prepareObservationGroupingPlan(descriptor, input), /READING_RUNTIME_CODE_CHANGED/);
  fs.writeFileSync(file, current);
  assert(api.prepareObservationGroupingPlan(descriptor, input));
});
test('frozen reading runtime refuses changed dependency, added code, receipt and paths', t => {
  const descriptor = frozen(t), file = path.join(descriptor.directory, 'lib/storylines/phase0-analysis.js');
  const original = fs.readFileSync(file);
  fs.writeFileSync(file, Buffer.concat([original, Buffer.from('\n')]));
  assert.throws(() => api.verifyObservationReadingRuntime(descriptor), /READING_RUNTIME_CODE_CHANGED/);
  fs.writeFileSync(file, original);
  const extra = path.join(descriptor.directory, 'lib/unpinned.js');
  fs.writeFileSync(extra, '');
  assert.throws(() => api.verifyObservationReadingRuntime(descriptor), /READING_RUNTIME_CODE_CHANGED/);
  fs.unlinkSync(extra);
  const receiptFile = path.join(descriptor.directory, 'reading-runtime.json'), bytes = fs.readFileSync(receiptFile);
  fs.writeFileSync(receiptFile, Buffer.concat([bytes, Buffer.from(' ')]));
  assert.throws(() => api.verifyObservationReadingRuntime(descriptor), /READING_RUNTIME_RECEIPT_CHANGED/);
  fs.writeFileSync(receiptFile, bytes);
  assert.throws(() => api.freezeObservationReadingRuntime({ directory: descriptor.directory }), /NEW_SIBLING_REQUIRED/);
  assert.throws(() => api.verifyObservationReadingRuntime({ ...descriptor, sha256: sha('other') }), /RECEIPT_CHANGED/);
  fs.unlinkSync(file); fs.symlinkSync(__filename, file);
  assert.throws(() => api.verifyObservationReadingRuntime(descriptor), /READING_RUNTIME_SYMLINK/);
});

test('explicit downstream code assembles synthetic reviewed grouping and reading with held detail absent', t => {
  const descriptor = frozen(t), input = fixture();
  function pipeline() {
    const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
    const { descriptor, input, adapterFile } = JSON.parse(fs.readFileSync(0, 'utf8'));
    const runtime = require(adapterFile);
    runtime.installObservationRuntimeLoader(descriptor);
    const use = relative => require(path.join(descriptor.directory, relative));
    const { contentId } = use('lib/storylines/phase0-analysis');
    const packet = use('lib/server/combined-event-grouping-packet');
    const packet_input = { ...input,
      source_units: input.source_units.map(({ index, source_unit_id, text }) => ({ index, source_unit_id, text })),
      cases: [{ case_id: 'synthetic-source',
      record_ids: input.fact_account.records.map(row => row.record_ref.record_id), source_indices: [0] }] };
    const limitations = { schema: 'combined-reference-limitations/1', fact_account_id: input.fact_account.account_id,
      source_account_id: input.fact_account.source_account_id, analysis_snapshot_id: input.source_account.analysis_snapshot_id,
      source_binding: input.fact_account.source_binding, items: [], unbound_items: [],
      source_semantics: 'NOT_CHECKED', human_review: 'NOT_REVIEWED', fact_acceptance: false };
    packet_input.reference_limitations = { ...limitations,
      reference_limitations_id: contentId('combined-reference-limitations', limitations) };
    const request = packet.buildCombinedGroupingPacketRequest(packet_input);
    const output = { schema: request.output_schema, request_id: request.request_id,
      decisions: request.records.map(row => {
        const evidence = request.evidence.find(item => row.evidence_span_ids.includes(item.evidence_span_id));
        return { record_id: row.record_ref.record_id, disposition: row.required_unresolved ? 'UNRESOLVED' : 'SEPARATE',
          owner_record_id: null, evidence: [{ record_id: row.record_ref.record_id,
            evidence_span_id: evidence.evidence_span_id, source_unit_id: evidence.source_unit_id, quotation: evidence.quotation }],
          rationale: 'Synthetic test only.', uncertainty: row.required_unresolved ? ['Retain the negative hold.'] : [] };
      }), context_edges: [], reference_resolutions: [], source_examination: 'MODEL_REPORTED_ONLY',
      human_review: 'NOT_REVIEWED', fact_acceptance: false };
    const validation = packet.validateCombinedGroupingPacket(output, request);
    const review = { schema: 'combined-event-grouping-packet-source-review/3',
      validation_id: validation.validation_id, request_id: request.request_id,
      reviewer_kind: 'AGENT_SOURCE_REVIEW', provider_run_id: null,
      decisions: validation.decision_bindings.map(binding => {
        const decision = output.decisions.find(row => row.record_id === binding.record_id);
        return { decision_id: binding.decision_id, state: decision.disposition === 'UNRESOLVED' ? 'UNRESOLVED' : 'SUPPORTED',
          rationale: 'Synthetic test review, not actual source acceptance.', evidence: decision.evidence };
      }), context_edges: [], human_review: 'NOT_REVIEWED', fact_acceptance: false };
    review.review_id = contentId('combined-event-grouping-packet-source-review', review);
    const preparation = packet.assembleReviewedCombinedGroupingPacket({ packet_input, request, validation, source_review: review });
    const batches = use('scripts/experiments/prepare-reviewed-grouping-reading.cjs').prepareFromInput({
      packet_input, request, output, source_review: review, reviewed_preparation: preparation,
      canonical_bytes: Buffer.from(input.source_units[0].text), source_units: input.source_units,
      source_context_groups: [{ id: 'synthetic-source', source_indices: [0] }] });
    assert.equal(batches.batches.blocked.length, 0);
    const prepared = { packet_input, preparation, requests: batches.batches.requests,
      coverage: batches.coverage, binding: { fact_account_id: input.fact_account.account_id,
        event_account_id: preparation.event_account.event_account_id } };
    const generations = prepared.requests.map((request, batch_index) => ({
      request, batch_index, output: { schema: request.output_contract.schema, request_id: request.request_id,
        proposed_claims: request.events.map(event => ({ event_id: event.event_id,
          title: { text: 'Board meeting', references: [event.anchor] },
          summary: [{ text: 'The board met.', references: [event.anchor],
            detail_section: 'discussion', card_role: event.allowed_card_roles.includes('BOARD_POINT')
              ? 'BOARD_POINT' : 'EVENT_POINT', term_label: null }],
          detail: { discussion: [], advice: [], decisions: [], terms: [], follow_up: [] }, limitations: [] })) }
    }));
    const result = use('scripts/experiments/run-reviewed-grouping-reading.cjs').assemblePrepared({ prepared, generations });
    assert.equal(result.fact_acceptance, false);
    assert.equal(result.basis.fact_account.records[1].checks.model.state, 'CONFLICTING');
    assert.equal(result.basis.event_account.events.length, 1);
    assert(!JSON.stringify(result.reading.draft).includes('It discussed a possible transaction.'));
    assert(result.basis.event_account.unassigned_fact_refs.some(row =>
      row.record_id === input.fact_account.records[1].record_ref.record_id));
    runtime.verifyObservationReadingRuntime(descriptor);
    process.stdout.write(JSON.stringify({ events: result.basis.event_account.events.length,
      held: result.basis.fact_account.records[1].checks.model.state, fact_acceptance: result.fact_acceptance }));
  }
  const result = spawnSync(process.execPath, ['-e', `(${pipeline.toString()})()`], {
    input: JSON.stringify({ descriptor, input,
      adapterFile: require.resolve('../scripts/experiments/local-observation-reading-runtime.cjs') }),
    encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { events: 1, held: 'CONFLICTING', fact_acceptance: false });
});
