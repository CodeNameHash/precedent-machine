'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {signingReference,convertSigningReferences}=require('../lib/server/combined-reading-signing-reference-conversion');
function fixture(){
 const parent={record_id:'parent',concept_id:'process.signing'},child={record_id:'child',concept_id:'process.material_event'};
 const quote='The parties signed the amendment.';
 return {event:{anchor:{record_ref:parent,evidence_span_ids:['proof']},members:[{record_ref:parent},{record_ref:child}]},
 record:{record_ref:child,value:{related_event_references:[{kind:'SOURCE_ANCHOR',concept_id:'process.signing',document_id:'doc',source_unit_id:'source',evidence_span_id:'proof'}]}},
 evidence_bank:[{evidence_span_id:'proof',document_id:'doc',source_unit_id:'source',quotation:quote,start_byte:0,end_byte:Buffer.byteLength(quote)}],
 source_units:[{document_id:'doc',source_unit_id:'source',text:quote,start_byte:0}]};
}
test('signing reference derives only the exact owned typed parent and leaves input unchanged',()=>{
 const a=fixture(),before=structuredClone(a),ref=signingReference(a);assert.deepEqual(a,before);
 assert.deepEqual(ref,{record_ref:a.event.anchor.record_ref,evidence_span_ids:['proof']});
});
test('signing reference rejects context-only, ambiguous, foreign owner and altered source',()=>{
 for(const mutate of [a=>a.event.members=[],a=>a.record.value.related_event_references.push(a.record.value.related_event_references[0]),
 a=>a.event.anchor.evidence_span_ids=['foreign'],a=>a.evidence_bank[0].document_id='foreign',a=>a.source_units[0].text='Different source',
 a=>a.record.record_ref.concept_id='adviser.advice',a=>a.event.anchor.record_ref.concept_id='meeting.occurrence']){
  const a=fixture();mutate(a);assert.throws(()=>signingReference(a));
 }
});
test('actual QTS conversion adds only the exact signing anchor and preserves every generated word',t=>{
 const dir=path.resolve(__dirname,'../.extract-runs/qts-corrected-reading-execution-20261019/batch-06');
 if(!fs.existsSync(path.join(dir,'generation.result.json')))return t.skip('Private source fixture unavailable');
 const request=JSON.parse(fs.readFileSync(path.join(dir,'request.json'))),output=JSON.parse(fs.readFileSync(path.join(dir,'generation.result.json'))).output;
 const before=structuredClone(output),result=convertSigningReferences({request,output});assert.deepEqual(output,before);assert.equal(result.changes.length,1);
 assert.equal(result.changes[0].added_reference.record_ref.record_id,'candidate:d1765785ab2dcd359efd1159c02509405b5bb48c724e01b61bc3c27044f6d831');
 const restored=structuredClone(result.output),change=result.changes[0];restored.proposed_claims.find(e=>e.event_id===change.event_id).summary[change.summary_index].references.pop();
 assert.deepEqual(restored,output);assert.equal(result.provider_calls,0);assert.equal(result.fact_acceptance,false);
 const stale=structuredClone(request);stale.records.find(r=>r.record_ref.record_id===change.original_reference.record_ref.record_id).value.related_event_references=[];
 assert.throws(()=>convertSigningReferences({request:stale,output}));
});
