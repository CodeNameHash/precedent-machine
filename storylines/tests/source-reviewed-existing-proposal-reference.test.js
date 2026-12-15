'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis'),{verifyQuotation}=require('../lib/storylines/phase1a-analysis');
const api=require('../lib/server/source-reviewed-negotiation-reference-correction');
const seal=(kind,key,body)=>({...body,[key]:contentId(kind,body)}),hash=s=>crypto.createHash('sha256').update(s).digest('hex');
function fixture(){
 const texts=['On March 3 Target received proposals from Acquirer and Other.','Acquirer offered $81 per Target share. Acquirer proposed a $400 million fee if trust completion failed because of regulatory issues.'];
 const canonical=texts.join('\nPage 2\n'),doc='a'.repeat(64),units=texts.map((text,i)=>({source_unit_id:'source-unit:'+String(i+1).repeat(64),document_id:doc,text,start_byte:i?Buffer.byteLength(texts[0]+'\nPage 2\n'):0,end_byte:i?Buffer.byteLength(canonical):Buffer.byteLength(text),text_sha256:hash(text)}));
 const c=(id,concept,value,unit,quotation)=>({candidate_id:'candidate:'+id,concept_id:concept,value,document_id:doc,source_unit_id:unit.source_unit_id,evidence:verifyQuotation(unit,quotation),review_state:'PROPOSED',disposition:'resolved'});
 const old=c('old','bid.proposal',{bidder:'Acquirer',target:'Target',proposal_date:'March 3',consideration:null},units[0],texts[0]);
 const target=c('target','bid.proposal',{bidder:'Acquirer',target:'Target',proposal_date:'March 3',consideration:'$81 per share'},units[1],'Acquirer offered $81 per Target share.');
 const child=c('child','negotiation.event',{negotiation_date:'March 3',relative_time:null,actors:['Acquirer','Target'],position_owner:'Acquirer',subject:'Fee',disclosed_position:'Acquirer proposed a $400 million fee if trust completion failed because of regulatory issues.',conditions:['trust completion failed because of regulatory issues'],related_event_references:[{kind:'CANDIDATE',concept_id:'bid.proposal',candidate_id:old.candidate_id,evidence_span_id:old.evidence.evidence_span_id}]},units[1],'Acquirer proposed a $400 million fee if trust completion failed because of regulatory issues.');
 const section={section_id:'background-section:fixture',document_id:doc,start_byte:0,end_byte:Buffer.byteLength(canonical),source_unit_ids:units.map(u=>u.source_unit_id)};
 const candidates=[old,target,child],snapshot=seal('analysis-snapshot','analysis_snapshot_id',{section_manifest:seal('ordered-section-manifest','section_manifest_id',section),documents:[{document_id:doc,canonical_sha256:hash(canonical)}],candidates,source_units:units,revisions:candidates.map(c=>({candidate_id:c.candidate_id,revision_id:'revision:'+c.candidate_id,proposed_value:c.value,review_state:'PROPOSED',disposition:'resolved'}))});
 const prior_audit=seal('candidate-source-audit','candidate_source_audit_id',{base_analysis_snapshot_id:snapshot.analysis_snapshot_id,candidates,field_support_assessments:[target,child].map(c=>({candidate_id:c.candidate_id,evidence_state:'SUPPORTED',concept_fit:{state:'SUPPORTED'},validation_errors:[],concept_fit_validation_errors:[]}))});
 const review=seal('negotiation-reference-source-review','review_id',{version:'negotiation-reference-source-review/2',analysis_snapshot_id:snapshot.analysis_snapshot_id,candidate_id:child.candidate_id,revision_id:'revision:'+child.candidate_id,operation:'REBIND_EXISTING_PROPOSAL',original_target_id:old.candidate_id,target_candidate_id:target.candidate_id,canonical_sha256:hash(canonical),scope:{source_unit_ids:units.map(u=>u.source_unit_id),start_byte:0,end_byte:Buffer.byteLength(canonical),text:canonical},direct_continuation:true,proposed_value:{...child.value,related_event_references:[{kind:'CANDIDATE',concept_id:'bid.proposal',candidate_id:target.candidate_id,evidence_span_id:target.evidence.evidence_span_id}]},rationale:'Exact complete offer and following fee clause in one uninterrupted paragraph.',reviewer_kind:'AGENT_WHOLE_VALUE_SOURCE_REVIEW',human_acceptance:false});
 return {snapshot,prior_audit,source_bundle:{ordered_section:section,package_document:{document_id:doc,canonical_sha256:hash(canonical),canonical_byte_length:Buffer.byteLength(canonical),canonical_utf8_base64:Buffer.from(canonical).toString('base64')}},review};
}
function change(input,fn){const next=structuredClone(input);fn(next.review);delete next.review.review_id;next.review.review_id=contentId('negotiation-reference-source-review',next.review);return next;}
test('reference-only continuation preserves every term and retains the incomplete bid',()=>{
 const input=fixture(),before=structuredClone(input),result=api.prepareSourceReviewedNegotiationReference(input);
 assert.equal(result.new_proposal_price_point,false);assert.equal(result.original_target_remains_held,true);assert.deepEqual(input,before);
 const {related_event_references,...old}=result.original_value,{related_event_references:refs,...next}=result.proposed_value;assert.deepEqual(next,old);assert.equal(refs[0].candidate_id,'candidate:target');
});
test('wrong party, changed term, competing offer and changed scope refuse',()=>{
 const input=fixture();for(const edit of [r=>{r.proposed_value.disclosed_position='Fee payable on any regulatory failure';},r=>{r.scope.text+='hidden gap';},r=>{r.target_candidate_id='candidate:old';},r=>{r.direct_continuation=false;}])assert.throws(()=>api.prepareSourceReviewedNegotiationReference(change(input,edit)));
 for(const competing of [false,true]){
  const bad=fixture();if(competing)bad.snapshot.candidates.push({...structuredClone(bad.snapshot.candidates[1]),candidate_id:'candidate:competing'});else{bad.snapshot.candidates[1].value.bidder='Other';bad.snapshot.revisions[1].proposed_value.bidder='Other';}
  delete bad.snapshot.analysis_snapshot_id;bad.snapshot.analysis_snapshot_id=contentId('analysis-snapshot',bad.snapshot);
  bad.prior_audit.base_analysis_snapshot_id=bad.snapshot.analysis_snapshot_id;bad.prior_audit.candidates=structuredClone(bad.snapshot.candidates);delete bad.prior_audit.candidate_source_audit_id;bad.prior_audit.candidate_source_audit_id=contentId('candidate-source-audit',bad.prior_audit);
  assert.throws(()=>api.prepareSourceReviewedNegotiationReference(change(bad,r=>{r.analysis_snapshot_id=bad.snapshot.analysis_snapshot_id;})));
 }
});
module.exports={fixture};

test('existing proposal attachment requires exact selected revision, proof and unique unused owner',()=>{
 const correction=api.prepareSourceReviewedNegotiationReference(fixture());
 const selection={selection_id:'selection:checked',correction};
 const row={record_ref:{record_id:'replacement:child',concept_id:'negotiation.event'},record:{value:structuredClone(correction.proposed_value)},draft_correction_lineage:{selection_id:selection.selection_id,original_record_ref:{record_id:correction.candidate_id}}};
 const ref={record_id:correction.existing_target.candidate_id,selected_revision_id:correction.existing_target.revision_id,concept_id:'bid.proposal'};
 const event={anchor:{record_ref:ref,evidence_span_ids:[correction.proposed_value.related_event_references[0].evidence_span_id]},members:[],context:[],claims:[]};
 const input={row,selection,events:[event],resolve:()=>({state:'RESOLVED',record_ref:ref})};
 const owner=require('../lib/server/extend-draft-correction-events').existingProposalOwner;
 assert.equal(owner(input),event);
 for(const change of [x=>{x.events=[];},x=>{x.events.push(structuredClone(event));},x=>{x.events[0].anchor.evidence_span_ids=[];},x=>{x.row.record.value.subject='changed';},x=>{x.events[0].context.push({record_ref:row.record_ref});},x=>{x.events[0].claims.push({text:'existing generated claim'});}]){const bad=structuredClone({row,selection,events:[event]});change(bad);assert.throws(()=>owner({...bad,resolve:input.resolve}));}
 assert.throws(()=>owner({...input,resolve:()=>({state:'RESOLVED',record_ref:{...ref,selected_revision_id:'stale'}})}));
 assert.throws(()=>owner({...input,resolve:()=>({state:'UNRESOLVED',reason:'TARGET_HELD'})}));
});

test('saved four-term application rederives with the selected Background and preserves every other record',{skip:!require('node:fs').existsSync('.extract-runs/kcs-march3-reference-selected-20261019/config.json')},async()=>{
 const fs=require('node:fs'),read=p=>JSON.parse(fs.readFileSync('.extract-runs/'+p));
 const config=read('kcs-march3-reference-selected-20261019/config.json');
 const prepared=await require('../scripts/experiments/prepare-draft-correction-source.cjs').prepareDraftCorrectionSource({product_directory:config.product_directory,selected_audit:config.selected_audit,selections:config.selections.map(r=>JSON.parse(fs.readFileSync(r.file))),source_review_ids:config.selections.map(r=>r.source_review_id)});
 const saved=read('kcs-march3-reference-selected-20261019/application.json'),before=read('kcs-may21-collective-selected-20261019/application.json');
 assert.deepEqual(prepared.application,saved);
 const ids=new Set(read('kcs-march3-reference-source-case-20261019.json').proposed.map(r=>r.candidate.candidate_id));let unchanged=0;
 for(const row of before.fact_account.records)if(!ids.has(row.record_ref.record_id)){const expected=structuredClone(row);expected.history_reference.source_account_id=saved.fact_account.source_account_id;assert.deepEqual(saved.fact_account.records.find(r=>r.record_ref.record_id===row.record_ref.record_id),expected);unchanged++;}
 assert.equal(unchanged,528);assert.deepEqual(saved.fact_account.held_records,before.fact_account.held_records);
 assert.equal(saved.fact_account.records.filter(r=>['UNRESOLVED','CONFLICTING'].includes(r.checks.model.state)).length,35);
});

test('reference-only selection is rederived and cannot replace its reviewed term or target',()=>{
 const input=fixture(),correction=api.prepareSourceReviewedNegotiationReference(input),m=require('../lib/server/draft-correction-selection');
 const source_review={version:'ordered-source-repair-review/1',state:'SOURCE_REVIEWED_NOT_ACCEPTED',correction_id:correction.correction_id,request_digest:null,response_digest:null,reviewed_operations:[{candidate_id:correction.candidate_id,field:'existing_proposal_reference',status:'SOURCE_SUPPORTED',evidence_span_ids:correction.evidence.map(e=>e.evidence_span_id),explanation:'Direct complete proposal continuation, with unchanged terms.'}],reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false,publication:false};
 const expected_review_id=contentId('draft-correction-source-review',source_review),selection=m.prepareDraftCorrectionSelection({snapshot:input.snapshot,correction,source_review,expected_review_id});
 assert.deepEqual(selection.records[0].checks,{structural:'PASS',model:'NOT_CHECKED',human:'NOT_REVIEWED'});
 assert.deepEqual(m.verifyDraftCorrectionSelection({snapshot:input.snapshot,selection,expected_review_id}),selection);
 const bad=structuredClone(selection);bad.records[0].value.related_event_references[0].candidate_id='candidate:wrong';
 assert.throws(()=>m.verifyDraftCorrectionSelection({snapshot:input.snapshot,selection:bad,expected_review_id}));
});

test('application requires the exact selected complete offer and retains the old negative hold',()=>{
 const input=fixture(),correction=api.prepareSourceReviewedNegotiationReference(input),ref={record_id:'candidate:target',selected_revision_id:'revision:candidate:target',concept_id:'bid.proposal'};
 const records=[{record_ref:{record_id:'candidate:old'},record:{value:input.snapshot.candidates[0].value},checks:{model:{state:'UNRESOLVED'}}},{record_ref:ref,record:{value:input.snapshot.candidates[1].value},checks:{model:{state:'NOT_CHECKED'}}}];
 const run=(rows,resolve=()=>({state:'RESOLVED',record_ref:ref}))=>api.verifyNegotiationReferenceApplication({correction,selections:[],fact_account:{records:rows},resolve});
 run(records);
 for(const mutate of [r=>{r[0].checks.model.state='NOT_CHECKED';},r=>{r[1].record_ref.selected_revision_id='revision:other';},r=>{r[1].record.value.consideration='$82';},r=>{r.pop();}]){const changed=structuredClone(records);mutate(changed);assert.throws(()=>run(changed));}
 assert.throws(()=>run(records,()=>({state:'UNRESOLVED',reason:'TARGET_HELD'})));
});

test('a resealed document cannot extend review outside the selected Background range',()=>{
 const input=fixture();input.source_bundle.ordered_section.start_byte=1;
 input.snapshot.section_manifest=seal('ordered-section-manifest','section_manifest_id',input.source_bundle.ordered_section);
 delete input.snapshot.analysis_snapshot_id;input.snapshot.analysis_snapshot_id=contentId('analysis-snapshot',input.snapshot);
 input.prior_audit.base_analysis_snapshot_id=input.snapshot.analysis_snapshot_id;delete input.prior_audit.candidate_source_audit_id;input.prior_audit.candidate_source_audit_id=contentId('candidate-source-audit',input.prior_audit);
 assert.throws(()=>api.prepareSourceReviewedNegotiationReference(change(input,r=>{r.analysis_snapshot_id=input.snapshot.analysis_snapshot_id;})),/EXISTING_PROPOSAL_OUTSIDE_BACKGROUND/);
});

test('saved March3 terms retain exact fee trigger and conditional timing against the existing complete offer',{skip:!require('node:fs').existsSync('.extract-runs/kcs-march3-reference-source-case-20261019.json')},()=>{
 const fs=require('node:fs'),read=p=>JSON.parse(fs.readFileSync('.extract-runs/'+p));
 const packet=read('kcs-march3-reference-source-case-20261019.json'),snapshot=read('kcs-candidate-source-review-attempt2-20261019/snapshot.json'),source_bundle=read('kcs-selected-audit-source-package-20261019/local-source-bundle.json'),prior_audit=Object.values(read('kcs-candidate-source-review-attempt2-20261019/analysis/candidate-source-audit.json').audits)[0];
 for(const row of packet.proposed){
  const review=seal('negotiation-reference-source-review','review_id',{version:'negotiation-reference-source-review/2',analysis_snapshot_id:snapshot.analysis_snapshot_id,candidate_id:row.candidate.candidate_id,revision_id:row.selected_record.record_ref.selected_revision_id,operation:'REBIND_EXISTING_PROPOSAL',original_target_id:packet.original_incomplete_bid.candidate_id,target_candidate_id:packet.existing_complete_bid.candidate_id,canonical_sha256:source_bundle.package_document.canonical_sha256,scope:{source_unit_ids:packet.full_source_units.map(u=>u.source_unit_id),...packet.whole_canonical_range},direct_continuation:true,proposed_value:row.proposed_value,rationale:'Root independently reviewed the full March3 receipt and direct CPRL proposal continuation. Only the reference changes; all proposed terms remain conditional as written.',reviewer_kind:'AGENT_WHOLE_VALUE_SOURCE_REVIEW',human_acceptance:false});
  const result=api.prepareSourceReviewedNegotiationReference({snapshot,review,source_bundle,prior_audit});
  assert.deepEqual(result.proposed_value,row.proposed_value);assert.deepEqual(result.original_value,row.candidate.value);assert.equal(result.existing_target.candidate_id,packet.existing_complete_bid.candidate_id);assert.equal(result.application,false);
 }
});

test('actual existing-offer extension preserves 532 facts and all 179 other events',{skip:!require('node:fs').existsSync('.extract-runs/kcs-march3-reference-event-extension-20261019/extension.json')},async()=>{
 const fs=require('node:fs'),read=p=>JSON.parse(fs.readFileSync('.extract-runs/'+p));
 const base=read('kcs-may21-collective-event-extension-20261019/basis.json'),next=read('kcs-march3-reference-event-extension-20261019/basis.json');
 const prior=read('kcs-march3-reference-event-extension-20261019/original_preparation.json'),saved=read('kcs-march3-reference-event-extension-20261019/extension.json');
 const load=require('../scripts/experiments/load-reviewed-correction-context.cjs').loadReviewedCorrectionContext;
 const old=await load(base),current=await load(next),before=structuredClone(next.fact_account);
 const input={original_fact_account:base.fact_account,original_source_account:base.source_account,original_preparation:prior,expected_preparation_id:prior.preparation_id,original_draft_correction_input:old.basis.draft_correction_input,fact_account:next.fact_account,draft_correction_input:current.basis.draft_correction_input};
 const extend=require('../lib/server/extend-draft-correction-events').extendDraftCorrectionEvents;
 assert.throws(()=>extend(input));
 assert.deepEqual(extend({...input,verified_existing_proposal_members:true}),saved);
 assert.deepEqual(next.fact_account,before);assert.equal(before.records.length,532);assert.equal(saved.event_account.events.length,180);assert.deepEqual(saved.new_event_ids,[]);
 for(const event of base.event_account.events){const row=saved.event_account.events.find(e=>e.event_id===event.event_id);for(const key of ['anchor','context','claims'])assert.deepEqual(row[key],event[key]);if(!saved.changed_event_ids.includes(event.event_id))assert.deepEqual(row.members,event.members);else assert.equal(row.members.length,event.members.length+4);}
 old.verify();current.verify();
});
