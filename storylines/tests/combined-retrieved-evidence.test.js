'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {assembleRetrievedEvidence}=require('../lib/server/combined-retrieved-evidence');
const file='.extract-runs/combined-product-metsera-20260913/combined-search-versions/ad83d5678e45b3e4ad693ef863695bdfa9b46db8c9470b71754d94918fdbf396/search-index.json';
const run=()=>JSON.parse(fs.readFileSync(file));
const rehash=index=>{delete index.index_id;index.index_id=contentId('combined-search-index',index);return index;};
test('ranked Board fact expands exact meeting and complete cited passages',{skip:!fs.existsSync(file)},()=>{
 const index=run(),record=index.records.find(r=>r.owner_event_id&&r.source.some(s=>s.quotation.includes('unless')&&s.quotation.includes('initial public offering')));
 assert(record);const result=assembleRetrievedEvidence({index,expected_index_id:index.index_id,question:'Why proceed with the IPO?',fact_ids:[record.record_ref.record_id],passage_ids:[]});
 const meeting=index.events.find(e=>e.event_id===record.owner_event_id);
 assert(result.event_ids.includes(meeting.event_id));
 for(const row of meeting.members.filter(r=>r.coded_search_eligible&&!r.held_fields.length))assert(result.records.some(r=>r.record.record_ref.record_id===row.record_ref.record_id));
 for(const row of result.records)for(const span of row.record.source)assert(result.passages.some(p=>p.passage.source_unit_id===span.source_unit_id&&p.passage.text.includes(span.quotation)));
 assert.equal(result.meaning_check,'NOT_RUN');assert.equal(result.absence_established,false);
});
test('raw passage has no inferred event owner and stale or invented IDs fail',{skip:!fs.existsSync(file)},()=>{
 const index=run(),args={index,expected_index_id:index.index_id,question:'What is disclosed?',fact_ids:[],passage_ids:[index.background_passages[0].passage_id]};
 const result=assembleRetrievedEvidence(args);assert.equal(result.records.length,0);assert.deepEqual(result.event_ids,[]);
 assert.throws(()=>assembleRetrievedEvidence({...args,expected_index_id:'stale'}));
 assert.throws(()=>assembleRetrievedEvidence({...args,fact_ids:['invented']}));
});
test('changed context record cannot enter evidence package',{skip:!fs.existsSync(file)},()=>{
 const index=run(),event=index.events.find(e=>e.context.length&&e.members.some(m=>index.records.some(r=>r.owner_event_id===e.event_id&&r.record_ref.record_id===m.record_ref.record_id)));
 const record=index.records.find(r=>r.owner_event_id===event.event_id);
 event.context[0].value={changed:true};rehash(index);
 assert.throws(()=>assembleRetrievedEvidence({index,expected_index_id:index.index_id,question:'What happened?',fact_ids:[record.record_ref.record_id],passage_ids:[]}));
});
test('actual shortlist expansion restores meeting context without rewriting native rank',{skip:!fs.existsSync(file)||!fs.existsSync('.extract-runs/combined-cli-shortlist-20261017/parsed.json')},()=>{
 const index=run(),saved=JSON.parse(fs.readFileSync('.extract-runs/combined-cli-shortlist-20261017/parsed.json'));
 const row=saved.output.results.find(r=>r.question_id==='R09');
 const facts=row.fact_ids.slice(0,5),passages=row.passage_ids.slice(0,5);
 const result=assembleRetrievedEvidence({index,expected_index_id:index.index_id,question:'What risks arose from waiting to close?',fact_ids:facts,passage_ids:passages});
 assert.deepEqual(result.ranked_fact_ids,facts);assert.deepEqual(result.ranked_passage_ids,passages);
 for(const n of [84,85,86])assert(result.passages.some(p=>p.passage.source_index===n));
 for(const n of [84,85])assert(!result.passages.find(p=>p.passage.source_index===n).reasons.includes('RANKED_PASSAGE'));
 assert.equal(result.complete_source_examination,false);
});
test('context eligibility or hold metadata cannot disagree with selected record',{skip:!fs.existsSync(file)},()=>{
 for(const field of ['held_fields','coded_search_eligible']){
 const index=run(),event=index.events.find(e=>e.context.length&&e.members.some(m=>index.records.some(r=>r.owner_event_id===e.event_id&&r.record_ref.record_id===m.record_ref.record_id)));
 const record=index.records.find(r=>r.owner_event_id===event.event_id);
 event.context[0][field]=field==='held_fields'?['test-held']:false;rehash(index);
 assert.throws(()=>assembleRetrievedEvidence({index,expected_index_id:index.index_id,question:'What happened?',fact_ids:[record.record_ref.record_id],passage_ids:[]}));
 }
});
