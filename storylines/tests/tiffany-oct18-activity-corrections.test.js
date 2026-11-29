'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),at=p=>path.join(root,'.extract-runs',p),file=at('tiffany-oct18-activity-selected-20261019/application.json');
test('two Tiffany settlement activity corrections preserve all407other facts and194event owners',{skip:!fs.existsSync(file)},()=>{
 const read=p=>JSON.parse(fs.readFileSync(at(p))),before=read('tiffany-communicated-position-preview-20261019/basis.json'),after=JSON.parse(fs.readFileSync(file)),packet=read('tiffany-oct18-aggregate-source-review-packet-20261019.json'),review=read('tiffany-oct18-activity-selections-20261019/review-receipt.json'),ids=new Set(packet.cases.map(c=>c.record.record_ref.record_id));
 for(const[p,hash]of Object.entries(packet.input_hashes))assert.equal(crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'),hash);
 assert.equal(after.fact_account.records.length,409);assert.equal(before.event_account.events.length,194);
 for(const event of before.event_account.events)assert(![event.anchor,...event.members,...event.context].some(r=>ids.has(r.record_ref.record_id)));
 let unchanged=0;
 for(const record of before.fact_account.records){if(ids.has(record.record_ref.record_id))continue;const expected=structuredClone(record);if(expected.history_reference)expected.history_reference.source_account_id=after.fact_account.source_account_id;assert.deepEqual(after.fact_account.records.find(r=>r.record_ref.record_id===record.record_ref.record_id),expected);unchanged++;}
 assert.equal(unchanged,407);
 for(const row of review.rows){const next=after.fact_account.records.find(r=>r.draft_correction_lineage?.original_record_ref.record_id===row.correction.candidate_id);assert(next);assert.deepEqual(next.record.value,row.correction.proposed_value);assert.equal(next.record.value.activity_kind,'INFORMATION_AND_DISCUSSIONS');assert.equal(next.record.value.reported_count,null);assert.equal(next.record.value.count_qualifier,'UNKNOWN');assert.equal(next.record.value.activity_description,packet.cases[0].original_candidate.evidence.quotation);assert.equal(next.record.value.period,'On October 18, 2020');assert.deepEqual(next.record.value.conditions,[]);assert.deepEqual(row.correction.original_held_record,before.fact_account.records.find(r=>r.record_ref.record_id===row.correction.candidate_id));}
 assert.equal(after.fact_account.records.filter(r=>['UNRESOLVED','CONFLICTING'].includes(r.checks.model.state)).length,43);
});
test('Oct18 reading preserves every event and exposes two separately filterable activities',{skip:!fs.existsSync(at('tiffany-oct18-activity-reading-20261019/reading.json'))},()=>{
 const read=p=>JSON.parse(fs.readFileSync(at(p))),old=read('tiffany-communicated-position-preview-20261019/reading.json'),next=read('tiffany-oct18-activity-reading-20261019/reading.json');
 const normalise=v=>typeof v==='string'&&v.startsWith('combined-event-claim:')?'BOUND_CLAIM_ID':Array.isArray(v)?v.map(normalise):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,normalise(x)])):v;
 assert.deepEqual(normalise(next.draft.events),normalise(old.draft.events));assert.equal(next.draft.events.length,194);
 const rows=next.viewSelections.standalone_activities;assert.equal(rows.length,2);assert.equal(rows[0].text,rows[1].text);assert.notEqual(rows[0].record_id,rows[1].record_id);assert.deepEqual(rows.map(r=>r.known_participants),[['the Individual','the representative of Centerview'],['the representative of Centerview','Mr. Farah']]);
});
test('Oct18 additive registration keeps predecessor and separate searchable activity facts',{skip:!fs.existsSync(at('tiffany-oct18-activity-compiled-20261019/compiled.json'))},async()=>{
 const {registration}=require('../lib/server/registered-tiffany-oct18-activity-reading'),previous=require('../lib/server/registered-tiffany-communicated-position-reading').registration,{registeredReadingForRevision,selectionOf,createRegisteredCombinedReadingRuntime}=require('../lib/server/registered-combined-reading-runtime');
 assert.deepEqual(registeredReadingForRevision(previous.reading_revision),previous);assert.deepEqual(registeredReadingForRevision(registration.reading_revision),registration);
 const selection=selectionOf(registration),page=await createRegisteredCombinedReadingRuntime({directory:root}).readPage(selection);
 assert.equal(page.preview.draft.events.length,194);assert.equal(page.preview.viewSelections.standalone_activities.length,2);
 const search=require('../lib/server/registered-combined-reading-search').createRegisteredCombinedReadingSearchRuntime(),metadata=await search.metadata(selection),results=await search.search(selection,{index:metadata.indexId,q:'number of discussions'});
 const text=JSON.stringify(results);for(const row of page.preview.viewSelections.standalone_activities)assert(text.includes(row.record_id));
});
