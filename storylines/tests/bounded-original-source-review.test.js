'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const helper=require('../scripts/experiments/bounded-original-source-review.cjs');
const file=path.join(__dirname,'../.extract-runs/kcs-candidate-source-review-attempt2-20261019/snapshot.json');
test('bounded original audit refuses malformed snapshot before planning',()=>{
 assert.throws(()=>helper.prepareProposedRevisionSourceReview({snapshot:{analysis_snapshot_id:'foreign'},selections:[]}));
});
test('saved four-target audit preserves original profile and applies corrected empty-pointer instructions',{skip:!fs.existsSync(file)},()=>{
 const snapshot=JSON.parse(fs.readFileSync(file)),before=structuredClone(snapshot);
 const selections=['a04acde1','6eb6b0b3','57191d72','4c930fb8'].map(p=>snapshot.candidates.find(c=>c.candidate_id.startsWith('candidate:'+p)).candidate_id);
 const request=helper.prepareProposedRevisionSourceReview({snapshot,selections});
 assert.equal(request.batch.candidates.length,4);assert.equal(request.batch.source_units.length,5);
 assert.match(request.instructions,/Null values and empty arrays have no leaf pointer/);
 assert.deepEqual(request.batch.candidates.map(c=>c.candidate_id).sort(),[...selections].sort());
 assert.deepEqual(snapshot,before);
 assert.throws(()=>helper.prepareProposedRevisionSourceReview({snapshot,selections:[...selections,selections[0]]}));
 assert.throws(()=>helper.prepareProposedRevisionSourceReview({snapshot,selections:['foreign']}));
 const changed=structuredClone(request);changed.instructions+=' altered';
 assert.throws(()=>helper.validateProposedRevisionSourceReview({snapshot,request:changed,output:{}}));
 assert.throws(()=>helper.validateProposedRevisionSourceReview({snapshot,request,output:{audit_batch_id:request.batch.audit_batch_id,findings:[],audit_proposals:[]}}));
});
