'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {contentId}=require('../../lib/storylines/phase0-analysis');
function prepare(){
 const root=path.resolve(__dirname,'../..'),at=n=>path.join(root,'.extract-runs',n),pins={},hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'),read=f=>{const bytes=fs.readFileSync(f);pins[f]=crypto.createHash('sha256').update(bytes).digest('hex');return JSON.parse(bytes);};
 const comparison=read(at('tiffany-negotiation-activity-comparison-20261019.json')),snapshot=read(at('tiffany-nov21-meeting-extension-20261019/basis.json')).source_origin_snapshot,store=read(at('tiffany-candidate-source-review-20261019/analysis/candidate-source-audit.json')),prior=read(at('tiffany-nov21-selected-20261019/config.json'));
 const audits=Object.values(store.audits).filter(a=>a.candidate_source_audit_id===comparison.candidate_source_audit_id);assert.equal(audits.length,1);assert.equal(comparison.analysis_snapshot_id,snapshot.analysis_snapshot_id);assert.equal(comparison.rows.length,2);assert.equal(prior.selections.length,20);
 const destination=at('tiffany-negotiation-activity-corrections-20261019');assert(!fs.existsSync(destination));
 const artifacts={},selections=comparison.rows.map((row,index)=>{
  const body={version:'negotiation-activity-source-review/1',analysis_snapshot_id:snapshot.analysis_snapshot_id,candidate_id:row.candidate_id,revision_id:row.original_revision_id,period:row.proposed_value.period,period_scope:'FULL_DISCLOSED_RECURRING_PERIOD',proposed_value:row.proposed_value,rationale:row.interpretation,reviewer_kind:'AGENT_WHOLE_VALUE_SOURCE_REVIEW',human_acceptance:false};
  const review={...body,review_id:contentId('negotiation-activity-source-review',body)},correction=require('../../lib/server/source-reviewed-negotiation-activity-correction').prepareSourceReviewedNegotiationActivity({snapshot,prior_audit:audits[0],review});
  const source_review={version:'ordered-source-repair-review/1',state:'SOURCE_REVIEWED_NOT_ACCEPTED',correction_id:correction.correction_id,request_digest:null,response_digest:null,reviewed_operations:[{candidate_id:correction.candidate_id,field:'negotiation_activity',status:'SOURCE_SUPPORTED',evidence_span_ids:correction.evidence.map(e=>e.evidence_span_id),explanation:'Independent review checked both full drafting passages and source52 actor support. The whole quotation describes repeated activity during the stated period, not agreement on the listed topics. Count remains unknown. No position or owner is inferred. Original relationships remain lineage only.'}],reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false,publication:false};
  const source_review_id=contentId('draft-correction-source-review',source_review),selection=require('../../lib/server/draft-correction-selection').prepareDraftCorrectionSelection({snapshot,correction,source_review,expected_review_id:source_review_id});
  require('../../lib/server/draft-correction-selection').verifyDraftCorrectionSelection({snapshot,selection,expected_review_id:source_review_id});
  artifacts['correction-'+index]=correction;artifacts['review-'+index]=review;artifacts['source-review-'+index]=source_review;artifacts['selection-'+index]=selection;
  return {file:path.join(destination,'selection-'+index+'.json'),source_review_id};
 });
 artifacts.config={...prior,selections:[...prior.selections,...selections],output_directory:at('tiffany-negotiation-activity-selected-20261019')};
 artifacts.receipt={version:'tiffany-negotiation-activity-preparation/1',input_hashes:pins,analysis_snapshot_id:snapshot.analysis_snapshot_id,candidate_ids:comparison.rows.map(r=>r.candidate_id),selection_count:22,provider_calls:0,application:false,human_acceptance:false,publication:false};
 for(const[f,h]of Object.entries(pins))assert.equal(hash(f),h);fs.mkdirSync(destination,{mode:0o700});
 for(const[name,value]of Object.entries(artifacts)){const file=path.join(destination,name+'.json');fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});assert.deepEqual(JSON.parse(fs.readFileSync(file)),value);}
 for(const[f,h]of Object.entries(pins))assert.equal(hash(f),h);return {destination,selections:22,provider_calls:0,application:false};
}
module.exports={prepare};if(require.main===module)console.log(JSON.stringify(prepare()));
