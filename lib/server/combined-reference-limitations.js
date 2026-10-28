'use strict';
const {createHash}=require('node:crypto');
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const clone=value=>structuredClone(value);
const fail=code=>{throw Error('COMBINED_REFERENCE_LIMITATIONS_'+code);};

function buildCombinedReferenceLimitations({snapshot,fact_account:facts,source_units:units,canonical_bytes:bytes,draft_correction_input=null}={}) {
  if(!snapshot||!facts||!Array.isArray(units)||!Buffer.isBuffer(bytes))fail('INPUT_INVALID');
  const {analysis_snapshot_id:snapshotId,...snapshotBody}=snapshot,{account_id:accountId,...factBody}=facts;
  if(contentId('analysis-snapshot',snapshotBody)!==snapshotId||contentId('combined-fact-account',factBody)!==accountId
    ||facts.source_binding?.analysis_snapshot_id!==snapshotId)fail('ACCOUNT_BINDING_INVALID');
  const binding=facts.source_binding,range=binding.background_range;
  const document=snapshot.documents.filter(d=>d.document_id===binding.document_id);
  if(document.length!==1||document[0].canonical_sha256!==sha(bytes)||binding.canonical_sha256!==sha(bytes)
    ||document[0].canonical_byte_derivation?.canonical_byte_length!==bytes.length)fail('SOURCE_DOCUMENT_INVALID');
  if(!range||!Number.isSafeInteger(range.start_byte)||!Number.isSafeInteger(range.end_byte)
    ||range.start_byte<0||range.end_byte<=range.start_byte||range.end_byte>bytes.length
    ||range.text_sha256!==sha(bytes.subarray(range.start_byte,range.end_byte))
    ||!equal(units.map(u=>u.source_unit_id),range.source_unit_ids))fail('SOURCE_SCOPE_INVALID');
  const savedUnits=new Map(snapshot.source_units.map(u=>[u.source_unit_id,u])),unitMap=new Map();
  for(const [index,unit] of units.entries()) {
    const saved=savedUnits.get(unit.source_unit_id);
    if(unit.index!==index||unitMap.has(unit.source_unit_id)||!saved||saved.document_id!==binding.document_id
      ||!Number.isSafeInteger(saved.start_byte)||!Number.isSafeInteger(saved.end_byte)
      ||saved.start_byte<range.start_byte||saved.end_byte>range.end_byte||saved.end_byte<=saved.start_byte
      ||unit.text!==bytes.subarray(saved.start_byte,saved.end_byte).toString('utf8'))fail('SOURCE_UNIT_INVALID');
    unitMap.set(unit.source_unit_id,{...saved,index});
  }
  const correctionApplication=draft_correction_input===null?null:require('./draft-correction-selection').verifiedDraftCorrectionApplication(facts,draft_correction_input);
  const correctedOriginal=new Map((correctionApplication?.fact_account.records||[])
    .filter(row=>row.draft_correction_lineage).map(row=>[row.record_ref.record_id,row.draft_correction_lineage.original_record_ref]));
  const selected=new Map(),original=new Map(snapshot.candidates.map(c=>[c.candidate_id,c]));
  const issues=new Map(snapshot.unresolved_references.map(issue=>[issue.unresolved_reference_id,issue]));
  const diagnosticSnapshots=new Set();
  for(const selection of correctionApplication?.selections||[]) {
    if(selection.correction.version!=='draft-meeting-detail-addition/1')continue;
    const diagnostic=selection.correction.model_snapshot;
    diagnosticSnapshots.add(diagnostic.analysis_snapshot_id);
    for(const candidate of diagnostic.candidates){
      if(original.has(candidate.candidate_id)&&!equal(original.get(candidate.candidate_id),candidate))fail('ADDITION_CANDIDATE_CHANGED');
      original.set(candidate.candidate_id,candidate);
    }
    for(const issue of diagnostic.unresolved_references||[]){
      if(!unitMap.has(issue.source_unit_id))fail('ADDITION_ISSUE_OUTSIDE_SOURCE');
      if(issues.has(issue.unresolved_reference_id)&&!equal(issues.get(issue.unresolved_reference_id),issue))fail('ADDITION_ISSUE_CHANGED');
      issues.set(issue.unresolved_reference_id,issue);
    }
  }
  for(const row of facts.records) {
    const predecessor=correctedOriginal.get(row.record_ref.record_id);
    const originalId=predecessor?.record_id||row.record_ref.record_id;
    const candidate=original.get(originalId);
    if(selected.has(originalId)||!candidate||candidate.concept_id!==(predecessor?.concept_id||row.record_ref.concept_id))fail('RECORD_BINDING_INVALID');
    selected.set(originalId,row);
  }
  const items=[],unbound=[],resolved=[],seen=new Set();
  const referenceCorrections=(snapshot.automated_source_corrections||[]).filter(c=>c.schema==='storylines-recorded-reference-correction/1.0.0');
  if(referenceCorrections.length)require('../storylines/automated-source-correction').assertAutomatedSourceCorrectionSnapshot(snapshot);
  for(const issue of issues.values()) {
    if(issue.state!=='UNRESOLVED')continue;
    const {unresolved_reference_id:issueId,evidence,state,...issueBody}=issue;
    const unit=unitMap.get(issue.source_unit_id);
    if(!unit)continue;
    if(seen.has(issueId)||contentId('unresolved-reference',issueBody)!==issueId
      ||typeof issue.reference_text!=='string'||!issue.reference_text.trim())fail('ISSUE_BINDING_INVALID');
    seen.add(issueId);
    if(!evidence)fail('EVIDENCE_INVALID');
    const {evidence_span_id:evidenceId,...evidenceBody}=evidence;
    if(evidenceId!==issue.evidence_span_id||contentId('evidence-span',evidenceBody)!==evidenceId
      ||evidence.document_id!==binding.document_id||issue.document_id!==binding.document_id
      ||evidence.source_unit_id!==unit.source_unit_id||evidence.verification_state!=='EXACT_UNIQUE_MATCH'
      ||!Number.isSafeInteger(evidence.start_byte)||!Number.isSafeInteger(evidence.end_byte)
      ||evidence.start_byte<unit.start_byte||evidence.end_byte>unit.end_byte||evidence.end_byte<=evidence.start_byte
      ||typeof evidence.quotation!=='string'||!Buffer.from(evidence.quotation).equals(bytes.subarray(evidence.start_byte,evidence.end_byte))
      ||evidence.quotation_sha256!==sha(Buffer.from(evidence.quotation)))fail('EVIDENCE_INVALID');
    const owner=issue.related_candidate_id||null;
    if(owner&&!original.has(owner))fail('ORIGINAL_OWNER_INVALID');
    const row=selected.get(owner),anchorIssue=issue.source_anchor_issue||null;
    const item={unresolved_reference_id:issueId,original_candidate_id:owner,related_record_ref:row?clone(row.record_ref):null,
      reference_text:issue.reference_text,source_index:unit.index,source_unit_id:unit.source_unit_id,evidence:clone(evidence),
      recorded_field:typeof anchorIssue?.field==='string'?anchorIssue.field:null,source_anchor_issue:clone(anchorIssue),
      current_selected_evidence:!!row&&row.selected_evidence_span_ids.includes(evidenceId),
      state:'RECORDED_UNRESOLVED_REQUIRES_SOURCE_CHECK',reference_list_complete:false};
    const selectedRevision=row&&referenceCorrections.length&&snapshot.revisions.find(r=>r.revision_id===row.record_ref.selected_revision_id);
    const correction=row&&referenceCorrections.find(c=>c.candidate_id===owner
      &&c.reference_resolution_provenance.source_review.unresolved_reference_id===issueId
      &&c.automated_source_correction_id===selectedRevision?.automated_source_correction_id);
    if(correction) {
      if(!equal(selectedRevision.proposed_value,row.record.value)||!equal(row.record.value[correction.field],correction.replacement_value))fail('SELECTED_CORRECTION_CHANGED');
      resolved.push({...item,state:'ORIGINAL_ISSUE_ADDRESSED_BY_SELECTED_REFERENCE_CORRECTION',reference_list_complete:'NOT_ASSERTED',
        selected_resolution:{automated_source_correction_id:correction.automated_source_correction_id,
          selected_revision_id:selectedRevision.revision_id,producer_model_run_id:correction.producer_model_run_id,
          model_request_digest:correction.model_request_digest,model_response_digest:correction.model_response_digest,
          resolution_id:correction.reference_resolution_provenance.resolution_id,field:correction.field,
          expected_value:clone(correction.expected_value),replacement_value:clone(correction.replacement_value),
          source_review_state:'SUPPORTED_PROPOSAL_NOT_SELECTED',human_review:'NOT_REVIEWED',fact_acceptance:false}});
    }else (row?items:unbound).push(item);
  }
  const body={schema:'combined-reference-limitations/1',fact_account_id:accountId,source_account_id:facts.source_account_id,
    analysis_snapshot_id:snapshotId,source_binding:clone(binding),items,unbound_items:unbound,
    ...(resolved.length?{resolved_items:resolved}:{}),
    ...(diagnosticSnapshots.size?{additional_model_snapshot_ids:[...diagnosticSnapshots].sort()}:{}),
    source_semantics:'NOT_CHECKED',human_review:'NOT_REVIEWED',fact_acceptance:false};
  return {...body,reference_limitations_id:contentId('combined-reference-limitations',body)};
}
module.exports={buildCombinedReferenceLimitations};
