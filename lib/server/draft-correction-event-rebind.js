'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {verifiedDraftCorrectionApplication}=require('./draft-correction-selection');
const {createCombinedEventAccount}=require('./combined-event-account');
const {DRAFT_CORRECTION_MEETING_ANCHORS_SCHEMA}=require('../storylines/ordinary-reading-display-groups');

function rebindDraftCorrectionEvents({original_fact_account,original_source_account,original_replay,
  expected_replay_id,fact_account,draft_correction_input}){
  const {replay_id,...body}=original_replay;
  assert.equal(replay_id,expected_replay_id);assert.equal(replay_id,contentId('verified-selected-ownership-replay',body));
  const original=createCombinedEventAccount({fact_account:original_fact_account,source_account:original_source_account,
    event_draft:original_replay.event_draft,meeting_anchors:original_replay.meeting_anchors,
    membership_links:original_replay.membership_links,assessments:original_replay.assessments,
    selected_bid_reference_policy:original_replay.event_account.selected_bid_reference_policy});
  assert.deepEqual(original,original_replay.event_account,'DRAFT_EVENT_ORIGINAL_CHANGED');
  const applied=verifiedDraftCorrectionApplication(fact_account,draft_correction_input);
  const replacements=applied.fact_account.records.filter(row=>row.draft_correction_lineage);
  assert.equal(original_fact_account.records.length,fact_account.records.length);
  assert.deepEqual(original_fact_account.held_records,fact_account.held_records);
  for(const key of ['analysis_snapshot_id','document_id','canonical_sha256','background_range','read_scope'])
    assert.deepEqual(original_fact_account.source_binding[key],fact_account.source_binding[key]);
  // The selected audit can add negative checks before correction, without changing the predecessor values.
  for(const prior of original_fact_account.records){
    const replacement=replacements.find(row=>row.draft_correction_lineage.original_record_ref.record_id===prior.record_ref.record_id);
    if(replacement){
      assert.deepEqual(replacement.draft_correction_lineage.original_record_ref,prior.record_ref);
      assert.deepEqual(replacement.draft_correction_lineage.original_value,prior.record.value);
      assert.deepEqual(replacement.draft_correction_lineage.original_selected_evidence_span_ids,prior.selected_evidence_span_ids);
    }else{
      const current=fact_account.records.find(row=>row.record_ref.record_id===prior.record_ref.record_id);assert(current);
      for(const key of ['record_ref','record','selected_evidence_span_ids'])assert.deepEqual(current[key],prior[key]);
    }
  }
  const draft=structuredClone(original_replay.event_draft),anchors=structuredClone(original_replay.meeting_anchors);
  assert(anchors);draft.fact_account_id=fact_account.account_id;
  anchors.schema=DRAFT_CORRECTION_MEETING_ANCHORS_SCHEMA;
  anchors.ordinary_chronological_account_id=fact_account.source_account_id;
  const changed=[];
  for(const replacement of replacements){
    const lineage=replacement.draft_correction_lineage,old=lineage.original_record_ref;
    assert(lineage.meeting_owner,'DRAFT_EVENT_EXACT_MEETING_REQUIRED');
    assert(!draft.events.some(event=>event.anchor.record_ref.record_id===old.record_id
      ||event.context.some(row=>row.record_ref.record_id===old.record_id)),'DRAFT_EVENT_ANCHOR_OR_CONTEXT_CHANGE');
    const owners=draft.events.filter(event=>event.members.some(row=>row.record_ref.record_id===old.record_id));
    assert.equal(owners.length,1);const event=owners[0];
    assert.deepEqual(event.anchor.record_ref,lineage.meeting_owner,'DRAFT_EVENT_OWNER_CHANGED');
    const index=event.members.findIndex(row=>row.record_ref.record_id===old.record_id);
    assert.deepEqual(event.members[index].record_ref,old);
    event.members[index]={record_ref:structuredClone(replacement.record_ref),evidence_span_ids:[...replacement.selected_evidence_span_ids]};
    assert.equal(event.claims.length,0,'DRAFT_EVENT_EXISTING_CLAIMS_REQUIRE_REVIEW');
    const rows=anchors.anchors.filter(row=>row.child_candidate_id===old.record_id);assert.equal(rows.length,1);
    const row=rows[0];assert.equal(row.meeting_candidate_id,lineage.meeting_owner.record_id);
    assert.equal(row.meeting_evidence_span_id,replacement.record.value.meeting_reference.evidence_span_id);
    row.child_candidate_id=replacement.record_ref.record_id;row.child_occurrence_id=replacement.record_ref.occurrence_id;
    row.child_evidence_span_id=lineage.verified_primary_source.evidence_span_id;
    row.document_id=lineage.verified_primary_source.document_id;row.source_unit_id=lineage.verified_primary_source.source_unit_id;
    changed.push(event.anchor.record_ref.occurrence_id);
  }
  const membership_links=original_replay.membership_links.map(link=>({...structuredClone(link),fact_account_id:fact_account.account_id}));
  const assessment_rebinds=membership_links.map((link,index)=>{
    const prior=original_replay.membership_links[index];
    for(const endpoint of ['anchor','member']){
      const id=link[endpoint].record_ref.record_id;
      const old=original_fact_account.records.find(row=>row.record_ref.record_id===id);
      const current=fact_account.records.find(row=>row.record_ref.record_id===id);
      assert(old&&current&&!current.draft_correction_lineage,'DRAFT_EVENT_CHANGED_LINK');
      for(const key of ['record_ref','record','selected_evidence_span_ids'])assert.deepEqual(current[key],old[key]);
      for(const evidenceId of link[endpoint].evidence_span_ids)assert.deepEqual(
        fact_account.evidence_catalog.find(row=>row.evidence_span_id===evidenceId),
        original_fact_account.evidence_catalog.find(row=>row.evidence_span_id===evidenceId));
    }
    const original_target_id=contentId('combined-event-membership-link',prior);
    const assessment=original_replay.assessments.find(row=>row.target_id===original_target_id);
    assert.equal(assessment?.state,'SUPPORTED');
    return {original_target_id,target_id:contentId('combined-event-membership-link',link),
      state:assessment.state,assessment_id:assessment.assessment_id,basis:'EXACT_UNCHANGED_ENDPOINT_VALUES_AND_EVIDENCE'};
  });
  const assessments=assessment_rebinds.map(({target_id,state,assessment_id})=>({target_id,state,assessment_id}));
  const event_account=createCombinedEventAccount({fact_account,source_account:applied.source_account,event_draft:draft,
    meeting_anchors:anchors,membership_links,assessments,
    selected_bid_reference_policy:original.selected_bid_reference_policy,draft_correction_input});
  assert.equal(event_account.events.length,original.events.length);
  const changed_event_ids=[...new Set(changed)];
  for(const prior of original.events){
    if(changed_event_ids.includes(prior.event_id))continue;
    const current=event_account.events.find(row=>row.event_id===prior.event_id);
    for(const key of ['anchor','members','context','claims'])assert.deepEqual(current[key],prior[key],'DRAFT_EVENT_UNRELATED_CHANGE');
  }
  return {event_account,event_draft:draft,meeting_anchors:anchors,membership_links,assessments,assessment_rebinds,changed_event_ids,
    original_replay_id:replay_id,original_outputs_changed:false,provider_calls:0,fact_acceptance:false,publication:false};
}
module.exports={rebindDraftCorrectionEvents};
