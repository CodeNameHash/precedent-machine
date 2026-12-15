'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{gunzipSync}=require('node:zlib'),{createHash}=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {applyLegacySearchExclusions,verifyLegacySearchExclusions}=require('../lib/server/legacy-search-exclusions');
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const bytesHash=value=>createHash('sha256').update(value).digest('hex');
const ids=['candidate:b67047f9ecf1749f1e5bcb27c9ac2168fd01ee33788d201d73f8a630aa9d4c43',
  'candidate:d1f5759b7fd92d6d66f28e5836159170fe6343a2cbb781712823280a382d9921',
  'candidate:da61cc798ef55fee86d6e8e0a1f833c208f664df68f67f3624d91bacea42d523'];
const seal=review=>{const {review_id,...body}=review;return {...body,review_id:contentId('legacy-search-exclusion-review',body)};};
function fixture(){
  const refs=ids.map((record_id,i)=>({record_id,selected_revision_id:'r'+i}));
  const source={source_index:0,source_unit_id:'source0',text:'A shared source statement.'};
  const facts=refs.map(record_ref=>({record_ref}));
  const basis={fact_account:{account_id:'current',source_account_id:'source',records:facts},event_account:{events:[]},
    successor_grouping:{preparation_id:'grouping',event_account:{events:[]}}};
  const basisBytes=Buffer.from(JSON.stringify(basis));
  const coverage={schema:'metsera-cumulative-grouping-coverage/1',fact_account_id:'old',source_account_id:'oldsource',event_account_id:'oldevents',preparation_id:'oldgrouping',
    records:refs.map(record_ref=>({record_ref,state:'UNRESOLVED_HELD'})),counts:{PENDING:0},human_review:'NOT_REVIEWED',fact_acceptance:false};
  const oldBinding={fact_account_id:'old',source_account_id:'oldsource',event_account_id:'oldevents',grouping_preparation_id:'oldgrouping',coverage_audit_id:contentId('metsera-cumulative-grouping-coverage',coverage)};
  const indexBody={fact_account_id:'current',source_account_id:'source',events:[],records:refs.map(record_ref=>({record_ref,owner_event_id:null,context_event_ids:[],coded_search_eligible:true,
    value:{text:'Retained fact'},source:[{source_unit_id:'source0',quotation:source.text}]})),background_passages:[source]};
  const index={...indexBody,index_id:contentId('combined-search-index',indexBody)};
  const parent={index,semantic_review:null,preparation:{schema:'combined-search-preparation/1',index_id:index.index_id,files:{'search-index.json':hash(index)}}};
  const registration={registration_key:'metsera-board-detail-consolidated-local-20261027',registration_id:'registration',reading_revision:'reading'};
  const review=seal({schema:'reviewed-legacy-search-exclusions/1',registration_id:'registration',reading_revision:'reading',basis_sha256:bytesHash(basisBytes),
    parent_index_id:index.index_id,parent_index_sha256:hash(index),parent_receipt_sha256:'a'.repeat(64),
    prior_coverage_binding:{...oldBinding,binding_id:contentId('reviewed-grouping-reading-basis',oldBinding)},prior_coverage:coverage,
    current_grouping_preparation_id:'grouping',entries:refs.map(record_ref=>({record_ref,source_proof:[{source_index:0,source_unit_id:'source0',text_sha256:bytesHash(source.text)}],rationale:'Exact retained unresolved record.'})),
    reviewer_kind:'AGENT_SOURCE_REVIEW',reviewer_id:'one',independent_reviewer_id:'two',human_review:'NOT_REVIEWED',fact_acceptance:false});
  return {basisBytes,registration,parent,review};
}
test('only three exact unowned historical holds lose coded eligibility, with immutable input',()=>{
  const input=fixture(),before={...structuredClone(input),basisBytes:Buffer.from(input.basisBytes)},result=applyLegacySearchExclusions(input);
  assert.deepEqual(input,before);assert(result.index.records.every(row=>row.coded_search_eligible===false));
  assert.deepEqual(result.index.records.map(row=>row.value),input.parent.index.records.map(row=>row.value));
  assert.deepEqual(result.index.background_passages,input.parent.index.background_passages);
  verifyLegacySearchExclusions({...input,prepared:result});
});
test('review, parent, source and basis hash changes fail closed',()=>{
  for(const mutate of [v=>v.review.reviewer_id='other',v=>v.parent.index.records[0].value.text='changed',
    v=>v.basisBytes=Buffer.from('{}'),v=>{v.review.entries[0].source_proof[0].text_sha256='0'.repeat(64);v.review=seal(v.review);}]){
    const input=fixture();mutate(input);assert.throws(()=>applyLegacySearchExclusions(input));
  }
});
test('resealed scope expansion, current revision, existing owner and collective context are refused',()=>{
  for(const mutate of [v=>{v.review.entries.pop();v.review=seal(v.review);},
    v=>{v.review.entries[0].record_ref={record_id:'collective',selected_revision_id:'later'};v.review=seal(v.review);},
    v=>{const b=JSON.parse(v.basisBytes);b.fact_account.records[0].record_ref.selected_revision_id='later';v.basisBytes=Buffer.from(JSON.stringify(b));v.review=seal({...v.review,basis_sha256:bytesHash(v.basisBytes)});},
    v=>{const b=JSON.parse(v.basisBytes);b.event_account.events=[{members:[],context:[{record_ref:v.review.entries[0].record_ref}]}];v.basisBytes=Buffer.from(JSON.stringify(b));v.review=seal({...v.review,basis_sha256:bytesHash(v.basisBytes)});},
    v=>{v.registration.reading_revision='later';},v=>{v.registration.registration_key='another-deal';}]){
    const input=fixture();mutate(input);assert.throws(()=>applyLegacySearchExclusions(input));
  }
});
test('changing any successor fact or restoring an excluded result is refused',()=>{
  const input=fixture(),prepared=applyLegacySearchExclusions(input);
  for(const mutate of [v=>v.index.records[0].coded_search_eligible=true,v=>v.index.records[1].value.text='changed',v=>v.index.background_passages[0].text='changed']){
    const changed=structuredClone(prepared);mutate(changed);assert.throws(()=>verifyLegacySearchExclusions({...input,prepared:changed}),/SUCCESSOR_CHANGED/);
  }
});
test('installed Metsera exclusion preserves collective diligence and literal source access',async t=>{
  const root=path.resolve(__dirname,'..'),catalogue=JSON.parse(fs.readFileSync(path.join(root,'server-data/completed-reading-packages.json')));
  const descriptor=catalogue.packages.find(row=>row.key==='metsera');if(!descriptor)return t.skip('Metsera unavailable');
  const receipt=JSON.parse(fs.readFileSync(path.join(root,descriptor.directory,'receipt.json')));
  if(!receipt.files['search/legacy-exclusions-review.json'])return t.skip('Exact source-reviewed successor not yet installed');
  const value=name=>JSON.parse(gunzipSync(fs.readFileSync(path.join(root,descriptor.directory,receipt.objects[receipt.files[name]].path))));
  const verified=await require('../lib/server/completed-reading-packages').verifyCompletedReadingPackage({repositoryRoot:root,descriptor});
  const index=verified.prepared.index;
  assert(index.records.filter(row=>ids.includes(row.record_ref.record_id)).every(row=>!row.coded_search_eligible));
  const collective=index.records.find(row=>row.record_ref.record_id==='candidate:80b17453488222ce83b6f67dc3e666db844988a7cac234b63b25316a8390ed6c');
  assert.equal(collective.coded_search_eligible,true);assert.equal(collective.context_event_ids.length,3);assert.equal(collective.value.actors,null);
  for(const text of ['due diligence','virtual data room']){
    const results=require('../lib/server/combined-search').searchCombinedAccount({index,expected_index_id:index.index_id,
      query:{text,concept_id:'process.material_event',party:null,date_from:null,date_to:null,limit:50,cursor:null}});
    assert(!results.results.some(row=>row.matched_record_refs.some(ref=>ids.includes(ref.record_id))));
  }
  assert.deepEqual(index.background_passages,value('search/legacy-parent-prepared.json').index.background_passages);
  assert(index.background_passages.find(row=>row.source_index===11).text.includes('Party 1, Party 2 and Party 5'));
  for(const source of index.background_passages){
    let cursor=null,found=false;
    do{
      const result=require('../lib/server/combined-search').searchCombinedBackgroundPassages({index,expected_index_id:index.index_id,
        text:source.text.slice(0,250),limit:50,cursor});
      found ||= result.results.some(row=>row.source_index===source.source_index);cursor=result.next_cursor;
    }while(cursor&&!found);
    assert(found,`Original source paragraph ${source.source_index} must remain searchable as language`);
  }
  for(const pattern of require('../lib/storylines/ordered-query-patterns').PATTERNS){
    const result=require('../lib/server/ordered-pattern-query').collectStageFacts({index,pattern,label:descriptor.label});
    assert(!result.facts.some(row=>ids.includes(row.record_id)));
  }
});
