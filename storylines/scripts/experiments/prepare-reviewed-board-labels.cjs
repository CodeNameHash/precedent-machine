'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {prepareBoardTopicPresentation}=require('../../lib/server/combined-board-topic-presentation');
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
function prepare({compiled_path,compiled_sha256,labels_path,output_path}){
 const bytes=fs.readFileSync(compiled_path);assert.equal(sha(bytes),compiled_sha256);
 const compiled=JSON.parse(bytes),labels=JSON.parse(fs.readFileSync(labels_path));
 const boards=compiled.preview.draft.events.filter(e=>e.card.kind==='board').filter(e=>{
  const detail=compiled.event_details.find(d=>d.event.event_id===e.id);assert(detail);
  assert(Array.isArray(detail.event.subjects));
  return detail.event.subjects.length>0;
 });
 assert.equal(labels.length,boards.length);
 const entries=labels.map(row=>{
  assert.equal(row.review,'SOURCE_CHECKED');
  const matches=boards.filter(e=>e.id===row.event_id);assert.equal(matches.length,1);
  const detail=compiled.event_details.find(d=>d.event.event_id===row.event_id);assert(detail);
  const evidenceIds=[...new Set(detail.event.subjects.flatMap(s=>s.references.flatMap(r=>r.evidence_span_ids)))];
  return {event_id:row.event_id,detail_id:detail.detail_id,label:row.label,
   original_subjects_sha256:sha(JSON.stringify(detail.event.subjects)),evidence:evidenceIds.map(id=>{
    const evidence=detail.evidence_bank.find(e=>e.evidence_span_id===id);assert(evidence);
    const source=compiled.sources.find(s=>s.index===evidence.source_index);assert(source);
    return {evidence_span_id:id,quotation_sha256:sha(evidence.quotation),
     source:{index:source.index,source_unit_id:source.source_unit_id,sha256:sha(source.text)}};
   })};
 });
 const body={schema:'reviewed-board-topic-labels/1',reading_revision:compiled.preview.revision,
  reviewer_kind:'AGENT_SOURCE_REVIEW',fact_acceptance:false,human_review:'NOT_REVIEWED',entries};
 const review={review_id:contentId('board-topic-presentation-review',body),...body};
 prepareBoardTopicPresentation({preview:compiled.preview,details:compiled.event_details,sources:compiled.sources,review});
 fs.writeFileSync(output_path,JSON.stringify(review,null,2)+'\n',{flag:'wx'});
 return {review_id:review.review_id,entries:entries.length,provider_calls:0,publication:false};
}
module.exports={prepare};
if(require.main===module)console.log(JSON.stringify(prepare(JSON.parse(fs.readFileSync(process.argv[2])))));
