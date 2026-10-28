'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {MEETING_REFERENCE_POLICY:policy,resolveMeetingOwnerReferences:resolve}=require('../lib/storylines/meeting-reference-policy');
const records=['earlier','owner'].map(record_id=>({record_id,concept_id:'meeting.occurrence',evidence_span_ids:[record_id+'-evidence']}));
const ref=id=>({kind:'CANDIDATE',candidate_id:id,concept_id:'meeting.occurrence',evidence_span_id:id+'-evidence'});
test('generic meeting links retain legacy conflict but never become opt-in owners',()=>{
 const value={related_event_references:[ref('earlier'),ref('owner')]};
 assert.equal(resolve(value,undefined,records).conflict,true);
 assert.deepEqual(resolve(value,policy,records),{references:[],target_record_ids:[],conflict:false});
});
test('dedicated owner is separate from generic context',()=>{
 const value={meeting_reference:ref('owner'),related_event_references:[ref('earlier')]};
 assert.equal(resolve(value,undefined,records).conflict,true);
 assert.deepEqual(resolve(value,policy,records).target_record_ids,['owner']);
 assert.equal(resolve(value,policy,records).conflict,false);
});
test('broken dedicated owner cannot fall through to reviewed context',()=>{
 for(const reference of [ref('missing'),{...ref('owner'),evidence_span_id:'stale'},{kind:'CANDIDATE',concept_id:'other'},
   {nested:ref('owner')},[ref('owner')],{...ref('owner'),unexpected:true}])
  assert.equal(resolve({meeting_reference:reference},policy,records).conflict,true);
 const source={kind:'SOURCE_ANCHOR',concept_id:'meeting.occurrence',evidence_span_id:'owner-evidence'};
 assert.equal(resolve({meeting_reference:source},policy,[...records,{...records[1],record_id:'duplicate'}]).conflict,true);
 assert.throws(()=>resolve({},'unknown',records),/POLICY_INVALID/);
});
