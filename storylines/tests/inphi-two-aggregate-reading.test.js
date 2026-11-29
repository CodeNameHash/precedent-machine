'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../.extract-runs'),directory=path.join(root,'inphi-two-aggregate-preview-20261019');
test('actual reviewed Inphi recurring updates and mutual diligence add activities without timeline changes',{
 skip:!fs.existsSync(path.join(directory,'basis.json'))
},async()=>{
 const read=file=>JSON.parse(fs.readFileSync(file)),basis=read(path.join(directory,'basis.json')),saved=read(path.join(directory,'reading.json')),
  old=read(path.join(root,'inphi-oct7-contacts-preview-20261019/basis.json')),prior=read(path.join(root,'inphi-oct7-contacts-preview-20261019/reading.json'));
 const checked=await require('../scripts/experiments/load-reviewed-correction-context.cjs').loadReviewedCorrectionContext(basis);
 const actual=require('../lib/server/combined-lawyer-reading-draft').createCombinedLawyerReadingDraft(checked.basis);
 assert.equal(actual.revision,saved.revision);assert.deepEqual(actual.draft,saved.draft);
 const normalise=v=>typeof v==='string'&&v.startsWith('combined-event-claim:')?'CLAIM_ID':Array.isArray(v)?v.map(normalise):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,normalise(x)])):v;
 assert.equal(actual.draft.events.length,101);assert.deepEqual(normalise(actual.draft.events),normalise(prior.draft.events));
 const activities=actual.viewSelections.standalone_activities;assert.equal(activities.length,2);
 assert.deepEqual(activities.map(a=>a.source_units[0]).sort((a,b)=>a-b),[22,47]);const updates=activities.find(a=>a.source_units[0]===22),diligence=activities.find(a=>a.source_units[0]===47);assert.equal(updates.period,'Between September 25, 2020 and October 28, 2020');assert.equal(diligence.period,'beginning on October 10, 2020');
 assert(!updates.text.includes('received strategic advice'));assert(diligence.text.includes('Marvell’s due diligence investigation with respect to Inphi and Inphi’s due diligence investigation with respect to Marvell'));
 for(const activity of activities){assert.equal(activity.reported_count,null);assert.equal(activity.count_qualifier,'UNKNOWN');assert.deepEqual(activity.conditions,[]);}
 const excluded=new Set(['candidate:09c23d1922151051394479446703952fc8cda0158683493a157af0548fc9c543','candidate:79597e6b59d3848e8e70807c065f09f143a488288b4616657be4a74922cb69df']);let unchanged=0;
 for(const row of old.fact_account.records){if(excluded.has(row.record_ref.record_id))continue;const expected=structuredClone(row);if(expected.history_reference)expected.history_reference.source_account_id=basis.fact_account.source_account_id;assert.deepEqual(basis.fact_account.records.find(r=>r.record_ref.record_id===row.record_ref.record_id),expected);unchanged++;}
 assert.equal(unchanged,340);assert.equal(basis.fact_account.records.find(r=>r.record_ref.record_id==='candidate:d68edc9f6bf7fc28d995b0a69687bbe29042592ab721e7d438bd6e0e7ef41bf5').checks.model.state,'UNRESOLVED');
 const foreign=structuredClone(basis);foreign.draft_correction_input=checked.basis.draft_correction_input;foreign.layout.standalone_activity_record_ids[0]=old.event_account.events[0].anchor.record_ref.record_id;delete foreign.layout.layout_id;foreign.layout.layout_id=require('../lib/storylines/phase0-analysis').contentId('combined-lawyer-reading-layout',foreign.layout);assert.throws(()=>require('../lib/server/combined-lawyer-reading-draft').createCombinedLawyerReadingDraft(foreign),/process.aggregate_activity/);checked.verify();
});
