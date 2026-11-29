'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { selectRoleSourceEvidence } = require('../lib/storylines/role-source-evidence-selection');
const { persistentSourceContext } = require('../lib/storylines/persistent-source-evidence');
const { verifyQuotation } = require('../lib/storylines/phase1a-analysis');
const { PROPOSAL_ORIGIN_PROCESS_PROFILE: profile } = require('../lib/storylines/phase2-proposal-origin-profile');
function fixture(texts) {
  const bytes = Buffer.from(texts.join('\n')); let offset = 0;
  const sourceUnits = texts.map((text, index) => {
    const start = offset; offset += Buffer.byteLength(text) + 1;
    return { source_unit_id: `unit:${index}`, document_id: 'document:one', start_byte: start,
      end_byte: offset - 1, text, text_sha256: createHash('sha256').update(text).digest('hex') };
  });
  return { profile, input: { transaction_id: 'transaction:one', admission_set_id: 'admission:one',
    extraction_prompt_version: '1.3.0', ordered_section: { document_id: 'document:one', start_byte: 0,
      end_byte: bytes.length, source_unit_ids: sourceUnits.map(u => u.source_unit_id) } },
    admission: { sourceUnits, documentBytes: new Map([['document:one', bytes]]) } };
}
test('historical and unnamed roles remain full source evidence, never inferred current actor facts', () => {
  const args = fixture(['Élodie was formerly the Chief Executive Officer of Oldco.',
    'The unnamed chief financial officer joined the call.', 'Representatives discussed the offer.']);
  const result = selectRoleSourceEvidence(args);
  assert.equal(result.state, 'EVIDENCE_SELECTED'); assert.equal(result.matches.length, 2);
  assert.equal(result.role_facts_inferred, false); assert.equal(result.complete_role_coverage, false);
  for (const row of result.matches) for (const reason of row.reasons) {
    assert.equal(args.admission.documentBytes.get('document:one').subarray(reason.start_byte, reason.end_byte).toString(), reason.matched_text);
  }
  const context = persistentSourceContext({ ...args, input: { ...args.input, persistent_source_evidence: result.persistent_source_evidence },
    currentSourceUnitId: 'unit:2', verifyQuotation });
  assert.deepEqual(context.sources.map(s => s.evidence.quotation), args.admission.sourceUnits.slice(0, 2).map(u => u.text));
});
test('future role evidence stays withheld and no match means unknown, not resolved', () => {
  const args = fixture(['Representatives met.', 'Later, the chief executive officer joined.']);
  const result = selectRoleSourceEvidence(args);
  assert.equal(persistentSourceContext({ ...args, input: { ...args.input, persistent_source_evidence: result.persistent_source_evidence },
    currentSourceUnitId: 'unit:0', verifyQuotation }), undefined);
  const empty = selectRoleSourceEvidence(fixture(['Representatives and directors discussed terms.']));
  assert.equal(empty.state, 'NO_MATCH_ROLE_UNKNOWN'); assert.equal(empty.persistent_source_evidence, null);
});
test('all matches are retained in overflow receipt but no partial selection is offered', () => {
  const args = fixture(['A is the Chief Executive Officer.', 'B is the Chief Financial Officer.']);
  for (const limits of [{ max_context_items: 1 }, { max_context_bytes: 100 }]) {
    const result = selectRoleSourceEvidence({ ...args, profile: { ...profile, limits: { ...profile.limits, ...limits } } });
    assert.equal(result.state, 'OVERFLOW_REFUSED'); assert.equal(result.matches.length, 2);
    assert.equal(result.persistent_source_evidence, null);
  }
});
test('source tampering, foreign selection and altered unmatched source refuse', () => {
  for (const mutate of [a => { a.admission.sourceUnits[0].text = 'Changed'; },
    a => { a.admission.documentBytes.set('document:one', Buffer.from('changed')); },
    a => { a.input.ordered_section.document_id = 'foreign'; },
    a => { a.admission.sourceUnits[1].text = 'Changed unmatched unit'; }]) {
    const args = fixture(['A is Chief Executive Officer.', 'Other discussion.']); mutate(args);
    assert.throws(() => selectRoleSourceEvidence(args), /SOURCE_MISMATCH/);
  }
});
test('adviser-definition retrieval excludes bare representatives and preserves exact wording', () => {
  const result = selectRoleSourceEvidence(fixture(['The company retained its financial adviser.',
    'Representatives of the adviser attended.', 'The firm acted as legal counsel.']));
  assert.deepEqual(result.matches.map(row => row.sequence_index), [0, 2]);
  assert(result.matches.every(row => row.reasons.every(r => r.rule === 'adviser_definition')));
});
test('duplicate selected source identity refuses before a usable retrieval selection is returned', () => {
  const args = fixture(['A is Chief Executive Officer.', 'Other discussion.']);
  args.input.ordered_section.source_unit_ids.push('unit:0');
  assert.throws(() => selectRoleSourceEvidence(args), /ROLE_SOURCE_RETRIEVAL_SECTION_REQUIRED/);
});

test('explicit extended retrieval includes general leadership titles without changing original identities', () => {
  const { SCHEMA, EXTENDED_SCHEMA } = require('../lib/storylines/role-source-evidence-selection');
  const args = fixture(['Belloni, Group Managing Director of Parent, met Farah, Chairman of the Board.',
    'The former president of Oldco attended.', 'The chair of the board called the adviser.',
    'Representatives discussed the proposal.']);
  const original = selectRoleSourceEvidence(args);
  assert.deepEqual(selectRoleSourceEvidence({ ...args, retrievalVersion: SCHEMA }), original);
  assert.equal(original.state, 'NO_MATCH_ROLE_UNKNOWN');
  const extended = selectRoleSourceEvidence({ ...args, retrievalVersion: EXTENDED_SCHEMA });
  assert.equal(extended.schema, EXTENDED_SCHEMA);
  assert.deepEqual(extended.matches.map(row => row.sequence_index), [0, 1, 2]);
  assert.notEqual(extended.selection_id, original.selection_id);
  assert.equal(extended.role_facts_inferred, false);
  assert.equal(extended.complete_role_coverage, false);
  const context = persistentSourceContext({ ...args, input: { ...args.input,
    persistent_source_evidence: extended.persistent_source_evidence },
    currentSourceUnitId: 'unit:1', verifyQuotation });
  assert.equal(context.sources.length, 1);
  assert.equal(context.sources[0].evidence.quotation, args.admission.sourceUnits[0].text);
  const overflow = selectRoleSourceEvidence({ ...args, retrievalVersion: EXTENDED_SCHEMA,
    profile: { ...profile, limits: { ...profile.limits, max_context_items: 1 } } });
  assert.equal(overflow.state, 'OVERFLOW_REFUSED');
  assert.equal(overflow.persistent_source_evidence, null);
  assert.throws(() => selectRoleSourceEvidence({ ...args, retrievalVersion: 'unknown' }), /VERSION_INVALID/);
});

const fs = require('node:fs');
const path = require('node:path');
const saved = path.resolve(__dirname, '../.extract-runs/inphi-role-source-evidence-preparation-20261019');
const diagnostic = path.resolve(__dirname, '../.extract-runs/inphi-automatic-role-delivery-diagnostic-20261019');
test('actual automatic-context response retains buyer and target positions, reported premium and unresolved Board timing',
  { skip: !fs.existsSync(path.join(diagnostic, 'source-review.json')) }, () => {
    const read = name => JSON.parse(fs.readFileSync(path.join(diagnostic, name)));
    const hash = bytes => createHash('sha256').update(bytes).digest('hex');
    const review = read('source-review.json'), prepared = read('prepared.json'), checked = read('checked.json');
    for (const [name, expected] of Object.entries(review.input_hashes)) assert.equal(hash(fs.readFileSync(path.join(diagnostic, name))), expected);
    for (const [file, expected] of Object.entries(prepared.input_hashes)) assert.equal(hash(fs.readFileSync(file)), expected);
    assert.equal(checked.candidates.length, 4);
    const bid = checked.candidates.find(c => c.concept_id === 'bid.proposal');
    const position = checked.candidates.find(c => c.concept_id === 'negotiation.event');
    const premium = checked.candidates.find(c => c.concept_id === 'process.consideration_calculation');
    assert.equal(bid.value.bidder, 'Marvell'); assert.match(bid.value.consideration, /152\.00/); assert(!bid.value.consideration.includes('168'));
    assert.equal(position.value.position_owner, 'Dr. Tamer'); assert.match(position.value.disclosed_position, /168\.00.*40%.*60%/);
    assert.equal(premium.value.result_amount, '33'); assert.equal(premium.value.result_origin, 'SOURCE_REPORTED');
    assert.match(premium.value.reported_result_text, /approximately 33%.*October 6, 2020/); assert.equal(premium.value.formula, null);
    assert.equal(premium.value.related_event_references[0].evidence_span_id, bid.evidence.evidence_span_id);
    assert(!checked.candidates.some(c => c.concept_id === 'governance.decision'));
    assert(checked.unresolved_references.some(r => r.reference_text === 'prior direction from the Inphi Board' && r.state === 'UNRESOLVED'));
    assert.equal(review.native_calls, 1); assert.equal(review.selected_candidates, 0); assert.equal(prepared.simulated_empty_prefix_units, 33);
  });
test('saved Inphi preparation reaches ordinary source33 with exact source2 roles and no future source69',
  { skip: !fs.existsSync(path.join(saved, 'preparation.json')) }, async () => {
    const read = name => JSON.parse(fs.readFileSync(path.join(saved, name)));
    const receipt = read('preparation.json');
    const hash = bytes => createHash('sha256').update(bytes).digest('hex');
    assert.equal(hash(fs.readFileSync(receipt.source_file)), receipt.source_sha256);
    assert.equal(hash(fs.readFileSync(path.join(saved, 'selection.json'))), receipt.selection_sha256);
    assert.equal(hash(fs.readFileSync(path.join(saved, 'retrieval.json'))), receipt.retrieval_sha256);
    const loaded = require('../lib/storylines/local-source-bundle').loadLocalSourceBundle({ directory: path.dirname(receipt.source_file) });
    const { bundle } = loaded;
    let captured;
    const provider = require('../lib/storylines/phase1a-model-provider').createModelProvider({ provider: 'offline-test', model: 'none',
      complete: async request => {
        if (request.sequence_index === 33) { captured = request; throw new Error('OFFLINE_CAPTURE_COMPLETE'); }
        return { candidates: [], unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
      } });
    const engine = require('../lib/storylines/phase1a-analysis').createPhase1AAnalysis({ sourceCore: loaded.sourceCore, provider, extractionProfile: profile });
    const input = { transaction_id: bundle.transaction_id, admission_set_id: bundle.admission_set_id,
      extraction_profile_id: profile.profile_id, extraction_prompt_version: '1.3.0', ordered_section: bundle.ordered_section,
      persistent_source_evidence: read('selection.json'), idempotency_key: 'offline-automatic-role-delivery' };
    const started = await engine.startStorylineAnalysis(input);
    await engine.resumeStorylineAnalysis(started.analysis_run_id);
    assert(captured);
    const sources = captured.section_context.prior_source_evidence.sources;
    const role = bundle.source_units.find(u => u.source_unit_id === bundle.ordered_section.source_unit_ids[2]);
    assert.equal(sources.find(s => s.evidence.source_unit_id === role.source_unit_id).evidence.quotation, role.text);
    assert.deepEqual(sources.map(s => bundle.ordered_section.source_unit_ids.indexOf(s.evidence.source_unit_id)), [2, 17, 19, 31]);
    assert.equal(captured.section_context.candidates.length, 0);
    assert.equal(receipt.provider_calls, 0); assert.equal(receipt.run_started, false);
    assert.throws(() => require('../scripts/experiments/prepare-role-source-evidence.cjs').prepare(path.dirname(receipt.source_file), saved), /NEW_ABSOLUTE_DESTINATION_REQUIRED/);
  });
