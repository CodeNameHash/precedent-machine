'use strict';
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {contentId}=require('../storylines/phase0-analysis');
const {verifyReportedOccurrenceSource,REPORTED_OCCURRENCE_PROCESS_PROFILE}=require('../storylines/phase2-reported-occurrence-profile');
const VERSION='combined-reported-occurrence-source/1';
const RECENT_VERSION='combined-reported-occurrence-source/2';
const OWNER_CONTEXT_VERSION='combined-reported-occurrence-source/3';
const sha=x=>createHash('sha256').update(x).digest('hex');
function verifyCombinedReportedOccurrence({fact_account,record,context}){
  assert([VERSION,RECENT_VERSION,OWNER_CONTEXT_VERSION].includes(context?.version),'COMBINED_REPORTED_OCCURRENCE_CONTEXT_REQUIRED');
  const profile=context.version===OWNER_CONTEXT_VERSION
    ?require('../storylines/phase2-dedicated-meeting-owner-profile').DEDICATED_MEETING_OWNER_PROCESS_PROFILE
    :context.version===RECENT_VERSION
    ?require('../storylines/phase2-recent-meeting-occurrence-profile').RECENT_MEETING_OCCURRENCE_PROCESS_PROFILE
    :REPORTED_OCCURRENCE_PROCESS_PROFILE;
  const {analysis_snapshot:snapshot,canonical_bytes:bytes,source_units:units}=context;
  const {analysis_snapshot_id:snapshotId,...body}=snapshot||{};
  assert.equal(snapshotId,contentId('analysis-snapshot',body),'COMBINED_REPORTED_OCCURRENCE_SNAPSHOT_CHANGED');
  const binding=fact_account.source_binding,range=binding.background_range;
  assert.equal(snapshotId,binding.analysis_snapshot_id,'COMBINED_REPORTED_OCCURRENCE_SNAPSHOT_CHANGED');
  assert.deepEqual(snapshot.extraction_profile,profile);
  assert.deepEqual(units,snapshot.source_units);
  assert(Buffer.isBuffer(bytes)&&sha(bytes)===binding.canonical_sha256,'COMBINED_REPORTED_OCCURRENCE_SOURCE_CHANGED');
  assert(Number.isSafeInteger(range.start_byte)&&Number.isSafeInteger(range.end_byte)&&range.start_byte>=0
    &&range.end_byte>range.start_byte&&range.end_byte<=bytes.length);
  assert.equal(sha(bytes.subarray(range.start_byte,range.end_byte)),range.text_sha256);
  const candidates=snapshot.candidates.filter(c=>c.candidate_id===record.record_ref.record_id);
  assert.equal(candidates.length,1);
  const candidate=candidates[0];
  assert.equal(candidate.concept_id,'process.consideration_calculation');
  assert.equal(candidate.extraction_profile_version,profile.version);
  assert.deepEqual(candidate.value,record.record.value,'COMBINED_REPORTED_OCCURRENCE_VALUE_CHANGED');
  const selected=units.filter(u=>range.source_unit_ids.includes(u.source_unit_id));
  assert.deepEqual(selected.map(u=>u.source_unit_id),range.source_unit_ids);
  assert.equal(new Set(range.source_unit_ids).size,range.source_unit_ids.length);
  const unit=selected.find(u=>u.source_unit_id===candidate.source_unit_id);
  assert(unit&&unit.document_id===binding.document_id);
  const proofUnits=selected.map(({source_unit_id,start_byte,end_byte,text_sha256})=>({source_unit_id,start_byte,end_byte,text_sha256}));
  let background={start_byte:range.start_byte,end_byte:range.end_byte,units:proofUnits};
  if(context.reported_result_background!==undefined){
    const expected={start_byte:Math.min(...proofUnits.map(row=>row.start_byte)),end_byte:Math.max(...proofUnits.map(row=>row.end_byte)),units:proofUnits};
    assert.deepEqual(context.reported_result_background,expected,'COMBINED_REPORTED_OCCURRENCE_BACKGROUND_CHANGED');
    background=expected;
  }
  const proof=verifyReportedOccurrenceSource({value:candidate.value,source_unit:unit,canonical_bytes:bytes,
    process_contract_version:profile.process_contract_version,
    expected_source:{document_id:binding.document_id,source_unit_id:unit.source_unit_id,canonical_sha256:binding.canonical_sha256,
      selected_background:background}});
  assert.deepEqual(proof,candidate.reported_result_proof,'COMBINED_REPORTED_OCCURRENCE_PROOF_CHANGED');
  const evidence=fact_account.evidence_catalog.filter(e=>record.selected_evidence_span_ids.includes(e.evidence_span_id)
    &&e.evidence_span_id===candidate.evidence.evidence_span_id);
  assert.equal(evidence.length,1);
  const span=evidence[0];
  for(const key of ['document_id','source_unit_id','start_byte','end_byte','quotation'])assert.deepEqual(span[key],candidate.evidence[key]);
  assert(span.source_unit_id===unit.source_unit_id&&span.start_byte>=unit.start_byte&&span.end_byte<=unit.end_byte
    &&span.end_byte>span.start_byte&&bytes.subarray(span.start_byte,span.end_byte).toString()===span.quotation);
  assert(span.start_byte<=proof.sentence_start_byte&&span.end_byte>=proof.sentence_start_byte+Buffer.byteLength(candidate.value.reported_result_text));
  return {proof,evidence_span_ids:[span.evidence_span_id]};
}
module.exports={VERSION,RECENT_VERSION,OWNER_CONTEXT_VERSION,verifyCombinedReportedOccurrence};
