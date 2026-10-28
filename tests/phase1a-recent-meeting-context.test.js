const test = require('node:test');
const assert = require('node:assert/strict');
const { reconstructSectionContext } = require('../lib/storylines/phase1a-section-context');
const { sha256 } = require('../lib/storylines/utf8-coordinates');

function fixture(middle = ['43', 'TABLE OF CONTENTS\u200b']) {
  let offset = 0;
  const sourceUnits = ['Old meeting.', 'The board held a meeting.', ...middle, 'Counsel then addressed the board.']
    .map((text, index) => {
      const start = offset; offset += Buffer.byteLength(text) + 1;
      return { source_unit_id: `unit:${index}`, document_id: 'document', start_byte: start,
        end_byte: offset - 1, text, text_sha256: sha256(Buffer.from(text)) };
    });
  const candidate = (id, index, concept, value) => ({ candidate_id: id, concept_id: concept, value,
    source_unit_id: sourceUnits[index].source_unit_id, evidence: { document_id: 'document',
      source_unit_id: sourceUnits[index].source_unit_id, evidence_span_id: `e:${id}`,
      quotation: sourceUnits[index].text, verification_state: 'EXACT_UNIQUE_MATCH' } });
  const unitResults = Object.fromEntries(sourceUnits.slice(0, -1).map(u => [u.source_unit_id, { candidates: [] }]));
  unitResults['unit:0'].candidates.push(candidate('old', 0, 'meeting.occurrence', { meeting_label: 'Counsel' }));
  unitResults['unit:1'].candidates.push(candidate('recent', 1, 'meeting.occurrence', { meeting_label: 'Board meeting' }));
  unitResults['unit:1'].candidates.push(candidate('attendance', 1, 'meeting.attendance', {
    attendee_name: 'Counsel', meeting_reference: { kind: 'CANDIDATE', candidate_id: 'recent',
      concept_id: 'meeting.occurrence', evidence_span_id: 'e:recent' } }));
  return { sourceUnits, manifest: { section_manifest_id: 'manifest', units: sourceUnits.map((u, i) => {
    const { text, ...rest } = u; return { ...rest, sequence_index: i };
  }) }, unitResults, nextSequenceIndex: sourceUnits.length - 1, currentUnit: sourceUnits.at(-1),
  selectorVersion: 'ordered-section-context/3.2.0', limits: { max_context_items: 2, max_context_bytes: 20000 } };
}

test('recent owner crosses only verified furniture and preserves exact values and dependency identity', () => {
  const input = fixture(); input.limits.max_context_items = 3; const result = reconstructSectionContext(input);
  assert.equal(result.packet.candidates[0].candidate_id, 'recent');
  assert.deepEqual(result.packet.candidates[0].value, input.unitResults['unit:1'].candidates[0].value);
  assert.equal(result.packet.candidates.find(c => c.candidate_id === 'attendance')?.value.meeting_reference.candidate_id, 'recent');
  assert.equal(result.packet.candidates[0].value.meeting_reference, undefined);
  assert.equal(reconstructSectionContext(fixture(Array(8).fill('43'))).packet.candidates[0].candidate_id, 'recent');
});

test('tied recent owners are included without choosing, with explicit refusal if all cannot fit', () => {
  const input = fixture(); const another = structuredClone(input.unitResults['unit:1'].candidates[0]);
  another.candidate_id = 'second'; another.evidence.evidence_span_id = 'e:second';
  input.unitResults['unit:1'].candidates.push(another);
  assert.deepEqual(reconstructSectionContext(input).packet.candidates.map(c => c.candidate_id).sort(), ['recent', 'second']);
  input.limits.max_context_items = 1;
  assert.throws(() => reconstructSectionContext(input), /RECENT_MEETING_CONTEXT_BOUND_EXCEEDED/);
});

test('substantive intervening text is not furniture even when extraction is empty', () => {
  for (const text of ['The parties executed a contract.', '', '43 parties were contacted.', 'Table of contents discussed.']) {
    const input = fixture([text]); input.limits.max_context_items = 1;
    assert.equal(reconstructSectionContext(input).packet.candidates[0]?.candidate_id, 'old');
  }
  const input = fixture(); input.unitResults['unit:1'].candidates = [];
  assert.equal(reconstructSectionContext(input).packet.candidates[0].candidate_id, 'old');
  for (const field of ['candidates', 'unresolved_references']) {
    const numeric = fixture(['43']); numeric.limits.max_context_items = 1;
    numeric.unitResults['unit:2'][field] = field === 'candidates'
      ? [{ ...structuredClone(numeric.unitResults['unit:0'].candidates[0]), candidate_id: 'numeric',
        source_unit_id: 'unit:2', concept_id: 'process.aggregate_activity', value: { reported_count: 43 } }]
      : [{ unresolved_reference_id: 'numeric-reference', reference_text: '43', state: 'UNRESOLVED' }];
    assert.ok(!reconstructSectionContext(numeric).packet.candidates.some(c => c.candidate_id === 'recent'));
  }
});

test('missing, changed, reordered or foreign canonical source inputs refuse', () => {
  for (const change of [x => delete x.sourceUnits, x => x.sourceUnits.pop(),
    x => { x.sourceUnits[2].text = '44'; }, x => { x.sourceUnits[2].document_id = 'foreign'; },
    x => { x.sourceUnits[2].start_byte++; }, x => { x.sourceUnits.reverse(); }]) {
    const input = fixture(); change(input);
    assert.throws(() => reconstructSectionContext(input), /RECENT_MEETING_SOURCE_/);
  }
  const input = fixture(); input.limits.max_context_bytes = 100;
  assert.throws(() => reconstructSectionContext(input), /RECENT_MEETING_CONTEXT_BOUND_EXCEEDED/);
});
test('filtered proof-held candidates still make a numeric passage substantive', () => {
  const input = fixture(['43']);
  input.limits.max_context_items = 1;
  input.originalUnitResults = structuredClone(input.unitResults);
  input.originalUnitResults['unit:2'].candidates.push({
    candidate_id: 'held-numeric', disposition_reason: 'REPORTED_OCCURRENCE_UNVERIFIED:REPORTED_OCCURRENCE_PERCENT_AMBIGUOUS'
  });
  const result = reconstructSectionContext(input);
  assert.deepEqual(result.packet.candidates.map(row => row.candidate_id), ['old']);
  assert(!JSON.stringify(result.packet).includes('held-numeric'));
  const changed = structuredClone(input);
  changed.originalUnitResults['unit:1'].candidates[0].value.meeting_label = 'Changed';
  assert.throws(() => reconstructSectionContext(changed), /RECENT_MEETING_ORIGINAL_RESULTS_MISMATCH/);
  assert.throws(() => reconstructSectionContext({ ...input, sourceUnits: undefined,
    selectorVersion: 'ordered-section-context/2.0.0' }), /RECENT_MEETING_SOURCE_INPUT_UNSUPPORTED/);
});

test('legacy selectors retain their output and reject the new source input', () => {
  for (const selectorVersion of ['ordered-section-context/2.0.0', 'ordered-section-context/3.0.0', 'ordered-section-context/3.1.0']) {
    const input = fixture(); input.selectorVersion = selectorVersion;
    assert.throws(() => reconstructSectionContext(input), /RECENT_MEETING_SOURCE_INPUT_UNSUPPORTED/);
    delete input.sourceUnits;
    const before = reconstructSectionContext(input);
    assert.deepEqual(before.packet.candidates.map(c => c.candidate_id), {
      'ordered-section-context/2.0.0': ['attendance', 'old'],
      'ordered-section-context/3.0.0': ['recent', 'attendance'],
      'ordered-section-context/3.1.0': ['old', 'recent']
    }[selectorVersion]);
    assert.deepEqual(reconstructSectionContext(structuredClone(input)), before);
  }
});

test('saved source68 keeps old request exact and includes the exact June6 owner only with3.2', t => {
  const fs = require('node:fs'), path = require('node:path');
  const base = path.resolve(__dirname, '../.extract-runs/qts-capacity-profile211-prompt14-proof-processing-20261019-v1');
  const file = path.join(base, 'batches/2/3ae7bb349f33e6efd89b74e1880343bcfcfd4d85ffe5d293239ebd1d1102fbf1.request.json');
  if (!fs.existsSync(file)) return t.skip('Local saved pilot is absent; portable cases run separately.');
  const run = require('../lib/storylines/phase1a-store').createFilePhase1AStore({ directory: path.join(base, 'work/analysis'), readOnly: true }).listRuns()[0];
  const original = JSON.parse(fs.readFileSync(file));
  const { bundle } = require('../lib/storylines/local-source-bundle').loadLocalSourceBundle({ directory: path.join(base, 'work') });
  const input = { manifest: { ...run.section_manifest, prior_source_evidence: original.section_context.prior_source_evidence },
    unitResults: Object.fromEntries(Object.entries(run.unit_results).map(([id, result]) => [id, { ...result,
      candidates: result.candidates.filter(c => !c.disposition_reason?.startsWith('REPORTED_OCCURRENCE_UNVERIFIED:')) }])),
    nextSequenceIndex: 68, currentUnit: original.source_unit, limits: run.extraction_profile.limits };
  const historical = require(path.join(base, 'runtime/lib/storylines/phase1a-section-context.js'));
  for (const selectorVersion of ['ordered-section-context/2.0.0', 'ordered-section-context/3.0.0', 'ordered-section-context/3.1.0']) {
    assert.deepEqual(reconstructSectionContext({ ...input, selectorVersion }), historical.reconstructSectionContext({ ...input, selectorVersion }));
  }
  const old = reconstructSectionContext({ ...input, selectorVersion: 'ordered-section-context/2.0.0' });
  assert.deepEqual(old.packet, original.section_context);
  assert.deepEqual(old.checkpoint, original.preceding_context_checkpoint);
  const current = reconstructSectionContext({ ...input, selectorVersion: 'ordered-section-context/3.2.0', sourceUnits: bundle.source_units });
  const owner = current.packet.candidates.find(c => c.candidate_id === 'candidate:9d70e828a97992a850ea73b4873a31a8ff9ac3fef668093e37bbae793d404907');
  assert.ok(owner);
  const savedOwner = run.unit_results[owner.source_unit_id].candidates.find(c => c.candidate_id === owner.candidate_id);
  assert.deepEqual(owner.value, savedOwner.value); assert.deepEqual(owner.evidence, savedOwner.evidence);
  assert.equal(current.packet.delivery_summary.mandatory_items_omitted, 0);
  const request = { ...original, section_context: current.packet, preceding_context_checkpoint: current.checkpoint };
  request.request_digest = require('../lib/storylines/phase1a-model-provider').modelRequestDigest(request);
  assert.ok(Buffer.byteLength(JSON.stringify(request)) <= 131072);
  assert.ok(Buffer.byteLength(JSON.stringify(current.packet)) <= 65536);
});
