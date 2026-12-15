'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {fixture,id}=require('./helpers/combined-event-detail-fixture');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {createCombinedEventAccount}=require('../lib/server/combined-event-account');
const {buildCombinedGroupingPacketRequest,validateCombinedGroupingPacket,
  assembleReviewedCombinedGroupingPacket,convertRecordedGroupingPacket}=require('../lib/server/combined-event-grouping-packet');
const {encodeCombinedModelReferences}=require('../lib/server/combined-model-reference-codec');

test('reviewed corrected meeting children use correction anchors and keep other records pending',()=>{
  const correctionApi=require('../lib/server/draft-correction-selection');
  const profile=require('../lib/storylines/phase2-meeting-detail-profile').MEETING_DETAIL_PROCESS_PROFILE;
  const text='On January 13, 2012, the Board met. At the meeting Qatalyst reported that Party D declined discussions.';
  const bytes=Buffer.from(text),sha=value=>require('node:crypto').createHash('sha256').update(value).digest('hex');
  const unit={document_id:'d'.repeat(64),source_unit_id:id('source-unit',101),start_byte:0,end_byte:bytes.length,text,text_sha256:sha(bytes)};
  const evidence=require('../lib/storylines/phase1a-analysis').verifyQuotation(unit,text);
  const values=[['meeting.occurrence',{meeting_date:'January 13, 2012',meeting_label:'Board meeting'}],
    ['adviser.advice',{adviser:'Qatalyst',subject:'Party D status',advice_date:'January 13, 2012',relative_time:null,disclosed_substance:'Party D declined discussions.',meeting_reference:null}],
    ['contact.event',{contact_date:'January 13, 2012',relative_time:null,actors:['Party D'],contact_form:'Discussion',subject:'Other contact',conditions:[],related_event_references:[]}]];
  const candidates=values.map(([concept_id,value],i)=>({candidate_id:id('candidate',101+i),concept_id,value,
    document_id:unit.document_id,source_unit_id:unit.source_unit_id,evidence,review_state:'PROPOSED',disposition:'resolved'}));
  const revisions=candidates.map((c,i)=>({revision_id:id('revision',101+i),candidate_id:c.candidate_id,
    occurrence_id:id('occurrence',101+i),proposed_value:c.value,evidence_span_id:evidence.evidence_span_id,review_state:'PROPOSED',disposition:'resolved'}));
  const range={range_id:'range:background',range_key:'BACKGROUND',scope_role:'BACKGROUND',start_byte:0,end_byte:bytes.length,text_sha256:sha(bytes)};
  const manifest={document_id:unit.document_id,units:[{source_unit_id:unit.source_unit_id,sequence_index:0,start_byte:0,end_byte:bytes.length}],ranges:[range],
    source_scope:{state:'SELECTED_RANGES_ONLY',whole_document_complete:false,selected_range_ids:[range.range_id]},
    unit_provenance:[{source_unit_id:unit.source_unit_id,range_ref:{range_id:range.range_id,range_key:'BACKGROUND',scope_role:'BACKGROUND'}}]};
  manifest.section_manifest_id=contentId('ordered-section-manifest',manifest);
  const snapshot={analysis_run_id:id('analysis-run',101),transaction_id:id('transaction',101),extraction_profile:profile,
    candidates,revisions,source_units:[unit],documents:[{document_id:unit.document_id,canonical_sha256:sha(bytes),canonical_byte_derivation:{canonical_byte_length:bytes.length}}],
    section_manifest:manifest,source_scope:{state:'PARTIAL',basis:'SELECTED_STRUCTURAL_RANGES',whole_filing_complete:false,
      document_id:unit.document_id,selected_source_unit_ids:[unit.source_unit_id],selected_ranges:[range]}};
  snapshot.analysis_snapshot_id=contentId('analysis-snapshot',snapshot);
  const scope={schema:'storylines-read-scope/1.0.0',scope_kind:'ANALYSIS_RUN',read_scope:{analysis_run_id:snapshot.analysis_run_id},
    transaction_id:snapshot.transaction_id,analysis_snapshot_id:snapshot.analysis_snapshot_id,status:'ready',release:null,facts:[],
    proposals:candidates.map(c=>({...c,evidence_span_ids:[evidence.evidence_span_id],revisions:revisions.filter(r=>r.candidate_id===c.candidate_id)}))};
  const base_input={snapshot,read_scope:scope,canonical_bytes:bytes,
    background_scope:require('../lib/storylines/ordinary-background-record-scope').classifyOrdinaryBackgroundRecordScope({analysis_snapshot:snapshot}),
    evidence_catalog:[{...evidence,schema:'storylines-scoped-evidence/1.0.0',read_scope:scope.read_scope}]};
  const correction=correctionApi.prepareDraftReclassification({snapshot,candidate_id:candidates[1].candidate_id,revision_id:revisions[1].revision_id,
    target_profile:profile,target_concept_id:'process.material_event',value:{event_date:'January 13, 2012',relative_time:'At the meeting',actors:['Qatalyst'],
      subject:'Party D status',description:'Qatalyst reported that Party D declined discussions.',conditions:[],related_event_references:[],
      proposal_response_category:null,proposal_response_stated_reason:null,occurrence_scope:'MEETING_DETAIL',meeting_reference:{kind:'SOURCE_ANCHOR',concept_id:'meeting.occurrence',document_id:unit.document_id,source_unit_id:unit.source_unit_id,evidence_span_id:evidence.evidence_span_id}},
    citations:[{source_unit_id:unit.source_unit_id,quotation:text}],reason:'A reported status is not substantive advice.'});
  const review={version:'ordered-source-repair-review/1',state:'SOURCE_REVIEWED_NOT_ACCEPTED',correction_id:correction.correction_id,
    request_digest:null,response_digest:null,reviewed_operations:[{candidate_id:candidates[1].candidate_id,field:'concept_id',status:'SOURCE_SUPPORTED',
      evidence_span_ids:[evidence.evidence_span_id],explanation:'Synthetic independent source review of reported status.'}],
    reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false,publication:false};
  const selection=correctionApi.prepareDraftCorrectionSelection({snapshot,correction,source_review:review,expected_review_id:contentId('draft-correction-source-review',review)});
  const draftInput={base_input,selections:[selection],source_review_ids:[selection.source_review_id]},applied=correctionApi.applyDraftCorrectionSelections(draftInput);
  const context=correctionApi.createDraftCorrectionContext(draftInput),child=applied.fact_account.records.find(r=>r.draft_correction_lineage),owner=applied.fact_account.records.find(r=>r.record_ref.record_id===candidates[0].candidate_id);
  const limitations={fact_account_id:applied.fact_account.account_id,source_account_id:applied.fact_account.source_account_id,source_binding:applied.fact_account.source_binding,items:[],unbound_items:[]};
  const packet_input={fact_account:applied.fact_account,source_account:applied.source_account,source_units:[{index:0,source_unit_id:unit.source_unit_id,text}],
    cases:[{case_id:'corrected-child',record_ids:[owner.record_ref.record_id,child.record_ref.record_id],source_indices:[0]}],
    meeting_reference_policy:'VERIFIED_SELECTED_MEETING_OWNER_V2',draft_correction_input:context,
    reference_limitations:{...limitations,reference_limitations_id:contentId('combined-reference-limitations',limitations)}};
  const request=buildCombinedGroupingPacketRequest(packet_input);
  const quote=row=>({record_id:row.record_ref.record_id,evidence_span_id:evidence.evidence_span_id,source_unit_id:unit.source_unit_id,quotation:text});
  const output={schema:'combined-event-grouping-output/3',request_id:request.request_id,decisions:[owner,child].map(row=>({record_id:row.record_ref.record_id,
    disposition:row===owner?'SEPARATE':'OWNED',owner_record_id:row===owner?null:owner.record_ref.record_id,evidence:row===owner?[quote(owner)]:[quote(child),quote(owner)],
    rationale:'The source expressly places the reported status at this Board meeting.',uncertainty:[]})),context_edges:[],reference_resolutions:[],source_examination:'MODEL_REPORTED_ONLY',human_review:'NOT_REVIEWED',fact_acceptance:false};
  const validation=validateCombinedGroupingPacket(output,request),before=structuredClone(applied.fact_account);
  const prepared=assembleReviewedCombinedGroupingPacket({packet_input,request,validation,source_review:sourceReview(validation),pending_record_policy:'DEFER_UNPROCESSED_GROUPING_RECORDS_V1'});
  assert.equal(prepared.meeting_anchors.schema,'storylines-reading-meeting-anchors/1.3.0');
  assert.deepEqual(prepared.event_account.pending_record_ids,[candidates[2].candidate_id]);
  assert(prepared.event_account.events[0].members.some(r=>r.record_ref.record_id===child.record_ref.record_id));
  assert.deepEqual(applied.fact_account,before);assert.equal(prepared.fact_acceptance,false);
  assert.throws(()=>assembleReviewedCombinedGroupingPacket({packet_input:{...packet_input,draft_correction_input:null},request,validation,source_review:sourceReview(validation),pending_record_policy:'DEFER_UNPROCESSED_GROUPING_RECORDS_V1'}));
});

const qtsGrouping=path.resolve(__dirname,'../.extract-runs/qts-ordinary214-observed-grouping-20261020/grouping-0');
const qtsConversion=path.resolve(__dirname,'../.extract-runs/qts-ordinary214-grouping0-format-conversion-20261020/receipt.json');
test('captured QTS first packet keeps later records pending without changing selected facts',{
  skip:!fs.existsSync(qtsConversion)
},()=>{
  const prepared=JSON.parse(fs.readFileSync(path.join(qtsGrouping,'prepared.json')));
  const conversion=JSON.parse(fs.readFileSync(qtsConversion)).conversion;
  const review=JSON.parse(fs.readFileSync(path.resolve(__dirname,
    '../.extract-runs/qts-ordinary214-grouping0-converted-source-review-20261020.json')));
  const before=structuredClone(prepared.packet_input.fact_account);
  const result=assembleReviewedCombinedGroupingPacket({packet_input:prepared.packet_input,
    request:prepared.request,validation:conversion.validation,source_review:review,
    pending_record_policy:'DEFER_UNPROCESSED_GROUPING_RECORDS_V1'});
  const current=new Set(prepared.request.owned_record_ids);
  const pending=before.records.map(row=>row.record_ref.record_id).filter(id=>!current.has(id)).sort();
  assert.deepEqual(result.event_account.pending_record_ids,pending);
  assert.equal(pending.length,253);
  assert.deepEqual(prepared.packet_input.fact_account,before);
  const assigned=new Set(result.event_account.events.flatMap(event=>event.members.map(row=>row.record_ref.record_id)));
  assert(pending.every(id=>!assigned.has(id)));
  assert(result.event_account.events.some(event=>event.members.some(row=>
    row.record_ref.record_id==='candidate:4c520f28753b5d7c03d04275fb31ef3a4df6e6911953035f4c56565b458acdec')));
  assert.throws(()=>require('../lib/server/combined-reading-batches').prepareCombinedReadingBatches({
    fact_account:before,source_account:prepared.packet_input.source_account,event_account:result.event_account}),
    /GROUPING_INCOMPLETE/);
});

function input() {
  const {fact_account,source_account}=fixture();
  Object.assign(source_account,{scope_kind:'ANALYSIS_RUN',read_scope:{analysis_run_id:id('analysis-run',1)},
    analysis_snapshot_id:id('analysis-snapshot',1),record_count:7,occurrence_count:7});
  for(const row of fact_account.records)row.record.evidence_span_ids=row.selected_evidence_span_ids;
  for(const occurrence of source_account.dated_occurrences.slice(1,6)) {
    occurrence.timing={state:'EXACT_DATE',label:'2025-09-10',sort_key:'2025-09-10'};
  }
  for(const occurrence of source_account.dated_occurrences)for(const record of occurrence.records) {
    record.evidence_span_ids=fact_account.records.find(row=>row.record_ref.record_id===record.record_id).selected_evidence_span_ids;
  }
  fact_account.source_account_id=contentId('ordinary-chronological-account',source_account);
  fact_account.source_binding.analysis_snapshot_id=source_account.analysis_snapshot_id;
  delete fact_account.account_id;fact_account.account_id=contentId('combined-fact-account',fact_account);
  const anchor=fact_account.records[0];
  const event_draft={fact_account_id:fact_account.account_id,events:[{
    anchor:{record_ref:anchor.record_ref,evidence_span_ids:anchor.selected_evidence_span_ids},members:[],context:[],claims:[]}]};
  const prior={event_draft,membership_links:[],assessments:[]};
  prior.event_account=createCombinedEventAccount({fact_account,source_account,...prior});
  const limitations={fact_account_id:fact_account.account_id,source_account_id:fact_account.source_account_id,
    source_binding:fact_account.source_binding,items:[],unbound_items:[]};
  return {fact_account,source_account,reference_limitations:{...limitations,
    reference_limitations_id:contentId('combined-reference-limitations',limitations)},source_units:fact_account.evidence_catalog.map((row,index)=>({
    index,source_unit_id:row.source_unit_id,text:row.quotation})),
    cases:[{case_id:'next',record_ids:[2,3,4,5,6,7].map(n=>id('candidate',n)),source_indices:[0,1,2,3,4,5,6]}],
    context_record_ids:[id('candidate',1)],prior_grouping_preparation:prior};
}

function quote(request,n) {
  const row=request.records.find(row=>row.record_ref.record_id===id('candidate',n));
  const evidence=request.evidence.find(row=>row.evidence_span_id===id('evidence-span',n));
  return {record_id:row.record_ref.record_id,evidence_span_id:evidence.evidence_span_id,
    source_unit_id:evidence.source_unit_id,quotation:evidence.quotation};
}

function output(request) {
  return {schema:'combined-event-grouping-output/3',request_id:request.request_id,
    decisions:[2,3,4,5,6,7].map(n=>({record_id:id('candidate',n),disposition:n===6?'OWNED':'SEPARATE',
      owner_record_id:n===6?id('candidate',2):null,evidence:(n===6?[6,2]:[n]).map(n=>quote(request,n)),
      rationale:'Separate source assessment is still required.',uncertainty:[]})),
    context_edges:[{event_anchor_record_id:id('candidate',2),context_record_id:id('candidate',1),
      evidence:[quote(request,2),quote(request,1)],rationale:'Earlier proposal supplies context.'}],
    reference_resolutions:[],source_examination:'MODEL_REPORTED_ONLY',human_review:'NOT_REVIEWED',fact_acceptance:false};
}

function rebind(f) {
  f.fact_account.source_account_id=contentId('ordinary-chronological-account',f.source_account);
  delete f.fact_account.account_id;f.fact_account.account_id=contentId('combined-fact-account',f.fact_account);
  f.prior_grouping_preparation.event_draft.fact_account_id=f.fact_account.account_id;
  f.prior_grouping_preparation.event_account=createCombinedEventAccount({fact_account:f.fact_account,
    source_account:f.source_account,...f.prior_grouping_preparation});
  const limitations={fact_account_id:f.fact_account.account_id,source_account_id:f.fact_account.source_account_id,
    source_binding:f.fact_account.source_binding,items:[],unbound_items:[]};
  f.reference_limitations={...limitations,reference_limitations_id:contentId('combined-reference-limitations',limitations)};
  return f;
}

function moveOccurrence(f,recordNumber,targetNumber) {
  const recordId=id('candidate',recordNumber),target=id('occurrence',targetNumber);
  const fact=f.fact_account.records.find(row=>row.record_ref.record_id===recordId);
  fact.record_ref.occurrence_id=target;fact.record.occurrence_id=target;
  const sourceIndex=f.source_account.dated_occurrences.findIndex(row=>row.records.some(record=>record.record_id===recordId));
  const [sourceOccurrence]=f.source_account.dated_occurrences.splice(sourceIndex,1);
  sourceOccurrence.records[0].occurrence_id=target;
  f.source_account.dated_occurrences.find(row=>row.occurrence_id===target).records.push(sourceOccurrence.records[0]);
  f.source_account.occurrence_count-=1;
  return rebind(f);
}

function sourceReview(validation) {
  const body={schema:'combined-event-grouping-packet-source-review/3',validation_id:validation.validation_id,
    request_id:validation.request_id,reviewer_kind:'AGENT_SOURCE_REVIEW',provider_run_id:null,
    decisions:validation.decision_bindings.map(binding=>({decision_id:binding.decision_id,state:'SUPPORTED',
      rationale:'The complete selected source supports this grouping decision.',
      evidence:validation.output.decisions.find(row=>row.record_id===binding.record_id).evidence})),
    context_edges:validation.context_edge_bindings.map(binding=>({edge_id:binding.edge_id,state:'SUPPORTED',
      rationale:'The complete selected source supports this context edge.'})),human_review:'NOT_REVIEWED',fact_acceptance:false};
  return {...body,review_id:contentId('combined-event-grouping-packet-source-review',body)};
}

test('a grouping chain cannot enable the pending policy after a legacy preparation',()=>{
  const f=input(),request=buildCombinedGroupingPacketRequest(f);
  const validation=validateCombinedGroupingPacket(output(request),request);
  assert.throws(()=>assembleReviewedCombinedGroupingPacket({packet_input:f,request,validation,
    source_review:sourceReview(validation),pending_record_policy:'DEFER_UNPROCESSED_GROUPING_RECORDS_V1'}),
  /PENDING_POLICY_CHANGED/);
});

function semanticReview(f) {
  const record=f.fact_account.records.find(row=>row.record_ref.record_id===id('candidate',2));
  const evidence=f.fact_account.evidence_catalog.find(row=>row.evidence_span_id===record.selected_evidence_span_ids[0]);
  const unit=f.source_units.find(row=>row.source_unit_id===evidence.source_unit_id);
  const assessment=(field,state,issue)=>{const body={source_account_id:f.fact_account.source_account_id,
    fact_account_id:f.fact_account.account_id,record_ref:structuredClone(record.record_ref),field,state,
    observed_value:structuredClone(record.record.value[field]),
    selected_value_id:contentId('combined-semantic-selected-value',record.record.value),
    evidence:[{source_index:unit.index,source_unit_id:unit.source_unit_id,quotation:evidence.quotation}],issue,
    scope:'FIELD_ONLY'};return {...body,assessment_id:contentId('combined-recorded-semantic-assessment',body)};};
  const body={schema:'storylines-combined-semantic-review/1.0.0',fact_account_id:f.fact_account.account_id,
    source_account_id:f.fact_account.source_account_id,artifact_sha256:'a'.repeat(64),assessments:[
      assessment('source_binding_characterisation','CONFLICTING','The source does not prove this stronger status.'),
      assessment('proposal_date','UNRESOLVED','The source date does not prove when work began.')],
    authorship:{method:'AGENT_AUTHORED',model:null,model_run_id:null},human_review_state:'NOT_REVIEWED',
    fact_acceptance:false,provider_calls:0};
  return {...body,review_id:contentId('combined-semantic-review',body)};
}

function ownershipReview(f,number,field) {
  const review=semanticReview(f),record=f.fact_account.records[number-1];
  const evidence=f.fact_account.evidence_catalog.find(row=>row.evidence_span_id===record.selected_evidence_span_ids[0]);
  const unit=f.source_units.find(row=>row.source_unit_id===evidence.source_unit_id);
  const body={source_account_id:f.fact_account.source_account_id,fact_account_id:f.fact_account.account_id,
    record_ref:record.record_ref,field,state:'CONFLICTING',
    observed_value:field==='concept_id'?record.record_ref.concept_id:record.record.value[field],
    selected_value_id:contentId('combined-semantic-selected-value',record.record.value),
    evidence:[{source_index:unit.index,source_unit_id:unit.source_unit_id,quotation:evidence.quotation}],
    issue:'This classification or ownership reference is not supported.',scope:'FIELD_ONLY'};
  review.assessments=[{...body,assessment_id:contentId('combined-recorded-semantic-assessment',body)}];
  delete review.review_id;review.review_id=contentId('combined-semantic-review',review);
  return review;
}

test('held concepts cannot establish events and their typed children do not retain mandatory ownership',()=>{
  const f=input(),packetInput={...f,semantic_review:ownershipReview(f,2,'concept_id')};
  const request=buildCombinedGroupingPacketRequest(packetInput),record=request.records.find(row=>row.record_ref.record_id===id('candidate',2));
  const child=request.records.find(row=>row.record_ref.record_id===id('candidate',6));
  assert.equal(record.required_unresolved,true);assert.equal(record.locked_owner_record_id,null);
  assert.equal(child.locked_owner_record_id,null);assert.equal(child.semantic_ownership_hold,'SEMANTIC_OWNER_HELD');
  assert.equal(record.safe_value.consideration,f.fact_account.records[1].record.value.consideration);
  assert.throws(()=>validateCombinedGroupingPacket(output(request),request),/SEMANTIC_OWNERSHIP_HELD/);
  const value=output(request);value.context_edges=[];
  for(const n of [2,6])Object.assign(value.decisions.find(row=>row.record_id===id('candidate',n)),{
    disposition:'UNRESOLVED',owner_record_id:null,evidence:[quote(request,n)],uncertainty:['Ownership depends on a held classification.']});
  const validation=validateCombinedGroupingPacket(value,request);
  const prepared=assembleReviewedCombinedGroupingPacket({request,validation,packet_input:packetInput,source_review:sourceReview(validation)});
  assert.deepEqual(prepared.unassigned_record_ids,[id('candidate',2),id('candidate',6)]);
});

test('held typed references cannot force ownership but preserve independently reviewed context',()=>{
  const f=input(),packetInput={...f,semantic_review:ownershipReview(f,6,'revised_bid_reference')};
  const request=buildCombinedGroupingPacketRequest(packetInput),record=request.records.find(row=>row.record_ref.record_id===id('candidate',6));
  assert.equal(record.safe_value.revised_bid_reference,null);assert.equal(record.locked_owner_record_id,null);
  assert.equal(record.required_unresolved,false);assert.equal(record.safe_value.description,f.fact_account.records[5].record.value.description);
  assert.throws(()=>validateCombinedGroupingPacket(output(request),request),/SEMANTIC_OWNERSHIP_HELD/);
  const value=output(request);Object.assign(value.decisions.find(row=>row.record_id===id('candidate',6)),{
    disposition:'CONTEXT',owner_record_id:null,evidence:[quote(request,6)]});
  value.context_edges.push({event_anchor_record_id:id('candidate',2),context_record_id:id('candidate',6),
    evidence:[quote(request,2),quote(request,6)],rationale:'Independent source evidence supports context, not ownership.'});
  const validation=validateCombinedGroupingPacket(value,request);
  const prepared=assembleReviewedCombinedGroupingPacket({request,validation,packet_input:packetInput,source_review:sourceReview(validation)});
  const event=prepared.event_account.events.find(row=>row.anchor.record_ref.record_id===id('candidate',2));
  assert.deepEqual(event.members.map(row=>row.record_ref.record_id),[id('candidate',2)]);
  assert.equal(event.context.some(row=>row.record_ref.record_id===id('candidate',6)),true);
  assert.deepEqual(prepared.unassigned_record_ids,[id('candidate',6)]);
  const tampered=structuredClone(request);tampered.records.find(row=>row.record_ref.record_id===id('candidate',6)).semantic_ownership_hold=null;
  delete tampered.request_id;tampered.request_id=contentId('combined-event-grouping-request',tampered);
  assert.throws(()=>validateCombinedGroupingPacket({...value,request_id:tampered.request_id},tampered),/SEMANTIC_OWNERSHIP_BINDING_INVALID/);
});

test('semantic review refuses already-owned held prior classifications rather than changing prior ownership',()=>{
  const f=input(),before=structuredClone(f.prior_grouping_preparation);
  assert.throws(()=>buildCombinedGroupingPacketRequest({...f,semantic_review:ownershipReview(f,1,'concept_id')}),/PRIOR_SEMANTIC_OWNERSHIP_HELD/);
  assert.deepEqual(f.prior_grouping_preparation,before);
});

test('semantic review refuses held prior ownership references even outside current packet records',()=>{
  const f=input(),select=n=>({record_ref:f.fact_account.records[n-1].record_ref,
    evidence_span_ids:f.fact_account.records[n-1].selected_evidence_span_ids});
  f.prior_grouping_preparation.event_draft.events=[{anchor:select(2),members:[select(6)],context:[],claims:[]}];
  rebind(f);f.cases[0].record_ids=[3,4,5,7].map(n=>id('candidate',n));f.context_record_ids=[id('candidate',2)];
  assert.throws(()=>buildCombinedGroupingPacketRequest({...f,semantic_review:ownershipReview(f,6,'revised_bid_reference')}),
    /PRIOR_SEMANTIC_OWNERSHIP_HELD/);
});

test('saved first two packets retain exact requests, validations and reviewed preparations without semantic review',t=>{
  const base=path.resolve(__dirname,'../.extract-runs/metsera-grouping-packets-20260913');
  const ids=['919cd7140b1d4f28088580a3daefc5a51eb71d0e15cf535b6c0eada76e925284',
    'e6fcc20543ae95e6a9ea803054684c064a936a343b57a04166b9d586ec7a48c9'];
  if(ids.some(id=>!fs.existsSync(path.join(base,'combined-event-grouping-request:'+id,'request.json')))) {
    t.skip('Private recorded fixtures are not installed.');return;
  }
  for(const id of ids) {
    const directory=path.join(base,'combined-event-grouping-request:'+id);
    const read=name=>JSON.parse(fs.readFileSync(path.join(directory,name)));
    const packet=read('packet-input.json'),packetInput={fact_account:read('fact-account.json'),source_account:read('source-account.json'),
      source_units:read('source-units.json'),cases:packet.cases,context_record_ids:packet.context_record_ids,
      reference_limitations:read('reference-limitations.json'),prior_grouping_preparation:read('prior-grouping.json')};
    const request=read('request.json'),validation=read('converted-validation.json');
    assert.deepEqual(buildCombinedGroupingPacketRequest(packetInput),request);
    assert.deepEqual(buildCombinedGroupingPacketRequest({...packetInput,semantic_review:null}),request);
    assert.deepEqual(validateCombinedGroupingPacket(read('converted-output.json'),request),validation);
    if(fs.existsSync(path.join(directory,'reviewed-preparation.json')))assert.deepEqual(
      assembleReviewedCombinedGroupingPacket({request,validation,packet_input:packetInput,source_review:read('source-review.json')}),
      read('reviewed-preparation.json'));
  }
});

test('recorded packet conversion expands only exact dictionary references and retains duplicate source evidence on its edge',()=>{
  const request=buildCombinedGroupingPacketRequest(input()),row=request.records.find(row=>row.record_ref.record_id===id('candidate',2));
  request.reference_limitations=[{unresolved_reference_id:id('unresolved-reference',1),related_record_ref:row.record_ref,
    allowed_target_fields:['related_event_references'],evidence:quote(request,2)}];
  delete request.request_id;request.request_id=contentId('combined-event-grouping-request',request);
  const encoding=encodeCombinedModelReferences(request),raw=output(request);
  const context=raw.decisions.find(row=>row.record_id===id('candidate',4));
  context.disposition='CONTEXT';context.evidence=[quote(request,4),quote(request,2)];
  raw.context_edges.push({event_anchor_record_id:id('candidate',2),context_record_id:id('candidate',4),
    evidence:[quote(request,2),quote(request,4)],rationale:'The source supplies a contextual comparison.'});
  const handle=encoding.reference_binding.dictionary.find(item=>item.id===row.record_ref.record_id).handle;
  raw.reference_resolutions=[{unresolved_reference_id:id('unresolved-reference',1),owner_record_ref:handle,
    selected_value:row.value,state:'UNRESOLVED',target_field:null,proposed_target_record_refs:[],evidence:[quote(request,2)],
    rationale:'The source does not supply the missing term.',reference_list_complete:false}];
  const before=structuredClone(raw),converted=convertRecordedGroupingPacket(raw,{request,...encoding});
  assert.deepEqual(raw,before);assert.equal(converted.validation.structural_state,'PASS');
  assert.deepEqual(converted.output.context_edges,raw.context_edges);
  assert.deepEqual(converted.output.reference_resolutions[0].owner_record_ref,row.record_ref);
  assert.deepEqual(converted.output.reference_resolutions[0].selected_value,row.value);
  assert.deepEqual(converted.receipt.changes.map(row=>row.operation),['EXPAND_EXACT_RECORD_REFERENCE','REMOVE_DUPLICATE_EDGE_CITATION']);
  const missing=structuredClone(raw);missing.context_edges.pop();
  assert.throws(()=>convertRecordedGroupingPacket(missing,{request,...encoding}),/CONVERSION_EVIDENCE_NOT_RETAINED/);
  const changed=structuredClone(raw);changed.decisions.find(row=>row.record_id===id('candidate',4)).evidence[1].quotation='Changed quote';
  assert.throws(()=>convertRecordedGroupingPacket(changed,{request,...encoding}),/CONVERSION_EVIDENCE_NOT_RETAINED/);
  const unknown=structuredClone(raw);unknown.reference_resolutions[0].owner_record_ref='ref999999';
  assert.throws(()=>convertRecordedGroupingPacket(unknown,{request,...encoding}),/UNKNOWN_HANDLE|CONVERSION_RECORD_INVALID/);
});

test('recorded conversion restores only an exact selected-value string-array permutation',()=>{
  const request=buildCombinedGroupingPacketRequest(input()),row=request.records.find(row=>row.record_ref.record_id===id('candidate',3));
  row.value.actors=['Party 1','Metsera'];
  request.reference_limitations=[{unresolved_reference_id:id('unresolved-reference',3),related_record_ref:row.record_ref,
    allowed_target_fields:['related_event_references'],evidence:quote(request,3)}];
  delete request.request_id;request.request_id=contentId('combined-event-grouping-request',request);
  const encoding=encodeCombinedModelReferences(request),raw=output(request);
  const handle=encoding.reference_binding.dictionary.find(item=>item.id===row.record_ref.record_id).handle;
  raw.reference_resolutions=[{unresolved_reference_id:id('unresolved-reference',3),owner_record_ref:handle,
    selected_value:{...row.value,actors:[...row.value.actors].reverse()},state:'UNRESOLVED',target_field:null,
    proposed_target_record_refs:[],evidence:[quote(request,3)],rationale:'The source does not identify a target.',
    reference_list_complete:false}];
  const before=structuredClone(raw),converted=convertRecordedGroupingPacket(raw,{request,...encoding});
  assert.deepEqual(raw,before);assert.deepEqual(converted.output.reference_resolutions[0].selected_value,row.value);
  assert.equal(converted.validation.structural_state,'PASS');
  assert.deepEqual(converted.receipt.changes.map(change=>change.operation),
    ['EXPAND_EXACT_RECORD_REFERENCE','RESTORE_EXACT_SELECTED_VALUE_ARRAY_ORDER']);
  const changed=structuredClone(raw);changed.reference_resolutions[0].selected_value.actors[0]='Another party';
  assert.throws(()=>convertRecordedGroupingPacket(changed,{request,...encoding}),/REFERENCE_RESOLUTION_INVALID/);
  const missing=structuredClone(raw);missing.reference_resolutions[0].selected_value.conditions=[];
  assert.throws(()=>convertRecordedGroupingPacket(missing,{request,...encoding}),/REFERENCE_RESOLUTION_INVALID/);
});

test('unresolved reference label restores only its pinned full value with exact issue evidence',()=>{
  const request=buildCombinedGroupingPacketRequest(input()),row=request.records.find(r=>r.record_ref.record_id===id('candidate',3));
  request.reference_limitations=[{unresolved_reference_id:id('unresolved-reference',3),related_record_ref:row.record_ref,
    reference_text:'the earlier discussion',allowed_target_fields:['related_event_references'],evidence:quote(request,3)}];
  delete request.request_id;request.request_id=contentId('combined-event-grouping-request',request);
  const encoding=encodeCombinedModelReferences(request),raw=output(request);
  raw.reference_resolutions=[{unresolved_reference_id:id('unresolved-reference',3),owner_record_ref:row.record_ref,
    selected_value:'the earlier discussion',state:'UNRESOLVED',target_field:null,proposed_target_record_refs:[],
    evidence:[quote(request,3)],rationale:'No supplied record identifies the earlier discussion.',reference_list_complete:false}];
  const before=structuredClone(raw),result=convertRecordedGroupingPacket(raw,{request,...encoding});
  assert.deepEqual(raw,before);assert.deepEqual(result.output.reference_resolutions[0].selected_value,row.value);
  assert.equal(result.validation.structural_state,'PASS');
  assert.equal(result.receipt.changes[0].operation,'RESTORE_PINNED_SELECTED_VALUE_FROM_EXACT_UNRESOLVED_REFERENCE_TEXT');
  assert.deepEqual(result.receipt.changes[0].retained_reference_limitation,request.reference_limitations[0]);
  for(const mutate of [
    x=>x.selected_value='a different discussion',x=>x.selected_value='the earlier discussion ',
    x=>x.state='PROPOSED_TARGETS',x=>x.target_field='related_event_references',
    x=>x.proposed_target_record_refs=[request.records.find(r=>r.record_ref.record_id===id('candidate',2)).record_ref],
    x=>x.reference_list_complete=true,x=>x.evidence=[],x=>x.evidence.push(quote(request,2)),
    x=>x.evidence[0].quotation+=' altered',x=>x.owner_record_ref=request.records.find(r=>r.record_ref.record_id===id('candidate',2)).record_ref
  ]){const bad=structuredClone(raw);mutate(bad.reference_resolutions[0]);assert.throws(()=>convertRecordedGroupingPacket(bad,{request,...encoding}));}
  const duplicate=structuredClone(raw);duplicate.reference_resolutions.push(structuredClone(raw.reference_resolutions[0]));
  assert.throws(()=>convertRecordedGroupingPacket(duplicate,{request,...encoding}));
});

const referenceLabelCapture=path.resolve(__dirname,'../.extract-runs/jnj-ambrx-grouping-sol-20261101/packets/combined-event-grouping-request:f98f3dbfe9019df857f7517d4a9684df9b081cb2e5ebe60313feec026ebbaa6a');
test('reference-label conversion replay rejects changed pinned value, evidence, reference or receipt',{
  skip:!fs.existsSync(path.join(referenceLabelCapture,'conversion-receipt.json'))
},t=>{
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'reference-label-replay-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  for(const name of ['reservation.json','transport.json','final.txt','parsed.json','decoded-output.json','frozen.json',
    'converted-output.json','converted-validation.json','conversion-receipt.json'])fs.copyFileSync(path.join(referenceLabelCapture,name),path.join(dir,name));
  const read=name=>JSON.parse(fs.readFileSync(path.join(referenceLabelCapture,name)));
  const args={frozen:read('frozen.json'),request:read('request.json'),encoding:{model_request:read('model-request.json'),reference_binding:read('reference-binding.json')}};
  const replay=require('../scripts/experiments/prepare-reviewed-grouping-reading.cjs').recordedOutput;
  assert.deepEqual(replay(dir,args),read('converted-output.json'));
  for(const [name,mutate]of [
    ['conversion-receipt.json',x=>x.changes[0].retained_reference_limitation.reference_text='changed'],
    ['conversion-receipt.json',x=>x.changes[0].replacement.subject='changed'],
    ['conversion-receipt.json',x=>x.changes=[]],
    ['converted-output.json',x=>x.reference_resolutions[0].selected_value='their MTA/pre-clinical research'],
    ['converted-output.json',x=>x.reference_resolutions[0].evidence[0].quotation+=' changed'],
    ['converted-validation.json',x=>x.validation_id='changed'],
    ['transport.json',x=>x.exitCode=1]
  ]){const value=read(name);mutate(value);fs.writeFileSync(path.join(dir,name),JSON.stringify(value));
    assert.throws(()=>replay(dir,args));fs.copyFileSync(path.join(referenceLabelCapture,name),path.join(dir,name));}
});

test('proposed reference label restores only pinned representation and preserves one exact target',()=>{
  const request=buildCombinedGroupingPacketRequest(input()),owner=request.records.find(r=>r.record_ref.record_id===id('candidate',3)),
    target=request.records.find(r=>r.record_ref.record_id===id('candidate',2));
  request.reference_limitations=[{unresolved_reference_id:id('unresolved-reference',3),related_record_ref:owner.record_ref,
    reference_text:'the earlier proposal',allowed_target_fields:['related_event_references'],evidence:quote(request,3)}];
  delete request.request_id;request.request_id=contentId('combined-event-grouping-request',request);
  const encoding=encodeCombinedModelReferences(request),raw=output(request);
  raw.reference_resolutions=[{unresolved_reference_id:id('unresolved-reference',3),owner_record_ref:owner.record_ref,
    selected_value:'the earlier proposal',state:'PROPOSED_TARGETS',target_field:'related_event_references',
    proposed_target_record_refs:[target.record_ref],evidence:[quote(request,3),quote(request,2)],
    rationale:'The exact supplied proposal is referenced.',reference_list_complete:false}];
  const before=structuredClone(raw),result=convertRecordedGroupingPacket(raw,{request,...encoding});
  assert.deepEqual(raw,before);const repaired=structuredClone(result.output.reference_resolutions[0]);
  repaired.selected_value=raw.reference_resolutions[0].selected_value;assert.deepEqual(repaired,raw.reference_resolutions[0]);
  assert.deepEqual(result.output.reference_resolutions[0].selected_value,owner.value);
  assert.equal(result.validation.structural_state,'PASS');
  assert.equal(result.receipt.changes[0].operation,'RESTORE_PINNED_SELECTED_VALUE_FROM_EXACT_PROPOSED_REFERENCE_TEXT');
  assert.deepEqual(result.receipt.changes[0].retained_target_record_ref,target.record_ref);
  for(const mutate of [x=>x.selected_value='other proposal',x=>x.target_field='meeting_reference',
    x=>x.proposed_target_record_refs=[],x=>x.proposed_target_record_refs.push(target.record_ref),
    x=>x.proposed_target_record_refs=[owner.record_ref],x=>x.proposed_target_record_refs[0].selected_revision_id='changed',
    x=>x.evidence.pop(),x=>x.evidence.push(quote(request,4)),x=>x.evidence[0].quotation+=' changed',
    x=>x.evidence[1].quotation+=' changed',x=>x.reference_list_complete=true]) {
    const bad=structuredClone(raw);mutate(bad.reference_resolutions[0]);assert.throws(()=>convertRecordedGroupingPacket(bad,{request,...encoding}));
  }
});

const proposedLabelCapture=path.resolve(__dirname,'../.extract-runs/jnj-cougar-grouping-sol-20261101/packets/combined-event-grouping-request:31f694924a53c53f8ec783bb1ea41d77a6eab747f2510bfd00d1d8a7491f00fc');
test('exact reference-text restoration preserves multiple independently supplied targets',()=>{
  const request=buildCombinedGroupingPacketRequest(input()),owner=request.records.find(r=>r.record_ref.record_id===id('candidate',3)),
    targets=[2,4].map(n=>request.records.find(r=>r.record_ref.record_id===id('candidate',n)));
  request.reference_limitations=[{unresolved_reference_id:id('unresolved-reference',3),related_record_ref:owner.record_ref,
    reference_text:'the earlier proposals',allowed_target_fields:['related_event_references'],evidence:quote(request,3)}];
  delete request.request_id;request.request_id=contentId('combined-event-grouping-request',request);
  const encoding=encodeCombinedModelReferences(request),raw=output(request);
  raw.reference_resolutions=[{unresolved_reference_id:id('unresolved-reference',3),owner_record_ref:owner.record_ref,
    selected_value:'the earlier proposals',state:'PROPOSED_TARGETS',target_field:'related_event_references',
    proposed_target_record_refs:targets.map(row=>row.record_ref),evidence:[quote(request,3),quote(request,2),quote(request,4)],
    rationale:'Both exact supplied proposals are referenced.',reference_list_complete:false}];
  const before=structuredClone(raw),result=convertRecordedGroupingPacket(raw,{request,...encoding});
  assert.deepEqual(raw,before);assert.deepEqual(result.output.decisions,raw.decisions);
  const restored=structuredClone(result.output.reference_resolutions[0]);restored.selected_value=raw.reference_resolutions[0].selected_value;
  assert.deepEqual(restored,raw.reference_resolutions[0]);
  assert.deepEqual(result.receipt.changes[0].retained_target_record_refs,targets.map(row=>row.record_ref));
  assert.equal(result.validation.structural_state,'PASS');
  for(const mutate of [x=>x.evidence.pop(),x=>x.evidence.push(quote(request,4)),
    x=>x.proposed_target_record_refs.push(targets[0].record_ref),x=>x.proposed_target_record_refs[1]=owner.record_ref,
    x=>x.proposed_target_record_refs[1].selected_revision_id='changed',x=>x.selected_value+=' changed']){
    const bad=structuredClone(raw);mutate(bad.reference_resolutions[0]);
    assert.throws(()=>convertRecordedGroupingPacket(bad,{request,...encoding}));
  }
});
test('proposed-reference repair replay rejects altered target, endpoint evidence or pinned owner',{
  skip:!fs.existsSync(path.join(proposedLabelCapture,'conversion-receipt.json'))
},t=>{
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'proposed-label-replay-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  for(const name of ['reservation.json','transport.json','final.txt','parsed.json','decoded-output.json','frozen.json',
    'converted-output.json','converted-validation.json','conversion-receipt.json'])fs.copyFileSync(path.join(proposedLabelCapture,name),path.join(dir,name));
  const read=name=>JSON.parse(fs.readFileSync(path.join(proposedLabelCapture,name)));
  const args={frozen:read('frozen.json'),request:read('request.json'),encoding:{model_request:read('model-request.json'),reference_binding:read('reference-binding.json')}};
  const replay=require('../scripts/experiments/prepare-reviewed-grouping-reading.cjs').recordedOutput;
  const change=x=>x.changes.find(c=>c.operation==='RESTORE_PINNED_SELECTED_VALUE_FROM_EXACT_PROPOSED_REFERENCE_TEXT');
  assert.deepEqual(replay(dir,args),read('converted-output.json'));
  for(const [name,mutate]of [
    ['conversion-receipt.json',x=>change(x).retained_target_record_ref.record_id='changed'],
    ['conversion-receipt.json',x=>change(x).retained_endpoint_evidence[0].quotation+=' changed'],
    ['conversion-receipt.json',x=>change(x).replacement.subject='changed'],
    ['converted-output.json',x=>x.reference_resolutions[2].proposed_target_record_refs=[]],
    ['converted-output.json',x=>x.reference_resolutions[2].selected_value='changed'],
    ['converted-validation.json',x=>x.validation_id='changed']
  ]){const value=read(name);mutate(value);fs.writeFileSync(path.join(dir,name),JSON.stringify(value));
    assert.throws(()=>replay(dir,args));fs.copyFileSync(path.join(proposedLabelCapture,name),path.join(dir,name));}
});

test('context issue proof expands only into its unique exact selected containing byte span',()=>{
  const request=buildCombinedGroupingPacketRequest(input()),owner=request.records.find(r=>r.record_ref.record_id===id('candidate',2)),
    target=request.records.find(r=>r.record_ref.record_id===id('candidate',1)),span=request.evidence.find(e=>e.evidence_span_id===id('evidence-span',2));
  span.quotation='They discussed the earlier proposal during the call.';
  request.source_units.find(u=>u.source_unit_id===span.source_unit_id).text=span.quotation;
  Object.assign(span,{document_id:'d'.repeat(64),start_byte:100,end_byte:100+Buffer.byteLength(span.quotation)});
  const part=span.quotation.slice(5,-5),proof={...span,evidence_span_id:id('evidence-span',90),quotation:part,
    start_byte:105,end_byte:span.end_byte-5};
  request.evidence.push(proof);
  const unit=request.source_units.find(u=>u.source_unit_id===span.source_unit_id);
  request.reference_limitations=[{unresolved_reference_id:id('unresolved-reference',90),related_record_ref:owner.record_ref,
    reference_text:'earlier proposal',allowed_target_fields:['related_event_references'],current_selected_evidence:false,
    source_index:unit.index,evidence:proof}];
  delete request.request_id;request.request_id=contentId('combined-event-grouping-request',request);
  const encoding=encodeCombinedModelReferences(request),raw=output(request),issueQuote={record_id:owner.record_ref.record_id,
    evidence_span_id:proof.evidence_span_id,source_unit_id:proof.source_unit_id,quotation:part};
  raw.context_edges[0].evidence[0]=issueQuote;
  raw.reference_resolutions=[{unresolved_reference_id:id('unresolved-reference',90),owner_record_ref:owner.record_ref,
    selected_value:owner.value,state:'PROPOSED_TARGETS',target_field:'related_event_references',
    proposed_target_record_refs:[target.record_ref],evidence:[issueQuote,quote(request,1)],rationale:'Earlier proposal supplies context.',reference_list_complete:false}];
  const result=convertRecordedGroupingPacket(raw,{request,...encoding});
  assert.deepEqual(result.output.context_edges[0].evidence[0],quote(request,2));
  assert.deepEqual(result.output.decisions,raw.decisions);assert.deepEqual(result.output.reference_resolutions,raw.reference_resolutions);
  assert.equal(result.validation.structural_state,'PASS');
  assert.equal(result.receipt.changes[0].operation,'RESTORE_UNIQUE_SELECTED_CONTAINING_REFERENCE_PROOF');
  for(const mutate of [
    x=>x.reference_limitations[0].source_index=999,x=>x.reference_limitations[0].evidence.start_byte++,
    x=>x.reference_limitations[0].evidence.end_byte--,x=>x.reference_limitations[0].current_selected_evidence=true,
    x=>x.evidence.find(e=>e.evidence_span_id===span.evidence_span_id).document_id='changed',
    x=>x.evidence.find(e=>e.evidence_span_id===span.evidence_span_id).start_byte++,
    x=>x.records.find(r=>r.record_ref.record_id===owner.record_ref.record_id).required_unresolved=true,
    x=>{const duplicate={...span,evidence_span_id:id('evidence-span',91)};x.evidence.push(duplicate);x.records.find(r=>r.record_ref.record_id===owner.record_ref.record_id).evidence_span_ids.push(duplicate.evidence_span_id);}
  ]){const bad=structuredClone(request);mutate(bad);assert.throws(()=>convertRecordedGroupingPacket(raw,{request:bad,...encoding}));}
  for(const mutate of [x=>x.context_edges[0].context_record_id=id('candidate',3),
    x=>x.context_edges[0].evidence[0].quotation+=' changed',x=>x.reference_resolutions[0].proposed_target_record_refs=[],
    x=>x.context_edges[0].evidence.push(quote(request,3))]) {
    const bad=structuredClone(raw);mutate(bad);assert.throws(()=>convertRecordedGroupingPacket(bad,{request,...encoding}));
  }
});

const containingProofCapture=path.resolve(__dirname,'../.extract-runs/jnj-ambrx-grouping-sol-20261101/packets/combined-event-grouping-request:e729465d5cdc0566bb9a94d83c8e152cd65c14c09fb6e648a62b7772536e7bcc');
test('containing-proof replay rejects altered byte proof, uniqueness, endpoints and output',{
  skip:!fs.existsSync(path.join(containingProofCapture,'conversion-receipt.json'))
},t=>{
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'containing-proof-replay-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  for(const name of ['reservation.json','transport.json','final.txt','parsed.json','decoded-output.json','frozen.json',
    'converted-output.json','converted-validation.json','conversion-receipt.json'])fs.copyFileSync(path.join(containingProofCapture,name),path.join(dir,name));
  const read=name=>JSON.parse(fs.readFileSync(path.join(containingProofCapture,name)));
  const args={frozen:read('frozen.json'),request:read('request.json'),encoding:{model_request:read('model-request.json'),reference_binding:read('reference-binding.json')}};
  const replay=require('../scripts/experiments/prepare-reviewed-grouping-reading.cjs').recordedOutput;
  const change=x=>x.changes.find(c=>c.operation==='RESTORE_UNIQUE_SELECTED_CONTAINING_REFERENCE_PROOF');
  assert.deepEqual(replay(dir,args),read('converted-output.json'));
  for(const [name,mutate]of [
    ['conversion-receipt.json',x=>change(x).containment.start_byte++],
    ['conversion-receipt.json',x=>change(x).containment.matching_selected_span_count=2],
    ['conversion-receipt.json',x=>change(x).retained_context_endpoints.context_record_id='changed'],
    ['conversion-receipt.json',x=>change(x).retained_reference_limitation.evidence.quotation+=' changed'],
    ['converted-output.json',x=>x.context_edges[1].evidence[0]=change(read('conversion-receipt.json')).original],
    ['converted-validation.json',x=>x.validation_id='changed']
  ]){const value=read(name);mutate(value);fs.writeFileSync(path.join(dir,name),JSON.stringify(value));
    assert.throws(()=>replay(dir,args));fs.copyFileSync(path.join(containingProofCapture,name),path.join(dir,name));}
});

test('recorded conversion removes an exact prior context edge and conservatively holds its repeated decision',()=>{
  const request=buildCombinedGroupingPacketRequest(input()),raw=output(request);
  request.existing_context_anchors=[{event_id:id('occurrence',2),anchor_record_id:id('candidate',2),
    owned_record_ids:[id('candidate',2)],context_record_ids:[id('candidate',4)]}];
  delete request.request_id;request.request_id=contentId('combined-event-grouping-request',request);
  const encoding=encodeCombinedModelReferences(request);
  Object.assign(raw,{request_id:request.request_id});
  const decision=raw.decisions.find(row=>row.record_id===id('candidate',4));
  Object.assign(decision,{disposition:'CONTEXT',owner_record_id:null,evidence:[quote(request,4)],uncertainty:[]});
  raw.context_edges=[{event_anchor_record_id:id('candidate',2),context_record_id:id('candidate',4),
    evidence:[quote(request,2),quote(request,4)],rationale:'The source supplies context already retained in the prior account.'}];
  const before=structuredClone(raw),converted=convertRecordedGroupingPacket(raw,{request,...encoding});
  assert.deepEqual(raw,before);assert.deepEqual(converted.output.context_edges,[]);
  const held=converted.output.decisions.find(row=>row.record_id===id('candidate',4));
  assert.equal(held.disposition,'UNRESOLVED');assert.equal(held.owner_record_id,null);
  assert.match(held.uncertainty[0],/already retained in the prior event account/);
  assert.deepEqual(converted.receipt.changes.map(change=>change.operation),
    ['REMOVE_DUPLICATE_PRIOR_CONTEXT_EDGE','DOWNGRADE_DUPLICATE_PRIOR_CONTEXT_DECISION']);
  assert.equal(converted.validation.structural_state,'PASS');
  const changed=structuredClone(raw);changed.context_edges[0].event_anchor_record_id=id('candidate',3);
  assert.throws(()=>convertRecordedGroupingPacket(changed,{request,...encoding}));
  const missing=structuredClone(raw);missing.decisions.find(row=>row.record_id===id('candidate',4)).evidence=[];
  assert.throws(()=>convertRecordedGroupingPacket(missing,{request,...encoding}),/DUPLICATE_PRIOR_CONTEXT_INVALID/);
});

test('duplicate prior context preserves an independently separate owned action without changing its evidence',()=>{
  const request=buildCombinedGroupingPacketRequest(input()),raw=output(request);
  request.existing_context_anchors=[{event_id:id('occurrence',2),anchor_record_id:id('candidate',2),
    owned_record_ids:[id('candidate',2)],context_record_ids:[id('candidate',4)]}];
  delete request.request_id;request.request_id=contentId('combined-event-grouping-request',request);
  raw.request_id=request.request_id;
  const decision=raw.decisions.find(row=>row.record_id===id('candidate',4));
  Object.assign(decision,{disposition:'SEPARATE',owner_record_id:null,evidence:[quote(request,4)],uncertainty:[]});
  raw.context_edges=[{event_anchor_record_id:id('candidate',2),context_record_id:id('candidate',4),
    evidence:[quote(request,2),quote(request,4)],rationale:'Earlier communication was later reported at the meeting.'}];
  const encoding=encodeCombinedModelReferences(request),before=structuredClone(raw);
  const result=convertRecordedGroupingPacket(raw,{request,...encoding});
  assert.deepEqual(raw,before);assert.deepEqual(result.output.decisions,raw.decisions);
  assert.deepEqual(result.output.context_edges,[]);assert.equal(result.validation.structural_state,'PASS');
  const retained=result.receipt.changes.find(x=>x.operation==='PRESERVE_SEPARATE_ACTION_WITH_PRIOR_CONTEXT');
  assert.deepEqual(retained.original,decision);assert.deepEqual(retained.replacement,decision);
  assert.deepEqual(retained.retained_context_anchor,request.existing_context_anchors[0]);
  for(const mutate of [
    x=>x.decisions.find(r=>r.record_id===decision.record_id).evidence=[],
    x=>x.decisions.find(r=>r.record_id===decision.record_id).evidence.push(quote(request,2)),
    x=>x.decisions.find(r=>r.record_id===decision.record_id).evidence[0].quotation+=' altered',
    x=>x.decisions.find(r=>r.record_id===decision.record_id).owner_record_id=id('candidate',2),
    x=>x.decisions.push(structuredClone(decision)),
    x=>x.context_edges[0].evidence.push(quote(request,3)),
    x=>x.context_edges[0].evidence[0].quotation+=' altered',
    x=>x.context_edges.push(structuredClone(x.context_edges[0]))
  ]){const changed=structuredClone(raw);mutate(changed);assert.throws(()=>convertRecordedGroupingPacket(changed,{request,...encoding}),/DUPLICATE_PRIOR_CONTEXT_INVALID/);}
  for(const mutate of [
    x=>x.owned_record_ids=x.owned_record_ids.filter(id=>id!==decision.record_id),
    x=>x.records.find(r=>r.record_ref.record_id===decision.record_id).required_unresolved=true,
    x=>x.records.find(r=>r.record_ref.record_id===decision.record_id).locked_owner_record_id=id('candidate',2),
    x=>x.records.find(r=>r.record_ref.record_id===decision.record_id).semantic_ownership_hold='SEMANTIC_CONCEPT_HELD',
    x=>x.existing_context_anchors.push(structuredClone(x.existing_context_anchors[0]))
  ]){const changed=structuredClone(request);mutate(changed);assert.throws(()=>convertRecordedGroupingPacket(raw,{request:changed,...encoding}));}
});

const duplicatePriorCapture=path.resolve(__dirname,'../.extract-runs/jnj-cougar-grouping-sol-20261101/packets/combined-event-grouping-request:f836791343ab4a30796bf15fd789fb79038b4276f6344c286a67a1b38a9a713b');
test('separate-action duplicate context replay rejects changed decision, retained relation and restored edge',{
  skip:!fs.existsSync(path.join(duplicatePriorCapture,'conversion-receipt.json'))
},t=>{
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'prior-context-replay-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  for(const name of ['reservation.json','transport.json','final.txt','parsed.json','decoded-output.json','frozen.json',
    'converted-output.json','converted-validation.json','conversion-receipt.json']) {
    fs.copyFileSync(path.join(duplicatePriorCapture,name),path.join(dir,name));
  }
  const read=name=>JSON.parse(fs.readFileSync(path.join(duplicatePriorCapture,name)));
  const args={frozen:read('frozen.json'),request:read('request.json'),encoding:{model_request:read('model-request.json'),reference_binding:read('reference-binding.json')}};
  const replay=require('../scripts/experiments/prepare-reviewed-grouping-reading.cjs').recordedOutput;
  assert.deepEqual(replay(dir,args),read('converted-output.json'));
  const retained=x=>x.changes.find(c=>c.operation==='PRESERVE_SEPARATE_ACTION_WITH_PRIOR_CONTEXT');
  for(const [name,mutate]of [
    ['conversion-receipt.json',x=>retained(x).retained_context_anchor.context_record_ids=[]],
    ['conversion-receipt.json',x=>retained(x).replacement.evidence[0].quotation+=' altered'],
    ['conversion-receipt.json',x=>x.changes=x.changes.filter(c=>c.operation!=='PRESERVE_SEPARATE_ACTION_WITH_PRIOR_CONTEXT')],
    ['converted-output.json',x=>x.context_edges.push(read('conversion-receipt.json').changes.find(c=>c.operation==='REMOVE_DUPLICATE_PRIOR_CONTEXT_EDGE').original)],
    ['converted-output.json',x=>x.decisions.find(d=>d.record_id===retained(read('conversion-receipt.json')).original.record_id).disposition='UNRESOLVED'],
    ['converted-validation.json',x=>x.validation_id='changed'],
    ['transport.json',x=>x.exitCode=1]
  ]){
    const value=read(name);mutate(value);fs.writeFileSync(path.join(dir,name),JSON.stringify(value));
    assert.throws(()=>replay(dir,args));fs.copyFileSync(path.join(duplicatePriorCapture,name),path.join(dir,name));
  }
});

test('recorded conversion retains extra meeting-member evidence on its exact owned decision',()=>{
  const request=buildCombinedGroupingPacketRequest(input()),encoding=encodeCombinedModelReferences(request),raw=output(request);
  raw.context_edges[0].evidence.push(quote(request,6));
  assert.throws(()=>validateCombinedGroupingPacket(raw,request),/EVIDENCE_INVALID/);
  const before=structuredClone(raw),converted=convertRecordedGroupingPacket(raw,{request,...encoding});
  assert.deepEqual(raw,before);assert.equal(converted.validation.structural_state,'PASS');
  assert.deepEqual(converted.output.decisions,raw.decisions);
  assert.deepEqual(converted.output.context_edges[0].evidence,[quote(request,2),quote(request,1)]);
  assert.equal(converted.receipt.changes[0].operation,'REMOVE_DUPLICATE_OWNED_MEMBER_CITATION');
  const absent=structuredClone(raw);absent.decisions.find(row=>row.record_id===id('candidate',6)).evidence=[quote(request,2)];
  assert.throws(()=>convertRecordedGroupingPacket(absent,{request,...encoding}),/CONVERSION_MEMBER_EVIDENCE_NOT_RETAINED/);
  const wrongOwner=structuredClone(raw);wrongOwner.decisions.find(row=>row.record_id===id('candidate',6)).owner_record_id=id('candidate',3);
  assert.throws(()=>convertRecordedGroupingPacket(wrongOwner,{request,...encoding}),/CONVERSION_MEMBER_EVIDENCE_NOT_RETAINED/);
  const changed=structuredClone(raw);changed.context_edges[0].evidence[2].quotation+=' changed';
  assert.throws(()=>convertRecordedGroupingPacket(changed,{request,...encoding}),/CONVERSION_MEMBER_EVIDENCE_NOT_RETAINED/);
  const unrelated=structuredClone(raw);unrelated.context_edges[0].evidence.push(quote(request,3));
  assert.throws(()=>convertRecordedGroupingPacket(unrelated,{request,...encoding}),/CONVERSION_MEMBER_EVIDENCE_NOT_RETAINED/);
});

test('context-side owned citation can be removed only when the exact citation remains on that owned decision',()=>{
  const request=buildCombinedGroupingPacketRequest(input()),encoding=encodeCombinedModelReferences(request),raw=output(request);
  raw.context_edges.push({event_anchor_record_id:id('candidate',3),context_record_id:id('candidate',2),
    evidence:[quote(request,3),quote(request,2),quote(request,6)],rationale:'The earlier meeting supplies context.'});
  assert.throws(()=>validateCombinedGroupingPacket(raw,request),/EVIDENCE_INVALID/);
  const before=structuredClone(raw),converted=convertRecordedGroupingPacket(raw,{request,...encoding});
  const expected=structuredClone(raw);expected.context_edges[1].evidence.pop();
  assert.deepEqual(raw,before);assert.deepEqual(converted.output,expected);
  assert.deepEqual(converted.output.decisions,raw.decisions);
  assert.equal(converted.validation.structural_state,'PASS');
  assert.equal(converted.receipt.changes[0].operation,'REMOVE_DUPLICATE_OWNED_MEMBER_CITATION');
  assert.equal(converted.receipt.selected_fact_mutations,0);
  assert.equal(converted.receipt.changes[0].context_owner_record_id,id('candidate',2));
  assert.equal(Object.hasOwn(converted.receipt.changes[0],'destination_anchor_record_id'),false);
  for(const change of [
    value=>{value.decisions[4].owner_record_id=id('candidate',7);},
    value=>{value.context_edges[1].evidence[2].quotation+=' changed';},
    value=>{value.decisions[4].evidence=[quote(request,2)];},
    value=>{value.context_edges[1].evidence[2]=quote(request,7);}
  ]) {
    const changed=structuredClone(raw);change(changed);
    assert.throws(()=>convertRecordedGroupingPacket(changed,{request,...encoding}),/CONVERSION_MEMBER_EVIDENCE_NOT_RETAINED/);
  }
});

test('a context decision retains its extra exact member citation on the matching owned decision',()=>{
  const request=buildCombinedGroupingPacketRequest(input()),encoding=encodeCombinedModelReferences(request),raw=output(request);
  const context=raw.decisions.find(row=>row.record_id===id('candidate',4));
  context.disposition='CONTEXT';context.evidence=[quote(request,4),quote(request,6),quote(request,2)];
  raw.context_edges.push({event_anchor_record_id:id('candidate',2),context_record_id:id('candidate',4),
    evidence:[quote(request,4),quote(request,6),quote(request,2)],rationale:'Identity context for the meeting member.'});
  const before=structuredClone(raw),converted=convertRecordedGroupingPacket(raw,{request,...encoding});
  assert.deepEqual(raw,before);assert.equal(converted.validation.structural_state,'PASS');
  assert.deepEqual(converted.output.decisions.find(row=>row.record_id===id('candidate',4)).evidence,[quote(request,4)]);
  assert.deepEqual(converted.output.decisions.find(row=>row.record_id===id('candidate',6)),raw.decisions.find(row=>row.record_id===id('candidate',6)));
  assert.equal(converted.receipt.changes[0].operation,'REMOVE_DUPLICATE_CONTEXT_MEMBER_CITATION');
  assert.equal(converted.receipt.selected_fact_mutations,0);
  for(const change of [
    value=>{value.decisions.find(row=>row.record_id===id('candidate',6)).owner_record_id=id('candidate',3);},
    value=>{value.decisions.find(row=>row.record_id===id('candidate',6)).evidence=[quote(request,2)];},
    value=>{value.decisions.find(row=>row.record_id===id('candidate',4)).evidence[1].quotation+=' changed';},
    value=>{value.context_edges.pop();}
  ]){const changed=structuredClone(raw);change(changed);
    assert.throws(()=>convertRecordedGroupingPacket(changed,{request,...encoding}),/CONVERSION_EVIDENCE_NOT_RETAINED/);}
});
test('saved QTS continuation conversion changes only duplicated citations and retains every quotation',t=>{
  const directory=path.resolve(__dirname,'../.extract-runs/qts-corrected-grouping-preparation-20261019-v3-execution/packet-3');
  if(!fs.existsSync(path.join(directory,'response.json'))){t.skip('Private QTS response unavailable');return;}
  const read=name=>JSON.parse(fs.readFileSync(path.join(directory,name)));
  const raw=read('decoded-output.json'),converted=convertRecordedGroupingPacket(read('response.json').output,
    {request:read('request.json'),model_request:read('model-request.json'),reference_binding:read('reference-binding.json')});
  const meanings=value=>({...value,decisions:value.decisions.map(({evidence,...row})=>row),
    context_edges:value.context_edges.map(({evidence,...row})=>row)});
  assert.deepEqual(meanings(converted.output),meanings(raw));assert.equal(converted.receipt.changes.length,11);
  const retained=[...converted.output.decisions,...converted.output.context_edges].flatMap(row=>row.evidence);
  for(const change of converted.receipt.changes)assert(retained.some(quote=>JSON.stringify(quote)===JSON.stringify(change.original)));
  assert.equal(converted.receipt.selected_fact_mutations,0);assert.equal(converted.validation.structural_state,'PASS');
  assert.deepEqual(read('decoded-output.json'),raw);assert(fs.existsSync(path.join(directory,'failure.json')));
});

const taleoFailedPacket=path.resolve(__dirname,'../.extract-runs/taleo-grouping-prepared-20261019-v2/packets/combined-event-grouping-request:9df8cedab5b64bc3abb76359d25c841b163a837a0aaeb3aeb4ba473e37c79061');
test('context-side conversion does not move a different selected citation into the owned decision',()=>{
  const request=buildCombinedGroupingPacketRequest(input());
  const source=request.evidence.find(span=>span.evidence_span_id===id('evidence-span',6));
  const extra={...source,evidence_span_id:id('evidence-span',99),quotation:source.quotation.slice(0,12)};
  extra.end_byte=extra.start_byte+Buffer.byteLength(extra.quotation);
  request.evidence.push(extra);request.records.find(row=>row.record_ref.record_id===id('candidate',6)).evidence_span_ids.push(extra.evidence_span_id);
  delete request.request_id;request.request_id=contentId('combined-event-grouping-request',request);
  const raw=output(request),extraQuote={record_id:id('candidate',6),evidence_span_id:extra.evidence_span_id,
    source_unit_id:extra.source_unit_id,quotation:extra.quotation};
  raw.context_edges.push({event_anchor_record_id:id('candidate',3),context_record_id:id('candidate',2),
    evidence:[quote(request,3),quote(request,2),extraQuote],rationale:'Earlier meeting context.'});
  assert.throws(()=>convertRecordedGroupingPacket(raw,{request,...encodeCombinedModelReferences(request)}),
    /CONVERSION_MEMBER_EVIDENCE_NOT_RETAINED/);
});

test('saved Taleo conversion preserves original failure and every semantic field',
  {skip:!fs.existsSync(path.join(taleoFailedPacket,'failure.json'))},()=>{
    const names=['failure.json','original-validation-failure.json','final.txt','parsed.json','decoded-output.json','request.json'];
    const before=Object.fromEntries(names.map(name=>[name,fs.readFileSync(path.join(taleoFailedPacket,name))]));
    const request=JSON.parse(before['request.json']),raw=JSON.parse(before['decoded-output.json']);
    const converted=convertRecordedGroupingPacket(raw,{request,...encodeCombinedModelReferences(request)});
    const expected=structuredClone(raw);
    for(const index of [4,7,8])expected.context_edges[index].evidence.splice(1,1);
    assert.deepEqual(converted.output,expected);
    assert.deepEqual(converted.output.decisions,raw.decisions);
    assert.deepEqual(converted.receipt.changes.map(row=>row.operation),Array(3).fill('REMOVE_DUPLICATE_OWNED_MEMBER_CITATION'));
    assert.deepEqual(converted.receipt.changes.slice(1).map(row=>row.context_owner_record_id),[
      'candidate:dd71b35e8721baffcadab314f4f1e85546516e0ec82513045ae894632b4122be',
      'candidate:a8c93b6fc29b3da8ddaa652e3fabec3e2f324aad78812973efb911e07f3974e5']);
    for(const name of names)assert.deepEqual(fs.readFileSync(path.join(taleoFailedPacket,name)),before[name]);
  });

test('separate anchor conversion retains an exact duplicate context quotation on its directed edge',()=>{
  const request=buildCombinedGroupingPacketRequest(input()),encoding=encodeCombinedModelReferences(request),raw=output(request);
  raw.decisions[0].evidence.push(quote(request,1));
  const before=structuredClone(raw),converted=convertRecordedGroupingPacket(raw,{request,...encoding});
  assert.deepEqual(raw,before);
  const expected=structuredClone(raw);expected.decisions[0].evidence.pop();
  assert.deepEqual(converted.output,expected);
  assert.deepEqual(converted.receipt.changes,[{path:'decisions[0].evidence[1]',operation:'REMOVE_DUPLICATE_EDGE_CITATION',
    original:quote(request,1),retained_at:'context_edges[0].evidence'}]);
  assert.equal(converted.validation.structural_state,'PASS');
  assert.equal(converted.receipt.source_semantics,'NOT_CHECKED');
  for(const change of [
    value=>{value.context_edges[0].event_anchor_record_id=id('candidate',3);},
    value=>{value.context_edges[0].evidence.pop();},
    value=>{value.decisions[0].evidence[1].quotation+=' invented';value.context_edges[0].evidence[1].quotation+=' invented';},
    value=>{value.decisions[0].evidence[1].evidence_span_id=id('evidence-span',99);value.context_edges[0].evidence[1].evidence_span_id=id('evidence-span',99);},
    value=>{value.decisions[0].evidence.shift();},
    value=>{value.decisions[0].owner_record_id=id('candidate',3);},
    value=>{value.decisions[0].disposition='OWNED';value.decisions[0].owner_record_id=id('candidate',3);}
  ]) {
    const changed=structuredClone(raw);change(changed);
    assert.throws(()=>convertRecordedGroupingPacket(changed,{request,...encoding}));
  }
});

test('a distinct exact selected child citation moves from a context edge into its existing owned decision',()=>{
  const request=buildCombinedGroupingPacketRequest(input());
  const source=request.evidence.find(span=>span.evidence_span_id===id('evidence-span',6));
  const extra={...source,evidence_span_id:id('evidence-span',99),quotation:source.quotation.slice(0,12)};
  extra.end_byte=extra.start_byte+Buffer.byteLength(extra.quotation);
  request.evidence.push(extra);request.records.find(row=>row.record_ref.record_id===id('candidate',6)).evidence_span_ids.push(extra.evidence_span_id);
  delete request.request_id;request.request_id=contentId('combined-event-grouping-request',request);
  const encoding=encodeCombinedModelReferences(request),raw=output(request);
  const quoteExtra={record_id:id('candidate',6),evidence_span_id:extra.evidence_span_id,source_unit_id:extra.source_unit_id,quotation:extra.quotation};
  raw.context_edges[0].evidence.push(quoteExtra);
  const before=structuredClone(raw),converted=convertRecordedGroupingPacket(raw,{request,...encoding});
  const expected=structuredClone(raw);expected.context_edges[0].evidence.pop();expected.decisions[4].evidence.push(quoteExtra);
  assert.deepEqual(raw,before);assert.deepEqual(converted.output,expected);
  assert.equal(converted.receipt.changes[0].operation,'MOVE_EXACT_OWNED_MEMBER_CITATION');
  assert.deepEqual(converted.receipt.changes[0].original,quoteExtra);
  assert.equal(converted.receipt.changes[0].retained_at,'decisions[4].evidence');
  assert.equal(converted.receipt.source_semantics,'NOT_CHECKED');assert.equal(converted.receipt.selected_fact_mutations,0);
  for(const change of [
    value=>{value.context_edges[0].evidence[2].quotation+=' invented';},
    value=>{value.context_edges[0].evidence[2].source_unit_id=quote(request,3).source_unit_id;},
    value=>{value.context_edges[0].evidence[2].evidence_span_id=id('evidence-span',98);},
    value=>{value.decisions[4].evidence=[quote(request,2)];},
    value=>{value.decisions[4].owner_record_id=id('candidate',3);}
  ]) {
    const changed=structuredClone(raw);change(changed);
    assert.throws(()=>convertRecordedGroupingPacket(changed,{request,...encoding}),/CONVERSION_MEMBER_EVIDENCE_NOT_RETAINED/);
  }
});

test('unresolved decision conversion preserves its own proof and moves an exact read-only comparator to the audit receipt',()=>{
  const request=buildCombinedGroupingPacketRequest(input()),encoding=encodeCombinedModelReferences(request),raw=output(request);
  const row=raw.decisions.find(item=>item.record_id===id('candidate',7));
  Object.assign(row,{disposition:'UNRESOLVED',uncertainty:['The source does not establish ownership.'],
    rationale:'The earlier read-only proposal is a comparison, not proof of this event.',evidence:[quote(request,7),quote(request,1)]});
  assert.throws(()=>validateCombinedGroupingPacket(raw,request),/EVIDENCE_INVALID/);
  const before=structuredClone(raw),converted=convertRecordedGroupingPacket(raw,{request,...encoding});
  assert.deepEqual(raw,before);
  const expected=structuredClone(before);expected.decisions.find(item=>item.record_id===row.record_id).evidence=[quote(request,7)];
  assert.deepEqual(converted.output,expected);
  assert.deepEqual(converted.receipt.changes,[{path:'decisions[5].evidence[1]',operation:'MOVE_UNRESOLVED_COMPARATOR_TO_AUDIT',
    original:quote(request,1),retained_at:'conversion_receipt.changes.original',use:'AUDIT_ONLY_NOT_ENDPOINT_EVIDENCE'}]);
  assert.equal(converted.validation.structural_state,'PASS');assert.equal(converted.validation.source_review,'REQUIRED');
  assert.equal(converted.receipt.source_semantics,'NOT_CHECKED');assert.equal(converted.receipt.fact_acceptance,false);
  assert.equal(converted.receipt.selected_fact_mutations,0);assert.equal(converted.receipt.human_review,'NOT_REVIEWED');
});

test('unresolved current comparator is audit-only when its exact citation remains on its owned decision',()=>{
  const request=buildCombinedGroupingPacketRequest(input()),encoding=encodeCombinedModelReferences(request),raw=output(request);
  Object.assign(raw.decisions[5],{disposition:'UNRESOLVED',uncertainty:['No ownership established.'],
    evidence:[quote(request,7),quote(request,6)]});
  const before=structuredClone(raw),converted=convertRecordedGroupingPacket(raw,{request,...encoding});
  const expected=structuredClone(raw);expected.decisions[5].evidence.pop();
  assert.deepEqual(raw,before);assert.deepEqual(converted.output,expected);
  assert.deepEqual(converted.receipt.changes,[{path:'decisions[5].evidence[1]',
    operation:'REMOVE_DUPLICATE_UNRESOLVED_COMPARATOR_TO_AUDIT',original:quote(request,6),
    retained_at:'decisions[4].evidence',audit_copy:'conversion_receipt.changes.original',
    use:'AUDIT_ONLY_NOT_ENDPOINT_EVIDENCE'}]);
  for(const change of [
    value=>{value.decisions[4].disposition='SEPARATE';value.decisions[4].owner_record_id=null;},
    value=>{value.decisions[4].evidence=[quote(request,2)];},
    value=>{value.decisions[5].evidence[1].quotation+=' changed';},
    value=>{value.decisions[5].evidence[1]=quote(request,3);},
    value=>{value.decisions[5].evidence.shift();},
    value=>{value.decisions[5].disposition='SEPARATE';},
    value=>{value.decisions[5].disposition='OWNED';value.decisions[5].owner_record_id=id('candidate',2);}
  ]) {const changed=structuredClone(raw);change(changed);
    assert.throws(()=>convertRecordedGroupingPacket(changed,{request,...encoding}));}
});

test('unresolved comparator conversion rejects foreign, fabricated or misquoted citations and missing own proof',()=>{
  const request=buildCombinedGroupingPacketRequest(input()),encoding=encodeCombinedModelReferences(request),raw=output(request);
  const row=raw.decisions.find(item=>item.record_id===id('candidate',7));
  Object.assign(row,{disposition:'UNRESOLVED',uncertainty:['Ownership is not established.'],evidence:[quote(request,7),quote(request,1)]});
  for(const change of [
    item=>{item.evidence[1]=quote(request,3);},
    item=>{item.evidence[1].record_id=id('candidate',99);},
    item=>{item.evidence[1].quotation+=' Invented';},
    item=>{item.evidence[1].source_unit_id=quote(request,3).source_unit_id;},
    item=>{item.evidence[1].evidence_span_id=quote(request,3).evidence_span_id;}
  ]) {
    const changed=structuredClone(raw);change(changed.decisions[5]);
    assert.throws(()=>convertRecordedGroupingPacket(changed,{request,...encoding}),/CONVERSION_UNRESOLVED_COMPARATOR_INVALID/);
  }
  const missing=structuredClone(raw);missing.decisions[5].evidence=[quote(request,1)];
  assert.throws(()=>convertRecordedGroupingPacket(missing,{request,...encoding}),/EVIDENCE/);
  const forged=structuredClone(raw);forged.decisions[5].evidence[0].quotation+=' Invented';
  assert.throws(()=>convertRecordedGroupingPacket(forged,{request,...encoding}),/EVIDENCE_INVALID/);
});

const taleoComparatorPacket=path.resolve(__dirname,'../.extract-runs/taleo-grouping-prepared-20261019-v2/packets/combined-event-grouping-request:9a74c63ec2149943968ddffdcb1c881cc4b887c5f6f3c183d960f797c3b6ac4f');
test('saved unresolved Taleo comparison loses only a duplicate citation, not uncertainty or original evidence',{
  skip:!fs.existsSync(path.join(taleoComparatorPacket,'failure.json'))
},()=>{
  const names=['failure.json','original-validation-failure.json','final.txt','parsed.json','decoded-output.json','request.json'];
  const before=Object.fromEntries(names.map(name=>[name,fs.readFileSync(path.join(taleoComparatorPacket,name))]));
  const request=JSON.parse(before['request.json']),raw=JSON.parse(before['decoded-output.json']);
  const converted=convertRecordedGroupingPacket(raw,{request,...encodeCombinedModelReferences(request)});
  const expected=structuredClone(raw),quote=expected.decisions[23].evidence.splice(1,1)[0];
  assert.deepEqual(converted.output,expected);
  assert.equal(converted.output.decisions[23].disposition,'UNRESOLVED');
  assert.equal(converted.output.decisions[23].owner_record_id,null);
  assert.deepEqual(converted.output.decisions[23].uncertainty,raw.decisions[23].uncertainty);
  assert.equal(converted.receipt.changes.length,1);
  assert.deepEqual(converted.receipt.changes[0].original,quote);
  assert.equal(converted.receipt.changes[0].retained_at,'decisions[12].evidence');
  assert.equal(converted.receipt.changes[0].use,'AUDIT_ONLY_NOT_ENDPOINT_EVIDENCE');
  names.forEach(name=>assert.deepEqual(fs.readFileSync(path.join(taleoComparatorPacket,name)),before[name]));
});

test('separate and owned decisions cannot discard comparator evidence through the unresolved-only conversion',()=>{
  const request=buildCombinedGroupingPacketRequest(input()),encoding=encodeCombinedModelReferences(request);
  for(const number of [7,6]) {
    const raw=output(request),row=raw.decisions.find(item=>item.record_id===id('candidate',number));
    row.evidence.push(quote(request,1));
    assert.throws(()=>convertRecordedGroupingPacket(raw,{request,...encoding}),/EVIDENCE_INVALID/);
  }
  const raw=output(request),converted=convertRecordedGroupingPacket(raw,{request,...encoding});
  assert.deepEqual(converted.output,raw);assert.deepEqual(converted.receipt.changes,[]);
});

test('recorded reference conversion retains exact related member proof without proposing that member as a target',()=>{
  const request=buildCombinedGroupingPacketRequest(input());
  const record=n=>request.records.find(row=>row.record_ref.record_id===id('candidate',n));
  request.reference_limitations=[3,6].map(n=>({unresolved_reference_id:id('unresolved-reference',n),
    related_record_ref:record(n).record_ref,allowed_target_fields:['related_event_references'],evidence:quote(request,n)}));
  delete request.request_id;request.request_id=contentId('combined-event-grouping-request',request);
  const raw=output(request),encoding=encodeCombinedModelReferences(request);
  Object.assign(raw.decisions.find(row=>row.record_id===id('candidate',5)),{
    disposition:'OWNED',owner_record_id:id('candidate',2),evidence:[quote(request,5),quote(request,2)]});
  raw.reference_resolutions=[[3,2,6],[6,1,5]].map(([owner,target,extra])=>({
    unresolved_reference_id:id('unresolved-reference',owner),owner_record_ref:record(owner).record_ref,
    selected_value:record(owner).value,state:'PROPOSED_TARGETS',target_field:'related_event_references',
    proposed_target_record_refs:[record(target).record_ref],evidence:[owner,target,extra].map(n=>quote(request,n)),
    rationale:'The separate member supplies context for the proposed relationship.',reference_list_complete:false}));
  assert.throws(()=>validateCombinedGroupingPacket(raw,request),/EVIDENCE_INVALID/);
  const before=structuredClone(raw),converted=convertRecordedGroupingPacket(raw,{request,...encoding});
  assert.deepEqual(raw,before);assert.deepEqual(converted.output.decisions,raw.decisions);
  assert.equal(converted.validation.structural_state,'PASS');
  assert.deepEqual(converted.output.reference_resolutions.map(row=>row.proposed_target_record_refs),
    raw.reference_resolutions.map(row=>row.proposed_target_record_refs));
  assert.deepEqual(converted.receipt.changes.map(row=>row.operation),
    ['REMOVE_DUPLICATE_RELATED_MEMBER_CITATION','REMOVE_DUPLICATE_RELATED_MEMBER_CITATION']);
  const unrelated=structuredClone(raw);unrelated.reference_resolutions[1].evidence.push(quote(request,3));
  assert.throws(()=>convertRecordedGroupingPacket(unrelated,{request,...encoding}),/CONVERSION_REFERENCE_EVIDENCE_NOT_RETAINED/);
  const changed=structuredClone(raw);changed.reference_resolutions[1].evidence[2].quotation+=' changed';
  assert.throws(()=>convertRecordedGroupingPacket(changed,{request,...encoding}),/CONVERSION_REFERENCE_EVIDENCE_NOT_RETAINED/);
});

test('unresolved reference conversion retains an exact separate-event comparator without proposing it as a target',()=>{
  const request=buildCombinedGroupingPacketRequest(input());
  const record=n=>request.records.find(row=>row.record_ref.record_id===id('candidate',n));
  request.reference_limitations=[{unresolved_reference_id:id('unresolved-reference',3),
    related_record_ref:record(3).record_ref,allowed_target_fields:['related_event_references'],evidence:quote(request,3)}];
  delete request.request_id;request.request_id=contentId('combined-event-grouping-request',request);
  const raw=output(request),encoding=encodeCombinedModelReferences(request);
  raw.reference_resolutions=[{unresolved_reference_id:id('unresolved-reference',3),owner_record_ref:record(3).record_ref,
    selected_value:record(3).value,state:'UNRESOLVED',target_field:null,proposed_target_record_refs:[],
    evidence:[quote(request,3),quote(request,4)],rationale:'The later separate event does not establish this reference.',
    reference_list_complete:false}];
  assert.throws(()=>validateCombinedGroupingPacket(raw,request),/EVIDENCE_INVALID/);
  const before=structuredClone(raw),converted=convertRecordedGroupingPacket(raw,{request,...encoding});
  assert.deepEqual(raw,before);assert.equal(converted.validation.structural_state,'PASS');
  const expected=structuredClone(raw);expected.reference_resolutions[0].evidence=[quote(request,3)];
  assert.deepEqual(converted.output,expected);
  assert.deepEqual(converted.receipt.changes,[{path:'reference_resolutions[0].evidence[1]',
    operation:'REMOVE_DUPLICATE_UNRESOLVED_COMPARATOR_CITATION',original:quote(request,4),
    retained_at:'decisions[2].evidence'}]);
  assert.equal(converted.receipt.source_semantics,'NOT_CHECKED');
  assert.equal(converted.receipt.human_review,'NOT_REVIEWED');assert.equal(converted.receipt.fact_acceptance,false);
  const changed=structuredClone(raw);changed.reference_resolutions[0].evidence[1].quotation+=' changed';
  assert.throws(()=>convertRecordedGroupingPacket(changed,{request,...encoding}),/CONVERSION_REFERENCE_EVIDENCE_NOT_RETAINED/);
  const missing=structuredClone(raw);missing.decisions=missing.decisions.filter(row=>row.record_id!==id('candidate',4));
  assert.throws(()=>convertRecordedGroupingPacket(missing,{request,...encoding}),/CONVERSION_REFERENCE_EVIDENCE_NOT_RETAINED/);
  const nonseparate=structuredClone(raw);Object.assign(nonseparate.decisions[2],{disposition:'OWNED',
    owner_record_id:id('candidate',2),evidence:[quote(request,4),quote(request,2)]});
  assert.throws(()=>convertRecordedGroupingPacket(nonseparate,{request,...encoding}),/CONVERSION_REFERENCE_EVIDENCE_NOT_RETAINED/);
  const proposed=structuredClone(raw);Object.assign(proposed.reference_resolutions[0],{state:'PROPOSED_TARGETS',
    target_field:'related_event_references',proposed_target_record_refs:[record(2).record_ref],
    evidence:[quote(request,3),quote(request,2),quote(request,4)]});
  assert.throws(()=>convertRecordedGroupingPacket(proposed,{request,...encoding}),/CONVERSION_REFERENCE_EVIDENCE_NOT_RETAINED/);
});

test('an unresolved reference retains an exact read-only comparator in audit only, never as a target or endpoint',()=>{
  const request=buildCombinedGroupingPacketRequest(input()),record=request.records.find(row=>row.record_ref.record_id===id('candidate',3));
  request.reference_limitations=[{unresolved_reference_id:id('unresolved-reference',3),related_record_ref:record.record_ref,
    allowed_target_fields:['related_event_references'],evidence:quote(request,3)}];
  delete request.request_id;request.request_id=contentId('combined-event-grouping-request',request);
  const raw=output(request),encoding=encodeCombinedModelReferences(request);
  raw.reference_resolutions=[{unresolved_reference_id:id('unresolved-reference',3),owner_record_ref:record.record_ref,
    selected_value:record.value,state:'UNRESOLVED',target_field:null,proposed_target_record_refs:[],
    evidence:[quote(request,3),quote(request,1)],rationale:'The prior read-only proposal does not resolve the missing reference.',reference_list_complete:false}];
  const before=structuredClone(raw),converted=convertRecordedGroupingPacket(raw,{request,...encoding});
  const expected=structuredClone(raw);expected.reference_resolutions[0].evidence.pop();
  assert.deepEqual(raw,before);assert.deepEqual(converted.output,expected);
  assert.equal(converted.receipt.changes[0].operation,'MOVE_UNRESOLVED_REFERENCE_COMPARATOR_TO_AUDIT');
  assert.deepEqual(converted.receipt.changes[0].original,quote(request,1));
  assert.equal(converted.receipt.changes[0].use,'AUDIT_ONLY_NOT_ENDPOINT_EVIDENCE');
  assert.equal(converted.receipt.fact_acceptance,false);
  for(const change of [
    value=>{value.reference_resolutions[0].evidence[1].quotation+=' invented';},
    value=>{value.reference_resolutions[0].evidence[1].source_unit_id=quote(request,3).source_unit_id;},
    value=>{value.reference_resolutions[0].evidence[1].record_id=id('candidate',99);},
    value=>{value.reference_resolutions[0].evidence=[quote(request,1)];},
    value=>{Object.assign(value.reference_resolutions[0],{state:'PROPOSED_TARGETS',target_field:'related_event_references',
      proposed_target_record_refs:[request.records.find(row=>row.record_ref.record_id===id('candidate',2)).record_ref]});}
  ]) {
    const changed=structuredClone(raw);change(changed);assert.throws(()=>convertRecordedGroupingPacket(changed,{request,...encoding}));
  }
});

test('a proposed reference retains an exact read-only context quotation in audit without losing endpoint proof',()=>{
  const request=buildCombinedGroupingPacketRequest(input());
  const record=n=>request.records.find(row=>row.record_ref.record_id===id('candidate',n));
  request.reference_limitations=[{unresolved_reference_id:id('unresolved-reference',3),related_record_ref:record(3).record_ref,
    allowed_target_fields:['related_event_references'],evidence:quote(request,3)}];
  delete request.request_id;request.request_id=contentId('combined-event-grouping-request',request);
  const raw=output(request),encoding=encodeCombinedModelReferences(request);
  raw.reference_resolutions=[{unresolved_reference_id:id('unresolved-reference',3),owner_record_ref:record(3).record_ref,
    selected_value:record(3).value,state:'PROPOSED_TARGETS',target_field:'related_event_references',
    proposed_target_record_refs:[record(2).record_ref],evidence:[quote(request,3),quote(request,2),quote(request,1)],
    rationale:'A proposed relationship, not an accepted identity.',reference_list_complete:false}];
  const before=structuredClone(raw),converted=convertRecordedGroupingPacket(raw,{request,...encoding});
  const expected=structuredClone(raw);expected.reference_resolutions[0].evidence.pop();
  assert.deepEqual(raw,before);assert.deepEqual(converted.output,expected);
  assert.deepEqual(converted.receipt.changes,[{path:'reference_resolutions[0].evidence[2]',
    operation:'MOVE_PROPOSED_REFERENCE_CONTEXT_TO_AUDIT',original:quote(request,1),
    retained_at:'conversion_receipt.changes.original',use:'AUDIT_ONLY_NOT_ENDPOINT_EVIDENCE'}]);
  assert.equal(converted.validation.structural_state,'PASS');assert.equal(converted.receipt.source_semantics,'NOT_CHECKED');
  assert.equal(converted.receipt.fact_acceptance,false);assert.equal(converted.receipt.human_review,'NOT_REVIEWED');
  for(const change of [
    row=>{row.evidence.shift();},
    row=>{row.evidence.splice(1,1);},
    row=>{row.evidence[2].quotation+=' invented';},
    row=>{row.evidence[2].source_unit_id=quote(request,3).source_unit_id;},
    row=>{row.evidence[2]=quote(request,4);},
    row=>{row.evidence[1].quotation+=' invented';},
    row=>{row.proposed_target_record_refs.push(record(4).record_ref);},
    row=>{row.state='CONFIRMED';}
  ]) {
    const changed=structuredClone(raw);change(changed.reference_resolutions[0]);
    assert.throws(()=>convertRecordedGroupingPacket(changed,{request,...encoding}));
  }
});

test('a proposed reference moves an exact related-event quotation to audit when its decision retains source proof',()=>{
  const request=buildCombinedGroupingPacketRequest(input());
  const record=n=>request.records.find(row=>row.record_ref.record_id===id('candidate',n));
  request.reference_limitations=[3,4].map(n=>({unresolved_reference_id:id('unresolved-reference',n),
    related_record_ref:record(n).record_ref,allowed_target_fields:['related_event_references'],evidence:quote(request,n)}));
  delete request.request_id;request.request_id=contentId('combined-event-grouping-request',request);
  const raw=output(request),encoding=encodeCombinedModelReferences(request);
  raw.reference_resolutions=[{unresolved_reference_id:id('unresolved-reference',3),owner_record_ref:record(3).record_ref,
    selected_value:record(3).value,state:'PROPOSED_TARGETS',target_field:'related_event_references',
    proposed_target_record_refs:[record(2).record_ref],evidence:[quote(request,3),quote(request,2),quote(request,4)],
    rationale:'The third event is related context, not an endpoint.',reference_list_complete:false},
  {unresolved_reference_id:id('unresolved-reference',4),owner_record_ref:record(4).record_ref,
    selected_value:record(4).value,state:'PROPOSED_TARGETS',target_field:'related_event_references',
    proposed_target_record_refs:[record(2).record_ref],evidence:[quote(request,4),quote(request,2)],
    rationale:'The related event independently identifies the same target.',reference_list_complete:false}];
  raw.decisions.find(row=>row.record_id===id('candidate',4)).evidence=[quote(request,4)];
  const before=structuredClone(raw),converted=convertRecordedGroupingPacket(raw,{request,...encoding});
  const expected=structuredClone(raw);expected.reference_resolutions[0].evidence.pop();
  assert.deepEqual(raw,before);assert.deepEqual(converted.output,expected);
  assert.deepEqual(converted.receipt.changes,[{path:'reference_resolutions[0].evidence[2]',
    operation:'MOVE_PROPOSED_REFERENCE_RELATED_EVENT_TO_AUDIT',original:quote(request,4),
    retained_at:'decisions[2].evidence',use:'AUDIT_ONLY_NOT_ENDPOINT_EVIDENCE'}]);
  assert.equal(converted.validation.structural_state,'PASS');assert.equal(converted.receipt.fact_acceptance,false);
  for(const change of [
    value=>{value.reference_resolutions[0].evidence.shift();},
    value=>{value.reference_resolutions[0].evidence[2].quotation+=' invented';},
    value=>{value.decisions[2].evidence[0].quotation+=' changed';},
    value=>{value.decisions=value.decisions.filter(row=>row.record_id!==id('candidate',4));},
    value=>{value.reference_resolutions[0].state='CONFIRMED';}
  ]) {
    const changed=structuredClone(raw);change(changed);
    assert.throws(()=>convertRecordedGroupingPacket(changed,{request,...encoding}));
  }
});

test('source-reviewed untyped Board positions gain exact meeting proofs without changing selected facts',()=>{
  const f=input();
  const definitions=[[2,'meeting.occurrence',{meeting_date:'2025-09-10'},'The Board met on September 10.'],
    [6,'negotiation.event',{position_owner:'The Board',negotiation_date:'2025-09-10',relative_time:null,
      disclosed_position:'Seek improved terms.',related_event_references:[]},'At the meeting, the Board discussed seeking improved terms.']];
  for(const [n,concept,value,quotation] of definitions){
    const row=f.fact_account.records[n-1];row.record_ref.concept_id=concept;row.record.concept_id=concept;row.record.value=value;
    f.source_account.dated_occurrences.find(item=>item.occurrence_id===row.record_ref.occurrence_id).records=[structuredClone(row.record)];
    f.fact_account.evidence_catalog[n-1].quotation=quotation;f.source_units[n-1].text=quotation;
  }
  for(const row of f.fact_account.evidence_catalog)row.document_id='1'.repeat(64);
  rebind(f);
  const before=structuredClone(f.fact_account),request=buildCombinedGroupingPacketRequest(f);
  const validation=validateCombinedGroupingPacket(output(request),request),review=sourceReview(validation);
  const prepared=assembleReviewedCombinedGroupingPacket({request,validation,packet_input:f,source_review:review});
  assert.deepEqual(f.fact_account,before);assert.equal(prepared.meeting_anchors.anchors.length,1);
  assert.equal(prepared.meeting_anchors.anchors[0].child_candidate_id,id('candidate',6));
  assert.equal(prepared.meeting_anchors.anchors[0].meeting_candidate_id,id('candidate',2));
  assert.equal(prepared.meeting_anchors.anchors[0].child_evidence_span_id,id('evidence-span',6));
  const held=structuredClone(review);held.decisions.find(row=>row.decision_id===validation.decision_bindings.find(row=>row.record_id===id('candidate',6)).decision_id).state='UNRESOLVED';
  delete held.review_id;held.review_id=contentId('combined-event-grouping-packet-source-review',held);
  const partial=assembleReviewedCombinedGroupingPacket({request,validation,packet_input:f,source_review:held});
  assert.equal(partial.meeting_anchors,null);assert.ok(partial.unassigned_record_ids.includes(id('candidate',6)));
  const later=structuredClone(f);later.fact_account.records[5].record.value.relative_time='Following the Board meeting';
  later.source_account.dated_occurrences.find(row=>row.occurrence_id===id('occurrence',6)).records[0].value.relative_time='Following the Board meeting';
  rebind(later);const laterRequest=buildCombinedGroupingPacketRequest(later),laterValidation=validateCombinedGroupingPacket(output(laterRequest),laterRequest);
  assert.throws(()=>assembleReviewedCombinedGroupingPacket({request:laterRequest,validation:laterValidation,packet_input:later,
    source_review:sourceReview(laterValidation)}),/ORDINARY_READING_DISPLAY_GROUPS_INVALID/);
});

test('generic prior-meeting context does not override reviewed ownership but explicit meeting ownership does',()=>{
  for(const explicit of [false,true]) {
    const f=input(),reference={kind:'CANDIDATE',candidate_id:id('candidate',3),
      concept_id:'meeting.occurrence',evidence_span_id:id('evidence-span',3)};
    const value=explicit?{advice_date:'2025-09-09',relative_time:null,adviser:'Adviser',recipient:'Board',
      subject:'Terms',disclosed_substance:'Seek improved terms.',meeting_reference:reference}:
      {negotiation_date:'2025-09-10',relative_time:null,position_owner:'The Board',
        disclosed_position:'At the current meeting, seek improved terms after reviewing the earlier meeting.',
        related_event_references:[reference]};
    const definitions=[[2,'meeting.occurrence',{meeting_date:'2025-09-10'},'The Board met on September 10.'],
      [3,'meeting.occurrence',{meeting_date:'2025-09-09'},'The Board met on September 9.'],
      [6,explicit?'adviser.advice':'negotiation.event',value,explicit?
        'At the September 9 meeting, the adviser advised the Board to seek improved terms.':
        'At the September 10 meeting, the Board discussed seeking improved terms after reviewing the September 9 meeting.']];
    for(const [n,concept,recordValue,quotation] of definitions) {
      const row=f.fact_account.records[n-1];row.record_ref.concept_id=concept;
      row.record.concept_id=concept;row.record.value=recordValue;
      const occurrence=f.source_account.dated_occurrences.find(item=>item.occurrence_id===row.record_ref.occurrence_id);
      occurrence.records=[structuredClone(row.record)];
      const date=n===3||n===6&&explicit?'2025-09-09':'2025-09-10';
      occurrence.timing={state:'EXACT_DATE',label:date,sort_key:date};
      f.fact_account.evidence_catalog[n-1].quotation=quotation;f.source_units[n-1].text=quotation;
    }
    for(const row of f.fact_account.evidence_catalog)row.document_id='1'.repeat(64);
    rebind(f);
    const before=structuredClone(f.fact_account),request=buildCombinedGroupingPacketRequest(f);
    const member=request.records.find(row=>row.record_ref.record_id===id('candidate',6));
    if(explicit) {
      assert.equal(member.locked_owner_record_id,id('candidate',3));
      assert.throws(()=>validateCombinedGroupingPacket(output(request),request),/COMBINED_GROUPING_PACKET_TYPED_OWNER_CHANGED/);
    } else {
      assert.equal(member.locked_owner_record_id,null);
      const validation=validateCombinedGroupingPacket(output(request),request);
      const prepared=assembleReviewedCombinedGroupingPacket({request,validation,packet_input:f,source_review:sourceReview(validation)});
      assert.equal(prepared.meeting_anchors.anchors.length,1);
      assert.equal(prepared.meeting_anchors.anchors[0].child_candidate_id,id('candidate',6));
      assert.equal(prepared.meeting_anchors.anchors[0].meeting_candidate_id,id('candidate',2));
      assert.deepEqual(member.value.related_event_references,[reference]);
    }
    assert.deepEqual(f.fact_account,before);
  }
});

test('new meeting policy separates multiple historical references from a reviewed owner',()=>{
 for(const dedicated of [false,true]){
  const policy=require('../lib/storylines/meeting-reference-policy').MEETING_REFERENCE_POLICY;
  const f=input();
  const definitions=[[2,'meeting.occurrence',{meeting_date:'2025-09-10'},'The Board met on September 10.'],
    [3,'meeting.occurrence',{meeting_date:'2025-09-09'},'The Board met on September 9.'],
    [6,'negotiation.event',{negotiation_date:'2025-09-10',relative_time:null,position_owner:'The Board',
      disclosed_position:'Discussed improving terms.',related_event_references:[2,3].map(n=>({kind:'CANDIDATE',candidate_id:id('candidate',n),
        concept_id:'meeting.occurrence',evidence_span_id:id('evidence-span',n)}))},
      'At the September 10 meeting, the Board discussed improving terms after reviewing its September 9 discussion.']];
  for(const [n,concept,value,quotation] of definitions){
    const row=f.fact_account.records[n-1];row.record_ref.concept_id=concept;row.record.concept_id=concept;row.record.value=value;
    const occurrence=f.source_account.dated_occurrences.find(item=>item.occurrence_id===row.record_ref.occurrence_id);
    occurrence.records=[structuredClone(row.record)];const date=n===3?'2025-09-09':'2025-09-10';
    occurrence.timing={state:'EXACT_DATE',label:date,sort_key:date};
    f.fact_account.evidence_catalog[n-1].quotation=quotation;f.source_units[n-1].text=quotation;
  }
  for(const row of f.fact_account.evidence_catalog)row.document_id='1'.repeat(64);
  if(dedicated){
    f.fact_account.records[5].record.value.meeting_reference={kind:'CANDIDATE',candidate_id:id('candidate',2),
      concept_id:'meeting.occurrence',evidence_span_id:id('evidence-span',2)};
    f.source_account.dated_occurrences.find(row=>row.occurrence_id===id('occurrence',6)).records[0].value=
      structuredClone(f.fact_account.records[5].record.value);
  }
  rebind(f);
  const legacy=buildCombinedGroupingPacketRequest(f);
  assert.equal(legacy.records.find(row=>row.record_ref.record_id===id('candidate',6)).required_unresolved,true);
  assert.deepEqual(buildCombinedGroupingPacketRequest({...f,meeting_reference_policy:null}),legacy);
  const scoped={...f,meeting_reference_policy:policy},request=buildCombinedGroupingPacketRequest(scoped);
  assert.equal(request.records.find(row=>row.record_ref.record_id===id('candidate',6)).required_unresolved,false);
  const validation=validateCombinedGroupingPacket(output(request),request);
  const prepared=assembleReviewedCombinedGroupingPacket({request,validation,packet_input:scoped,source_review:sourceReview(validation)});
  assert.equal(prepared.meeting_anchors.schema,'storylines-reading-meeting-anchors/1.2.0');
  assert.equal(prepared.meeting_anchors.anchors[0].meeting_reference_policy,policy);
  assert.equal(prepared.meeting_anchors.anchors[0].meeting_candidate_id,id('candidate',2));
  const held=sourceReview(validation);
  held.decisions.find(row=>row.decision_id===validation.decision_bindings.find(row=>row.record_id===id('candidate',6)).decision_id).state='UNRESOLVED';
  delete held.review_id;held.review_id=contentId('combined-event-grouping-packet-source-review',held);
  const withheld=assembleReviewedCombinedGroupingPacket({request,validation,packet_input:scoped,source_review:held});
  assert.equal(withheld.meeting_anchors,null);
  for(const edit of [value=>{value.relative_time='Following the Board meeting';},value=>{value.meeting_reference={kind:'CANDIDATE',
    candidate_id:id('candidate',3),concept_id:'meeting.occurrence',evidence_span_id:id('evidence-span',3)};}]){
    const wrong=structuredClone(scoped);edit(wrong.fact_account.records[5].record.value);
    wrong.source_account.dated_occurrences.find(row=>row.occurrence_id===id('occurrence',6)).records[0].value=
      structuredClone(wrong.fact_account.records[5].record.value);rebind(wrong);
    const badRequest=buildCombinedGroupingPacketRequest(wrong);
    assert.throws(()=>{const badValidation=validateCombinedGroupingPacket(output(badRequest),badRequest);
      assembleReviewedCombinedGroupingPacket({request:badRequest,validation:badValidation,packet_input:wrong,source_review:sourceReview(badValidation)});});
  }
 }
});

test('new meeting policy retains existing same-occurrence typed membership',()=>{
  const f=input(),meeting=f.fact_account.records[1],child=f.fact_account.records[5];
  meeting.record_ref.concept_id='meeting.occurrence';meeting.record.concept_id='meeting.occurrence';
  meeting.record.value={meeting_date:'2025-09-10'};
  child.record_ref.concept_id='adviser.advice';child.record.concept_id='adviser.advice';
  child.record.value={advice_date:'2025-09-10',relative_time:null,adviser:'Adviser',recipient:'Board',subject:'Terms',
    disclosed_substance:'Seek improved terms.',meeting_reference:{kind:'CANDIDATE',candidate_id:id('candidate',2),
      concept_id:'meeting.occurrence',evidence_span_id:id('evidence-span',2)}};
  for(const row of [meeting,child])f.source_account.dated_occurrences.find(item=>item.occurrence_id===row.record_ref.occurrence_id).records=[structuredClone(row.record)];
  moveOccurrence(f,6,2);
  const legacy=buildCombinedGroupingPacketRequest(f),oldValidation=validateCombinedGroupingPacket(output(legacy),legacy);
  const before=assembleReviewedCombinedGroupingPacket({request:legacy,validation:oldValidation,packet_input:f,source_review:sourceReview(oldValidation)});
  const scoped={...f,meeting_reference_policy:require('../lib/storylines/meeting-reference-policy').MEETING_REFERENCE_POLICY};
  const request=buildCombinedGroupingPacketRequest(scoped),validation=validateCombinedGroupingPacket(output(request),request);
  const after=assembleReviewedCombinedGroupingPacket({request,validation,packet_input:scoped,source_review:sourceReview(validation)});
  assert.deepEqual(after.event_account,before.event_account);assert.equal(after.meeting_anchors,null);
});

test('packet separates current ownership from verified prior context without mutating input',()=>{
  const f=input(),before=JSON.stringify(f),request=buildCombinedGroupingPacketRequest(f);
  assert.equal(JSON.stringify(f),before);assert.equal(request.records.length,7);
  assert.deepEqual(request.owned_record_ids,f.cases[0].record_ids);
  assert.deepEqual(request.context_record_ids,[id('candidate',1)]);
  assert.deepEqual(request.prior_event_ids,[id('occurrence',1)]);
  assert.deepEqual(request.existing_context_anchors,[{event_id:id('occurrence',1),anchor_record_id:id('candidate',1),
    owned_record_ids:[id('candidate',1)],context_record_ids:[]}]);
  const result=validateCombinedGroupingPacket(output(request),request);
  assert.equal(result.structural_state,'PASS');assert.equal(result.source_review,'REQUIRED');
  assert.equal(result.selected_fact_mutations,0);assert.equal(result.human_review,'NOT_REVIEWED');
});

test('omitted and null semantic review preserve the exact version 3 request and reviewed preparation',()=>{
  const f=input(),omitted=buildCombinedGroupingPacketRequest(f),explicit=buildCombinedGroupingPacketRequest({...f,semantic_review:null});
  assert.deepEqual(explicit,omitted);assert.equal(Object.hasOwn(omitted,'semantic_review_binding'),false);
  assert.equal(omitted.request_id,'combined-event-grouping-request:79c5818176bdfbac13b8a87acc0eaa45e1d071f48952ee4ecbe8618b5fabd936');
  assert.equal(omitted.records.some(row=>Object.hasOwn(row,'safe_value')||Object.hasOwn(row,'held_fields')),false);
  const validation=validateCombinedGroupingPacket(output(omitted),omitted),review=sourceReview(validation);
  const first=assembleReviewedCombinedGroupingPacket({validation,request:omitted,packet_input:f,source_review:review});
  const second=assembleReviewedCombinedGroupingPacket({validation,request:explicit,
    packet_input:{...f,semantic_review:null},source_review:review});
  assert.deepEqual(second,first);assert.equal(Object.hasOwn(first,'semantic_review_binding'),false);
});

test('omitted and null activity scope preserve old request bytes, while explicit scope changes only its fixed policy',()=>{
  const f=input(),baseline=buildCombinedGroupingPacketRequest(f);
  assert.equal(JSON.stringify(buildCombinedGroupingPacketRequest({...f,activity_scope:null})),JSON.stringify(baseline));
  assert.equal(baseline.request_id,'combined-event-grouping-request:79c5818176bdfbac13b8a87acc0eaa45e1d071f48952ee4ecbe8618b5fabd936');
  const before=structuredClone(f),scoped=buildCombinedGroupingPacketRequest({...f,activity_scope:'OCCURRENCES_AND_ONGOING_ACTIVITY'});
  assert.deepEqual(f,before);assert.notEqual(scoped.request_id,baseline.request_id);
  const {request_id,activity_scope,instructions,...unchanged}=scoped;
  const {request_id:oldId,instructions:oldInstructions,...old}=baseline;
  assert.deepEqual(unchanged,old);assert.equal(activity_scope,'OCCURRENCES_AND_ONGOING_ACTIVITY');
  assert(instructions.startsWith(oldInstructions+'\n'));
  assert.match(instructions,/Preserve unknown dates and stated relative timing/);
  assert.match(instructions,/Keep genuine actor, scope, attribution or source conflicts UNRESOLVED/);
  assert.equal(validateCombinedGroupingPacket(output(scoped),scoped).structural_state,'PASS');
});

test('activity scope cannot weaken held classifications, typed ownership or exact source evidence',()=>{
  const f=input(),scoped=buildCombinedGroupingPacketRequest({...f,activity_scope:'OCCURRENCES_AND_ONGOING_ACTIVITY'});
  const value=output(scoped);value.decisions.find(row=>row.record_id===id('candidate',6)).owner_record_id=id('candidate',3);
  assert.throws(()=>validateCombinedGroupingPacket(value,scoped),/TYPED_OWNER_CHANGED/);
  const badQuote=output(scoped);badQuote.decisions[0].evidence[0].quotation+=' invented';
  assert.throws(()=>validateCombinedGroupingPacket(badQuote,scoped),/EVIDENCE_INVALID/);
  const review=ownershipReview(f,2,'concept_id'),held=buildCombinedGroupingPacketRequest({...f,semantic_review:review,
    activity_scope:'OCCURRENCES_AND_ONGOING_ACTIVITY'});
  assert.equal(held.records.find(row=>row.record_ref.record_id===id('candidate',2)).required_unresolved,true);
  assert.throws(()=>validateCombinedGroupingPacket(output(held),held),/SEMANTIC_OWNERSHIP_HELD/);
});

test('invalid or edited activity policy is refused, including a resealed unsupported scope',()=>{
  const f=input();
  for(const activity_scope of ['',false,{},'ONGOING','occurrences_and_ongoing_activity']) {
    assert.throws(()=>buildCombinedGroupingPacketRequest({...f,activity_scope}),/ACTIVITY_SCOPE_INVALID/);
  }
  for(const change of [request=>{request.activity_scope='ONGOING';},request=>{request.instructions='Different scope';}]) {
    const request=buildCombinedGroupingPacketRequest({...f,activity_scope:'OCCURRENCES_AND_ONGOING_ACTIVITY'});change(request);
    delete request.request_id;request.request_id=contentId('combined-event-grouping-request',request);
    assert.throws(()=>validateCombinedGroupingPacket(output(request),request),/ACTIVITY_SCOPE_INVALID/);
  }
});

test('semantic review keeps original values while exposing exact safe fields and preserving independent grouping',()=>{
  const f=input(),review=semanticReview(f),before=structuredClone(f.fact_account.records[1].record.value);
  const packetInput={...f,semantic_review:review},request=buildCombinedGroupingPacketRequest(packetInput);
  const record=request.records.find(row=>row.record_ref.record_id===id('candidate',2));
  assert.deepEqual(record.value,before);
  assert.deepEqual(record.safe_value,{...before,source_binding_characterisation:null,proposal_date:null});
  assert.deepEqual(record.held_fields,review.assessments.map(row=>({field:row.field,state:row.state,
    assessment_id:row.assessment_id})));
  assert.equal(record.required_unresolved,false);assert.equal(record.safe_value.consideration,before.consideration);
  assert.deepEqual(request.semantic_review_binding.assessments,review.assessments);
  assert.match(request.instructions,/Use safe_value for grouping facts/);
  assert.match(request.instructions,/does not establish when advisory services began/);
  const value=output(request),validation=validateCombinedGroupingPacket(value,request),source=sourceReview(validation);
  const prepared=assembleReviewedCombinedGroupingPacket({validation,request,packet_input:packetInput,source_review:source});
  const event=prepared.event_account.events.find(row=>row.anchor.record_ref.record_id===id('candidate',2));
  assert.deepEqual(event.members.map(row=>row.record_ref.record_id),[id('candidate',2),id('candidate',6)]);
  assert.deepEqual(prepared.semantic_review_binding,request.semantic_review_binding);
});

test('semantic review rejects changed, mixed and re-sealed unsafe projections',()=>{
  const changed=input(),changedReview=semanticReview(changed);changedReview.assessments[0].observed_value='Changed';
  assert.throws(()=>buildCombinedGroupingPacketRequest({...changed,semantic_review:changedReview}),/REVIEW_VERSION_MISMATCH/);
  const mixed=input(),mixedReview=semanticReview(mixed);mixedReview.source_account_id=id('ordinary-chronological-account',9);
  const mixedBody=structuredClone(mixedReview);delete mixedBody.review_id;
  mixedReview.review_id=contentId('combined-semantic-review',mixedBody);
  assert.throws(()=>buildCombinedGroupingPacketRequest({...mixed,semantic_review:mixedReview}),/REVIEW_VERSION_MISMATCH/);
  const f=input(),request=buildCombinedGroupingPacketRequest({...f,semantic_review:semanticReview(f)});
  request.records.find(row=>row.record_ref.record_id===id('candidate',2)).safe_value.consideration='Invented';
  delete request.request_id;request.request_id=contentId('combined-event-grouping-request',request);
  const value=output(request);value.request_id=request.request_id;
  assert.throws(()=>validateCombinedGroupingPacket(value,request),/SEMANTIC_PROJECTION_INVALID/);
  const stripped=buildCombinedGroupingPacketRequest({...f,semantic_review:semanticReview(f)});
  delete stripped.semantic_review_binding;delete stripped.request_id;
  stripped.request_id=contentId('combined-event-grouping-request',stripped);
  const strippedOutput=output(stripped);strippedOutput.request_id=stripped.request_id;
  assert.throws(()=>validateCombinedGroupingPacket(strippedOutput,stripped),/SEMANTIC_REVIEW_MISSING/);
});

test('packet cannot redeclare prior ownership or accept altered prior grouping',()=>{
  const f=input();f.cases[0].record_ids.push(id('candidate',1));f.context_record_ids=[];
  assert.throws(()=>buildCombinedGroupingPacketRequest(f),/PREVIOUSLY_OWNED_RECORD/);
  const changed=input();changed.prior_grouping_preparation.event_account.events[0].context.push({});
  assert.throws(()=>buildCombinedGroupingPacketRequest(changed),/PRIOR_GROUPING_CHANGED/);
});

test('packet refuses missing or duplicated decisions and decisions on read-only context',()=>{
  const request=buildCombinedGroupingPacketRequest(input());
  for(const change of [o=>o.decisions.pop(),o=>o.decisions.push(o.decisions[0]),
    o=>o.decisions[0].record_id=id('candidate',1),o=>o.decisions[0].context_anchor_record_ids=[]]) {
    const value=output(request);change(value);assert.throws(()=>validateCombinedGroupingPacket(value,request));
  }
});

test('packet retains typed revised-offer ownership and exact endpoint evidence',()=>{
  const request=buildCombinedGroupingPacketRequest(input());
  for(const change of [o=>o.decisions[4].owner_record_id=id('candidate',3),
    o=>o.context_edges[0].evidence.pop(),o=>o.context_edges[0].evidence[0].quotation+=' invented',
    o=>o.context_edges[0].evidence[0]=quote(request,3)]) {
    const value=output(request);change(value);assert.throws(()=>validateCombinedGroupingPacket(value,request));
  }
});

test('context-only disposition requires an outgoing edge, not an invented owned event',()=>{
  const request=buildCombinedGroupingPacketRequest(input()),value=output(request);
  value.decisions[5].disposition='CONTEXT';
  assert.throws(()=>validateCombinedGroupingPacket(value,request),/CONTEXT_EDGE_MISSING/);
  value.context_edges.push({event_anchor_record_id:id('candidate',1),context_record_id:id('candidate',7),
    evidence:[quote(request,1),quote(request,7)],rationale:'Current record supplies context to an existing anchor.'});
  assert.equal(validateCombinedGroupingPacket(value,request).structural_state,'PASS');
});

test('packet rejects self edges, duplicate edges and context edges to owned children',()=>{
  const request=buildCombinedGroupingPacketRequest(input());
  for(const change of [o=>o.context_edges[0].context_record_id=id('candidate',2),
    o=>o.context_edges.push(o.context_edges[0]),o=>o.context_edges[0].event_anchor_record_id=id('candidate',6),
    o=>o.context_edges[0].context_record_id=id('candidate',6)]) {
    const value=output(request);change(value);assert.throws(()=>validateCombinedGroupingPacket(value,request));
  }
});

test('packet rejects event identifier collisions between current anchors and with every prior event',()=>{
  for(const target of [5,1]) {
    const f=moveOccurrence(input(),7,target),request=buildCombinedGroupingPacketRequest(f),value=output(request);
    assert.throws(()=>validateCombinedGroupingPacket(value,request),/EVENT_ID_COLLISION/);
  }
});

test('prior member context closes over its exact owner and rejects an already-present prior context edge',()=>{
  const f=input(),select=n=>{const row=f.fact_account.records[n-1];return {record_ref:row.record_ref,evidence_span_ids:row.selected_evidence_span_ids};};
  f.prior_grouping_preparation.event_draft={fact_account_id:f.fact_account.account_id,events:[{
    anchor:select(2),members:[select(6)],context:[select(1)],claims:[]}]};
  f.cases[0].record_ids=[1,3,4,5,7].map(n=>id('candidate',n));f.context_record_ids=[id('candidate',6)];rebind(f);
  const request=buildCombinedGroupingPacketRequest(f);
  assert.deepEqual(request.context_record_ids,[id('candidate',6),id('candidate',2)]);
  assert.deepEqual(request.existing_context_anchors,[{event_id:id('occurrence',2),anchor_record_id:id('candidate',2),
    owned_record_ids:[id('candidate',2),id('candidate',6)],context_record_ids:[id('candidate',1)]}]);
  const value={schema:'combined-event-grouping-output/3',request_id:request.request_id,
    decisions:[1,3,4,5,7].map(n=>({record_id:id('candidate',n),disposition:'SEPARATE',owner_record_id:null,
      evidence:[quote(request,n)],rationale:'The source describes a separate event.',uncertainty:[]})),
    context_edges:[{event_anchor_record_id:id('candidate',2),context_record_id:id('candidate',1),
      evidence:[quote(request,2),quote(request,1)],rationale:'This context is already recorded.'}],reference_resolutions:[],
    source_examination:'MODEL_REPORTED_ONLY',human_review:'NOT_REVIEWED',fact_acceptance:false};
  assert.throws(()=>validateCombinedGroupingPacket(value,request),/CONTEXT_OWNERSHIP_INVALID/);
});

test('reviewed assembly preserves prior claims and ownership while adding only supported current work',()=>{
  const f=input(),prior=f.prior_grouping_preparation,row=f.fact_account.records[0];
  prior.event_draft.events[0].claims=[{text:'Prior consideration.',references:[{record_ref:row.record_ref,
    evidence_span_ids:row.selected_evidence_span_ids}]}];rebind(f);
  prior.assessments=[{target_id:prior.event_account.events[0].membership_id,state:'SUPPORTED',assessment_id:id('assessment',1)},
    {target_id:prior.event_account.events[0].claims[0].claim_id,state:'SUPPORTED',assessment_id:id('assessment',2)}];rebind(f);
  const request=buildCombinedGroupingPacketRequest(f),value=output(request);
  value.context_edges.push({event_anchor_record_id:id('candidate',1),context_record_id:id('candidate',7),
    evidence:[quote(request,1),quote(request,7)],rationale:'The later counterproposal supplies context to the prior proposal.'});
  const validation=validateCombinedGroupingPacket(value,request);
  const review=sourceReview(validation),prepared=assembleReviewedCombinedGroupingPacket({validation,request,packet_input:f,source_review:review});
  const priorEvent=prepared.event_account.events.find(event=>event.event_id===id('occurrence',1));
  const currentEvent=prepared.event_account.events.find(event=>event.event_id===id('occurrence',2));
  assert.equal(priorEvent.claims[0].text,'Prior consideration.');
  assert.deepEqual(priorEvent.claims[0].references,prior.event_account.events[0].claims[0].references);
  assert.deepEqual(priorEvent.members,prior.event_account.events[0].members);
  assert.deepEqual(priorEvent.context.map(item=>item.record_ref.record_id),[id('candidate',7)]);
  assert.equal(priorEvent.presentation.membership.state,'MODEL_SUPPORTED');
  assert.equal(priorEvent.claims[0].presentation.state,'MODEL_SUPPORTED');
  assert.deepEqual(currentEvent.members.map(item=>item.record_ref.record_id),[id('candidate',2),id('candidate',6)]);
  assert.deepEqual(currentEvent.context.map(item=>item.record_ref.record_id),[id('candidate',1)]);
  assert.deepEqual(prepared.unassigned_record_ids,[]);assert.equal(prepared.human_review,'NOT_REVIEWED');
});

test('reviewed assembly rebuilds the packet and rejects changed inputs or review evidence',()=>{
  const f=input(),request=buildCombinedGroupingPacketRequest(f),validation=validateCombinedGroupingPacket(output(request),request);
  const review=sourceReview(validation),changed=structuredClone(f);changed.context_record_ids=[];
  assert.throws(()=>assembleReviewedCombinedGroupingPacket({validation,request,packet_input:changed,source_review:review}),/ASSEMBLY_BINDING_INVALID/);
  const altered=structuredClone(review);altered.decisions[0].evidence[0].quotation+=' changed';
  const body=structuredClone(altered);delete body.review_id;
  altered.review_id=contentId('combined-event-grouping-packet-source-review',body);
  assert.throws(()=>assembleReviewedCombinedGroupingPacket({validation,request,packet_input:f,source_review:altered}),/SOURCE_REVIEW_DECISION_INVALID/);
});

test('reviewed assembly leaves a conflicting current decision unassigned',()=>{
  const f=input(),request=buildCombinedGroupingPacketRequest(f),validation=validateCombinedGroupingPacket(output(request),request);
  const review=sourceReview(validation),binding=validation.decision_bindings.find(row=>row.record_id===id('candidate',7));
  review.decisions.find(row=>row.decision_id===binding.decision_id).state='CONFLICTING';
  const body=structuredClone(review);delete body.review_id;
  review.review_id=contentId('combined-event-grouping-packet-source-review',body);
  const prepared=assembleReviewedCombinedGroupingPacket({validation,request,packet_input:f,source_review:review});
  assert.deepEqual(prepared.unassigned_record_ids,[id('candidate',7)]);
  assert.equal(prepared.event_account.events.some(event=>event.anchor.record_ref.record_id===id('candidate',7)),false);
});
