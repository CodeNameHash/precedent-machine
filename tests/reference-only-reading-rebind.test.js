'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {mapReferenceOnlyClaim}=require('../lib/server/reference-only-reading-rebind');
test('claim mapping changes only an exact full record reference and preserves words and source evidence',()=>{
 const old={record_id:'old',selected_revision_id:'revision',concept_id:'negotiation.event'},next={...old,record_id:'new',selected_revision_id:'new-revision'};
 const claim={text:'Would propose $130 if diligence begins, not an issued offer.',references:[{record_ref:old,evidence_span_ids:['exact-quote']}],detail_section:'discussion'};
 const before=structuredClone(claim),result=mapReferenceOnlyClaim(claim,old,next);assert.deepEqual(result,{...claim,references:[{record_ref:next,evidence_span_ids:['exact-quote']}]});assert.deepEqual(claim,before);
 assert.throws(()=>mapReferenceOnlyClaim({...old,selected_revision_id:'stale'},old,next));assert.throws(()=>mapReferenceOnlyClaim({...old,concept_id:'bid.proposal'},old,next));
});
const file=path.resolve(__dirname,'../.extract-runs/tiffany-reference-reading-rebind-20261019/derivation.json');
test('actual Nov11 reading keeps all wording, placements and evidence with only checked member IDs rebound',{skip:!fs.existsSync(file)},()=>{
 const d=JSON.parse(fs.readFileSync(file));const old=d.original_output.proposed_claims.find(c=>c.event_id===d.request.event_ids[0]);
 assert.deepEqual(d.output.proposed_claims,[mapReferenceOnlyClaim(old,d.original_record_ref,d.replacement_record_ref)]);assert.equal(d.provider_calls,0);assert.equal(d.claim_text_changed,false);
 const {validateCombinedReadingGeneration}=require('../lib/server/combined-reading-generation');validateCombinedReadingGeneration(d.original_output,d.original_request);validateCombinedReadingGeneration(d.output,d.request);
});
