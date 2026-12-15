'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
async function prepare(){
 const root=path.resolve(__dirname,'../..'),at=n=>path.join(root,'.extract-runs',n),pins={},hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'),read=f=>{pins[f]=hash(f);return JSON.parse(fs.readFileSync(f));};
 const dir=at('tiffany-centerview-deferred-extension-20261019'),basis=read(path.join(dir,'basis.json')),prior=read(path.join(dir,'extension.json'));
 const context=await require('./load-reviewed-correction-context.cjs').loadReviewedCorrectionContext(basis);
 const config=read(path.join(basis.correction_selection_directory,'config.json'));
 const bundle=require('../../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory:config.product_directory}),canonical=bundle.readCanonicalBytes(),unit=bundle.bundle.source_units[138];
 const source_unit={document_id:unit.document_id,source_unit_id:unit.source_unit_id,start_byte:unit.start_byte,end_byte:unit.end_byte,text_sha256:unit.text_sha256,text:canonical.subarray(unit.start_byte,unit.end_byte).toString('utf8')};
 const owner=basis.event_account.events.find(e=>e.event_id==='occurrence:046abc6120073634b4f8350061d170086ff3f58139019c34011a72c071f95333');assert(owner);assert.equal(prior.deferred_record_ids.length,1);
 const opinion=basis.fact_account.records.find(r=>r.record_ref.record_id===prior.deferred_record_ids[0]),meeting=basis.fact_account.records.find(r=>r.record_ref.record_id===owner.anchor.record_ref.record_id);
 const evidence=id=>basis.fact_account.evidence_catalog.find(e=>e.evidence_span_id===id);
 const meeting_evidence_span_id=owner.anchor.evidence_span_ids[0],opinion_evidence_span_id='evidence-span:2beec148bbbbcf69b5c674f32b7c52baf9fc12f2f92368e4278b27ce44ab6221';
 assert.equal(source_unit.source_unit_id,'source-unit:a1095b21cd960b309166e7b959288890d65da4f0af703865d6904349a912a38b');
 source_unit.document_id=evidence(meeting_evidence_span_id).document_id;
 const body={schema:'reviewed-same-passage-opinion/1',fact_account_id:basis.fact_account.account_id,event_account_id:prior.event_account.event_account_id,
  source_unit,reviewer_kind:'AGENT_SOURCE_REVIEW',human_acceptance:false,scope:'ORAL_PRESENTATION_ONLY_WRITTEN_CONFIRMATION_REMAINS_SUBSEQUENT',
  passage_review:'FULL_PASSAGE_CHECKED_NO_INTERVENING_MEETING_OR_DATE_HEADING',event_id:owner.event_id,owner:owner.anchor,
  opinion:{record_ref:opinion.record_ref,evidence_span_ids:opinion.selected_evidence_span_ids},owner_value:meeting.record.value,opinion_value:opinion.record.value,
  original_record_ref:opinion.draft_correction_lineage.original_record_ref,meeting_evidence_span_id,opinion_evidence_span_id,
  meeting_evidence:evidence(meeting_evidence_span_id),opinion_evidence:evidence(opinion_evidence_span_id)};
 const review={review_id:require('../../lib/storylines/phase0-analysis').contentId('reviewed-same-passage-opinion',body),...body};
 const extension=require('../../lib/server/reviewed-same-passage-opinion').attachReviewedSamePassageOpinion({extension:prior,fact_account:basis.fact_account,
  draft_correction_input:context.basis.draft_correction_input,source_unit,canonical_bytes:canonical,review,expected_review_id:review.review_id});
 const verify=()=>{context.verify();for(const [f,h]of Object.entries(pins))assert.equal(hash(f),h);};verify();
 const destination=at('tiffany-centerview-meeting-extension-20261019-v2');assert(!fs.existsSync(destination));fs.mkdirSync(destination,{mode:0o700});
 const nextBasis={...basis,event_account:extension.event_account,meeting_anchors:extension.meeting_anchors,changed_event_ids:extension.changed_event_ids};
 for(const [name,value]of Object.entries({review,extension,basis:nextBasis,'input-hashes':{...pins,...context.input_hashes}}))fs.writeFileSync(path.join(destination,name+'.json'),JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});verify();
 return {extension_id:extension.extension_id,review_id:review.review_id,events:extension.event_account.events.length,changed:extension.changed_event_ids,deferred:extension.deferred_record_ids};
}
module.exports={prepare};if(require.main===module)prepare().then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.stack);process.exitCode=1;});
