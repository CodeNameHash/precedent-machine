'use strict';
const assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {contentId}=require('../storylines/phase0-analysis');
const {assertRepairPlainData:plain,assertRepairExactKeys:keys}=require('../storylines/extraction-response-repair');
const sha=value=>createHash('sha256').update(value).digest('hex');
function validateProposal({basis,proposal,expected_proposal_id,canonical_bytes=null}){
 plain(proposal);const {proposal_id,...body}=proposal;assert.equal(proposal_id,expected_proposal_id,'DOCUMENT_ACTIVITY_PROPOSAL_CHANGED');assert.equal(proposal_id,contentId('source-backed-document-activity-link-proposal',body));
 assert.equal(body.schema,'source-backed-document-activity-link-proposal/1');assert.equal(body.application,false);assert.equal(body.human_acceptance,false);assert.equal(body.publication,false);assert.equal(body.provider_calls,0);
 const facts=basis.fact_account,events=basis.event_account,snapshot=basis.source_origin_snapshot;assert(snapshot);assert.equal(body.fact_account_id,facts.account_id);assert.equal(body.event_account_id,events.event_account_id);assert.deepEqual(body.source_binding,facts.source_binding);
 if(canonical_bytes!==null){assert(Buffer.isBuffer(canonical_bytes));assert.equal(sha(canonical_bytes),facts.source_binding.canonical_sha256);const range=facts.source_binding.background_range;assert.equal(sha(canonical_bytes.subarray(range.start_byte,range.end_byte)),range.text_sha256);}
 assert(Array.isArray(body.rows)&&body.rows.length);const used=new Set(),documents=new Set();
 return body.rows.map(row=>{
  keys(row,['activity_record_ref','activity_value','document_record_ref','document_value','existing_document_event_id','document_label','context_role','display_heading','display_text','period','rationale','original_relationships_retained_in_lineage','existing_same_instrument_record','evidence','source_units']);
  assert(!used.has(row.activity_record_ref.record_id),'DOCUMENT_ACTIVITY_DUPLICATE');used.add(row.activity_record_ref.record_id);
  assert(!documents.has(row.document_record_ref.record_id),'DOCUMENT_ACTIVITY_DUPLICATE_DOCUMENT');documents.add(row.document_record_ref.record_id);
  const activity=facts.records.find(r=>r.record_ref.record_id===row.activity_record_ref.record_id),document=facts.records.find(r=>r.record_ref.record_id===row.document_record_ref.record_id);assert(activity&&document);
  for(const [record,ref,value]of [[activity,row.activity_record_ref,row.activity_value],[document,row.document_record_ref,row.document_value]]){assert.deepEqual(record.record_ref,ref);assert.deepEqual(record.record.value,value);assert.equal(record.checks.structural.state,'PASS');assert(!['UNRESOLVED','CONFLICTING'].includes(record.checks.model.state));assert.equal(record.checks.human.state,'NOT_REVIEWED');}
  assert.equal(activity.record_ref.concept_id,'process.aggregate_activity');assert.equal(document.record_ref.concept_id,'process.signing');assert.equal(row.context_role,'TOPICS_DISCLOSED_AS_DISCUSSION_NOT_AGREED_TERMS');assert.equal(row.display_heading,'Topics discussed during drafting');assert.equal(row.display_text,activity.record.value.activity_description);assert.equal(row.period,activity.record.value.period);assert(typeof row.rationale==='string'&&row.rationale.trim());
  assert.equal(events.events.filter(e=>e.anchor.record_ref.record_id===document.record_ref.record_id&&e.event_id===row.existing_document_event_id&&e.presentation.membership.state!=='HELD').length,1);
  assert.equal(basis.layout.views.documents.filter(d=>d.title_record_id===document.record_ref.record_id).length,1,'DOCUMENT_ACTIVITY_DOCUMENT_NOT_SELECTED');
  assert(!events.events.some(e=>[...e.members,...e.context].some(r=>r.record_ref.record_id===activity.record_ref.record_id)),'DOCUMENT_ACTIVITY_EVENT_SCOPE');
  const required=[...new Set([...activity.selected_evidence_span_ids,...document.selected_evidence_span_ids])];assert(required.every(id=>row.evidence.some(e=>e.evidence_span_id===id)));
  for(const e of row.evidence){assert.deepEqual(e,facts.evidence_catalog.find(x=>x.evidence_span_id===e.evidence_span_id));const supplied=row.source_units.filter(u=>u.source_unit_id===e.source_unit_id);assert.equal(supplied.length,1);const {index,...unit}=supplied[0];assert.deepEqual(snapshot.source_units[index],unit);assert(facts.source_binding.background_range.source_unit_ids.includes(unit.source_unit_id));assert.equal(sha(unit.text),unit.text_sha256);assert.equal(Buffer.byteLength(unit.text),unit.end_byte-unit.start_byte);assert.equal(Buffer.from(unit.text).subarray(e.start_byte-unit.start_byte,e.end_byte-unit.start_byte).toString(),e.quotation);if(canonical_bytes!==null)assert.equal(canonical_bytes.subarray(unit.start_byte,unit.end_byte).toString(),unit.text,'DOCUMENT_ACTIVITY_SOURCE_CHANGED');}
  const source_units=[...new Set(activity.selected_evidence_span_ids.map(id=>{const e=row.evidence.find(e=>e.evidence_span_id===id);return row.source_units.find(u=>u.source_unit_id===e.source_unit_id).index;}))].sort((a,b)=>a-b);
  return {record_id:activity.record_ref.record_id,document_record_id:document.record_ref.record_id,event_id:row.existing_document_event_id,heading:row.display_heading,text:row.display_text,period:row.period,source_units};
 });
}
function createReviewedDocumentActivity({basis,proposal,expected_proposal_id,canonical_bytes}){
 // The caller pins an independently reviewed instrument link, not an inferred name/date match.
 assert(Buffer.isBuffer(canonical_bytes),'DOCUMENT_ACTIVITY_CANONICAL_BYTES_REQUIRED');
 validateProposal({basis,proposal,expected_proposal_id,canonical_bytes});
 const body={schema:'combined-document-activity-review/1',fact_account_id:basis.fact_account.account_id,event_account_id:basis.event_account.event_account_id,proposal,expected_proposal_id,reviewer_kind:'AGENT_SOURCE_REVIEW',human_review:'NOT_REVIEWED',fact_acceptance:false};
 return {...body,review_id:contentId('combined-document-activity-review',body)};
}
function validateReviewedDocumentActivity({basis,review}){
 plain(review);const {review_id,...body}=review;keys(body,['schema','fact_account_id','event_account_id','proposal','expected_proposal_id','reviewer_kind','human_review','fact_acceptance']);assert.equal(review_id,contentId('combined-document-activity-review',body));assert.equal(body.schema,'combined-document-activity-review/1');assert.equal(body.fact_account_id,basis.fact_account.account_id);assert.equal(body.event_account_id,basis.event_account.event_account_id);assert.equal(body.reviewer_kind,'AGENT_SOURCE_REVIEW');assert.equal(body.human_review,'NOT_REVIEWED');assert.equal(body.fact_acceptance,false);
 return validateProposal({basis,proposal:body.proposal,expected_proposal_id:body.expected_proposal_id}).map(row=>({...row,review_id}));
}
function applyReviewedDocumentActivity({basis,reading,review}){
 const {createCombinedLawyerReadingDraft}=require('./combined-lawyer-reading-draft'),original=createCombinedLawyerReadingDraft(basis);assert.equal(original.revision,reading.revision);assert.deepEqual(original.draft,reading.draft);assert(!basis.document_activity_reviews?.length);validateReviewedDocumentActivity({basis,review});
 const layout=structuredClone(basis.layout);layout.document_activity_review_ids=[review.review_id];delete layout.layout_id;layout.layout_id=contentId('combined-lawyer-reading-layout',layout);
 const next={...basis,layout,document_activity_reviews:[review]},derived=createCombinedLawyerReadingDraft(next);assert.deepEqual(derived.draft,reading.draft);return {basis:next,reading:{...reading,...derived,layout},review};
}
function applyReviewedActivityPeriods({basis,reading,expected_review_ids}){
 const {createCombinedLawyerReadingDraft}=require('./combined-lawyer-reading-draft'),original=createCombinedLawyerReadingDraft(basis);assert.equal(original.revision,reading.revision);assert.deepEqual(original.draft,reading.draft);
 assert(Array.isArray(expected_review_ids)&&expected_review_ids.length);assert.deepEqual((basis.document_activity_reviews||[]).map(r=>r.review_id),expected_review_ids);assert(!Object.hasOwn(basis.layout,'process_activity_review_ids'));
 for(const review of basis.document_activity_reviews)validateReviewedDocumentActivity({basis,review});
 const layout=structuredClone(basis.layout);layout.process_activity_review_ids=structuredClone(expected_review_ids);delete layout.layout_id;layout.layout_id=contentId('combined-lawyer-reading-layout',layout);
 const next={...basis,layout},derived=createCombinedLawyerReadingDraft(next);assert.deepEqual(derived.draft,reading.draft);assert.deepEqual(derived.viewSelections.process,reading.viewSelections.process);assert.deepEqual(derived.viewSelections.documents,reading.viewSelections.documents);
 return {basis:next,reading:{...reading,...derived,layout}};
}
module.exports={createReviewedDocumentActivity,validateReviewedDocumentActivity,applyReviewedDocumentActivity,applyReviewedActivityPeriods};
