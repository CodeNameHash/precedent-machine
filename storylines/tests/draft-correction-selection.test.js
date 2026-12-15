'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {verifyQuotation}=require('../lib/storylines/phase1a-analysis');
const {MEETING_DETAIL_PROCESS_PROFILE:profile}=require('../lib/storylines/phase2-meeting-detail-profile');
const m=require('../lib/server/draft-correction-selection');
function fixture(){
  const text='On January 13, 2012, the Board met. Qatalyst reported that Party D declined discussions.';
  const unit={document_id:'d'.repeat(64),source_unit_id:'source-unit:'+'a'.repeat(64),start_byte:0,end_byte:Buffer.byteLength(text),text,
    text_sha256:crypto.createHash('sha256').update(text).digest('hex')};
  const evidence=verifyQuotation(unit,text),candidate={candidate_id:'candidate:original',concept_id:'adviser.advice',value:{subject:'Party D status'},
    document_id:unit.document_id,source_unit_id:unit.source_unit_id,evidence,review_state:'PROPOSED',disposition:'resolved'};
  const revision={revision_id:'revision:original',candidate_id:candidate.candidate_id,occurrence_id:'occurrence:original',proposed_value:candidate.value,
    review_state:'PROPOSED',disposition:'resolved'};
  const body={candidates:[candidate],revisions:[revision],source_units:[unit]};
  const snapshot={...body,analysis_snapshot_id:contentId('analysis-snapshot',body)};
  const value={event_date:'January 13, 2012',relative_time:null,actors:['Qatalyst'],subject:'Party D status',description:'Qatalyst reported that Party D declined discussions.',
    conditions:[],related_event_references:[],proposal_response_category:null,proposal_response_stated_reason:null,
    occurrence_scope:'MEETING_DETAIL',meeting_reference:{kind:'SOURCE_ANCHOR',concept_id:'meeting.occurrence',document_id:unit.document_id,
      source_unit_id:unit.source_unit_id,evidence_span_id:evidence.evidence_span_id}};
  const input={snapshot,candidate_id:candidate.candidate_id,revision_id:revision.revision_id,target_profile:profile,
    target_concept_id:'process.material_event',value,citations:[{source_unit_id:unit.source_unit_id,quotation:text}],reason:'A status report is not advice.'};
  const correction=m.prepareDraftReclassification(input),source_review={version:'ordered-source-repair-review/1',state:'SOURCE_REVIEWED_NOT_ACCEPTED',
    correction_id:correction.correction_id,request_digest:null,response_digest:null,reviewed_operations:[{candidate_id:candidate.candidate_id,field:'concept_id',
      status:'SOURCE_SUPPORTED',evidence_span_ids:correction.evidence.map(e=>e.evidence_span_id),explanation:'The exact passage reports status, without advice.'}],
    reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false,publication:false};
  return {input,snapshot,correction,source_review,expected_review_id:contentId('draft-correction-source-review',source_review)};
}
test('draft reclassification binds separate profile/revision without acceptance or mutation',()=>{
  const a=fixture(),before=structuredClone(a),selection=m.prepareDraftCorrectionSelection(a);
  assert.deepEqual(a,before);assert.equal(selection.state,'DRAFT');assert.equal(selection.human_acceptance,false);
  const row=selection.records[0];assert.equal(row.original_record_ref.concept_id,'adviser.advice');
  assert.equal(row.concept_id,'process.material_event');assert.equal(row.target_profile.version,'2.7.0');
  assert.equal(row.checks.model,'NOT_CHECKED');assert.equal(row.checks.human,'NOT_REVIEWED');
  assert.notEqual(row.selected_revision_id,row.original_record_ref.selected_revision_id);
  assert.deepEqual(m.verifyDraftCorrectionSelection({snapshot:a.snapshot,selection,expected_review_id:a.expected_review_id}),selection);
});
test('changed profile, stale parent, forged review and changed quotation refuse',()=>{
  const a=fixture();assert.throws(()=>m.prepareDraftReclassification({...a.input,target_profile:{...profile,version:'2.8.0'}}));
  assert.throws(()=>m.prepareDraftReclassification({...a.input,revision_id:'stale'}));
  for(const mutate of [x=>x.source_review.human_acceptance=true,x=>x.source_review.reviewed_operations[0].evidence_span_ids=[],
    x=>x.source_review.reviewed_operations[0].status='ACCEPTED',x=>x.correction.target_profile.version='2.8.0',
    x=>x.correction.evidence[0].quotation='Invented',x=>x.source_review.reviewed_operations.push(x.source_review.reviewed_operations[0])]){
    const f=fixture();mutate(f);assert.throws(()=>m.prepareDraftCorrectionSelection(f));
  }
  const selection=m.prepareDraftCorrectionSelection(a);selection.records[0].checks.model='SUPPORTED';
  assert.throws(()=>m.verifyDraftCorrectionSelection({snapshot:a.snapshot,selection,expected_review_id:a.expected_review_id}));
  const forged=fixture();forged.source_review.reviewed_operations[0].explanation='Different review';
  forged.expected_review_id=contentId('draft-correction-source-review',forged.source_review);
  const resealed=m.prepareDraftCorrectionSelection(forged);
  assert.throws(()=>m.verifyDraftCorrectionSelection({snapshot:a.snapshot,selection:resealed,expected_review_id:a.expected_review_id}),/TRUSTED_REVIEW/);
});
test('actual saved QTS field corrections use the same draft selector without original changes',t=>{
  const dir=path.resolve(__dirname,'../.extract-runs/qts-ordered-source-repair-20261019');
  if(!fs.existsSync(path.join(dir,'source-review.json')))return t.skip('Private saved correction unavailable');
  const read=name=>JSON.parse(fs.readFileSync(path.join(dir,name))),snapshot=read('input.json').snapshot,
    correction=read('correction.json'),source_review=read('source-review.json'),before=structuredClone(snapshot);
  const selection=m.prepareDraftCorrectionSelection({snapshot,correction,source_review,
    expected_review_id:contentId('draft-correction-source-review',source_review)});
  assert.equal(selection.records.length,2);assert.deepEqual(snapshot,before);
  assert(selection.records.every(r=>r.checks.model==='NOT_CHECKED'&&r.concept_id===r.original_record_ref.concept_id));
});
test('actual Taleo draft application preserves originals and population, invalidates changed checks and binds exact owner',async t=>{
  const root=path.resolve(__dirname,'..'),file=path.join(root,'.extract-runs/taleo-grouping-prepared-20261019-v2/basis.json');
  if(!fs.existsSync(file))return t.skip('Private Taleo original unavailable');
  const basis=JSON.parse(fs.readFileSync(file)),snapshot=basis.snapshot,before=structuredClone(snapshot);
  const proposal=JSON.parse(fs.readFileSync(path.join(root,'.extract-runs/taleo-reading-prepared-20261019/qatalyst-status-repair-proposal.json')));
  const {createSavedStorylineReadScopeReader}=require('../lib/server/storyline-read-scope');
  const {loadLocalSourceBundle}=require('../lib/storylines/local-source-bundle');
  const directory=path.join(root,'.extract-runs/taleo-reconciliation-only-20261019'),scope=basis.fact_account.source_binding.read_scope;
  const reader=createSavedStorylineReadScopeReader({directory,reviewStore:{readByStorylineReleaseId:async()=>null},
    pinnedSnapshot:{...scope,analysis_snapshot_id:snapshot.analysis_snapshot_id}});
  const base_input={snapshot,read_scope:await reader.read(scope),canonical_bytes:loadLocalSourceBundle({directory}).readCanonicalBytes(),
    ordered_background_directory:directory,evidence_catalog:await reader.readAllEvidence(scope,{before_bytes:0,after_bytes:0})};
  const correction=m.prepareDraftReclassification({snapshot,candidate_id:proposal.original_record_ref.record_id,
    revision_id:proposal.original_record_ref.selected_revision_id,target_profile:profile,target_concept_id:proposal.proposed_concept_id,
    value:proposal.proposed_value,citations:[...proposal.evidence].reverse().map(({source_unit_id,quotation})=>({source_unit_id,quotation})),reason:proposal.rationale});
  const source_review={version:'ordered-source-repair-review/1',state:'SOURCE_REVIEWED_NOT_ACCEPTED',correction_id:correction.correction_id,
    request_digest:null,response_digest:null,reviewed_operations:[{candidate_id:correction.candidate_id,field:'concept_id',status:'SOURCE_SUPPORTED',
      evidence_span_ids:correction.evidence.map(e=>e.evidence_span_id),explanation:'Offline regression of the independently checked source report, not human acceptance.'}],
    reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false,publication:false};
  const selection=m.prepareDraftCorrectionSelection({snapshot,correction,source_review,expected_review_id:contentId('draft-correction-source-review',source_review)});
  const unaffected=basis.fact_account.records.filter(row=>row.record_ref.record_id!==correction.candidate_id
    &&row.record_ref.concept_id!=='meeting.occurrence').slice(0,2);
  base_input.model_assessments=unaffected.map((row,index)=>({source_account_id:basis.fact_account.source_account_id,
    record_ref:row.record_ref,state:index===0?'SUPPORTED':'UNRESOLVED',assessment_id:'test-assessment:'+index}));
  const source_review_ids=[selection.source_review_id];
  const output=m.applyDraftCorrectionSelections({base_input,selections:[selection],source_review_ids});
  const context=m.createDraftCorrectionContext({base_input,selections:[selection],source_review_ids});
  assert.equal(m.createDraftCorrectionContext(context),context);
  assert.deepEqual(snapshot,before);assert.equal(output.fact_account.records.length,153);assert.equal(output.fact_account.held_records.length,1);
  assert.notEqual(output.fact_account.account_id,basis.fact_account.account_id);
  assert.notEqual(output.fact_account.source_account_id,basis.fact_account.source_account_id);
  assert(!output.fact_account.records.some(row=>row.record_ref.record_id===correction.candidate_id));
  const replacement=output.fact_account.records.find(row=>row.draft_correction_lineage);
  assert.equal(replacement.record_ref.concept_id,'process.material_event');assert.equal(replacement.checks.model.state,'NOT_CHECKED');
  assert.equal(replacement.checks.human.state,'NOT_REVIEWED');assert.equal(replacement.draft_correction_lineage.meeting_owner.record_id,proposal.exact_owner.record_ref?.record_id||proposal.exact_owner.record_id);
  assert.equal(replacement.draft_correction_lineage.verified_primary_source.quotation,correction.evidence[0].quotation);
  const origins=require('../lib/server/selected-source-origins').selectedSourceOrigins;
  assert(origins({snapshot,fact_account:output.fact_account}).unresolved.some(r=>r.record_ref.record_id===replacement.record_ref.record_id));
  const origin=origins({snapshot,fact_account:output.fact_account,draft_correction_input:context}).rows.find(r=>r.record_ref.record_id===replacement.record_ref.record_id);
  assert.equal(origin.evidence_span_id,correction.evidence[0].evidence_span_id);assert.equal(origin.start_byte,correction.evidence[0].start_byte);
  assert.throws(()=>origins({snapshot,fact_account:output.fact_account,draft_correction_input:{}}));
  assert.deepEqual(output.membership_assessments,[]);assert.deepEqual(output.source_assessments,[]);
  assert.equal(output.fact_account.records.find(row=>row.record_ref.record_id===unaffected[0].record_ref.record_id).checks.model.state,'NOT_CHECKED');
  assert.equal(output.fact_account.records.find(row=>row.record_ref.record_id===unaffected[1].record_ref.record_id).checks.model.state,'UNRESOLVED');
  const resolve=require('../lib/storylines/selected-reference-resolver').createSelectedReferenceResolver(output.fact_account,
    {draft_correction_input:context});
  const prior=basis.fact_account.records.find(row=>row.record_ref.record_id===correction.candidate_id);
  assert.equal(resolve({kind:'CANDIDATE',candidate_id:correction.candidate_id,concept_id:'adviser.advice',
    evidence_span_id:prior.selected_evidence_span_ids[0]},'adviser.advice').state,'UNRESOLVED');
  const display=require('../lib/storylines/ordinary-reading-display-groups'),owner=replacement.draft_correction_lineage.meeting_owner;
  const ownerProof=replacement.record.value.meeting_reference.evidence_span_id,childProof=replacement.selected_evidence_span_ids[0];
  const anchors={schema:display.DRAFT_CORRECTION_MEETING_ANCHORS_SCHEMA,
    ordinary_chronological_account_id:output.fact_account.source_account_id,analysis_snapshot_id:snapshot.analysis_snapshot_id,source_links:[],
    anchors:[{child_occurrence_id:replacement.record_ref.occurrence_id,meeting_occurrence_id:owner.occurrence_id,
      child_candidate_id:replacement.record_ref.record_id,meeting_candidate_id:owner.record_id,
      document_id:correction.evidence[0].document_id,source_unit_id:correction.evidence[0].source_unit_id,
      child_evidence_span_id:childProof,meeting_evidence_span_id:ownerProof,basis:'EXPLICIT_SOURCE_MEETING_REFERENCE',
      unresolved_reference_id:null,meeting_reference_policy:'VERIFIED_SELECTED_MEETING_OWNER_V2'}]};
  const proposed={schema:display.DISPLAY_GROUP_LIST_SCHEMA,ordinary_chronological_account_id:output.fact_account.source_account_id,
    analysis_snapshot_id:snapshot.analysis_snapshot_id,read_scope:output.source_account.read_scope,display_groups:[{
      anchor_occurrence_id:owner.occurrence_id,member_occurrence_ids:[replacement.record_ref.occurrence_id],
      supporting_evidence_span_ids:[ownerProof,childProof],basis:'BOARD_MEETING_CARD'}]};
  const selected={fact_account:output.fact_account,records:output.fact_account.records.map(r=>({...r.record,evidence_span_ids:r.selected_evidence_span_ids})),
    groups:[{anchor_occurrence_id:owner.occurrence_id,anchor_record_id:owner.record_id,member_record_ids:[replacement.record_ref.record_id]}]};
  const args=[output.source_account,output.fact_account.records.map(r=>r.record_ref.record_id),proposed,anchors,selected];
  assert.equal(display.projectOrdinaryReadingDisplayGroups(...args,{draft_correction_input:context}).display_groups.length,1);
  assert.throws(()=>display.projectOrdinaryReadingDisplayGroups(...args));
  assert.throws(()=>display.projectOrdinaryReadingDisplayGroups(...args.slice(0,3),{...anchors,schema:display.REVIEWED_MEETING_ANCHORS_SCHEMA},selected,
    {draft_correction_input:context}));
  const duplicate=[selection,selection];assert.throws(()=>m.applyDraftCorrectionSelections({base_input,selections:duplicate,
    source_review_ids:[...source_review_ids,...source_review_ids]}),/DUPLICATE_TARGET/);
});
