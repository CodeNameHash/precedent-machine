'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {encodeCombinedModelReferences,decodeCombinedModelReferences}=require('../lib/server/combined-model-reference-codec');
const id=kind=>contentId(kind,{test:true});
function example() {
  return {request_id:id('request'),events:[{event_id:id('event'),members:[{record_ref:{record_id:id('record'),
    selected_revision_id:id('revision'),concept_id:'governance.decision'},evidence_span_ids:[id('evidence-span')]}]}],
    source_units:[{source_unit_id:id('source-unit'),text:`Literal ref0001 and ${id('record')} must remain unchanged.`}],
    evidence_bank:[{evidence_span_id:id('evidence-span'),quotation:id('record')}],instructions:'Copy exact IDs.'};
}
test('short handles replace identifier fields only and decode to exact original references',()=>{
  const request=example(),before=structuredClone(request),encoded=encodeCombinedModelReferences(request);
  assert.deepEqual(request,before);
  assert.equal(encoded.model_request.request_id,'ref0001');
  assert.equal(encoded.model_request.source_units[0].text,request.source_units[0].text);
  assert.equal(encoded.model_request.evidence_bank[0].quotation,request.evidence_bank[0].quotation);
  assert.equal(encoded.model_request.events[0].members[0].record_ref.concept_id,'governance.decision');
  assert.equal(encoded.model_request.events[0].members[0].evidence_span_ids[0],encoded.model_request.evidence_bank[0].evidence_span_id);
  assert.deepEqual(decodeCombinedModelReferences(encoded.model_request,{request,...encoded}),request);
  const output={request_id:encoded.model_request.request_id,proposed_claims:[{event_id:encoded.model_request.events[0].event_id,
    title:{text:'Literal ref0001 remains prose.',references:encoded.model_request.events[0].members}}]};
  const decoded=decodeCombinedModelReferences(output,{request,...encoded});
  assert.equal(decoded.request_id,request.request_id);
  assert.equal(decoded.proposed_claims[0].title.text,'Literal ref0001 remains prose.');
  assert.deepEqual(decoded.proposed_claims[0].title.references,request.events[0].members);
});
test('wrong request, changed dictionary, unknown handles and collisions fail explicitly',()=>{
  const request=example(),encoded=encodeCombinedModelReferences(request);
  assert.throws(()=>decodeCombinedModelReferences({}, {request:{...request,instructions:'Changed'},...encoded}),/BINDING_INVALID/);
  const changed=structuredClone(encoded);changed.reference_binding.dictionary[0].id=id('other');
  assert.throws(()=>decodeCombinedModelReferences({}, {request,...changed}),/BINDING_INVALID/);
  assert.throws(()=>decodeCombinedModelReferences({event_id:'ref9999'}, {request,...encoded}),/UNKNOWN_HANDLE/);
  assert.throws(()=>encodeCombinedModelReferences({event_id:'ref0001'}),/HANDLE_COLLISION/);
});
test('repeated long references reduce prompt bytes without removing source or records',()=>{
  const request=example();request.events=Array.from({length:30},()=>structuredClone(request.events[0]));
  const encoded=encodeCombinedModelReferences(request);
  assert(Buffer.byteLength(JSON.stringify(encoded.model_request))<Buffer.byteLength(JSON.stringify(request))/2);
  assert.deepEqual(decodeCombinedModelReferences(encoded.model_request,{request,...encoded}),request);
});
