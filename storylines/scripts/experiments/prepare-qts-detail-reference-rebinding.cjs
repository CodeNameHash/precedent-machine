'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {prepareSourceTopicCoverageReview}=require('../../lib/storylines/source-topic-coverage-review');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
function prepare(diagnostic,full){
 for(const snapshot of [diagnostic,full]){const {analysis_snapshot_id,...body}=snapshot;assert.equal(analysis_snapshot_id,contentId('analysis-snapshot',body));}
 assert.equal(diagnostic.extraction_profile.version,'2.7.0');assert.equal(full.extraction_profile.version,'2.5.0');
 const old=diagnostic.candidates.find(c=>c.candidate_id==='candidate:41ca689ce56d9897162f062710ac81798f33c4881fe9ea1323f18d87db605797');assert(old);
 const matches=full.candidates.filter(c=>c.concept_id===old.concept_id&&c.document_id===old.document_id&&c.source_unit_id===old.source_unit_id&&c.evidence.evidence_span_id===old.evidence.evidence_span_id);
 assert.equal(matches.length,1);const target=matches[0];assert.deepEqual(old.evidence,target.evidence);
 for(const c of [old,target]){assert.equal(c.disposition,'resolved');assert.equal(c.review_state,'PROPOSED');}
 assert.deepEqual(old.value,{bidder:'Blackstone',target:'Company',proposal_date:'May 12, 2021',consideration:'$75.75 per share and payment of one additional quarterly dividend by the Company of $0.50 per share',source_binding_characterisation:null});
 assert.deepEqual(target.value,{bidder:'Blackstone',target:'the Company',proposal_date:'May 12, 2021',consideration:'$75.75 per share, with payment of one additional quarterly dividend by the Company of $0.50 per share.',source_binding_characterisation:null});
 const details=diagnostic.candidates.filter(c=>c.value?.occurrence_scope==='MEETING_DETAIL');assert.equal(details.length,4);
 const proposed=details.map(c=>{
  const sources=[...new Set([c.source_unit_id,...c.supporting_evidence.map(e=>e.source_unit_id)])].map(id=>{
   const a=diagnostic.source_units.find(u=>u.source_unit_id===id),b=full.source_units.find(u=>u.source_unit_id===id);assert(a&&b);for(const key of ['source_unit_id','document_id','start_byte','end_byte','text','text_sha256'])assert.deepEqual(a[key],b[key]);return a;});
  prepareSourceTopicCoverageReview({scope_id:'qts-detail-rebinding-integrity',source_units:sources,candidates:[c,...(c.value.related_event_references.length?[old]:[])]});
  const anchor=c.value.meeting_reference;assert.equal(anchor.kind,'SOURCE_ANCHOR');
  const owners=full.candidates.filter(m=>m.concept_id==='meeting.occurrence'&&m.document_id===anchor.document_id&&m.source_unit_id===anchor.source_unit_id&&m.evidence.evidence_span_id===anchor.evidence_span_id);
  assert.equal(owners.length,1);assert.equal(owners[0].disposition,'resolved');assert.equal(owners[0].review_state,'PROPOSED');
  assert.deepEqual(owners[0].value,{meeting_date:'May 13, 2021',meeting_label:'Meeting of the Company’s board of directors'});
  const refs=c.value.related_event_references;assert(refs.length<=1);if(refs.length){assert.equal(refs[0].candidate_id,old.candidate_id);assert.equal(refs[0].evidence_span_id,old.evidence.evidence_span_id);}
  const replacement=refs.map(r=>({...r,candidate_id:target.candidate_id}));
  return {original_candidate_id:c.candidate_id,original_producer_model_run_id:c.producer_model_run_id,original_value:structuredClone(c.value),
   proposed_value:{...structuredClone(c.value),related_event_references:replacement},
   reference_operations:refs.map((r,i)=>({json_pointer:`/related_event_references/${i}`,old_reference:r,proposed_reference:replacement[i]})),
   meeting_owner_candidate_id:owners[0].candidate_id,meeting_owner_value:owners[0].value,meeting_anchor:anchor,
   applicability:c.candidate_id.includes('b3f74557')?'HOLD_FOR_WORDING_SCOPE_REVIEW: prior-meeting phrase must apply only to rumours/leaks, not independent business prospects':'PROPOSED_EXACT_REFERENCE_REBINDING_NOT_SELECTED',
   source_units:sources,evidence:[c.evidence,...c.supporting_evidence]};
 });
 const body={version:'qts-detail-reference-rebinding-proposal/1',original_snapshot_id:diagnostic.analysis_snapshot_id,target_snapshot_id:full.analysis_snapshot_id,
  original_profile:diagnostic.extraction_profile,target_collection_profile:full.extraction_profile,proposed_detail_profile:diagnostic.extraction_profile,
  old_bid:{candidate_id:old.candidate_id,value:old.value,evidence:old.evidence},target_bid:{candidate_id:target.candidate_id,value:target.value,evidence:target.evidence},
  field_comparison:[{field:'bidder',result:'EXACT_EQUAL',explanation:'Blackstone in both values and source.'},
   {field:'target',result:'SOURCE_REVIEWED_SAME_REFERENT_NOT_BYTE_EQUAL',explanation:'Company and the Company refer to the same issuer in this exact document and proposal sentence. No general alias substitution is performed.'},
   {field:'proposal_date',result:'EXACT_EQUAL',explanation:'May 12, 2021 in both values and source.'},
   {field:'consideration',result:'SOURCE_REVIEWED_SAME_TERMS_NOT_BYTE_EQUAL',explanation:'Both values preserve $75.75 per share plus exactly one additional quarterly dividend of $0.50 per share. Differences are conjunction and punctuation. Neither changes the dividend count or amount.'},
   {field:'source_binding_characterisation',result:'EXACT_NULL',explanation:'Both remain unknown. No binding status is inferred.'}],
  proposed_details:proposed,model_calls:0,original_candidates_unchanged:true,application:false,selection:false,human_acceptance:false,publication:false};
 return {proposal_id:contentId('qts-detail-reference-rebinding',body),...body};
}
module.exports={prepare};
if(require.main===module){const [a,b,out]=process.argv.slice(2),read=p=>JSON.parse(fs.readFileSync(p));const result=prepare(read(a),read(b));
 if(out){assert(path.isAbsolute(out));saveExclusive(out,{...result,input_files:{[path.resolve(a)]:sha(fs.readFileSync(a)),[path.resolve(b)]:sha(fs.readFileSync(b))}});}
 console.log(JSON.stringify({proposal_id:result.proposal_id,details:result.proposed_details.length,rebound_references:result.proposed_details.reduce((n,r)=>n+r.reference_operations.length,0),model_calls:0,application:false}));}
