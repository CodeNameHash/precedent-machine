const test = require('node:test'), assert = require('node:assert/strict');
const { verifyQuotation } = require('../lib/storylines/phase1a-analysis');
const { proposeMissingMeetingContext } = require('../lib/storylines/missing-meeting-context-warning');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { sha256 } = require('../lib/storylines/utf8-coordinates');
function seal(candidate) {
  candidate.producer_model_run_id = 'model:test'; candidate.extraction_profile_id = 'profile:test'; candidate.extraction_profile_version = '1';
  const { candidate_id, ...body } = candidate; candidate.candidate_id = contentId('candidate', body); return candidate;
}
function fixture() {
  const prior = { source_unit_id: 'prior', document_id: 'doc', start_byte: 0,
    text: 'Morning meeting. Later meeting. The Board approved' };
  const unit = { source_unit_id: 'current', document_id: 'doc', start_byte: 100, text: 'the agreement.' };
  for (const source of [prior, unit]) { source.end_byte = source.start_byte + Buffer.byteLength(source.text); source.text_sha256 = sha256(Buffer.from(source.text)); }
  const canonicalBytes = Buffer.alloc(unit.end_byte, 32); Buffer.from(prior.text).copy(canonicalBytes); Buffer.from(unit.text).copy(canonicalBytes, unit.start_byte);
  const span = verifyQuotation(prior, prior.text);
  const candidate = { candidate_id: 'decision', concept_id: 'governance.decision', source_unit_id: 'current',
    document_id: 'doc', evidence: verifyQuotation(unit, unit.text),
    value: { decision_date: '2025-01-01', related_event_references: [] },
    field_evidence: { decision_date: { origin: 'PRIOR_CONTEXT', evidence_span_ids: [span.evidence_span_id] } } };
  seal(candidate);
  const meetings = ['Morning meeting.', 'Later meeting.'].map(quote => seal({ concept_id: 'meeting.occurrence',
    source_unit_id: 'prior', document_id: 'doc', value: { meeting_date: '2025-01-01', meeting_label: quote }, evidence: verifyQuotation(prior, quote) }));
  const context = { adjacent_source_evidence: { sources: [{ source_unit_id: 'prior', document_id: 'doc', evidence: span }] },
    candidates: meetings.map(row => ({ ...structuredClone(row), sequence_index: 1 })) };
  return { currentCandidate: candidate, currentSourceUnit: unit, currentSequenceIndex: 2, contextPacket: context,
    canonicalBytes, sourceUnits: [prior, unit], candidateRecords: [candidate, ...meetings] };
}
test('binds current record and each possible meeting without choosing by date or changing coverage', () => {
  const input = fixture(), before = JSON.stringify(input), warning = proposeMissingMeetingContext(input);
  assert.equal(warning.target_count, 2); assert.equal(warning.relationship_established, false);
  assert.equal(warning.state, 'PROPOSED_FOLLOW_UP'); assert.equal(warning.candidate_id, input.currentCandidate.candidate_id);
  assert.equal(JSON.stringify(input), before); assert.equal(warning.acceptance, false);
  input.currentCandidate.value.decision_date = 'unknown';
  seal(input.currentCandidate);
  assert.equal(proposeMissingMeetingContext(input).target_count, 2);
  assert.notEqual(proposeMissingMeetingContext(input).warning_id, warning.warning_id);
});
test('does not flag an existing meeting reference or unused prior passage', () => {
  const linked = fixture(); linked.currentCandidate.value.related_event_references = [{ concept_id: 'meeting.occurrence' }];
  assert.equal(proposeMissingMeetingContext(linked), null);
  const unused = fixture(); unused.currentCandidate.field_evidence = {};
  assert.equal(proposeMissingMeetingContext(unused), null);
});
test('refuses foreign, changed, future and unrelated source evidence', () => {
  for (const mutate of [
    x => { x.currentCandidate.source_unit_id = 'foreign'; },
    x => { x.currentSourceUnit.text = 'changed'; },
    x => { x.contextPacket.adjacent_source_evidence.sources[0].document_id = 'foreign'; },
    x => { x.contextPacket.adjacent_source_evidence.sources[0].evidence.quotation += 'changed'; },
    x => { x.contextPacket.candidates.forEach(c => { c.sequence_index = 2; }); },
    x => { x.contextPacket.candidates.forEach(c => { c.evidence.quotation = 'changed'; }); },
    x => { x.contextPacket.candidates.forEach(c => { c.source_unit_id = 'other'; }); }
  ]) { const input = fixture(); mutate(input); assert.equal(proposeMissingMeetingContext(input), null); }
});
test('is deterministic and does not multiply duplicate identical targets', () => {
  const input = fixture(), original = proposeMissingMeetingContext(input);
  input.contextPacket.candidates.push(structuredClone(input.contextPacket.candidates[0]));
  const warning = proposeMissingMeetingContext(input);
  assert.equal(warning.target_count, 2); assert.deepEqual(warning.possible_meetings, original.possible_meetings);
  assert.deepEqual(proposeMissingMeetingContext(input), warning);
  input.contextPacket.candidates.at(-1).value.meeting_label = 'Conflicting label';
  assert.equal(proposeMissingMeetingContext(input), null);
});

test('rejects a resealed forged prior quotation and an invented meeting identity', () => {
  const forged = fixture(), source = { ...forged.sourceUnits[0], text: 'Invented meeting.' };
  const evidence = verifyQuotation(source, source.text);
  forged.contextPacket.adjacent_source_evidence.sources[0].evidence = evidence;
  forged.currentCandidate.field_evidence.decision_date.evidence_span_ids = [evidence.evidence_span_id];
  seal(forged.currentCandidate);
  assert.equal(proposeMissingMeetingContext(forged), null);
  const invented = fixture(); invented.contextPacket.candidates.forEach(row => { row.candidate_id = 'candidate:invented'; });
  assert.equal(proposeMissingMeetingContext(invented), null);
});
