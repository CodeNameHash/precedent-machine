'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {verifyQuotation,createRevisionId}=require('../lib/storylines/phase1a-analysis');
const {AGGREGATE_PROCESS_PROFILE:profile}=require('../lib/storylines/phase2-aggregate-process-profile');
const audit=require('../lib/storylines/phase1c-candidate-source-audit');
const {prepareAuditCompositionRepair:prepare,recordAuditCompositionRepair:record}=require('../lib/storylines/audit-composition-repair');
function fixture(){
 const text='On May 12, Buyer proposed $10 per share for Target plus one $1 dividend.';
 const source={document_id:'synthetic',source_unit_id:'source-unit:synthetic',start_byte:0,end_byte:Buffer.byteLength(text),text,text_sha256:crypto.createHash('sha256').update(text).digest('hex')};
 source.source_unit_id='source-unit:'+crypto.createHash('sha256').update(`synthetic:0:${source.end_byte}`).digest('hex');
 const evidence=verifyQuotation(source,text),value={bidder:'Buyer',target:'Target',proposal_date:'May 12',consideration:'$10 per share plus one $1 dividend',source_binding_characterisation:null};
 const body={concept_id:'bid.proposal',value,document_id:source.document_id,source_unit_id:source.source_unit_id,evidence,
  producer_model_run_id:'model-run:original',extraction_profile_id:profile.profile_id,extraction_profile_version:profile.version};
 const candidate={...body,candidate_id:contentId('candidate',body),disposition:'resolved',disposition_reason:'KNOWN_CONCEPT_EXACT_PROOF',review_state:'PROPOSED',route_provenance:{model_run_id:body.producer_model_run_id}},revision={candidate_id:contentId('candidate',body),occurrence_id:'occurrence:synthetic',proposed_value:value,disposition:'resolved',review_state:'PROPOSED'};
 revision.revision_id=createRevisionId(candidate,revision.occurrence_id);
 const snapshotBody={analysis_run_id:'analysis-run:synthetic',extraction_profile:profile,source_units:[source],candidates:[candidate],revisions:[revision],
  section_manifest:{section_manifest_id:'manifest:synthetic',units:[{sequence_index:0,source_unit_id:source.source_unit_id,document_id:source.document_id,start_byte:0,end_byte:source.end_byte,text_sha256:source.text_sha256}]}};
 const snapshot={analysis_snapshot_id:contentId('analysis-snapshot',snapshotBody),...snapshotBody};
 const previous={candidate_id:candidate.candidate_id,evidence_state:'SUPPORTED',validation_errors:[],concept_fit:{state:'SUPPORTED'},concept_fit_validation_errors:[],source_findings:[{kind:'PROPOSAL_BASIS',value:'BIDDER_COMMUNICATION'},{kind:'DOCUMENT_ORIGIN',value:'BIDDER_SIDE'},{kind:'COMMUNICATION_FORM',value:'CONCRETE_PROPOSAL'},{kind:'COMPOSITION',value:'BASE_PLUS_ADJUSTMENTS'}]};
 const priorBody={schema:audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_CONTRACT_VERSION,base_analysis_snapshot_id:snapshot.analysis_snapshot_id,candidates:[candidate],field_support_assessments:[previous],audit_proposals:[]};
 priorBody.issue_projection=audit.projectCandidateSourceAuditIssues(priorBody);
 const prior_audit={candidate_source_audit_id:contentId('candidate-source-audit',priorBody),...priorBody};
 const input={snapshot,prior_audit,expected_prior_audit_id:prior_audit.candidate_source_audit_id,candidate_id:candidate.candidate_id,revision_id:revision.revision_id},request=prepare(input);
 const citations=[{source_unit_id:source.source_unit_id,quotation:text}];
 const support=['bidder','target','proposal_date','consideration'].map(k=>({json_pointer:'/'+k,origin:'CANDIDATE_QUOTATION',citations}));
 const output={audit_batch_id:request.batch.audit_batch_id,target_process_profile_binding:request.batch.target_process_profile_binding,
 findings:[{candidate_id:candidate.candidate_id,field_support:support,source_findings:previous.source_findings.map(f=>({...f,citations})),concept_fit:{state:'SUPPORTED',reason:'Explicit bidder offer.',citations}}],
 audit_proposals:[{candidate_id:candidate.candidate_id,proposal_kind:'NORMALISED_CANDIDATE_VALUE',proposed_value:value,field_support:structuredClone(support),
 consideration_components:[{component_key:'price',economic_chain_id:'purchase-price',counting_role:'COUNT_ONCE',citations},{component_key:'dividend',economic_chain_id:'dividend',counting_role:'COUNT_ONCE',citations}]}]};
 const response={provider:'offline',model:'test',parameters:{test:true},usage:{input_tokens:0,output_tokens:0,cost_usd:0},output};
 return {...input,request,response,started_at_ms:1,completed_at_ms:2};
}
test('composition repair preserves exact candidate value and prior failed audit in separate producer record',()=>{
 const a=fixture(),before=structuredClone(a),result=record(a);assert.deepEqual(a,before);
 assert.deepEqual(result.original_value,result.proposed_value);assert.deepEqual(result.prior_audit,a.prior_audit);
 assert.notEqual(result.producer_model_run_id,a.snapshot.candidates[0].producer_model_run_id);
 assert.equal(result.checked_composition.consideration_components.length,2);assert.equal(result.application,false);assert.equal(result.human_acceptance,false);
});
test('draft composition selection revalidates unchanged value, prior audit and exact independent review',()=>{
 const {prepareDraftCorrectionSelection:select,verifyDraftCorrectionSelection:verify}=require('../lib/server/draft-correction-selection');
 const a=fixture(),correction=record(a),source_review={version:'ordered-source-repair-review/1',state:'SOURCE_REVIEWED_NOT_ACCEPTED',
  correction_id:correction.correction_id,request_digest:correction.request_digest,response_digest:correction.response_digest,
  reviewed_operations:[{candidate_id:a.candidate_id,field:'audit_composition',status:'SOURCE_SUPPORTED',
   evidence_span_ids:[...new Set(correction.evidence.map(e=>e.evidence_span_id))],explanation:'Price and one dividend are separate source-supported entitlements.'}],
  reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false,publication:false};
 const expected_review_id=contentId('draft-correction-source-review',source_review),input={snapshot:a.snapshot,correction,source_review,expected_review_id};
 const selected=select(input);assert.deepEqual(selected.records[0].value,a.snapshot.candidates[0].value);
 assert(selected.records[0].evidence.every(e=>e.evidence_span_id.startsWith('evidence-span:')));
 assert(selected.records[0].evidence_identity_mapping.every(e=>e.original_evidence_span_id.startsWith('candidate-source-audit-evidence:')));
 assert.deepEqual(selected.records[0].checks,{structural:'PASS',model:'NOT_CHECKED',human:'NOT_REVIEWED'});
 assert.deepEqual(verify({snapshot:a.snapshot,selection:selected,expected_review_id}),selected);
 for(const mutate of [x=>x.correction.proposed_value.consideration='Changed',x=>x.correction.prior_audit_id='other',
  x=>x.source_review.reviewed_operations[0].evidence_span_ids=[],x=>x.expected_review_id='other']){
  const changed=structuredClone(input);mutate(changed);assert.throws(()=>select(changed));
 }
});
test('composition repair rejects value changes, duplicate economic counting, missing proof and unsupported findings',()=>{
 for(const mutate of [a=>a.response.output.audit_proposals[0].proposed_value={...a.snapshot.candidates[0].value,consideration:'$11 per share'},
 a=>a.response.output.audit_proposals[0].consideration_components[1].economic_chain_id='purchase-price',
 a=>a.response.output.audit_proposals[0].consideration_components=[],
 a=>a.response.output.findings[0].concept_fit.state='UNCERTAIN',
 a=>a.response.output.audit_proposals[0].field_support[0].citations[0].quotation='Invented',
 a=>a.response.output.audit_proposals.push(a.response.output.audit_proposals[0]),
 a=>a.request.prior_audit_id='changed']){
  const a=fixture();mutate(a);assert.throws(()=>record(a));
 }
});
test('composition preparation refuses changed or unrelated prior audit and stale original revision',()=>{
 const a=fixture();assert.throws(()=>prepare({...a,expected_prior_audit_id:'other'}));assert.throws(()=>prepare({...a,revision_id:'stale'}));
 a.prior_audit.issue_projection.candidate_issues[0].issue_codes.push('CONCEPT_FIT_UNSUPPORTED');
 const {candidate_source_audit_id:ignored,...body}=a.prior_audit;a.prior_audit.candidate_source_audit_id=contentId('candidate-source-audit',body);
 assert.throws(()=>prepare({...a,expected_prior_audit_id:a.prior_audit.candidate_source_audit_id}),/OTHER_ISSUES/);
});
test('bounded repair executor refuses an existing destination and wrong frozen identity before transport',()=>{
 const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
 const driver=require('../scripts/experiments/run-bounded-candidate-repair.cjs'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'composition-refusal-'));
 try{assert.throws(()=>driver.prepare(path.join(dir,'missing-config.json'),dir));
  fs.writeFileSync(path.join(dir,'frozen.json'),'{}',{flag:'wx'});assert.throws(()=>driver.verify(dir,'wrong-hash'));
  assert.deepEqual(fs.readdirSync(dir),['frozen.json']);
 }finally{if(fs.existsSync(path.join(dir,'frozen.json')))fs.unlinkSync(path.join(dir,'frozen.json'));fs.rmdirSync(dir);}
});
test('explicit null-row derivation preserves raw response and values, refuses cited or changed derivations',()=>{
 const {deriveUncitedNullSupportRows:derive}=require('../lib/storylines/audit-composition-repair');
 const a=fixture();a.response.output.audit_proposals[0].field_support.push({json_pointer:'/source_binding_characterisation',origin:'UNSUPPORTED',citations:[]});
 const before=structuredClone(a);assert.throws(()=>record(a));const format_derivation=derive({request:a.request,output:a.response.output});
 const result=record({...a,format_derivation});assert.deepEqual(a,before);assert.equal(result.format_derivation.changes.length,1);
 assert.deepEqual(result.model_run.response,a.response);assert.deepEqual(result.original_value,result.proposed_value);
 const altered=structuredClone(format_derivation);altered.output.audit_proposals[0].proposed_value.consideration='Changed';
 assert.throws(()=>record({...a,format_derivation:altered}),/DERIVATION_CHANGED/);
 for(const origin of ['CANDIDATE_QUOTATION','UNSUPPORTED']){
  const b=structuredClone(a),row=b.response.output.audit_proposals[0].field_support.at(-1);row.origin=origin;row.citations=[{source_unit_id:b.request.batch.source_units[0].source_unit_id,quotation:b.request.batch.source_units[0].text}];
  assert.throws(()=>derive({request:b.request,output:b.response.output}),/CITED_NULL_ROW/);
 }
});
