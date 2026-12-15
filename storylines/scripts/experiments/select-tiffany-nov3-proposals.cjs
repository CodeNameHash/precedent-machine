'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {contentId}=require('../../lib/storylines/phase0-analysis');
async function prepare(){
 const root=path.resolve(__dirname,'../..'),at=n=>path.join(root,'.extract-runs',n),dir=at('tiffany-nov3-retained-proposals-20261019'),pins={},hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'),read=f=>{pins[f]=hash(f);return JSON.parse(fs.readFileSync(f));};
 const snapshot=read(at('tiffany-centerview-deferred-extension-20261019/basis.json')).source_origin_snapshot,prior=read(at('tiffany-centerview-selected-20261019/config.json')),selections=[];
 for(let i=0;i<3;i++){
  const correction=read(path.join(dir,'correction-'+i+'.json'));
  const explanation=i===0?'Independent source review checked the complete November3 meeting and continuation. The Board rejected the $120 proposal and instructed Farah to convey that, while authorising further discussions to seek an increase. Only the source-supported rejection category changes. No completed communication or reason for rejection is inferred.':
   'Independent source review checked the complete November3 meeting, page-furniture continuity and continuation. The two financial advisers jointly reported no credible inbound interest since publicity and their view that a private-equity buyer likely would not pay more. Only the exact meeting reference changes. Qualified wording, joint attribution and attendance for portions remain. Both records describe one joint report, not two independent opinions.';
  const source_review={version:'ordered-source-repair-review/1',state:'SOURCE_REVIEWED_NOT_ACCEPTED',correction_id:correction.correction_id,request_digest:correction.request_digest,response_digest:correction.response_digest,
   reviewed_operations:[{candidate_id:correction.candidate_id,field:'retained_audit_proposal',status:'SOURCE_SUPPORTED',evidence_span_ids:correction.evidence.map(e=>e.evidence_span_id),explanation}],reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false,publication:false};
  const source_review_id=contentId('draft-correction-source-review',source_review),selection=require('../../lib/server/draft-correction-selection').prepareDraftCorrectionSelection({snapshot,correction,source_review,expected_review_id:source_review_id});
  const file=path.join(dir,'selection-'+i+'.json');for(const[name,value]of [[file,selection],[path.join(dir,'source-review-'+i+'.json'),source_review]])fs.writeFileSync(name,JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});selections.push({file,source_review_id});
 }
 const config={...prior,selections:[...prior.selections,...selections],output_directory:at('tiffany-nov3-selected-20261019')};assert.equal(config.selections.length,19);
 for(const[f,h]of Object.entries(pins))assert.equal(hash(f),h);fs.writeFileSync(path.join(dir,'config.json'),JSON.stringify(config,null,2)+'\n',{flag:'wx',mode:0o600});
 const result=await require('./prepare-draft-correction-source.cjs').saveDraftCorrectionSource(config);for(const[f,h]of Object.entries(pins))assert.equal(hash(f),h);
 assert.equal(result.application.fact_account.records.length,409);assert.equal(result.receipt.retained_negative_hold_count,53);return {records:409,holds:53,selections:19,provider_calls:0};
}
module.exports={prepare};if(require.main===module)prepare().then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.stack);process.exitCode=1;});
