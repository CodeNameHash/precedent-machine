'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../.extract-runs'),file=path.join(root,'kcs-sept2-activity-selected-20261019/application.json');
test('actual KCS activity replacement preserves every unrelated record and hold', {skip:!fs.existsSync(file)},()=>{
 const read=p=>JSON.parse(fs.readFileSync(path.join(root,p))),before=read('kcs-sept2-discussion-selected-20261019/application.json'),after=read('kcs-sept2-activity-selected-20261019/application.json');
 const original='candidate:759724a01700480b584d6cd2d16d8b939240fa56c34aca19751897ad0c021b3d';
 assert.equal(after.fact_account.records.length,before.fact_account.records.length);
 for(const row of before.fact_account.records)if(row.record_ref.record_id!==original){
  const expected=structuredClone(row);expected.history_reference.source_account_id=after.fact_account.source_account_id;
  assert.deepEqual(after.fact_account.records.find(r=>r.record_ref.record_id===row.record_ref.record_id),expected);
 }
 assert(!after.fact_account.records.some(r=>r.record_ref.record_id===original));
 const selection=read('kcs-sept2-activity-correction-20261019/selection.json'),selected=selection.records[0];
 const added=after.fact_account.records.filter(r=>!before.fact_account.records.some(old=>old.record_ref.record_id===r.record_ref.record_id));assert.equal(added.length,1);
 assert.equal(added[0].record_ref.concept_id,'process.aggregate_activity');assert.equal(added[0].checks.model.state,'NOT_CHECKED');assert.equal(added[0].checks.human.state,'NOT_REVIEWED');
 assert.deepEqual(added[0].record.value,selected.value);assert.equal(added[0].record.value.reported_count,null);assert.equal(added[0].record.value.period,'Thereafter');
 assert.deepEqual(added[0].record.value.known_participants,['Mr. Ottensmeyer','representatives of Party A','Mr. Creel']);
 assert.equal(added[0].record.value.related_event_references,undefined);assert.equal(selection.correction.timeline_event,false);
 assert.equal(after.fact_account.records.filter(r=>['UNRESOLVED','CONFLICTING'].includes(r.checks.model.state)).length,41);
 assert.deepEqual(after.fact_account.held_records,before.fact_account.held_records);
});
const readingFile=path.join(root,'kcs-sept2-activity-generated-reading-20261019/reading.json');
test('actual standalone activity adds no timeline event and preserves every existing claim', {skip:!fs.existsSync(readingFile)},()=>{
 const old=JSON.parse(fs.readFileSync(path.join(root,'kcs-sept2-discussion-concise-reading-20261019/reading.json'))),next=JSON.parse(fs.readFileSync(readingFile));
 const normal=v=>typeof v==='string'&&v.startsWith('combined-event-claim:')?'ACCOUNT_BOUND_CLAIM_ID':Array.isArray(v)?v.map(normal):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,normal(x)])):v;
 assert.equal(next.draft.events.length,180);assert.deepEqual(normal(next.draft.events),normal(old.draft.events));
 const basis=JSON.parse(fs.readFileSync(path.join(root,'kcs-sept2-activity-generated-reading-20261019/basis.json'))),activity=basis.fact_account.records.find(r=>r.draft_correction_lineage?.original_record_ref.record_id.includes('759724'));
 assert(activity);assert(!basis.event_account.events.some(e=>[e.anchor,...e.members,...e.context].some(r=>r.record_ref.record_id===activity.record_ref.record_id)));
});
const searchDirectory=path.join(root,'kcs-sept2-activity-search-20261019');
test('actual activity recipients are searchable without an inferred CPRL alias or exact date',{skip:!fs.existsSync(searchDirectory)},()=>{
 const {index}=require('../scripts/experiments/prepare-metsera-combined-search.cjs').loadSavedPreparation({directory:searchDirectory,preparation_id:'combined-search-preparation:68fee37cb25fe1cda738cbbe83ef8daef3c5dda7c7b66032a9551ca49fa0ff26'});
 const search=patch=>require('../lib/server/combined-search').searchCombinedAccount({index,expected_index_id:index.index_id,query:{text:'communicated',concept_id:'process.aggregate_activity',party:null,date_from:null,date_to:null,limit:50,cursor:null,...patch}});
 for(const party of ['Mr. Ottensmeyer','representatives of Party A','Mr. Creel']){const r=search({party});assert.equal(r.results.length,1);assert.equal(r.results[0].kind,'UNOWNED_RECORD');}
 assert.equal(search({party:'CPRL'}).results.length,0);assert.equal(search({date_from:'2020-09-02',date_to:'2020-09-02'}).results.length,0);
});
const viewsFile=path.join(root,'kcs-sept2-activity-views-20261019/basis.json');
test('source-checked bank attendance links retain earlier roles and collective uncertainty',{skip:!fs.existsSync(viewsFile)},()=>{
 const basis=JSON.parse(fs.readFileSync(viewsFile)),old=JSON.parse(fs.readFileSync(path.join(root,'kcs-sept2-activity-documents-reading-20261019/basis.json')));
 assert.deepEqual(basis.fact_account,old.fact_account);assert.deepEqual(basis.event_account,old.event_account);assert.deepEqual(basis.layout.views.documents,old.layout.views.documents);
 const rows=basis.layout.views.advisers;assert.equal(rows.length,9);
 for(const id of ['candidate:783bec44230f6796d0720196509567469c47a2485e58fe65046bfd196536ead0','candidate:0fdfc728613f0a038201f654579ada0bc7618a5244856a0e6740c938f7b3b1b6']){const row=rows.find(r=>r.adviser_record_id===id);assert.equal(row.attendance_record_ids.length,4);assert.equal(row.attendance_identity_links.length,4);}
 assert.equal(rows.filter(r=>r.kind==='ATTENDANCE_ONLY').length,1);
 assert.equal(rows.filter(r=>r.adviser_record_id&&r.attendance_record_ids.length===0).length,6);
});
