'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {convertDuplicateProof}=require('../lib/server/combined-grouping-duplicate-proof-conversion');
const directory=path.resolve(__dirname,'../.extract-runs/tiffany-grouping-prepared-20261019-v2/packets/combined-event-grouping-request:eb74dd10eb156cd1c0cc8ae6be1e269a032cea7c505bedb0cbb3444b0d8979f9');
test('Tiffany counterpart meeting citations stay retained without merging the two locked anchors',{skip:!fs.existsSync(path.join(directory,'parsed.json'))},()=>{
 const read=name=>JSON.parse(fs.readFileSync(path.join(directory,name+'.json')));
 const raw=read('parsed').output,before=structuredClone(raw),decoded=read('decoded-output');
 const result=convertDuplicateProof(raw,{request:read('request'),reference_binding:read('reference-binding'),model_request:read('model-request')});
 const expected=structuredClone(decoded);
 expected.decisions[1].evidence.splice(1,1);expected.decisions[8].evidence.splice(1,1);
 const request=read('request'),resolution=expected.reference_resolutions[0];
 resolution.owner_record_ref=request.records.find(r=>r.record_ref.record_id===decoded.decisions[12].record_id).record_ref;
 resolution.proposed_target_record_refs=[request.records.find(r=>r.record_ref.concept_id==='process.signing').record_ref];
 assert.deepEqual(result.output,expected);assert.deepEqual(raw,before);
 assert.equal(result.receipt.changes.length,2);assert.equal(result.receipt.selected_fact_mutations,0);
 for(const index of [1,8]){
  assert.equal(result.output.decisions[index].disposition,'SEPARATE');
  assert(result.output.decisions[index].uncertainty.some(text=>text.includes('same actual meeting')));
 }
 assert.equal(result.output.decisions[3].owner_record_id,result.output.decisions[1].record_id);
 assert.equal(result.output.decisions[10].owner_record_id,result.output.decisions[8].record_id);
});
