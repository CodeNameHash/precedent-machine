'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {prepareSourceReviewedNegotiationReference:prepare}=require('../../lib/server/source-reviewed-negotiation-reference-correction');
const packet=JSON.parse(fs.readFileSync('.extract-runs/tiffany-negotiation-dependency-source-review-20261019.json'));
const basis=JSON.parse(fs.readFileSync('.extract-runs/tiffany-oct28-detail-preview-20261019/basis.json')),snapshot=basis.source_origin_snapshot;
const review=(candidate_id,operation,proposed_value,original_target_id,actors=[],rationale)=>{
 const r=snapshot.revisions.find(r=>r.candidate_id===candidate_id&&r.proposed_value&&JSON.stringify(r.proposed_value)===JSON.stringify(snapshot.candidates.find(c=>c.candidate_id===candidate_id).value));assert(r);
 const body={version:'negotiation-reference-source-review/1',analysis_snapshot_id:snapshot.analysis_snapshot_id,candidate_id,revision_id:r.revision_id,operation,original_target_id,actors,proposed_value,rationale,reviewer_kind:'AGENT_WHOLE_VALUE_SOURCE_REVIEW',human_acceptance:false};
 return {...body,review_id:contentId('negotiation-reference-source-review',body)};
};
const cases=packet.cases.map(row=>{
 let target;
 if(row.existing_negotiation){const c=snapshot.candidates.find(c=>c.candidate_id===row.existing_negotiation.record_ref.record_id);assert(c);
  const value={...structuredClone(c.value),related_event_references:[]};
  target=prepare({snapshot,review:review(c.candidate_id,'WITHHOLD_REDUNDANT_SAME_QUOTE_LINK',value,row.parent_original.candidate_id,[],
   'Original negotiation already carries the full conditional position. Its only relationship points to a bid record extracted from exactly the same quotation. Preserve that relationship in correction lineage only; do not treat the held bid as a clean target.')});
 }else{const c=row.parent_original;const value={negotiation_date:c.value.proposal_date,relative_time:null,actors:['Mr. Farah','Mr. Belloni'],position_owner:null,subject:c.value.proposal_label,disclosed_position:c.evidence.quotation,conditions:[],related_event_references:[]};
  target=prepare({snapshot,review:review(c.candidate_id,'RECLASSIFY_DISCUSSION',value,null,value.actors,'Exact source states a discussion of price paired with a permitted dividend. It does not identify a position owner, issued offer or acceptance. The full quotation preserves all terms.')});
 }
 const c=row.child_original,value=structuredClone(c.value),t=snapshot.candidates.find(c=>c.candidate_id===target.candidate_id);
 value.related_event_references=value.related_event_references.map(ref=>ref.kind==='CANDIDATE'&&ref.candidate_id===row.parent_original.candidate_id
  ?{kind:'SOURCE_ANCHOR',concept_id:'negotiation.event',document_id:t.document_id,source_unit_id:t.source_unit_id,evidence_span_id:t.evidence.evidence_span_id}:ref);
 const child=prepare({snapshot,review:review(c.candidate_id,'REBIND_REVIEWED_NEGOTIATION',value,row.parent_original.candidate_id,[],
  'Preserve the entire Board decision and all conditions. Only its reference changes to the exact source-reviewed negotiation successor. Do not infer a bidder offer, settled agreement, or accepted price.'),target_correction:target});
 return {owner_event_id:row.owner_event_id,target,child};
});
const out={schema:'source-reviewed-negotiation-reference-drafts/1',predecessor_packet_id:packet.packet_id,analysis_snapshot_id:snapshot.analysis_snapshot_id,cases,provider_calls:0,application:false,human_acceptance:false,publication:false};
fs.writeFileSync('.extract-runs/tiffany-negotiation-reference-drafts-20261019.json',JSON.stringify(out,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({cases:cases.length,corrections:cases.flatMap(c=>[c.target,c.child]).map(c=>c.correction_id),provider_calls:0}));
