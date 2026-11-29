const { contentId } = require('./phase0-analysis');
const { verifyQuotation } = require('./phase1a-analysis');
const { isDeepStrictEqual } = require('node:util');
const { sha256 } = require('./utf8-coordinates');

function checkedIdentity(candidate) {
  if (!candidate?.producer_model_run_id || !candidate.extraction_profile_id || !candidate.extraction_profile_version) return false;
  const keys = ['concept_id', 'value', 'document_id', 'source_unit_id', 'evidence', 'producer_model_run_id',
    'extraction_profile_id', 'extraction_profile_version'];
  if (Object.hasOwn(candidate, 'field_evidence')) keys.push('field_evidence');
  return contentId('candidate', Object.fromEntries(keys.map(key => [key, candidate[key]]))) === candidate.candidate_id;
}

function proposeMissingMeetingContext({ currentCandidate, currentSourceUnit, currentSequenceIndex, contextPacket,
  canonicalBytes, sourceUnits, candidateRecords }) {
  const candidate = currentCandidate, unit = currentSourceUnit;
  if (!Buffer.isBuffer(canonicalBytes) || !Array.isArray(sourceUnits) || !Array.isArray(candidateRecords)
    || !checkedIdentity(candidate)) return null;
  const canonicalUnit = source => source && Number.isSafeInteger(source.start_byte) && Number.isSafeInteger(source.end_byte)
    && source.start_byte >= 0 && source.end_byte <= canonicalBytes.length
    && canonicalBytes.subarray(source.start_byte, source.end_byte).toString('utf8') === source.text
    && sha256(canonicalBytes.subarray(source.start_byte, source.end_byte)) === source.text_sha256;
  if (!canonicalUnit(unit) || !sourceUnits.some(row => isDeepStrictEqual(row, unit))) return null;
  const recordMap = new Map();
  for (const record of candidateRecords) {
    if (!checkedIdentity(record) || (recordMap.has(record.candidate_id)
      && !isDeepStrictEqual(recordMap.get(record.candidate_id), record))) return null;
    recordMap.set(record.candidate_id, record);
  }
  if (!isDeepStrictEqual(recordMap.get(candidate.candidate_id), candidate)) return null;
  if (candidate?.concept_id !== 'governance.decision' || !candidate.candidate_id
    || !Number.isSafeInteger(currentSequenceIndex) || currentSequenceIndex < 1
    || candidate.source_unit_id !== unit?.source_unit_id || candidate.document_id !== unit?.document_id
    || candidate.evidence?.verification_state !== 'EXACT_UNIQUE_MATCH'
    || !isDeepStrictEqual(verifyQuotation(unit, candidate.evidence.quotation), candidate.evidence)
    || !Array.isArray(candidate.value?.related_event_references)
    || candidate.value.related_event_references.some(ref => ref.concept_id === 'meeting.occurrence')) return null;
  const used = new Set(Object.values(candidate.field_evidence || {})
    .filter(row => row?.origin === 'PRIOR_CONTEXT').flatMap(row => row.evidence_span_ids || []));
  const spans = (contextPacket?.adjacent_source_evidence?.sources || []).filter(row => {
    const evidence = row.evidence;
    const source = sourceUnits.find(unit => unit.source_unit_id === row.source_unit_id);
    return evidence?.verification_state === 'EXACT_UNIQUE_MATCH' && used.has(evidence.evidence_span_id)
      && row.document_id === unit.document_id && evidence.document_id === row.document_id
      && row.source_unit_id === evidence.source_unit_id && evidence.end_byte <= unit.start_byte
      && canonicalUnit(source) && source.document_id === row.document_id
      && isDeepStrictEqual(verifyQuotation(source, evidence.quotation), evidence);
  });
  const matches = [];
  const seen = new Map();
  for (const meeting of contextPacket?.candidates || []) {
    if (meeting.concept_id !== 'meeting.occurrence' || !meeting.candidate_id
      || !Number.isSafeInteger(meeting.sequence_index) || meeting.sequence_index >= currentSequenceIndex) continue;
    const identity = contentId('meeting-context-candidate', meeting);
    if (seen.has(meeting.candidate_id) && seen.get(meeting.candidate_id) !== identity) return null;
    seen.set(meeting.candidate_id, identity);
    const original = recordMap.get(meeting.candidate_id);
    if (!original || original.concept_id !== meeting.concept_id
      || !isDeepStrictEqual(original.value, meeting.value) || !isDeepStrictEqual(original.evidence, meeting.evidence)) continue;
    const evidence = meeting.evidence;
    if (evidence?.verification_state !== 'EXACT_UNIQUE_MATCH' || evidence.document_id !== unit.document_id
      || evidence.source_unit_id !== meeting.source_unit_id) continue;
    for (const span of spans) {
      if (span.source_unit_id !== evidence.source_unit_id || evidence.start_byte < span.evidence.start_byte
        || evidence.end_byte > span.evidence.end_byte) continue;
      const source = sourceUnits.find(unit => unit.source_unit_id === span.source_unit_id);
      if (!isDeepStrictEqual(verifyQuotation(source, evidence.quotation), evidence)) continue;
      matches.push({ meeting_candidate_id: meeting.candidate_id, meeting_candidate_digest: contentId('meeting-context-candidate', meeting),
        meeting_evidence_span_id: evidence.evidence_span_id, prior_span_id: span.evidence.evidence_span_id });
    }
  }
  const unique = [...new Map(matches.map(row => [JSON.stringify(row), row])).values()]
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  if (!unique.length) return null;
  const body = { schema: 'missing-meeting-context-warning/1.0.0', state: 'PROPOSED_FOLLOW_UP',
    code: 'POSSIBLE_OMITTED_MEETING_CONTEXT', candidate_id: candidate.candidate_id,
    candidate_digest: contentId('meeting-context-current-candidate', candidate),
    current_evidence_span_id: candidate.evidence.evidence_span_id,
    context_digest: contentId('meeting-context-supplied-context', contextPacket),
    possible_meetings: unique, target_count: new Set(unique.map(row => row.meeting_candidate_id)).size,
    relationship_established: false, acceptance: false };
  return { warning_id: contentId('missing-meeting-context-warning', body), ...body };
}

module.exports = { proposeMissingMeetingContext };
