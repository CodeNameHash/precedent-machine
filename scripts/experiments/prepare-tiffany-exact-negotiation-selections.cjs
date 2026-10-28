'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {prepareSourceReviewedNegotiationReference:prepare}=require('../../lib/server/source-reviewed-negotiation-reference-correction');
const {prepareDraftCorrectionSelection}=require('../../lib/server/draft-correction-selection');
const old='.extract-runs/tiffany-negotiation-reference-selections-20261019',destination='.extract-runs/tiffany-negotiation-reference-selections-20261019-v2';assert(!fs.existsSync(destination));
const snapshot=JSON.parse(fs.readFileSync('.extract-runs/tiffany-oct28-detail-preview-20261019/basis.json')).source_origin_snapshot;
const rows=[];
for(const index of [0,2]){
 const target_selection=JSON.parse(fs.readFileSync(path.join(old,'selection-'+index+'.json'))),prior=JSON.parse(fs.readFileSync(path.join(old,'correction-'+(index+1)+'.json')));
 const id=contentId('draft-correction-record',{selection_id:target_selection.selection_id,selected_revision_id:target_selection.records[0].selected_revision_id});
 const body=structuredClone(prior.source_review);delete body.review_id;
 body.proposed_value.related_event_references=body.proposed_value.related_event_references.map(ref=>ref.concept_id==='negotiation.event'?{kind:'CANDIDATE',concept_id:'negotiation.event',candidate_id:id,evidence_span_id:ref.evidence_span_id}:ref);
 const review={...body,review_id:contentId('negotiation-reference-source-review',body)};
 const correction=prepare({snapshot,review,target_correction:target_selection.correction,target_selection});
 const source_review=JSON.parse(fs.readFileSync(path.join(old,'source_review-'+(index+1)+'.json')));source_review.correction_id=correction.correction_id;
 source_review.reviewed_operations[0].explanation+=' The reference names the exact selected successor; overlapping source quotations cannot select another record.';
 const source_review_id=contentId('draft-correction-source-review',source_review),selection=prepareDraftCorrectionSelection({snapshot,correction,source_review,expected_review_id:source_review_id});
 rows.push({index,selection:target_selection,source_review_id:target_selection.source_review_id},{index:index+1,correction,source_review,source_review_id,selection});
}
const parent=JSON.parse(fs.readFileSync('.extract-runs/tiffany-oct28-detail-selected-20261019/config.json'));
const config={...parent,selections:[...parent.selections,...rows.map(r=>({file:path.join(destination,'selection-'+r.index+'.json'),source_review_id:r.source_review_id}))],output_directory:'.extract-runs/tiffany-negotiation-reference-selected-20261019-v2/source'};
fs.mkdirSync(destination,{mode:0o700});for(const r of rows)for(const key of ['correction','source_review','selection'])if(r[key])fs.writeFileSync(path.join(destination,key+'-'+r.index+'.json'),JSON.stringify(r[key],null,2)+'\n',{flag:'wx',mode:0o600});
fs.writeFileSync(path.join(destination,'config.json'),JSON.stringify(config,null,2)+'\n',{flag:'wx',mode:0o600});console.log(JSON.stringify({destination,selections:rows.length,application:false,provider_calls:0}));
