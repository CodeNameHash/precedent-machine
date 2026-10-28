'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {assertStorylineReleaseEntry}=require('../lib/storylines/read-scope');
const {createSavedStorylineReadScopeReader}=require('../lib/server/storyline-read-scope');
const {createOrdinarySelectedReviewRuntimeFixture:setup}
  =require('./helpers/ordinary-selected-review-runtime-fixture');
const {createCombinedReviewedFactSelection,SCHEMA}
  =require('../lib/server/combined-reviewed-fact-selection');

const reviewer=Object.freeze({reviewer_id:'lawyer-ben'});
async function batch(f,candidate,index,expectedHead) {
  const created=await f.runtime.createBatch({job_id:f.saved.job.ordinary_analysis_job_id,
    mode:'CALIBRATION',selected_candidate_ids:[candidate.candidate_id],
    request_id:`${index}`.repeat(8)+'-'+`${index}`.repeat(4)+'-4'+`${index}`.repeat(3)
      +'-8'+`${index}`.repeat(3)+'-'+`${index}`.repeat(12)},reviewer);
  const item=created.result.items[0];
  const decided=await f.runtime.appendDecision({job_id:f.saved.job.ordinary_analysis_job_id,
    selected_review_batch_id:created.result.batch.selected_review_batch_id,
    candidate_id:item.candidate_id,
    decision_request_id:`${index+1}`.repeat(8)+'-'+`${index+1}`.repeat(4)+'-4'
      +`${index+1}`.repeat(3)+'-8'+`${index+1}`.repeat(3)+'-'+`${index+1}`.repeat(12),
    expected_displayed_revision_id:item.current_displayed_revision_id,
    expected_displayed_value_id:item.current_displayed_value_id,
    expected_overlay_head_id:expectedHead,decision:index===1?'ACCEPT':'DEFER',
    reason:'Checked against the cited source.'},reviewer);
  return {id:created.result.batch.selected_review_batch_id,head:decided.result.overlay.review_overlay_id};
}
function authoredInput(f,selected,overrides={}) {
  const evidence=f.snapshot.candidates[0].evidence;
  return {job_id:f.saved.job.ordinary_analysis_job_id,selected_review_batch_id:selected.id,
    analysis_snapshot_id:f.snapshot.analysis_snapshot_id,
    authoring_request_id:'88888888-8888-4888-8888-888888888888',effect:'ADD_MISSING_FACT',
    source_candidate_id:null,expected_source_revision_id:null,expected_source_value_id:null,
    previous_lawyer_fact_id:null,expected_authored_revision_id:null,
    expected_authored_value_id:null,concept_id:'entity.alias',
    value:{entity_name:'Metsera',alias:'the Company'},evidence_selection:{kind:'EXISTING_SPANS',
      primary_evidence_span_id:evidence.evidence_span_id,
      evidence_span_ids:[evidence.evidence_span_id]},expected_overlay_head_id:selected.head,
    expected_lawyer_fact_head_id:null,reason:'Add and accept a source-backed missing fact.',...overrides};
}
async function publish(f,selected) {
  const summary=await f.runtime.getPublicationSummary({job_id:f.saved.job.ordinary_analysis_job_id,
    selected_review_batch_id:selected.id},reviewer);
  assert.equal(summary.result.status,'READY');
  return f.runtime.publishReviewedVersion({job_id:f.saved.job.ordinary_analysis_job_id,
    selected_review_batch_id:selected.id,
    publication_confirmation_id:summary.result.publication_confirmation_id,
    expected_store_version:summary.result.expected_store_version,
    expected_overlay_head_id:summary.result.expected_overlay_head_id,
    expected_active_release_id:summary.result.expected_active_release_id},reviewer);
}
async function selectedRelease(f,releaseId) {
  const reader=createSavedStorylineReadScopeReader({directory:f.saved.sourceDirectory,
    reviewStore:f.memory});
  const projection=await reader.read({storyline_release_id:releaseId});
  const entry=await f.memory.readByStorylineReleaseId(releaseId);
  const before=structuredClone({entry,projection});
  const selection=createCombinedReviewedFactSelection({release_entry:entry,
    read_scope:projection.read_scope,analysis_snapshot_id:projection.analysis_snapshot_id,
    facts:projection.facts,lawyer_authored_facts:projection.lawyer_authored_facts||[]});
  assert.deepEqual({entry,projection},before);
  return {entry,projection,selection};
}

test('adapts a genuinely reviewed fact and accepted added fact from one saved release',async t=>{
  const f=await setup(t);
  const selected=await batch(f,f.snapshot.candidates[0],1,null);
  const added=await f.runtime.appendLawyerAuthoredFact(authoredInput(f,selected),reviewer);
  const published=await publish(f,selected);
  const saved=await selectedRelease(f,published.result.storyline_release_id);
  assert.equal(saved.selection.schema,SCHEMA);
  assert.deepEqual(saved.selection.read_scope,
    {storyline_release_id:published.result.storyline_release_id});
  assert.equal(saved.selection.records.length,2);
  const reviewed=saved.selection.records.find(row=>row.record_ref.record_kind==='REVIEWED_FACT');
  const authored=saved.selection.records.find(row=>row.record_ref.record_kind==='LAWYER_AUTHORED_FACT');
  assert.equal(reviewed.record_ref.record_id,saved.projection.facts[0].revision_id);
  assert.deepEqual(reviewed.value,saved.projection.facts[0].value);
  assert.deepEqual(reviewed.selected_evidence_span_ids,saved.projection.facts[0].evidence_span_ids);
  assert.equal(reviewed.lineage.candidate_id,saved.projection.facts[0].candidate_id);
  assert.equal(authored.record_ref.record_id,added.result.lawyer_fact_id);
  assert.equal(authored.record_ref.selected_revision_id,added.result.authored_revision_id);
  assert.deepEqual(authored.selected_evidence_span_ids,added.result.evidence_span_ids);
  assert.equal(authored.lineage.prior_lawyer_fact_id,null);
  assert.equal(Object.hasOwn(reviewed,'review_state'),false);
  assert.equal(Object.hasOwn(authored,'review_state'),false);
});

test('a corrected authored successor preserves saved lineage and leaves the prior release unchanged',async t=>{
  const f=await setup(t);
  const firstBatch=await batch(f,f.snapshot.candidates[0],1,null);
  const first=await f.runtime.appendLawyerAuthoredFact(authoredInput(f,firstBatch),reviewer);
  const firstRelease=await publish(f,firstBatch);
  const secondBatch=await batch(f,f.snapshot.candidates[1],3,firstBatch.head);
  const revised=await f.runtime.appendLawyerAuthoredFact(authoredInput(f,secondBatch,{
    authoring_request_id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',effect:'REVISE_AUTHORED_FACT',
    previous_lawyer_fact_id:first.result.lawyer_fact_id,
    expected_authored_revision_id:first.result.authored_revision_id,
    expected_authored_value_id:contentId('ordinary-draft-value',first.result.value),
    concept_id:'meeting.occurrence',value:{meeting_date:null,meeting_label:'Board meeting'},
    expected_lawyer_fact_head_id:first.result.lawyer_fact_id,
    reason:'Correct and accept the authored category.'}),reviewer);
  const revisedRelease=await publish(f,secondBatch);
  const oldSaved=await selectedRelease(f,firstRelease.result.storyline_release_id);
  const revisedSaved=await selectedRelease(f,revisedRelease.result.storyline_release_id);
  const oldAuthored=oldSaved.selection.records.find(row=>
    row.record_ref.record_kind==='LAWYER_AUTHORED_FACT');
  const current=revisedSaved.selection.records.find(row=>
    row.record_ref.record_kind==='LAWYER_AUTHORED_FACT');
  assert.equal(oldAuthored.record_ref.record_id,first.result.lawyer_fact_id);
  assert.equal(current.record_ref.record_id,revised.result.lawyer_fact_id);
  assert.equal(current.lineage.prior_lawyer_fact_id,first.result.lawyer_fact_id);
  assert.equal(current.lineage.prior_authored_revision_id,first.result.authored_revision_id);
  assert.equal(current.lineage.previous_lawyer_fact_head_id,first.result.lawyer_fact_id);
  assert.notDeepEqual(current.value,oldAuthored.value);
});

test('rejects a fabricated release and changed selected values under a genuine release',async t=>{
  const f=await setup(t);
  const selected=await batch(f,f.snapshot.candidates[0],1,null);
  await f.runtime.appendLawyerAuthoredFact(authoredInput(f,selected),reviewer);
  const published=await publish(f,selected);
  const releaseId=published.result.storyline_release_id;
  const reader=createSavedStorylineReadScopeReader({directory:f.saved.sourceDirectory,
    reviewStore:f.memory});
  const projection=await reader.read({storyline_release_id:releaseId});
  const entry=await f.memory.readByStorylineReleaseId(releaseId);
  const input={release_entry:entry,read_scope:projection.read_scope,
    analysis_snapshot_id:projection.analysis_snapshot_id,facts:projection.facts,
    lawyer_authored_facts:projection.lawyer_authored_facts};
  const fabricated=structuredClone(entry);
  fabricated.state.releases[releaseId].published_by='fabricated-reviewer';
  assert.throws(()=>createCombinedReviewedFactSelection({...input,release_entry:fabricated}),
    /READ_SCOPE_RELEASE_IDENTITY_INVALID/);
  const changed=structuredClone(input);
  changed.lawyer_authored_facts[0].value={entity_name:'Metsera',alias:'fabricated'};
  assert.throws(()=>createCombinedReviewedFactSelection(changed),
    /COMBINED_REVIEWED_FACT_SELECTION_MISMATCH/);
  const changedReviewed=structuredClone(input);
  changedReviewed.facts[0].value={...changedReviewed.facts[0].value,
    subject:'Fabricated reviewed value'};
  assert.throws(()=>createCombinedReviewedFactSelection(changedReviewed),
    /COMBINED_REVIEWED_FACT_SELECTION_MISMATCH/);
  const changedEvidence=structuredClone(input);
  changedEvidence.lawyer_authored_facts[0].evidence_span_ids=['evidence-span:'+'0'.repeat(64)];
  assert.throws(()=>createCombinedReviewedFactSelection(changedEvidence),
    /COMBINED_REVIEWED_FACT_SELECTION_MISMATCH/);
});

test('rejects a rehashed legacy release whose base proposal has no human acceptance overlay',async t=>{
  const f=await setup(t);
  const selected=await batch(f,f.snapshot.candidates[0],1,null);
  const published=await publish(f,selected);
  const original=await f.memory.readByStorylineReleaseId(published.result.storyline_release_id);
  const forged=structuredClone(original),state=forged.state;
  state.overlay_head_id=null;
  state.review_overlays=[];
  const originalRelease=state.releases[published.result.storyline_release_id];
  const originalReviewed=state.reviewed_snapshots[originalRelease.reviewed_snapshot_id];
  const originalTrust=state.trust_envelopes[originalReviewed.trust_envelope_id];
  const candidate=state.analysis_snapshot.candidates[0];
  assert.equal(candidate.review_state,'PROPOSED');
  const revision=state.analysis_snapshot.revisions.find(row=>
    row.candidate_id===candidate.candidate_id&&!Object.hasOwn(row,'prior_revision_id')
      &&!Object.hasOwn(row,'prior_revision_ids'));
  const accepted={candidate_id:candidate.candidate_id,concept_id:candidate.concept_id,
    evidence_span_id:revision.evidence_span_id,
    evidence_span_ids:[revision.evidence_span_id],occurrence_id:revision.occurrence_id,
    revision_id:revision.revision_id,value:structuredClone(revision.proposed_value)};
  const trustBody=structuredClone(originalTrust);delete trustBody.trust_envelope_id;
  delete trustBody.human_review_scope;
  delete trustBody.source_scope;
  const trust={trust_envelope_id:contentId('trust-envelope',trustBody),...trustBody};
  const reviewedBody=structuredClone(originalReviewed);delete reviewedBody.reviewed_snapshot_id;
  delete reviewedBody.selected_review_provenance;
  reviewedBody.trust_envelope_id=trust.trust_envelope_id;
  reviewedBody.accepted_revisions=[accepted];
  const reviewed={reviewed_snapshot_id:contentId('reviewed-snapshot',reviewedBody),...reviewedBody};
  const releaseBody=structuredClone(originalRelease);delete releaseBody.storyline_release_id;
  releaseBody.reviewed_snapshot_id=reviewed.reviewed_snapshot_id;
  const release={storyline_release_id:contentId('storyline-release',releaseBody),...releaseBody};
  state.trust_envelopes[trust.trust_envelope_id]=trust;
  state.reviewed_snapshots[reviewed.reviewed_snapshot_id]=reviewed;
  state.releases[release.storyline_release_id]=release;
  assert.doesNotThrow(()=>assertStorylineReleaseEntry(forged,release.storyline_release_id));
  assert.throws(()=>createCombinedReviewedFactSelection({release_entry:forged,
    read_scope:{storyline_release_id:release.storyline_release_id},
    analysis_snapshot_id:state.analysis_snapshot.analysis_snapshot_id,
    facts:[accepted],lawyer_authored_facts:[]}),
  /COMBINED_REVIEWED_FACT_SELECTION_HUMAN_ACCEPTANCE_REQUIRED/);
});
