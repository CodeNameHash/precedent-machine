'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {prepareSemanticInputs,buildSemanticPackage,rankSemanticMatches}=require('../lib/server/combined-semantic-retrieval');
const {createSemanticEncoderIdentity,encodeSemanticVector,createSemanticQueryVector}=require('../lib/storylines/ordinary-analysis-semantic-search');
const index=require('../.extract-runs/combined-product-metsera-20260913/combined-search-versions/ad83d5678e45b3e4ad693ef863695bdfa9b46db8c9470b71754d94918fdbf396/search-index.json');
const cases=require('./fixtures/combined-meaning-retrieval-cases.json');
const hash=text=>crypto.createHash('sha256').update(text).digest('hex');
const encoder=createSemanticEncoderIdentity({model:'test-only-not-quality-evidence',dimensions:2});
const provider={encoder,async encode(texts){return texts.map((text,i)=>({text,text_sha256:hash(text),encoder_identity_digest:encoder.encoder_identity_digest,vector:encodeSemanticVector([1,i%2],encoder)}));}};
test('real selected input retains all raw passages, excludes held records and binds frozen cases',()=>{
  const input=prepareSemanticInputs(index);
  assert.deepEqual(input.coverage,{saved_records:346,excluded_records:2,background_passages:95});
  assert.equal(input.entries.filter(e=>e.kind==='BACKGROUND_PASSAGE').length,95);
  assert(input.entries.filter(e=>e.kind==='BACKGROUND_PASSAGE').every(e=>e.owner_event_id===null));
  assert.equal(cases.index_id,index.index_id);
  assert.equal(cases.source_units_sha256,hash(JSON.stringify(index.background_passages.map(({source_index,source_unit_id,text_sha256})=>({source_index,source_unit_id,text_sha256})))));
  assert.equal(cases.cases.length,10);
});
test('synthetic vectors test ranking mechanics only: separate source/fact pages and bound cursors',async()=>{
  const semanticPackage=await buildSemanticPackage({index,provider});
  const queryVector=createSemanticQueryVector({text:'Board reasons',encoder,vector:[1,0]});
  const args={index,semanticPackage,queryVector,kind:'BACKGROUND_PASSAGE',limit:2};
  const first=rankSemanticMatches(args),second=rankSemanticMatches({...args,cursor:first.next_cursor});
  assert.equal(first.results.length,2);assert.equal(first.coverage.ranked_entries,95);
  assert.equal(first.coverage.complete_source_examination,false);assert.equal(first.fact_acceptance,false);
  assert(!second.results.some(e=>first.results.some(f=>f.id===e.id)));
  assert.throws(()=>rankSemanticMatches({...args,kind:'SAVED_FACT',cursor:first.next_cursor}),/CURSOR/);
  assert.throws(()=>rankSemanticMatches({...args,queryVector:createSemanticQueryVector({text:'Different question',encoder,vector:[1,0]}),cursor:first.next_cursor}),/CURSOR/);
  const changed=structuredClone(index);changed.records[0].literal_text+=' changed';
  const {index_id,...body}=changed;changed.index_id=contentId('combined-search-index',body);
  assert.throws(()=>rankSemanticMatches({...args,index:changed}),/RECORD_INVALID/);
  const bad=structuredClone(semanticPackage);bad.vectors[0].bytes_base64='bad';
  assert.throws(()=>rankSemanticMatches({...args,semanticPackage:bad}),/PACKAGE_MISMATCH/);
  for(const cursor of ['',0,false])assert.throws(()=>rankSemanticMatches({...args,cursor}),/CURSOR_INVALID/);
  for(const change of [p=>{p.encoder.model='changed-model';},p=>{p.schema='unknown';}]){
    const altered=structuredClone(semanticPackage);change(altered);
    const {package_id,...body}=altered;altered.package_id=contentId('combined-semantic-package',body);
    assert.throws(()=>rankSemanticMatches({...args,semanticPackage:altered}),/ENCODER_INVALID|PACKAGE_MISMATCH/);
  }
});
test('provider output cannot be assigned to another input and changed evidence fails',async()=>{
  await assert.rejects(buildSemanticPackage({index,provider:{encoder,async encode(texts){const values=await provider.encode(texts);values.reverse();return values;}}}),/VECTOR_INPUT/);
  const changed=structuredClone(index);changed.records[0].source[0].start_byte++;
  const {index_id,...body}=changed;changed.index_id=contentId('combined-search-index',body);
  assert.throws(()=>prepareSemanticInputs(changed),/EVIDENCE_INVALID/);
  const fractional=structuredClone(index);fractional.records[0].source[0].start_byte+=0.1;fractional.records[0].source[0].end_byte+=0.1;
  const {index_id:ignored,...fractionalBody}=fractional;fractional.index_id=contentId('combined-search-index',fractionalBody);
  assert.throws(()=>prepareSemanticInputs(fractional),/EVIDENCE_INVALID/);
  const ownerChanged=structuredClone(index);ownerChanged.events[0].members[0].value.agreement_name='Different agreement';
  const {index_id:unused,...ownerBody}=ownerChanged;ownerChanged.index_id=contentId('combined-search-index',ownerBody);
  assert.throws(()=>prepareSemanticInputs(ownerChanged),/OWNER_INVALID/);
});

test('index encoding uses bounded ordered batches and stops at the first failed batch',async()=>{
  const calls=[];
  const semanticPackage=await buildSemanticPackage({index,provider:{encoder,async encode(texts,options){
    assert.equal(options.purpose,'INDEX_BUILD');calls.push(texts);
    return provider.encode(texts);
  }}});
  assert.equal(calls.length,14);assert(calls.every(batch=>batch.length<=32));
  assert.deepEqual(calls.flat(),prepareSemanticInputs(index).entries.map(e=>e.text));
  assert.equal(semanticPackage.vectors.length,441);
  let failedCalls=0;
  await assert.rejects(buildSemanticPackage({index,provider:{encoder,async encode(texts){
    if(++failedCalls===2)throw Error('provider unavailable');return provider.encode(texts);
  }}}),/provider unavailable/);
  assert.equal(failedCalls,2);
  await assert.rejects(buildSemanticPackage({index,provider,batchSize:33}),/BATCH_INVALID/);
});
