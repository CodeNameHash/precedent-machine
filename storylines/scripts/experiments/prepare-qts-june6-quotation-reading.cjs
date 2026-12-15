'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
async function prepare(){
 const root=path.resolve(__dirname,'../..'),pins={},read=p=>{const f=path.join(root,p),bytes=fs.readFileSync(f);pins[f]=crypto.createHash('sha256').update(bytes).digest('hex');return JSON.parse(bytes);};
 const original=read('.extract-runs/qts-may14-restored-preview-20261019/basis.json'),oldReading=read('.extract-runs/qts-may14-restored-preview-20261019/reading.json'),application=read('.extract-runs/qts-june6-detail-selected-20261019-v2/source/application.json');
 const load=require('./load-reviewed-correction-context.cjs').loadReviewedCorrectionContext,old=await load(original),current=await load({source_account:application.source_account,fact_account:application.fact_account,correction_selection_directory:path.join(root,'.extract-runs/qts-june6-detail-selected-20261019-v2/source')});
 const record_id='draft-correction-record:67d4f97cbde997519790eaaf60f9c6ae5b244feae97b496af5c017bcf2e9f089',row=application.fact_account.records.find(r=>r.record_ref.record_id===record_id);assert(row);
 const body={schema:'reviewed-source-quotation-detail/1',parent_revision:oldReading.revision,fact_account_id:application.fact_account.account_id,event_id:'occurrence:4071eb867caf43a628d54e06d06081030a91ad65e190b7f5fe229e04297e6ac6',record_id,evidence_span_id:'evidence-span:562e5eb0cba2329dcc9ff184c141d6d4c56164fbc787e008226345f3bf2ebde8',quotation:row.record.value.description,reviewer_kind:'AGENT_SOURCE_REVIEW',human_acceptance:false};
 const review={review_id:contentId('reviewed-source-quotation-detail',body),...body};
 const result=require('../../lib/server/reviewed-source-quotation-detail').applyReviewedSourceQuotationDetail({original_basis:old.basis,current_basis:current.basis,review,expected_review_id:review.review_id});
 const claim=result.basis.event_account.events.find(e=>e.event_id===body.event_id).claims.at(-1);assert.equal(claim.checks.model.state,'NOT_CHECKED');assert.equal(claim.checks.human,'NOT_REVIEWED');
 const verify=()=>{old.verify();current.verify();for(const[f,h]of Object.entries(pins))assert.equal(crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'),h);};verify();
 const destination=path.join(root,'.extract-runs/qts-june6-quotation-reading-20261019');assert(!fs.existsSync(destination));fs.mkdirSync(destination,{mode:0o700});
 const basis={...result.basis,source_quotation_detail:{review,receipt:result.receipt}};delete basis.draft_correction_input;
 for(const [name,value]of Object.entries({basis,reading:result.reading,review,receipt:{...result.receipt,input_hashes:{...pins,...old.input_hashes,...current.input_hashes},claim_checks:claim.checks}}))fs.writeFileSync(path.join(destination,name+'.json'),JSON.stringify(value)+'\n',{flag:'wx',mode:0o600});verify();return result.receipt;
}
module.exports={prepare};if(require.main===module)prepare().then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.stack);process.exitCode=1;});
