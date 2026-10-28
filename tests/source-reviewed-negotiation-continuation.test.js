'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {prepareSourceReviewedNegotiationReference:prepare}=require('../lib/server/source-reviewed-negotiation-reference-correction');
const read=p=>JSON.parse(fs.readFileSync(p));
function fixture(){
 const hash=x=>require('node:crypto').createHash('sha256').update(x).digest('hex'),doc='a'.repeat(64);
 const texts=['Buyer offered $80 per share. Buyer would pay Seller the reimbursement of','the fee paid to Other. Seller must repay it if the agreement terminates.'];
 const bytes=Buffer.from(texts.join('\nPage 3\n')),units=texts.map((text,i)=>({document_id:doc,source_unit_id:'source-unit:'+String(i+1).repeat(64),text,text_sha256:hash(text),start_byte:i?Buffer.byteLength(texts[0]+'\nPage 3\n'):0,end_byte:i?bytes.length:Buffer.byteLength(text)}));
 const evidence=require('../lib/storylines/phase1a-analysis').verifyQuotation(units[0],'Buyer would pay Seller the reimbursement of');
 const value={negotiation_date:'March 3',relative_time:null,actors:['Buyer','Seller'],position_owner:'Buyer',subject:'Reimbursement',disclosed_position:'Buyer would reimburse Seller; remainder truncated.',conditions:[],related_event_references:[{kind:'SOURCE_ANCHOR',concept_id:'bid.proposal',document_id:doc,source_unit_id:units[0].source_unit_id,evidence_span_id:'evidence-span:'+'f'.repeat(64)}]};
 const candidate={candidate_id:'candidate:original',concept_id:'negotiation.event',document_id:doc,source_unit_id:units[0].source_unit_id,value,evidence,review_state:'PROPOSED',disposition:'resolved'};
 const seal=(kind,key,x)=>({...x,[key]:contentId(kind,x)}),section={section_id:'background-section:fixture',document_id:doc,start_byte:0,end_byte:bytes.length,source_unit_ids:units.map(u=>u.source_unit_id)};
 const snapshot=seal('analysis-snapshot','analysis_snapshot_id',{candidates:[candidate],revisions:[{candidate_id:candidate.candidate_id,revision_id:'revision:original',proposed_value:value,review_state:'PROPOSED',disposition:'resolved'}],source_units:units,documents:[{document_id:doc,canonical_sha256:hash(bytes)}],section_manifest:seal('ordered-section-manifest','section_manifest_id',section)});
 const field_support=require('../lib/storylines/phase1c-candidate-source-audit').candidateSourceAuditValuePointers(value).map(json_pointer=>({json_pointer,origin:json_pointer==='/disclosed_position'?'UNSUPPORTED':'CANDIDATE_QUOTATION',evidence_span_ids:json_pointer==='/disclosed_position'?[]:[evidence.evidence_span_id]}));
 const prior_audit=seal('candidate-source-audit','candidate_source_audit_id',{base_analysis_snapshot_id:snapshot.analysis_snapshot_id,candidates:[candidate],field_support_assessments:[{candidate_id:candidate.candidate_id,evidence_state:'PARTIAL',concept_fit:{state:'SUPPORTED'},concept_fit_validation_errors:[],validation_errors:[],source_findings:[],field_support}],issue_projection:{candidate_issues:[{candidate_id:candidate.candidate_id,issue_codes:['FIELD_SUPPORT_INCOMPLETE','SOURCE_AUDIT_PROPOSAL_INVALID']}],dependency_issues:[]}});
 const body={version:'negotiation-continuation-source-review/1',analysis_snapshot_id:snapshot.analysis_snapshot_id,candidate_id:candidate.candidate_id,revision_id:'revision:original',canonical_sha256:hash(bytes),scope:{source_unit_ids:section.source_unit_ids,start_byte:0,end_byte:bytes.length,text:bytes.toString()},citations:[{source_unit_id:units[0].source_unit_id,quotation:evidence.quotation},{source_unit_id:units[1].source_unit_id,quotation:texts[1]}],following_context:'',continuation_boundary:'SOURCE_UNIT_END',added_conditions:['Seller must repay it if the agreement terminates.'],proposed_value:{...value,disclosed_position:evidence.quotation+' '+texts[1],conditions:['Seller must repay it if the agreement terminates.']},direct_continuation:true,rationale:'Complete statement across a page boundary.',reviewer_kind:'AGENT_WHOLE_VALUE_SOURCE_REVIEW',human_acceptance:false};
 return {snapshot,prior_audit,review:seal('negotiation-continuation-source-review','review_id',body),source_bundle:{ordered_section:section,package_document:{document_id:doc,canonical_sha256:hash(bytes),canonical_byte_length:bytes.length,canonical_utf8_base64:bytes.toString('base64')}}};
}
function savedFixture(){
 const packet=read('.extract-runs/kcs-three-detail-cases-20261019-v2.json'),row=packet.cases[0];
 const snapshot=read('.extract-runs/kcs-source33-preview-20261019-v2/basis.json').source_origin_snapshot;
 const source_bundle=read('.extract-runs/kcs-selected-audit-source-package-20261019/local-source-bundle.json');
 const store=read('.extract-runs/kcs-selected-audit-source-package-20261019/analysis/candidate-source-audit.json');
 const prior_audit=Object.values(store.audits).find(a=>a.candidate_source_audit_id===row.original_audit.audit_id);
 const last=row.source_quotations.at(-1),unit=row.source_units.find(u=>u.source_unit_id===last.source_unit_id);
 const body={version:'negotiation-continuation-source-review/1',analysis_snapshot_id:snapshot.analysis_snapshot_id,candidate_id:row.candidate_id,revision_id:row.original_record.record_ref.selected_revision_id,canonical_sha256:packet.source_binding.canonical_sha256,
  scope:{source_unit_ids:row.scope.source_unit_ids,start_byte:row.scope.start_byte,end_byte:row.scope.end_byte,text:row.scope.canonical_text},citations:row.source_quotations.map(({source_unit_id,quotation})=>({source_unit_id,quotation})),following_context:unit.text.slice(last.quotation.length),continuation_boundary:'INDEPENDENTLY_REVIEWED_NEW_REPORTED_EVENT',added_conditions:row.proposed_value.conditions.slice(row.original_value.conditions.length),proposed_value:row.proposed_value,direct_continuation:true,rationale:'Complete payment statement across the source boundary; following regulatory announcement and Board meeting are separate context.',reviewer_kind:'AGENT_WHOLE_VALUE_SOURCE_REVIEW',human_acceptance:false};
 return {snapshot,source_bundle,prior_audit,review:{...body,review_id:contentId('negotiation-continuation-source-review',body)}};
}
function changed(input,edit){const next=structuredClone(input);edit(next.review);delete next.review.review_id;next.review.review_id=contentId('negotiation-continuation-source-review',next.review);return next;}
test('portable continuation preserves original fields, source gap and incomplete statement lineage',()=>{
 const input=fixture(),before=structuredClone(input),result=prepare(input);assert.deepEqual(input,before);assert.equal(result.proposed_value.disclosed_position,'Buyer would pay Seller the reimbursement of the fee paid to Other. Seller must repay it if the agreement terminates.');
 for(const edit of [r=>{r.added_conditions=[];},r=>{r.citations[1].quotation='the fee paid to Other.';},r=>{r.proposed_value.negotiation_date='April 9';},r=>{r.scope.text=r.scope.text.replace('Page 3','');}])assert.throws(()=>prepare(changed(input,edit)));
 const api=require('../lib/server/source-reviewed-negotiation-reference-correction'),target={record_id:'candidate:offer',concept_id:'bid.proposal',selected_revision_id:'revision:offer'},args={correction:result,selections:[],fact_account:{records:[{record_ref:target}]},resolve:()=>({state:'RESOLVED',record_ref:target})};
 api.verifyNegotiationReferenceApplication(args);assert.throws(()=>api.verifyNegotiationReferenceApplication({...args,resolve:()=>({state:'UNRESOLVED'})}));
 const owner=require('../lib/server/extend-draft-correction-events').existingProposalOwner,selection={selection_id:'selection:continuation',correction:result},row={record_ref:{record_id:'successor:child',concept_id:'negotiation.event'},record:{value:result.proposed_value},draft_correction_lineage:{selection_id:selection.selection_id,original_record_ref:{record_id:result.candidate_id}}},event={anchor:{record_ref:target,evidence_span_ids:[result.proposed_value.related_event_references[0].evidence_span_id]},members:[],context:[],claims:[]};
 assert.equal(owner({row,selection,events:[event],resolve:args.resolve}),event);assert.throws(()=>owner({row,selection,events:[event,event],resolve:args.resolve}));assert.throws(()=>owner({row,selection,events:[{...event,anchor:{...event.anchor,evidence_span_ids:[]}}],resolve:args.resolve}));
 for(const pointer of ['/actors/0','/negotiation_date','/position_owner']){
  const bad=fixture();bad.prior_audit.field_support_assessments[0].field_support.find(f=>f.json_pointer===pointer).origin='UNSUPPORTED';delete bad.prior_audit.candidate_source_audit_id;bad.prior_audit.candidate_source_audit_id=contentId('candidate-source-audit',bad.prior_audit);assert.throws(()=>prepare(bad),/UNRELATED_FIELD_UNSUPPORTED/);
 }
});
test('saved complete payment continuation retains every other field and exact proposal link',{skip:!fs.existsSync('.extract-runs/kcs-three-detail-cases-20261019-v2.json')},()=>{
 const input=savedFixture(),before=structuredClone(input),correction=prepare(input);
 assert.deepEqual(input,before);assert.deepEqual(correction.proposed_value.related_event_references,correction.original_value.related_event_references);
 const {disclosed_position,conditions,...after}=correction.proposed_value,{disclosed_position:oldText,conditions:oldConditions,...prior}=correction.original_value;assert.deepEqual(after,prior);assert.deepEqual(conditions.slice(0,oldConditions.length),oldConditions);
 assert.equal(correction.application,false);assert.equal(correction.new_proposal_price_point,false);
 for(const edit of [r=>{r.scope.text+='changed';},r=>{r.citations[0].quotation+='changed';},r=>{r.following_context='';},r=>{r.proposed_value.conditions=[];},r=>{r.proposed_value.position_owner='Another party';},r=>{r.proposed_value.related_event_references=[];},r=>{r.revision_id='stale';},r=>{r.direct_continuation=false;}])assert.throws(()=>prepare(changed(input,edit)));
 const bad=structuredClone(input);bad.source_bundle.package_document.canonical_utf8_base64=Buffer.from('foreign').toString('base64');assert.throws(()=>prepare(bad));
});
module.exports={savedFixture};
