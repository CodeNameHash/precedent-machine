'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {prepareDraftCorrectionSelection}=require('../../lib/server/draft-correction-selection');
const basis=JSON.parse(fs.readFileSync('.extract-runs/tiffany-oct28-detail-preview-20261019/basis.json'));
const drafts=JSON.parse(fs.readFileSync('.extract-runs/tiffany-negotiation-reference-drafts-20261019.json'));
const destination='.extract-runs/tiffany-negotiation-reference-selections-20261019';assert(!fs.existsSync(destination));
const prepared=drafts.cases.flatMap(row=>[row.target,row.child]).map(correction=>{
 const source_review={version:'ordered-source-repair-review/1',state:'SOURCE_REVIEWED_NOT_ACCEPTED',correction_id:correction.correction_id,request_digest:null,response_digest:null,
  reviewed_operations:[{candidate_id:correction.candidate_id,field:'negotiation_reference',status:'SOURCE_SUPPORTED',evidence_span_ids:correction.evidence.map(e=>e.evidence_span_id),explanation:correction.source_review.rationale}],
  reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false,publication:false};
 const source_review_id=contentId('draft-correction-source-review',source_review);
 const selection=prepareDraftCorrectionSelection({snapshot:basis.source_origin_snapshot,correction,source_review,expected_review_id:source_review_id});
 return {correction,source_review,source_review_id,selection};
});
const parent=JSON.parse(fs.readFileSync('.extract-runs/tiffany-oct28-detail-selected-20261019/config.json'));assert.equal(parent.selections.length,11);
const config={...parent,selections:[...parent.selections,...prepared.map((r,index)=>({file:path.join(destination,'selection-'+index+'.json'),source_review_id:r.source_review_id}))],output_directory:'.extract-runs/tiffany-negotiation-reference-selected-20261019/source'};
fs.mkdirSync(destination,{mode:0o700});
prepared.forEach((row,index)=>{for(const [name,value]of Object.entries(row))fs.writeFileSync(path.join(destination,name+'-'+index+'.json'),JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});});
fs.writeFileSync(path.join(destination,'config.json'),JSON.stringify(config,null,2)+'\n',{flag:'wx',mode:0o600});
console.log(JSON.stringify({destination,selections:prepared.length,retained:parent.selections.length,application:false,provider_calls:0}));
