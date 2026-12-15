'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
const {contentId}=require('../lib/storylines/phase0-analysis'),{verifyQuotation}=require('../lib/storylines/phase1a-analysis'),{prepareSourceReviewedNegotiationActivity:prepare}=require('../lib/server/source-reviewed-negotiation-activity-correction');
const seal=(kind,key,body)=>({...body,[key]:contentId(kind,body)}),sha=s=>crypto.createHash('sha256').update(s).digest('hex');
function fixture(){
 const period='From November 20 until November 24',text=period+', A and B exchanged several drafts and discussed regulatory duties, among other topics.',unit={source_unit_id:'source-unit:'+'b'.repeat(64),document_id:'a'.repeat(64),start_byte:0,end_byte:Buffer.byteLength(text),text,text_sha256:sha(text)},evidence=verifyQuotation(unit,text);
 const candidate={candidate_id:'candidate:one',concept_id:'negotiation.event',document_id:unit.document_id,source_unit_id:unit.source_unit_id,evidence,value:{negotiation_date:null,relative_time:period,actors:['A','B'],position_owner:null,subject:'Drafting topics',disclosed_position:null,conditions:[],related_event_references:[]},review_state:'PROPOSED',disposition:'review_queue'};
 const manifest=seal('ordered-section-manifest','section_manifest_id',{document_id:unit.document_id,section_id:'background-section:one',start_byte:0,end_byte:unit.end_byte,units:[{source_unit_id:unit.source_unit_id,document_id:unit.document_id,start_byte:0,end_byte:unit.end_byte,text_sha256:unit.text_sha256}]});
 const snapshot=seal('analysis-snapshot','analysis_snapshot_id',{documents:[{document_id:unit.document_id}],section_manifest:manifest,source_units:[unit],candidates:[candidate],revisions:[{candidate_id:candidate.candidate_id,revision_id:'revision:one',occurrence_id:'occurrence:one',proposed_value:candidate.value,review_state:'PROPOSED',disposition:'review_queue'}]});
 const prior_audit=seal('candidate-source-audit','candidate_source_audit_id',{base_analysis_snapshot_id:snapshot.analysis_snapshot_id,candidates:[structuredClone(candidate)],field_support_assessments:[{candidate_id:candidate.candidate_id,evidence_state:'SUPPORTED',source_findings:[],concept_fit:{state:'UNSUPPORTED'},validation_errors:[],concept_fit_validation_errors:[]}],issue_projection:{candidate_issues:[{candidate_id:candidate.candidate_id,issue_codes:['CONCEPT_FIT_UNSUPPORTED']}],dependency_issues:[]}});
 const proposed_value={activity_kind:'OTHER',activity_description:text,reported_count:null,count_unit:'OTHER',count_qualifier:'UNKNOWN',period,known_participants:['A','B'],conditions:[]};
 const review=seal('negotiation-activity-source-review','review_id',{version:'negotiation-activity-source-review/1',analysis_snapshot_id:snapshot.analysis_snapshot_id,candidate_id:candidate.candidate_id,revision_id:'revision:one',period,period_scope:'FULL_DISCLOSED_RECURRING_PERIOD',proposed_value,rationale:'Multiple discussions over the whole disclosed period, no stated position.',reviewer_kind:'AGENT_WHOLE_VALUE_SOURCE_REVIEW',human_acceptance:false});return{snapshot,prior_audit,review};
}
function resealReview(x){delete x.review.review_id;x.review.review_id=contentId('negotiation-activity-source-review',x.review);}
function resealInputs(x){
 delete x.snapshot.section_manifest.section_manifest_id;x.snapshot.section_manifest.section_manifest_id=contentId('ordered-section-manifest',x.snapshot.section_manifest);
 delete x.snapshot.analysis_snapshot_id;x.snapshot.analysis_snapshot_id=contentId('analysis-snapshot',x.snapshot);
 x.prior_audit.base_analysis_snapshot_id=x.snapshot.analysis_snapshot_id;x.prior_audit.candidates=structuredClone(x.snapshot.candidates);
 delete x.prior_audit.candidate_source_audit_id;x.prior_audit.candidate_source_audit_id=contentId('candidate-source-audit',x.prior_audit);
 x.review.analysis_snapshot_id=x.snapshot.analysis_snapshot_id;resealReview(x);
}
test('resealed stated positions and owners cannot enter the recurring-activity route',()=>{
 for(const [key,value,error] of [['position_owner','A',/NEGOTIATION_ACTIVITY_STATED_OWNER/],['disclosed_position','A requested a higher price.',/NEGOTIATION_ACTIVITY_STATED_POSITION/]]){
  const x=fixture();x.snapshot.candidates[0].value[key]=value;x.snapshot.revisions[0].proposed_value=structuredClone(x.snapshot.candidates[0].value);resealInputs(x);assert.throws(()=>prepare(x),error);
 }
 const x=fixture();x.snapshot.section_manifest.units=[];resealInputs(x);assert.throws(()=>prepare(x));
});
test('recurring negotiation becomes a source-quoted aggregate without count, agreed terms or timeline event',()=>{
 const x=fixture(),before=structuredClone(x),r=prepare(x);assert.deepEqual(x,before);assert.equal(r.target_concept_id,'process.aggregate_activity');assert.equal(r.proposed_value.activity_description,x.snapshot.candidates[0].evidence.quotation);assert.equal(r.proposed_value.reported_count,null);assert.equal(r.timeline_event,false);assert.equal(r.reference_treatment,'ORIGINAL_LINEAGE_ONLY_NO_ALIAS');assert.deepEqual(r.original_value,x.snapshot.candidates[0].value);
});
test('explicit selection rechecks the source and audit and remains unaccepted',()=>{
 const input=fixture(),correction=prepare(input),m=require('../lib/server/draft-correction-selection');
 const source_review={version:'ordered-source-repair-review/1',state:'SOURCE_REVIEWED_NOT_ACCEPTED',correction_id:correction.correction_id,request_digest:null,response_digest:null,reviewed_operations:[{candidate_id:correction.candidate_id,field:'negotiation_activity',status:'SOURCE_SUPPORTED',evidence_span_ids:correction.evidence.map(e=>e.evidence_span_id),explanation:'Full source describes recurring drafting activity, not agreed terms or a stated position.'}],reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false,publication:false};
 const expected_review_id=contentId('draft-correction-source-review',source_review),selection=m.prepareDraftCorrectionSelection({snapshot:input.snapshot,correction,source_review,expected_review_id});
 assert.deepEqual(selection.records[0].checks,{structural:'PASS',model:'NOT_CHECKED',human:'NOT_REVIEWED'});
 assert.deepEqual(m.verifyDraftCorrectionSelection({snapshot:input.snapshot,selection,expected_review_id}),selection);
 const changed=structuredClone(selection);changed.correction.proposed_value.reported_count=2;assert.throws(()=>m.verifyDraftCorrectionSelection({snapshot:input.snapshot,selection:changed,expected_review_id}));
});
test('substantive changes, false periods, accepted records, changed scope and audit field failures refuse',()=>{
 for(const change of [x=>x.review.proposed_value.reported_count=3,x=>x.review.proposed_value.count_qualifier='EXACT',x=>x.review.proposed_value.activity_description='The parties agreed regulatory duties.',x=>x.review.proposed_value.conditions=['Regulatory clearance'],x=>x.review.proposed_value.known_participants.push('C'),x=>x.review.period_scope='NOT_CHECKED',x=>{x.review.period='November 20';x.review.proposed_value.period=x.review.period;},x=>x.review.revision_id='stale',x=>x.review.human_acceptance=true]){const x=fixture();change(x);resealReview(x);assert.throws(()=>prepare(x));}
 for(const change of [x=>x.snapshot.candidates[0].value.position_owner='A',x=>x.snapshot.candidates[0].value.disclosed_position='A requested a higher price.',x=>x.snapshot.candidates[0].review_state='ACCEPTED',x=>x.snapshot.source_units[0].text+=' Altered.',x=>x.snapshot.section_manifest.units=[],x=>x.snapshot.section_manifest.section_id='other-section:one']){const x=fixture();change(x);delete x.snapshot.analysis_snapshot_id;x.snapshot.analysis_snapshot_id=contentId('analysis-snapshot',x.snapshot);x.review.analysis_snapshot_id=x.snapshot.analysis_snapshot_id;resealReview(x);assert.throws(()=>prepare(x));}
 for(const change of [a=>a.field_support_assessments[0].evidence_state='PARTIAL',a=>a.field_support_assessments[0].concept_fit.state='SUPPORTED',a=>a.issue_projection.candidate_issues[0].issue_codes.push('FIELD_SUPPORT_INCOMPLETE'),a=>a.issue_projection.dependency_issues.push({candidate_id:'candidate:one',depends_on_candidate_id:'other',issue_codes:['DEPENDENCY_SOURCE_AUDIT_ISSUE']})]){const x=fixture();change(x.prior_audit);delete x.prior_audit.candidate_source_audit_id;x.prior_audit.candidate_source_audit_id=contentId('candidate-source-audit',x.prior_audit);assert.throws(()=>prepare(x));}
});
const root=path.resolve(__dirname,'..'),comparisonFile=path.join(root,'.extract-runs/tiffany-negotiation-activity-comparison-20261019.json');
const applicationFile=path.join(root,'.extract-runs/tiffany-negotiation-activity-selected-20261019/application.json');
test('actual application preserves every unrelated value, check and source quotation',{skip:!fs.existsSync(applicationFile)},()=>{
 const previous=JSON.parse(fs.readFileSync(path.join(root,'.extract-runs/tiffany-nov21-selected-20261019/application.json'))),next=JSON.parse(fs.readFileSync(applicationFile)),comparison=JSON.parse(fs.readFileSync(comparisonFile));
 const changed=new Set(comparison.rows.map(r=>r.candidate_id));assert.equal(next.fact_account.records.length,409);
 for(const row of previous.fact_account.records){if(changed.has(row.record_ref.record_id))continue;const retained=next.fact_account.records.find(r=>r.record_ref.record_id===row.record_ref.record_id);assert(retained);for(const key of ['record_ref','record','checks','selected_evidence_span_ids'])assert.deepEqual(retained[key],row[key]);}
 for(const evidence of previous.fact_account.evidence_catalog)assert.deepEqual(next.fact_account.evidence_catalog.find(e=>e.evidence_span_id===evidence.evidence_span_id),evidence);
 for(const row of comparison.rows){const successor=next.fact_account.records.filter(r=>r.draft_correction_lineage?.original_record_ref.record_id===row.candidate_id);assert.equal(successor.length,1);assert.deepEqual(successor[0].record.value,row.proposed_value);assert.equal(successor[0].checks.model.state,'NOT_CHECKED');assert.equal(successor[0].checks.human.state,'NOT_REVIEWED');}
});
const readingFile=path.join(root,'.extract-runs/tiffany-negotiation-activity-generated-reading-20261019/reading.json');
test('activity-only correction reuses all 192 readings without changing timeline content',{skip:!fs.existsSync(readingFile)},()=>{
 const prior=JSON.parse(fs.readFileSync(path.join(root,'.extract-runs/tiffany-nov21-generated-reading-20261019/reading.json'))),next=JSON.parse(fs.readFileSync(readingFile));
 const normalise=v=>typeof v==='string'&&v.startsWith('combined-event-claim:')?'ACCOUNT_BOUND_CLAIM_ID':Array.isArray(v)?v.map(normalise):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,normalise(x)])):v;
 assert.equal(next.draft.events.length,192);assert.deepEqual(normalise(next.draft.events),normalise(prior.draft.events));
 const receipt=JSON.parse(fs.readFileSync(path.join(path.dirname(readingFile),'receipt.json')));assert.equal(receipt.provider_calls,0);assert.equal(receipt.reused_event_count,192);assert.deepEqual(receipt.changed_event_ids,[]);assert.deepEqual(receipt.new_event_ids,[]);
});
test('both saved drafting periods retain full topics and actor proof without altering historical findings',{skip:!fs.existsSync(comparisonFile)},()=>{
 const comparison=JSON.parse(fs.readFileSync(comparisonFile)),snapshot=require('../.extract-runs/tiffany-nov21-meeting-extension-20261019/basis.json').source_origin_snapshot,prior_audit=Object.values(require('../.extract-runs/tiffany-candidate-source-review-20261019/analysis/candidate-source-audit.json').audits)[0];
 for(const row of comparison.rows){const review=seal('negotiation-activity-source-review','review_id',{version:'negotiation-activity-source-review/1',analysis_snapshot_id:snapshot.analysis_snapshot_id,candidate_id:row.candidate_id,revision_id:row.original_revision_id,period:row.proposed_value.period,period_scope:'FULL_DISCLOSED_RECURRING_PERIOD',proposed_value:row.proposed_value,rationale:row.interpretation,reviewer_kind:'AGENT_WHOLE_VALUE_SOURCE_REVIEW',human_acceptance:false});const result=prepare({snapshot,prior_audit,review});assert.deepEqual(result.proposed_value,row.proposed_value);assert.deepEqual(result.original_value,row.original_value);assert.match(result.proposed_value.activity_description,/among others/);assert.equal(result.timeline_event,false);assert.equal(result.human_acceptance,false);}
});
