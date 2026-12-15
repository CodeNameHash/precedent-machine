'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {validateCombinedReadingGeneration}=require('./combined-reading-generation');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function signingReference({event,record,evidence_bank,source_units}){
  assert.equal(event.anchor.record_ref.concept_id,'process.signing','SIGNING_REFERENCE_OWNER');
  assert.equal(record.record_ref.concept_id,'process.material_event','SIGNING_REFERENCE_CHILD');
  assert(event.members.some(member=>same(member.record_ref,record.record_ref)),'SIGNING_REFERENCE_NOT_OWNED');
  const refs=(record.value.related_event_references||[]).filter(ref=>ref.kind==='SOURCE_ANCHOR'&&ref.concept_id==='process.signing');
  assert.equal(refs.length,1,'SIGNING_REFERENCE_AMBIGUOUS');const ref=refs[0];
  assert(event.anchor.evidence_span_ids.includes(ref.evidence_span_id),'SIGNING_REFERENCE_FOREIGN_OWNER');
  const evidence=evidence_bank.filter(e=>e.evidence_span_id===ref.evidence_span_id);assert.equal(evidence.length,1);
  const e=evidence[0];assert.equal(e.document_id,ref.document_id);assert.equal(e.source_unit_id,ref.source_unit_id);
  const units=source_units.filter(s=>s.source_unit_id===e.source_unit_id&&s.document_id===e.document_id);assert.equal(units.length,1);
  const bytes=Buffer.from(units[0].text),quote=Buffer.from(e.quotation),offset=e.start_byte-units[0].start_byte;
  assert(offset>=0&&e.end_byte-e.start_byte===quote.length&&bytes.subarray(offset,offset+quote.length).equals(quote),'SIGNING_REFERENCE_QUOTE');
  return {record_ref:structuredClone(event.anchor.record_ref),evidence_span_ids:[e.evidence_span_id]};
}
function convertSigningReferences({request,output}){
  validateCombinedReadingGeneration(output,request);
  const converted=structuredClone(output),changes=[];
  for(const row of converted.proposed_claims){
    const event=request.events.find(e=>e.event_id===row.event_id);
    for(let index=0;index<row.summary.length;index++){
      const claim=row.summary[index];if(claim.card_role!=='NDA_STANDSTILL')continue;
      if(claim.references.some(r=>r.record_ref.record_id===event.anchor.record_ref.record_id))continue;
      if(claim.references.some(r=>r.record_ref.concept_id==='confidentiality.standstill_terms'))continue;
      assert.equal(claim.references.length,1,'SIGNING_REFERENCE_MULTIPLE_CHILDREN');
      const child=claim.references[0],records=request.records.filter(r=>same(r.record_ref,child.record_ref));assert.equal(records.length,1);
      const added=signingReference({event,record:records[0],evidence_bank:request.evidence_bank,source_units:request.source_units});
      const parentEvidence=request.evidence_bank.find(e=>e.evidence_span_id===added.evidence_span_ids[0]);
      for(const id of child.evidence_span_ids){const evidence=request.evidence_bank.find(e=>e.evidence_span_id===id);
        assert(evidence&&evidence.source_unit_id===parentEvidence.source_unit_id&&evidence.document_id===parentEvidence.document_id,'SIGNING_REFERENCE_FOREIGN_SOURCE');}
      claim.references.push(added);changes.push({event_id:row.event_id,summary_index:index,original_reference:structuredClone(child),added_reference:added});
    }
  }
  assert(changes.length>0,'SIGNING_REFERENCE_NO_CHANGE');validateCombinedReadingGeneration(converted,request);
  const body={schema:'combined-reading-signing-reference-conversion/1',request_id:request.request_id,
    original_output_id:contentId('combined-reading-original-output',output),converted_output_id:contentId('combined-reading-derived-output',converted),
    changes,output:converted,provider_calls:0,fact_acceptance:false,human_review:'NOT_REVIEWED'};
  return {conversion_id:contentId('combined-reading-signing-reference-conversion',body),...body};
}
module.exports={signingReference,convertSigningReferences};
