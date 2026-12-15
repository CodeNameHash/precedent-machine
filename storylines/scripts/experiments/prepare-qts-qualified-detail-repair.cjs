'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {prepareDraftMeetingDetailAddition}=require('../../lib/server/draft-meeting-detail-addition');
const {prepareDraftCorrectionSelection}=require('../../lib/server/draft-correction-selection');
const {saveDraftCorrectionSource}=require('./prepare-draft-correction-source.cjs');
async function prepare(){
 const dir=path.resolve(__dirname,'../../.extract-runs'),destination=path.join(dir,'qts-qualified-detail-derivation-20261019');
 assert(!fs.existsSync(destination));const pins={};
 const read=name=>{const file=path.join(dir,name),bytes=fs.readFileSync(file);pins[file]=crypto.createHash('sha256').update(bytes).digest('hex');return JSON.parse(bytes);};
 const original=read('qts-meeting-detail-additions-20261019/addition-2.json');assert.equal(original.state,'HELD_QUALIFICATION');
 const snapshot=read('qts-background-topic-review-20261019/snapshot.json');
 const wording_correction=read('qts-held-detail-wording-repair-20261019/correction.json');
 const config=read('qts-selected-draft-corrections-20261019-v6/config.json');
 const correction=prepareDraftMeetingDetailAddition({snapshot,model_snapshot:original.model_snapshot,request:original.request,response:original.response,
  candidate_id:original.candidate_id,reference_rebindings:original.reference_rebindings,qualification:original.qualification,wording_correction});
 const source_review={version:'ordered-source-repair-review/1',state:'SOURCE_REVIEWED_NOT_ACCEPTED',correction_id:correction.correction_id,
  request_digest:correction.request_digest,response_digest:correction.response_digest,reviewed_operations:[{candidate_id:correction.candidate_id,
   field:'meeting_detail_addition',status:'SOURCE_SUPPORTED',evidence_span_ids:correction.evidence.map(e=>e.evidence_span_id),
   explanation:'Independent root agent review of the complete May 13 passage and correction 1d7e00fe224a10e7a2a4fc605cd1a8fc09281c9c753cd24c4334c5960736fb31 passed. Two sentences retain the business prospects discussion and the urgent disruption discussion. The prior-meeting qualification stays with rumours or leaks, not all topics. No legal conclusion, realised leak or completed communication is added. Original held wording and qualification remain in the derivation; all other fields and the existing meeting owner are unchanged.'}],
  reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false,publication:false};
 const selection=prepareDraftCorrectionSelection({snapshot,correction,source_review,expected_review_id:contentId('draft-correction-source-review',source_review)});
 const verify=()=>{for(const [file,hash]of Object.entries(pins))assert.equal(crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),hash);};verify();
 fs.mkdirSync(destination,{mode:0o700});const save=(name,value)=>{const file=path.join(destination,name+'.json');fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});return file;};
 save('correction',correction);save('source-review',source_review);const file=save('selection',selection);save('input-hashes',pins);
 const next={...config,selections:[...config.selections,{file,source_review_id:selection.source_review_id}],output_directory:path.join(dir,'qts-selected-draft-corrections-20261019-v7')};save('config',next);
 const result=await saveDraftCorrectionSource(next);verify();assert.equal(result.application.fact_account.records.length,269);assert.equal(result.receipt.retained_negative_hold_count,25);
 save('receipt',{schema:'qts-qualified-detail-derivation/1',original_held_correction_id:original.correction_id,
  correction_id:correction.correction_id,wording_correction_id:wording_correction.correction_id,source_review_id:selection.source_review_id,
  independent_reviewer:'root agent',source_receipt_id:result.receipt.receipt_id,records:269,retained_negative_holds:25,provider_calls:0,human_acceptance:false,publication:false});
 return {destination,records:269,retained_negative_holds:25,correction_id:correction.correction_id};
}
module.exports={prepare};
if(require.main===module)prepare().then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.stack);process.exitCode=1;});
