'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const packet=require('../../lib/server/combined-event-grouping-packet');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
function record({directory,expected_changes,rationales,edge_rationales,qualifications=[],conversion_kind='STANDARD'}){
 const read=name=>JSON.parse(fs.readFileSync(path.join(directory,name))),sha=name=>crypto.createHash('sha256').update(fs.readFileSync(path.join(directory,name))).digest('hex');
 const inputNames=['request.json','response.json','decoded-output.json','model-request.json','reference-binding.json',
  ...(fs.existsSync(path.join(directory,'failure.json'))?['failure.json']:['result.json'])];
 const hashes=Object.fromEntries(inputNames.map(name=>[name,sha(name)]));
 const verify=()=>{for(const [name,hash]of Object.entries(hashes))assert.equal(sha(name),hash);};
 assert(['STANDARD','HELD_UNRESOLVED_COMPARATOR_V1','SIBLING_EVIDENCE_V1'].includes(conversion_kind));
 const convert=conversion_kind==='STANDARD'?packet.convertRecordedGroupingPacket:
  conversion_kind==='SIBLING_EVIDENCE_V1'?require('../../lib/server/combined-grouping-sibling-evidence-conversion').convertSiblingEvidence:
  require('../../lib/server/combined-grouping-held-comparator-conversion').convertHeldComparatorOutput;
 const request=read('request.json'),converted=convert(read('response.json').output,
  {request,model_request:read('model-request.json'),reference_binding:read('reference-binding.json')});
 assert.equal(converted.receipt.changes.length,expected_changes);assert.equal(edge_rationales.length,converted.output.context_edges.length);
 const used=new Set(),decisions=converted.output.decisions.map(row=>{
  const original=request.records.find(item=>item.record_ref.record_id===row.record_id),held=original.required_unresolved;
  if(held)assert.equal(row.disposition,'UNRESOLVED');
  const matches=Object.keys(rationales).filter(prefix=>row.record_id.split(':')[1].startsWith(prefix));
  assert(held||matches.length===1);if(matches.length){assert.equal(matches.length,1);assert(!used.has(matches[0]));used.add(matches[0]);}
  return {decision_id:converted.validation.decision_bindings.find(item=>item.record_id===row.record_id).decision_id,
   record_id:row.record_id,state:held||row.disposition==='UNRESOLVED'?'UNRESOLVED':'SUPPORTED',rationale:held?'Existing source or typed-reference hold remains unresolved. This grouping review does not clear it.':rationales[matches[0]]};
 });assert.equal(used.size,Object.keys(rationales).length);
 const conversion=expected_changes>0;
 if(conversion){assert(fs.existsSync(path.join(directory,'failure.json')));verify();
  for(const [name,value]of Object.entries({'converted-output.json':converted.output,'converted-validation.json':converted.validation,'format-conversion.json':converted.receipt,
   'converted-result.json':{state:'REQUIRES_SEPARATE_SOURCE_REVIEW',request_id:request.request_id,validation_id:converted.validation.validation_id,
    conversion_id:converted.receipt.conversion_id,calls:1,additional_calls:0,original_failure_retained:true,fact_acceptance:false,publication:false}}))saveExclusive(path.join(directory,name),value);
 }else{assert.deepEqual(converted.output,read('decoded-output.json'));assert.equal(read('result.json').validation_id,converted.validation.validation_id);}
 const result_file=conversion?'converted-result.json':'result.json';
 const body={schema:'draft-grouping-source-review/1',state:'SOURCE_REVIEWED_NOT_ACCEPTED',request_id:request.request_id,
  validation_id:converted.validation.validation_id,selection:conversion?'FORMAT_CONVERSION':'NATIVE_VALIDATED',result_file,
  result_sha256:sha(result_file),decoded_output_sha256:sha('decoded-output.json'),selected_output_sha256:sha(conversion?'converted-output.json':'decoded-output.json'),
  ...(conversion?{conversion_sha256:sha('format-conversion.json'),original_failure_sha256:sha('failure.json')}:{}),
  reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',decisions,
  context_edges:converted.validation.context_edge_bindings.map((row,index)=>({edge_id:row.edge_id,state:'SUPPORTED',rationale:edge_rationales[index]})),
  qualifications,human_acceptance:false,fact_acceptance:false,publication:false};
 verify();saveExclusive(path.join(directory,'source-review.json'),{...body,review_id:contentId('draft-grouping-source-review',body)});verify();
 return {reviewed:decisions.length,held:decisions.filter(row=>row.state==='UNRESOLVED').length,format_changes:expected_changes,calls:0};
}
module.exports={record};
if(require.main===module)console.log(JSON.stringify(record(JSON.parse(fs.readFileSync(process.argv[2])))));
