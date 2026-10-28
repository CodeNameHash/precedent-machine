'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {contentId}=require('../../lib/storylines/phase0-analysis');
async function prepare(){
 const root=path.resolve(__dirname,'../..'),at=n=>path.join(root,'.extract-runs',n),read=f=>JSON.parse(fs.readFileSync(f)),dir=at('tiffany-centerview-correction-20261019');
 const correction=read(path.join(dir,'correction.json')),snapshot=read(at('tiffany-centerview-bounded-review-20261019/input.json')).snapshot;
 const source_review={version:'ordered-source-repair-review/1',state:'SOURCE_REVIEWED_NOT_ACCEPTED',correction_id:correction.correction_id,request_digest:correction.request_digest,response_digest:correction.response_digest,reviewed_operations:[{candidate_id:correction.candidate_id,field:'bounded_source_review',status:'SOURCE_SUPPORTED',evidence_span_ids:correction.evidence.map(e=>e.evidence_span_id),explanation:'Independent agent and root source review checked the full October28 passage and original whole Centerview value. All eleven populated fields are supported. The oral opinion was subsequently confirmed by delivery of a written opinion dated October28. The excluded-shares limitation and all scope qualifications remain. A unique Centerview-prefixed qualification quote replaces the failed audit citation, not the original factual value or primary evidence. No written delivery during the meeting is asserted.'}],reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false,publication:false};
 const source_review_id=contentId('draft-correction-source-review',source_review),selection=require('../../lib/server/draft-correction-selection').prepareDraftCorrectionSelection({snapshot,correction,source_review,expected_review_id:source_review_id});
 const prior=read(at('tiffany-negotiation-reference-selected-20261019-v2/source/config.json')),config={...prior,selections:[...prior.selections,{file:path.join(dir,'selection.json'),source_review_id}],output_directory:at('tiffany-centerview-selected-20261019')};
 assert.equal(prior.selections.length,15);
 for(const [name,value]of Object.entries({'source-review':source_review,selection,config}))fs.writeFileSync(path.join(dir,name+'.json'),JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});
 const result=await require('./prepare-draft-correction-source.cjs').saveDraftCorrectionSource(config);
 assert.equal(result.application.fact_account.records.length,409);assert.equal(result.receipt.retained_negative_hold_count,56);
 return {source_review_id,selection_id:selection.selection_id,records:409,holds:56,provider_calls:0};
}
module.exports={prepare};if(require.main===module)prepare().then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.stack);process.exitCode=1;});
