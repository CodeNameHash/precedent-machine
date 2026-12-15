'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {verifyQuotation}=require('../storylines/phase1a-analysis');
const {currentRevision}=require('../storylines/revision-lineage');
const {recordOrderedCandidateSourceRepair}=require('../storylines/ordered-candidate-source-repair');
const {recordAuditCompositionRepair}=require('../storylines/audit-composition-repair');
const {prepareDraftMeetingDetailAddition}=require('./draft-meeting-detail-addition');
const {MEETING_DETAIL_PROCESS_PROFILE,validateMeetingDetailProcessValue}=require('../storylines/phase2-meeting-detail-profile');
const {assertRepairPlainData:plain,assertRepairExactKeys:keys}=require('../storylines/extraction-response-repair');
const {createSelectedReferenceResolver}=require('../storylines/selected-reference-resolver');
const {createCombinedFactAccount}=require('./combined-fact-account');
const {projectOrdinaryChronologicalAccount,ordinaryRecordTiming}=require('../client/ordinary-chronological-account');
const clone=structuredClone;
const contexts=new WeakMap();
function sealed(kind,value,key){const {[key]:id,...body}=value;assert.equal(id,contentId(kind,body),'DRAFT_CORRECTION_IDENTITY');return body;}
function original(snapshot,id,revisionId){
  plain(snapshot);sealed('analysis-snapshot',snapshot,'analysis_snapshot_id');
  const rows=snapshot.candidates.filter(row=>row.candidate_id===id);assert.equal(rows.length,1,'DRAFT_CORRECTION_PARENT');
  const candidate=rows[0],revision=currentRevision(snapshot.revisions,id);
  assert(revision&&revision.revision_id===revisionId,'DRAFT_CORRECTION_STALE_PARENT');
  assert.equal(candidate.review_state,'PROPOSED');assert.equal(revision.review_state,'PROPOSED');
  assert.equal(candidate.disposition,'resolved');assert.equal(revision.disposition,'resolved');
  assert.deepEqual(candidate.value,revision.proposed_value,'DRAFT_CORRECTION_ORIGINAL_REQUIRED');
  return {candidate,revision};
}
function proof(snapshot,candidate,citations){
  assert(Array.isArray(citations)&&citations.length>0&&citations.length<=16);
  const evidence=citations.map(citation=>{
    keys(citation,['source_unit_id','quotation']);
    const matches=snapshot.source_units.filter(unit=>unit.source_unit_id===citation.source_unit_id);
    assert.equal(matches.length,1);const unit=matches[0];assert.equal(unit.document_id,candidate.document_id);
    const span=verifyQuotation(unit,citation.quotation);assert.equal(span.verification_state,'EXACT_UNIQUE_MATCH');return span;
  });
  assert.equal(new Set(evidence.map(row=>row.evidence_span_id)).size,evidence.length);return evidence;
}
function prepareDraftReclassification({snapshot,candidate_id,revision_id,target_profile,target_concept_id,value,citations,reason}){
  const {candidate,revision}=original(snapshot,candidate_id,revision_id);plain(value);plain(target_profile);
  assert.deepEqual(target_profile,MEETING_DETAIL_PROCESS_PROFILE,'DRAFT_CORRECTION_TARGET_PROFILE');
  assert.equal(target_concept_id,'process.material_event');assert.equal(value.occurrence_scope,'MEETING_DETAIL');
  assert.notEqual(candidate.concept_id,target_concept_id);validateMeetingDetailProcessValue(target_concept_id,value);
  assert(value.meeting_reference,'DRAFT_CORRECTION_MEETING_OWNER_REQUIRED');
  assert(typeof reason==='string'&&reason.trim());
  const body={version:'draft-reclassification/1',base_analysis_snapshot_id:snapshot.analysis_snapshot_id,
    candidate_id,prior_revision_id:revision.revision_id,original_concept_id:candidate.concept_id,
    original_value:clone(candidate.value),target_profile:clone(target_profile),target_concept_id,
    proposed_value:clone(value),evidence:proof(snapshot,candidate,citations),reason,
    application:false,human_acceptance:false,publication:false};
  return {correction_id:contentId('draft-reclassification',body),...body};
}
function verifiedCorrection(snapshot,correction,source_context=null){
  if(correction.version==='retained-audit-reviewed-cited-empty-field-correction/1'){
    assert(source_context,'DRAFT_REVIEWED_FORMAT_SOURCE_CONTEXT_REQUIRED');
    const matches=source_context.fact_account.records.filter(row=>row.record_ref.record_id===correction.candidate_id);
    assert.equal(matches.length,1,'DRAFT_REVIEWED_FORMAT_CURRENT_RECORD_REQUIRED');
    const packet=correction.derivation.review_packet;
    const rebuilt=require('../storylines/retained-audit-format-correction').prepareRetainedReviewedEmptyFieldAuditCorrection({
      snapshot,prior_audit:correction.prior_audit,model_run:correction.original_model_run,
      candidate_id:correction.candidate_id,revision_id:correction.prior_revision_id,
      reviewed_context:{currentRecord:matches[0],canonicalBytes:source_context.canonical_bytes,
        jsonPointer:packet.json_pointer,reviewPacket:packet,expectedReviewId:correction.derivation.review_id}});
    assert.deepEqual(correction,rebuilt,'DRAFT_CORRECTION_CHANGED');
    const {candidate}=original(snapshot,correction.candidate_id,correction.prior_revision_id);
    return [{candidate_id:candidate.candidate_id,prior_revision_id:correction.prior_revision_id,
      field:'audit_format',target_concept_id:candidate.concept_id,target_profile:snapshot.extraction_profile,
      proposed_value:correction.proposed_value,evidence:correction.evidence}];
  }
  if(['source-quoted-aggregate-correction/1','source-quoted-aggregate-original-base-correction/1'].includes(correction.version)){
    assert(source_context,'DRAFT_QUOTED_ACTIVITY_SOURCE_CONTEXT_REQUIRED');
    const rebuilt=require('./source-quoted-aggregate-correction').prepareSourceQuotedAggregateCorrection({snapshot,
      fact_account:source_context.fact_account,canonical_bytes:source_context.canonical_bytes,review:correction.source_review});
    assert.deepEqual(correction,rebuilt,'DRAFT_CORRECTION_CHANGED');
    return [{candidate_id:correction.candidate_id,prior_revision_id:correction.prior_revision_id,
      ...(correction.original_revision_selection?{proposed_revision_selection:true}:{source_reviewed_activity:true}),field:'source_quoted_aggregate',target_concept_id:correction.target_concept_id,
      target_profile:correction.target_profile,proposed_value:correction.proposed_value,evidence:correction.evidence}];
  }
  plain(correction);
  if(['source-reviewed-existing-proposal-reference/1','source-reviewed-negotiation-continuation/1'].includes(correction.version)){
    const rebuilt=require('./source-reviewed-negotiation-reference-correction').prepareSourceReviewedNegotiationReference({snapshot,
      review:correction.source_review,source_bundle:correction.source_bundle,prior_audit:correction.prior_audit});
    assert.deepEqual(correction,rebuilt,'DRAFT_CORRECTION_CHANGED');
    return [{candidate_id:correction.candidate_id,prior_revision_id:correction.prior_revision_id,field:correction.version==='source-reviewed-negotiation-continuation/1'?'negotiation_continuation':'existing_proposal_reference',
      target_concept_id:correction.target_concept_id,target_profile:correction.target_profile,proposed_value:correction.proposed_value,evidence:correction.evidence}];
  }
  if(correction.version==='source-reviewed-collective-meeting-detail/1'){
    const rebuilt=require('./source-reviewed-collective-meeting-detail').prepareCollectiveMeetingDetail({snapshot,
      source_bundle:correction.source_bundle,prior_audit:correction.prior_audit,review:correction.source_review});
    assert.deepEqual(correction,rebuilt,'DRAFT_CORRECTION_CHANGED');
    return [{candidate_id:correction.candidate_id,prior_revision_id:correction.prior_revision_id,
      proposed_revision_selection:true,field:'collective_meeting_detail',target_concept_id:correction.target_concept_id,
      target_profile:correction.target_profile,proposed_value:correction.proposed_value,evidence:correction.evidence}];
  }
  if(['bounded-source-review-correction/1','bounded-ambiguous-evidence-correction/1'].includes(correction.version)){
    const rebuilt=require('./bounded-source-review-correction').prepareBoundedSourceReviewCorrection({snapshot,
      request:correction.request,output:correction.output,candidate_id:correction.candidate_id,
      revision_id:correction.prior_revision_id,proposal_id:correction.proposal_id,
      replacement_primary_evidence_span_id:correction.replacement_primary_evidence_span_id??null});
    assert.deepEqual(correction,rebuilt,'DRAFT_CORRECTION_CHANGED');
    const {candidate}=require('./proposed-revision-correction').proposedRevisionBase(snapshot,correction.candidate_id,correction.prior_revision_id);
    return [{candidate_id:candidate.candidate_id,prior_revision_id:correction.prior_revision_id,proposed_revision_selection:true,
      ...(correction.version==='bounded-ambiguous-evidence-correction/1'?{structural_hold_repair:true}:{}),
      field:'bounded_source_review',target_concept_id:candidate.concept_id,target_profile:snapshot.extraction_profile,
      proposed_value:correction.proposed_value,evidence:correction.evidence}];
  }
  if(correction.version==='dependency-only-draft-correction/1'){
    const rebuilt=require('./dependency-only-draft-correction').prepareDependencyOnlyDraftCorrection({snapshot,
      prior_audit:correction.prior_audit,original_model_run:correction.original_model_run,candidate_id:correction.candidate_id,revision_id:correction.prior_revision_id,
      dependency_selections:correction.dependency_selections,source_review_ids:correction.source_review_ids});
    assert.deepEqual(correction,rebuilt,'DRAFT_CORRECTION_CHANGED');
    const {candidate}=original(snapshot,correction.candidate_id,correction.prior_revision_id);
    return [{candidate_id:candidate.candidate_id,prior_revision_id:correction.prior_revision_id,field:'dependency_audit',
      target_concept_id:candidate.concept_id,target_profile:snapshot.extraction_profile,
      proposed_value:correction.proposed_value,evidence:correction.evidence}];
  }
  if(['source-reviewed-meeting-discussion-correction/1','source-reviewed-meeting-discussion-original-base-correction/1','source-reviewed-meeting-discussion-withheld-proposal-correction/1','source-reviewed-meeting-discussion-time-label-correction/1'].includes(correction.version)){
    const rebuilt=require('./source-reviewed-meeting-discussion-correction').prepareSourceReviewedMeetingDiscussion({snapshot,review:correction.source_review});
    assert.deepEqual(correction,rebuilt,'DRAFT_CORRECTION_CHANGED');
    return [{candidate_id:correction.candidate_id,prior_revision_id:correction.prior_revision_id,
      ...(correction.original_revision_selection?{proposed_revision_selection:true}:{source_reviewed_discussion:true}),field:'meeting_discussion',target_concept_id:correction.target_concept_id,
      target_profile:correction.target_profile,proposed_value:correction.proposed_value,evidence:correction.evidence}];
  }
  if(correction.version==='source-reviewed-contact-activity-correction/1'){
    const rebuilt=require('./source-reviewed-contact-activity-correction').prepareSourceReviewedContactActivity({snapshot,review:correction.source_review});
    assert.deepEqual(correction,rebuilt,'DRAFT_CORRECTION_CHANGED');
    return [{candidate_id:correction.candidate_id,prior_revision_id:correction.prior_revision_id,
      source_reviewed_activity:true,field:'contact_activity',target_concept_id:correction.target_concept_id,
      target_profile:correction.target_profile,proposed_value:correction.proposed_value,evidence:correction.evidence}];
  }
  if(correction.version==='source-reviewed-negotiation-activity-correction/1'){
    const rebuilt=require('./source-reviewed-negotiation-activity-correction').prepareSourceReviewedNegotiationActivity({snapshot,prior_audit:correction.prior_audit,review:correction.source_review});
    assert.deepEqual(correction,rebuilt,'DRAFT_CORRECTION_CHANGED');
    return [{candidate_id:correction.candidate_id,prior_revision_id:correction.prior_revision_id,
      source_reviewed_activity:true,field:'negotiation_activity',target_concept_id:correction.target_concept_id,
      target_profile:correction.target_profile,proposed_value:correction.proposed_value,evidence:correction.evidence}];
  }
  if(correction.version==='source-reviewed-contact-conditions-correction/1'){
    const rebuilt=require('./source-reviewed-contact-conditions-correction').prepareSourceReviewedContactConditions({snapshot,review:correction.source_review});
    assert.deepEqual(correction,rebuilt,'DRAFT_CORRECTION_CHANGED');
    return [{candidate_id:correction.candidate_id,prior_revision_id:correction.prior_revision_id,
      field:'conditions',target_concept_id:correction.target_concept_id,target_profile:correction.target_profile,
      proposed_value:correction.proposed_value,evidence:correction.evidence}];
  }
  if(['source-reviewed-negotiation-reference-correction/1','source-reviewed-negotiation-reference-correction/2','source-reviewed-negotiation-reference-correction/3'].includes(correction.version)){
    const rebuilt=require('./source-reviewed-negotiation-reference-correction').prepareSourceReviewedNegotiationReference({snapshot,review:correction.source_review,target_correction:correction.target_correction,target_selection:correction.target_selection||null,prior_audit:correction.prior_audit||null});
    assert.deepEqual(correction,rebuilt,'DRAFT_CORRECTION_CHANGED');
    return [{candidate_id:correction.candidate_id,prior_revision_id:correction.prior_revision_id,
      source_reviewed_negotiation:true,field:'negotiation_reference',target_concept_id:correction.target_concept_id,
      target_profile:correction.target_profile,proposed_value:correction.proposed_value,evidence:correction.evidence}];
  }
  if(correction.version==='prospective-audit-proposal-correction/1'){
    const rebuilt=require('./prospective-audit-proposal-correction').prepareProspectiveAuditProposalCorrection({snapshot,
      prior_audit:correction.prior_audit,model_run:correction.original_model_run,
      candidate_id:correction.candidate_id,revision_id:correction.prior_revision_id,
      proposal_id:correction.audit_proposal_id,target_profile:correction.target_profile,
      original_model_records:correction.original_model_records});
    assert.deepEqual(correction,rebuilt,'DRAFT_CORRECTION_DERIVATION_CHANGED');
    const {candidate}=require('./proposed-revision-correction').proposedRevisionBase(snapshot,correction.candidate_id,correction.prior_revision_id);
    return [{candidate_id:correction.candidate_id,prior_revision_id:correction.prior_revision_id,
      proposed_revision_selection:true,field:'prospective_audit_proposal',target_concept_id:candidate.concept_id,
      target_profile:correction.target_profile,proposed_value:correction.proposed_value,evidence:correction.evidence}];
  }
  if(['valid-source-audit-proposal-correction/1','valid-source-audit-proposal-correction/2'].includes(correction.version)){
    const rebuilt=require('./valid-source-audit-proposal-correction').prepareValidSourceAuditProposalCorrection({snapshot,
      prior_audit:correction.prior_audit,model_run:correction.original_model_run,
      original_model_records:correction.original_model_records,
      ...(correction.version==='valid-source-audit-proposal-correction/2'?{correction_scope:'WHOLE_VALUE'}:{}),
      candidate_id:correction.candidate_id,revision_id:correction.prior_revision_id});
    assert.deepEqual(correction,rebuilt,'DRAFT_CORRECTION_CHANGED');
    const {candidate}=require('./proposed-revision-correction').proposedRevisionBase(snapshot,correction.candidate_id,correction.prior_revision_id);
    return [{candidate_id:candidate.candidate_id,prior_revision_id:correction.prior_revision_id,
      proposed_revision_selection:true,field:'valid_audit_proposal',target_concept_id:candidate.concept_id,target_profile:snapshot.extraction_profile,
      proposed_value:correction.proposed_value,evidence:correction.evidence}];
  }
  if(correction.version==='retained-audit-proposal-correction/1'){
    const rebuilt=require('./retained-audit-proposal-correction').prepareRetainedAuditProposalCorrection({snapshot,
      prior_audit:correction.prior_audit,model_run:correction.original_model_run,
      candidate_id:correction.candidate_id,revision_id:correction.prior_revision_id});
    assert.deepEqual(correction,rebuilt,'DRAFT_CORRECTION_CHANGED');
    const {candidate}=require('./proposed-revision-correction').proposedRevisionBase(snapshot,correction.candidate_id,correction.prior_revision_id);
    return [{candidate_id:candidate.candidate_id,prior_revision_id:correction.prior_revision_id,
      proposed_revision_selection:true,field:'retained_audit_proposal',target_concept_id:candidate.concept_id,target_profile:snapshot.extraction_profile,
      proposed_value:correction.proposed_value,evidence:correction.evidence}];
  }
  if(correction.version==='proposed-revision-correction/1'){
    const rebuilt=require('./proposed-revision-correction').prepareProposedRevisionCorrection({
      snapshot,request:correction.request,output:correction.output});
    assert.deepEqual(correction,rebuilt,'DRAFT_CORRECTION_CHANGED');
    return rebuilt.operations;
  }
  if(correction.version==='draft-meeting-detail-addition/1'){
    const rebuilt=correction.recorded_same_source_derivation
      ?require('./recorded-same-source-meeting-detail').prepareSameSourceMeetingDetailAddition({snapshot,derivation:correction.recorded_same_source_derivation})
      :correction.recorded_diagnostic_derivation
      ?require('./recorded-prior-meeting-detail-addition').prepareRecordedPriorMeetingDetailAddition({snapshot,derivation:correction.recorded_diagnostic_derivation})
      :prepareDraftMeetingDetailAddition({snapshot,model_snapshot:correction.model_snapshot,
      request:correction.request,response:correction.response,candidate_id:correction.candidate_id,
      reference_rebindings:correction.reference_rebindings,qualification:correction.qualification,
      wording_correction:correction.wording_correction||null,prior_owner_binding:correction.prior_owner_binding||null});
    assert.deepEqual(correction,rebuilt,'DRAFT_CORRECTION_CHANGED');
    assert.equal(correction.state,'PROPOSED','DRAFT_CORRECTION_QUALIFIED_ADDITION_HELD');
    const {candidate,revision}=original(correction.model_snapshot,correction.candidate_id,
      currentRevision(correction.model_snapshot.revisions,correction.candidate_id)?.revision_id);
    return [{candidate_id:candidate.candidate_id,prior_revision_id:revision.revision_id,
      field:'meeting_detail_addition',target_concept_id:candidate.concept_id,target_profile:correction.target_profile,
      proposed_value:correction.proposed_value,evidence:correction.evidence,addition:true,original_snapshot:correction.model_snapshot}];
  }
  if(correction.version==='draft-reclassification/1'){
    const rebuilt=prepareDraftReclassification({snapshot,candidate_id:correction.candidate_id,
      revision_id:correction.prior_revision_id,target_profile:correction.target_profile,
      target_concept_id:correction.target_concept_id,value:correction.proposed_value,
      citations:correction.evidence.map(({source_unit_id,quotation})=>({source_unit_id,quotation})),reason:correction.reason});
    assert.deepEqual(correction,rebuilt,'DRAFT_CORRECTION_CHANGED');
    return [{candidate_id:correction.candidate_id,prior_revision_id:correction.prior_revision_id,
      field:'concept_id',target_concept_id:correction.target_concept_id,target_profile:correction.target_profile,
      proposed_value:correction.proposed_value,evidence:correction.evidence}];
  }
  if(['retained-audit-format-correction/1','retained-audit-empty-field-correction/1'].includes(correction.version)){
    const helpers=require('../storylines/retained-audit-format-correction');
    const prepare=correction.version==='retained-audit-format-correction/1'?helpers.prepareRetainedAuditFormatCorrection:helpers.prepareRetainedEmptyFieldAuditCorrection;
    const rebuilt=prepare({snapshot,
      prior_audit:correction.prior_audit,model_run:correction.original_model_run,
      candidate_id:correction.candidate_id,revision_id:correction.prior_revision_id});
    assert.deepEqual(correction,rebuilt,'DRAFT_CORRECTION_CHANGED');
    const {candidate}=original(snapshot,correction.candidate_id,correction.prior_revision_id);
    return [{candidate_id:candidate.candidate_id,prior_revision_id:correction.prior_revision_id,
      field:'audit_format',target_concept_id:candidate.concept_id,target_profile:snapshot.extraction_profile,
      proposed_value:correction.proposed_value,evidence:correction.evidence}];
  }
  const model=correction.model_run;assert(model,'DRAFT_CORRECTION_MODEL_REQUIRED');
  if(correction.version==='retained-format-composition-review/1'){
    const {recordRetainedFormatCompositionReview}=require('../storylines/retained-format-composition-review');
    const rebuilt=recordRetainedFormatCompositionReview({snapshot,prior_audit:correction.prior_audit,
      original_model_run:correction.original_model_run,request:model.request,response:model.response,
      started_at_ms:model.started_at_ms,completed_at_ms:model.completed_at_ms});
    assert.deepEqual(correction,rebuilt,'DRAFT_CORRECTION_CHANGED');
    const {candidate}=original(snapshot,correction.candidate_id,correction.prior_revision_id);
    return [{candidate_id:candidate.candidate_id,prior_revision_id:correction.prior_revision_id,
      field:'audit_composition',target_concept_id:candidate.concept_id,target_profile:snapshot.extraction_profile,
      proposed_value:correction.proposed_value,evidence:correction.evidence}];
  }
  if(correction.version==='audit-composition-repair/1'){
    const rebuilt=recordAuditCompositionRepair({snapshot,prior_audit:correction.prior_audit,
      request:model.request,response:model.response,started_at_ms:model.started_at_ms,
      completed_at_ms:model.completed_at_ms,format_derivation:correction.format_derivation||null});
    assert.deepEqual(correction,rebuilt,'DRAFT_CORRECTION_CHANGED');
    const {candidate}=original(snapshot,correction.candidate_id,correction.prior_revision_id);
    return [{candidate_id:candidate.candidate_id,prior_revision_id:correction.prior_revision_id,
      field:'audit_composition',target_concept_id:candidate.concept_id,target_profile:snapshot.extraction_profile,
      proposed_value:correction.proposed_value,evidence:correction.evidence}];
  }
  const rebuilt=recordOrderedCandidateSourceRepair({snapshot,request:model.request,response:model.response,
    started_at_ms:model.started_at_ms,completed_at_ms:model.completed_at_ms});
  assert.deepEqual(correction,rebuilt,'DRAFT_CORRECTION_CHANGED');
  return correction.operations.filter(row=>row.operation.status==='CHECKED_CHANGE').map(row=>{
    const {candidate}=original(snapshot,row.operation.candidate_id,row.prior_revision_id);
    return {candidate_id:candidate.candidate_id,prior_revision_id:row.prior_revision_id,field:row.operation.field,
      target_concept_id:candidate.concept_id,target_profile:snapshot.extraction_profile,
      proposed_value:row.proposed_value,evidence:row.evidence};
  });
}
function prepareDraftCorrectionSelection({snapshot,correction,source_review,expected_review_id,evidence_projection=null,source_context=null}){
  assert(evidence_projection===null||evidence_projection==='VERIFIED_AUDIT_TO_SOURCE_SPANS_V1');
  if(evidence_projection!==null)assert.equal(correction.version,'retained-format-composition-review/1');
  plain(source_review);const changes=verifiedCorrection(snapshot,correction,source_context);assert(changes.length>0);
  keys(source_review,['version','state','correction_id','request_digest','response_digest','reviewed_operations',
    'reviewer_kind','human_acceptance','publication']);
  assert.equal(expected_review_id,contentId('draft-correction-source-review',source_review),'DRAFT_CORRECTION_REVIEW_CHANGED');
  assert.equal(source_review.version,'ordered-source-repair-review/1');
  assert.equal(source_review.state,'SOURCE_REVIEWED_NOT_ACCEPTED');
  assert.equal(source_review.correction_id,correction.correction_id);
  assert.equal(source_review.request_digest,correction.request_digest||null);
  assert.equal(source_review.response_digest,correction.response_digest||null);
  assert.equal(source_review.reviewer_kind,'INDEPENDENT_AGENT_SOURCE_REVIEW');
  assert.equal(source_review.human_acceptance,false);assert.equal(source_review.publication,false);
  assert(Array.isArray(source_review.reviewed_operations));assert.equal(source_review.reviewed_operations.length,changes.length);
  const seen=new Set();
  const records=changes.map(change=>{
    assert(!seen.has(change.candidate_id));seen.add(change.candidate_id);
    const {candidate,revision}=change.source_reviewed_discussion||change.source_reviewed_activity||change.source_reviewed_negotiation
      ?{candidate:snapshot.candidates.find(row=>row.candidate_id===change.candidate_id),revision:currentRevision(snapshot.revisions,change.candidate_id)}
      :change.proposed_revision_selection
      ?require('./proposed-revision-correction').proposedRevisionBase(snapshot,change.candidate_id,change.prior_revision_id)
      :original(change.original_snapshot||snapshot,change.candidate_id,change.prior_revision_id);
    const reviews=source_review.reviewed_operations.filter(r=>r.candidate_id===change.candidate_id&&r.field===change.field);
    assert.equal(reviews.length,1);const review=reviews[0];
    keys(review,['candidate_id','field','status','evidence_span_ids','explanation']);assert.equal(review.status,'SOURCE_SUPPORTED');
    assert.deepEqual(review.evidence_span_ids,[...new Set(change.evidence.map(e=>e.evidence_span_id))]);
    assert(typeof review.explanation==='string'&&review.explanation.trim());
    const mapAuditEvidence=correction.version==='audit-composition-repair/1'||evidence_projection!==null;
    const selectedEvidence=mapAuditEvidence
      ? proof(snapshot,candidate,change.evidence.map(({source_unit_id,quotation})=>({source_unit_id,quotation})))
      : change.evidence;
    const evidenceMapping=selectedEvidence.map((span,index)=>{
      const old=change.evidence[index];
      for(const key of ['document_id','source_unit_id','start_byte','end_byte','quotation','quotation_sha256','verification_state'])assert.deepEqual(span[key],old[key]);
      return {original_evidence_span_id:old.evidence_span_id,selected_evidence_span_id:span.evidence_span_id};
    });
    const body={original_record_ref:{record_kind:'DRAFT_PROPOSAL',record_id:candidate.candidate_id,
      selected_revision_id:revision.revision_id,concept_id:candidate.concept_id,occurrence_id:revision.occurrence_id},
      original_value:clone(candidate.value),correction_id:correction.correction_id,source_review_id:expected_review_id,
      concept_id:change.target_concept_id,target_profile:clone(change.target_profile),value:clone(change.proposed_value),
      evidence:clone(selectedEvidence),...(mapAuditEvidence?{evidence_identity_mapping:evidenceMapping}:{}),
      ...(change.addition?{addition:true}:{}),
      ...(change.structural_hold_repair?{structural_hold_repair:true}:{}),
      checks:{structural:'PASS',model:'NOT_CHECKED',human:'NOT_REVIEWED'}};
    return {selected_revision_id:contentId('draft-correction-revision',body),...body};
  });
  const body={schema:'draft-correction-selection/1',...(evidence_projection?{evidence_projection}:{}),base_analysis_snapshot_id:snapshot.analysis_snapshot_id,
    records,correction:clone(correction),source_review:clone(source_review),source_review_id:expected_review_id,
    state:'DRAFT',fact_acceptance:false,human_acceptance:false,publication:false};
  return {selection_id:contentId('draft-correction-selection',body),...body};
}
function verifyDraftCorrectionSelection({snapshot,selection,expected_review_id,source_context=null}){
  assert.equal(selection.source_review_id,expected_review_id,'DRAFT_CORRECTION_TRUSTED_REVIEW_REQUIRED');
  const rebuilt=prepareDraftCorrectionSelection({snapshot,correction:selection.correction,
    source_review:selection.source_review,expected_review_id:selection.source_review_id,evidence_projection:selection.evidence_projection??null,source_context});
  assert.deepEqual(selection,rebuilt,'DRAFT_CORRECTION_SELECTION_CHANGED');return rebuilt;
}
function resolveDraftCorrectionOwner(selectionRecord,factAccount){
  if(selectionRecord.value.occurrence_scope!=='MEETING_DETAIL')return null;
  const resolved=createSelectedReferenceResolver(factAccount)(selectionRecord.value.meeting_reference,'meeting.occurrence');
  assert.equal(resolved.state,'RESOLVED','DRAFT_CORRECTION_OWNER_UNRESOLVED');return resolved;
}
function applyDraftCorrectionSelections({base_input,selections,source_review_ids}){
  assert(Array.isArray(selections)&&selections.length>0);
  assert(Array.isArray(source_review_ids)&&source_review_ids.length===selections.length,'DRAFT_CORRECTION_TRUSTED_REVIEWS_REQUIRED');
  const snapshot=base_input.snapshot,baseFacts=createCombinedFactAccount(base_input);
  const baseSource=projectOrdinaryChronologicalAccount(base_input.read_scope,
    {automated_source_correction_selections:base_input.automated_source_correction_selections||[]});
  assert.equal(contentId('ordinary-chronological-account',baseSource),baseFacts.source_account_id);
  let aggregateGroup=null;
  const checked=selections.map((selection,index)=>{
    let source_context=null;
    if(['source-quoted-aggregate-correction/1','source-quoted-aggregate-original-base-correction/1'].includes(selection.correction.version)){
      const accountId=selection.correction.base_fact_account_id;
      if(!aggregateGroup||aggregateGroup.accountId!==accountId){
        const prior=index?applyDraftCorrectionSelections({base_input,selections:selections.slice(0,index),source_review_ids:source_review_ids.slice(0,index)}).fact_account:baseFacts;
        assert.equal(prior.account_id,accountId,'DRAFT_QUOTED_ACTIVITY_PRECEDING_ACCOUNT_CHANGED');
        aggregateGroup={accountId,fact_account:prior};
      }
      source_context={fact_account:aggregateGroup.fact_account,canonical_bytes:base_input.canonical_bytes};
    }else if(selection.correction.version==='retained-audit-reviewed-cited-empty-field-correction/1'){
      aggregateGroup=null;
      const prior=index?applyDraftCorrectionSelections({base_input,selections:selections.slice(0,index),source_review_ids:source_review_ids.slice(0,index)}).fact_account:baseFacts;
      source_context={fact_account:prior,canonical_bytes:base_input.canonical_bytes};
    }else aggregateGroup=null;
    return verifyDraftCorrectionSelection({snapshot,selection,expected_review_id:source_review_ids[index],source_context});
  });
  const changes=new Map(),lineage=[],additions=[],restored=[];
  for(const selection of checked)for(const replacement of selection.records){
    if(selection.correction.version==='valid-source-audit-proposal-correction/2'){
      assert(selection.correction.reference_dependencies.every(row=>row.candidate_disposition==='resolved'
        &&row.revision_disposition==='resolved'),'DRAFT_CORRECTION_DEPENDENCY_HELD');
      for(const dependency of selection.correction.reference_dependencies){
        const target=baseFacts.records.find(row=>row.record_ref.record_id===dependency.candidate_id);
        assert(target&&target.record_ref.selected_revision_id===dependency.revision_id
          &&target.selected_evidence_span_ids.includes(dependency.evidence.evidence_span_id),
        'DRAFT_CORRECTION_DEPENDENCY_CHANGED');
        assert(target.checks.structural.state==='PASS'
          &&!['UNRESOLVED','CONFLICTING'].includes(target.checks.model.state),
        'DRAFT_CORRECTION_DEPENDENCY_HELD');
      }
    }
    const oldRef=replacement.original_record_ref;assert(!changes.has(oldRef.record_id),'DRAFT_CORRECTION_DUPLICATE_TARGET');
    const addition=replacement.addition===true;
    const prior=baseFacts.records.find(row=>row.record_ref.record_id===oldRef.record_id);
    const held=replacement.structural_hold_repair?baseFacts.held_records.find(row=>row.record_ref.record_id===oldRef.record_id):null;
    if(addition){assert(!prior,'DRAFT_CORRECTION_ADDITION_ALREADY_SELECTED');}
    else if(replacement.structural_hold_repair){
      assert(!prior&&held,'DRAFT_CORRECTION_STRUCTURAL_PARENT_REQUIRED');assert.deepEqual(held.record_ref,oldRef);
      assert.deepEqual(held.checks.structural,{state:'FAIL',issues:['EVIDENCE_MISSING']});
      assert.equal(held.checks.model.state,'NOT_CHECKED');assert.equal(held.checks.human.state,'NOT_REVIEWED');
      assert.deepEqual(snapshot.candidates.find(c=>c.candidate_id===oldRef.record_id).value,replacement.original_value);
    }
    else {assert(prior,'DRAFT_CORRECTION_PARENT_NOT_SELECTED');assert.deepEqual(prior.record_ref,oldRef);
      assert.deepEqual(prior.record.value,replacement.original_value);}
    const owner=resolveDraftCorrectionOwner(replacement,baseFacts);
    if(selection.correction.version==='source-reviewed-collective-meeting-detail/1'){
      assert.equal(owner.record_ref.selected_revision_id,selection.correction.meeting_revision_id,'DRAFT_CORRECTION_OWNER_REVISION_CHANGED');
    }
    const range=baseFacts.source_binding.background_range;
    if(selection.correction.version==='source-reviewed-negotiation-activity-correction/1'){
      for(const id of new Set(replacement.evidence.map(e=>e.source_unit_id))){
        const unit=snapshot.source_units.find(u=>u.source_unit_id===id);assert(unit);
        assert(unit.start_byte>=range.start_byte&&unit.end_byte<=range.end_byte&&range.source_unit_ids.includes(id),'DRAFT_CORRECTION_SCOPE_OUTSIDE_BACKGROUND');
        assert.equal(unit.text,base_input.canonical_bytes.subarray(unit.start_byte,unit.end_byte).toString(),'DRAFT_CORRECTION_SOURCE_BYTES');
      }
    }
    if(selection.correction.version==='source-reviewed-contact-conditions-correction/1'){
      const unit=selection.correction.source_review.source_unit;
      assert(unit.start_byte>=range.start_byte&&unit.end_byte<=range.end_byte&&range.source_unit_ids.includes(unit.source_unit_id),'DRAFT_CORRECTION_SCOPE_OUTSIDE_BACKGROUND');
      assert.equal(prior.checks.structural.state,'PASS');assert(!['UNRESOLVED','CONFLICTING'].includes(prior.checks.model.state),'DRAFT_CONTACT_CONDITION_ORIGINAL_HELD');
      assert.equal(unit.text,base_input.canonical_bytes.subarray(unit.start_byte,unit.end_byte).toString(),'DRAFT_CORRECTION_SOURCE_BYTES');
    }
    if(selection.correction.version==='source-reviewed-existing-proposal-reference/1'){
      const scope=selection.correction.source_review.scope;
      assert(scope.start_byte>=range.start_byte&&scope.end_byte<=range.end_byte&&scope.source_unit_ids.every(id=>range.source_unit_ids.includes(id)),'DRAFT_CORRECTION_SCOPE_OUTSIDE_BACKGROUND');
    }
    for(const e of replacement.evidence){
      assert.equal(e.document_id,baseFacts.source_binding.document_id);
      assert(range.source_unit_ids.includes(e.source_unit_id));assert(e.start_byte>=range.start_byte&&e.end_byte<=range.end_byte);
      assert(Buffer.from(e.quotation).equals(base_input.canonical_bytes.subarray(e.start_byte,e.end_byte)),'DRAFT_CORRECTION_SOURCE_BYTES');
    }
    const idBody={selection_id:selection.selection_id,selected_revision_id:replacement.selected_revision_id};
    const sameConcept=!addition&&oldRef.concept_id===replacement.concept_id;
    const recordId=contentId('draft-correction-record',idBody),occurrenceId=sameConcept?oldRef.occurrence_id:contentId('occurrence',idBody);
    const ref={record_kind:'DRAFT_PROPOSAL',record_id:recordId,selected_revision_id:replacement.selected_revision_id,
      concept_id:replacement.concept_id,occurrence_id:occurrenceId};
    const evidenceIds=[...new Set([...(sameConcept&&prior?prior.selected_evidence_span_ids:[]),...replacement.evidence.map(e=>e.evidence_span_id)])];
    const record={...(prior?clone(prior.record):{}),...ref,value:clone(replacement.value),evidence_span_ids:evidenceIds,
      later_revisions:[],review_state:'PROPOSED',qualification:null,exception_state:null,automation_outcome:null};
    const provenance={selection_id:selection.selection_id,original_record_ref:clone(oldRef),
      original_value:clone(replacement.original_value),target_profile:clone(replacement.target_profile),
      original_checks:prior?clone(prior.checks):held?clone(held.checks):null,source_review_id:selection.source_review_id,
      original_selected_evidence_span_ids:prior?clone(prior.selected_evidence_span_ids):[],
      ...(addition?{addition:true,original_model_snapshot_id:selection.correction.model_snapshot.analysis_snapshot_id}:{}),
      ...(held?{structural_hold_repair:true,original_primary_evidence:clone(selection.correction.original_primary_evidence)}:{}),
      verified_primary_source:clone(replacement.evidence[0]),meeting_owner:owner?.record_ref||null};
    changes.set(oldRef.record_id,{record,ref,evidenceIds,evidence:replacement.evidence,provenance});lineage.push(provenance);
    if(addition)additions.push(changes.get(oldRef.record_id));
    if(held)restored.push(changes.get(oldRef.record_id));
  }
  const source=clone(baseSource),all=[...source.dated_occurrences,...source.uncertain_occurrences];
  for(const change of restored){
    const matches=all.filter(row=>row.records.some(record=>record.record_id===change.provenance.original_record_ref.record_id));
    assert.equal(matches.length,1,'DRAFT_CORRECTION_STRUCTURAL_SOURCE_REQUIRED');
    assert.equal(matches[0].occurrence_id,change.provenance.original_record_ref.occurrence_id);
  }
  for(const occurrence of all){
    const replaced=occurrence.records.filter(row=>changes.has(row.record_id));
    if(!replaced.length)continue;
    assert.equal(occurrence.records.length,1,'DRAFT_CORRECTION_SHARED_OCCURRENCE_REQUIRES_REBUILD');
    const change=changes.get(replaced[0].record_id);occurrence.records=[clone(change.record)];
    occurrence.occurrence_id=change.ref.occurrence_id;occurrence.timing=ordinaryRecordTiming(change.ref.concept_id,change.record.value);
    delete occurrence.date;if(occurrence.timing.state==='EXACT_DATE')occurrence.date=occurrence.timing.label;
  }
  for(const change of additions){
    const timing=ordinaryRecordTiming(change.ref.concept_id,change.record.value);
    all.push({occurrence_id:change.ref.occurrence_id,timing,records:[clone(change.record)],
      ...(timing.state==='EXACT_DATE'?{date:timing.label}:{})});
  }
  source.dated_occurrences=all.filter(row=>row.timing.state==='EXACT_DATE').sort((a,b)=>a.timing.sort_key.localeCompare(b.timing.sort_key));
  source.uncertain_occurrences=all.filter(row=>row.timing.state!=='EXACT_DATE');
  source.occurrence_count=all.length;
  source.record_count=all.reduce((count,row)=>count+row.records.length,0);
  source.draft_correction_selection={base_source_account_id:baseFacts.source_account_id,
    selection_ids:checked.map(row=>row.selection_id),state:'DRAFT',fact_acceptance:false};
  const sourceId=contentId('ordinary-chronological-account',source),facts=clone(baseFacts);delete facts.account_id;
  facts.source_account_id=sourceId;
  facts.source_binding.draft_correction_selection=clone(source.draft_correction_selection);
  const evidence=new Map(facts.evidence_catalog.map(row=>[row.evidence_span_id,row]));
  const projectChange=change=>{
    for(const e of change.evidence)evidence.set(e.evidence_span_id,{schema:'storylines-scoped-evidence/1.0.0',
      read_scope:clone(facts.source_binding.read_scope),...Object.fromEntries(['evidence_span_id','document_id','source_unit_id','start_byte','end_byte','quotation'].map(k=>[k,e[k]]))});
    return {record_ref:clone(change.ref),record:clone(change.record),selected_evidence_span_ids:[...change.evidenceIds],
      checks:{structural:{state:'PASS',issues:[]},model:{state:'NOT_CHECKED',assessment_id:null},human:{state:'NOT_REVIEWED',review_reference:null}},
      history_reference:{source_account_id:sourceId,record_ref:clone(change.ref),has_later_revisions:false},
      authored_lineage:null,draft_correction_lineage:clone(change.provenance)};
  };
  facts.records=facts.records.map(row=>{
    const change=changes.get(row.record_ref.record_id);
    if(!change){
      const checks=clone(row.checks);
      if(checks.model.state==='SUPPORTED')checks.model={state:'NOT_CHECKED',assessment_id:null};
      return {...row,checks,history_reference:{...row.history_reference,source_account_id:sourceId}};
    }
    return projectChange(change);
  }).concat(additions.map(projectChange),restored.map(projectChange));
  facts.held_records=facts.held_records.filter(row=>!restored.some(change=>change.provenance.original_record_ref.record_id===row.record_ref.record_id));
  const selectedIds=new Set(facts.records.flatMap(row=>row.selected_evidence_span_ids));
  facts.evidence_catalog=[...selectedIds].sort().map(id=>evidence.get(id));
  facts.account_id=contentId('combined-fact-account',facts);
  const applied={source_account:source,fact_account:facts,lineage,original_fact_account_id:baseFacts.account_id,
    selections:clone(checked),membership_assessments:[],source_assessments:[],state:'DRAFT',
    fact_acceptance:false,human_acceptance:false,publication:false};
  const dependencies=checked.filter(s=>s.correction.version==='dependency-only-draft-correction/1');
  const negotiationReferences=checked.filter(s=>['source-reviewed-negotiation-reference-correction/1','source-reviewed-negotiation-reference-correction/2','source-reviewed-negotiation-reference-correction/3','source-reviewed-existing-proposal-reference/1','source-reviewed-negotiation-continuation/1'].includes(s.correction.version));
  if(dependencies.length||negotiationReferences.length){
    // The private token avoids recursive application while checking this just-built account.
    const context=Object.freeze({});contexts.set(context,applied);
    const resolve=createSelectedReferenceResolver(facts,{draft_correction_input:context});
    for(const selection of dependencies)require('./dependency-only-draft-correction').verifyDependencyCorrectionApplication({
      correction:selection.correction,selections:checked,fact_account:facts,resolve});
    for(const selection of negotiationReferences)require('./source-reviewed-negotiation-reference-correction').verifyNegotiationReferenceApplication({
      correction:selection.correction,selections:checked,fact_account:facts,resolve});
  }
  return applied;
}
function createDraftCorrectionContext(input){
  if(contexts.has(input))return input;
  const applied=applyDraftCorrectionSelections(input),context=Object.freeze({});
  contexts.set(context,applied);return context;
}
function verifiedDraftCorrectionApplication(account,input){
  const applied=contexts.get(input)||applyDraftCorrectionSelections(input);
  sealed('combined-fact-account',account,'account_id');
  assert.equal(account.account_id,applied.fact_account.account_id,'DRAFT_CORRECTION_ALIAS_ACCOUNT_CHANGED');
  return clone(applied);
}
function verifiedDraftCorrectionAliases(account,input){
  const applied=verifiedDraftCorrectionApplication(account,input);
  return applied.fact_account.records.filter(row=>row.draft_correction_lineage&&!row.draft_correction_lineage.addition
    &&row.record_ref.concept_id===row.draft_correction_lineage.original_record_ref.concept_id)
    .map(row=>({original_record_id:row.draft_correction_lineage.original_record_ref.record_id,
      selected_record_id:row.record_ref.record_id,concept_id:row.record_ref.concept_id,
      evidence_span_ids:clone(row.draft_correction_lineage.original_selected_evidence_span_ids)}));
}
module.exports={prepareDraftReclassification,prepareDraftCorrectionSelection,verifyDraftCorrectionSelection,
  resolveDraftCorrectionOwner,applyDraftCorrectionSelections,verifiedDraftCorrectionAliases,
  createDraftCorrectionContext,verifiedDraftCorrectionApplication};
