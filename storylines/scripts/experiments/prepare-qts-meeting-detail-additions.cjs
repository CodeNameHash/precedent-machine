'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {prepareDraftMeetingDetailAddition}=require('../../lib/server/draft-meeting-detail-addition');
const {prepareDraftCorrectionSelection}=require('../../lib/server/draft-correction-selection');
const {saveDraftCorrectionSource}=require('./prepare-draft-correction-source.cjs');
const root=path.resolve(__dirname,'../..'),dir=path.join(root,'.extract-runs');
async function prepare(){
 const destination=path.join(dir,'qts-meeting-detail-additions-20261019');assert(!fs.existsSync(destination));
 const files=['qts-meeting-detail-development-replay-20261019/snapshot.json','qts-background-topic-review-20261019/snapshot.json',
  'qts-meeting-detail-development-20261019/stage-1-request.json','qts-meeting-detail-development-20261019/stage-1-response.json',
  'qts-selected-draft-corrections-20261019-v4/config.json','qts-selected-draft-corrections-20261019-v4/selections.json'].map(f=>path.join(dir,f));
 const sha=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
 const hashes=Object.fromEntries(files.map(f=>[f,sha(f)]));
 const [model_snapshot,snapshot,request,response,priorConfig,priorSelections]=files.map(f=>JSON.parse(fs.readFileSync(f)));
 const proposal=require('./prepare-qts-detail-reference-rebinding.cjs').prepare(model_snapshot,snapshot);
 const rows=proposal.proposed_details.map(detail=>{
  const correction=prepareDraftMeetingDetailAddition({snapshot,model_snapshot,request,response,candidate_id:detail.original_candidate_id,
   reference_rebindings:detail.reference_operations.map((r,index)=>({reference_index:index,original_candidate_id:proposal.old_bid.candidate_id,
    target_candidate_id:proposal.target_bid.candidate_id,original_value:proposal.old_bid.value,target_value:proposal.target_bid.value,
    explanation:proposal.field_comparison.map(row=>row.explanation).join(' ')})),
   qualification:detail.applicability.startsWith('HOLD')?detail.applicability:null});
  if(correction.state==='HELD_QUALIFICATION')return {correction,selection:null,source_review:null};
  const source_review={version:'ordered-source-repair-review/1',state:'SOURCE_REVIEWED_NOT_ACCEPTED',correction_id:correction.correction_id,
   request_digest:correction.request_digest,response_digest:correction.response_digest,reviewed_operations:[{candidate_id:detail.original_candidate_id,
    field:'meeting_detail_addition',status:'SOURCE_SUPPORTED',evidence_span_ids:correction.evidence.map(e=>e.evidence_span_id),
    explanation:'The complete May 13 source supports this existing model-produced discussion within the disclosed Board meeting: '+correction.proposed_value.subject+'. The wording, participants and conditions are unchanged. The May 12 reference was compared field by field: '+proposal.field_comparison.map(row=>row.explanation).join(' ')+' No causal reason for a decision or prior-meeting topic is inferred.'}],
   reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false,publication:false};
  const selection=prepareDraftCorrectionSelection({snapshot,correction,source_review,expected_review_id:contentId('draft-correction-source-review',source_review)});
  return {correction,source_review,selection};
 });
 assert.equal(rows.filter(r=>r.selection).length,3);assert.equal(rows.filter(r=>!r.selection).length,1);
 const verify=()=>{for(const [file,hash]of Object.entries(hashes))assert.equal(sha(file),hash);};verify();
 fs.mkdirSync(destination,{mode:0o700});
 const save=(name,value)=>{const file=path.join(destination,name+'.json');fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});return file;};
 const selections=priorSelections.map((selection,index)=>({file:save('prior-selection-'+index,selection),source_review_id:selection.source_review_id}));
 rows.forEach((row,index)=>{save('addition-'+index,row.correction);if(row.source_review)save('source-review-'+index,row.source_review);
  if(row.selection)selections.push({file:save('selection-'+index,row.selection),source_review_id:row.selection.source_review_id});});
 save('input-hashes',hashes);
 const config={product_directory:priorConfig.product_directory,selected_audit:priorConfig.selected_audit,selections,
  output_directory:path.join(dir,'qts-selected-draft-corrections-20261019-v5')};save('config',config);
 const result=await saveDraftCorrectionSource(config);verify();
 assert.equal(result.application.fact_account.records.length,268);assert.equal(result.receipt.retained_negative_hold_count,25);
 save('receipt',{schema:'qts-existing-model-detail-additions/1',source_receipt_id:result.receipt.receipt_id,
  added_details:3,held_details:1,held_correction_id:rows.find(r=>!r.selection).correction.correction_id,
  provider_calls:0,human_acceptance:false,publication:false});return result.receipt;
}
module.exports={prepare};
if(require.main===module)prepare().then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.stack);process.exitCode=1;});
