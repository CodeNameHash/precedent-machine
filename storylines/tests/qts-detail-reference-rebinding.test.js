const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {prepare}=require('../scripts/experiments/prepare-qts-detail-reference-rebinding.cjs');
const a=path.resolve(__dirname,'../.extract-runs/qts-meeting-detail-development-replay-20261019/snapshot.json'),b=path.resolve(__dirname,'../.extract-runs/qts-background-topic-review-20261019/snapshot.json');
function reseal(x){delete x.analysis_snapshot_id;x.analysis_snapshot_id=contentId('analysis-snapshot',x);}
test('actual QTS rebinding preserves every non-reference value and keeps qualified detail held',t=>{
 if(!fs.existsSync(a)||!fs.existsSync(b))return t.skip('Private QTS snapshots unavailable');
 const original=JSON.parse(fs.readFileSync(a)),target=JSON.parse(fs.readFileSync(b)),before=structuredClone([original,target]);const result=prepare(original,target);
 assert.deepEqual([original,target],before);assert.equal(result.proposed_details.length,4);assert.equal(result.model_calls,0);
 assert.equal(result.proposed_details.reduce((n,r)=>n+r.reference_operations.length,0),3);
 for(const detail of result.proposed_details){const restored=structuredClone(detail.proposed_value);restored.related_event_references=detail.original_value.related_event_references;assert.deepEqual(restored,detail.original_value);}
 assert.equal(result.proposed_details.filter(d=>d.applicability.startsWith('HOLD')).length,1);assert.equal(result.selection,false);
 for(const mutate of [x=>x.value.consideration='$76 per share',x=>x.value.target='Different Company',x=>x.review_state='ACCEPTED',x=>x.disposition='review_queue']){
  const changed=structuredClone(target);mutate(changed.candidates.find(c=>c.candidate_id===result.target_bid.candidate_id));reseal(changed);assert.throws(()=>prepare(original,changed));
 }
});
