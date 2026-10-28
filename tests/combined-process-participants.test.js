'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {createProcessParticipants:create,validateProcessParticipants:validate,applyProcessParticipants:apply}=require('../lib/server/combined-process-participants');
const {createCombinedLawyerReadingDraft}=require('../lib/server/combined-lawyer-reading-draft');
const root=path.resolve(__dirname,'..'),revision='20b7de5b91f8f6b55af6bf70df6182d896d6223a644f2c24adb6650c9f06ab82';
const filename=path.join(root,'.extract-runs/combined-product-metsera-20260913/lawyer-reading-previews/'+revision+'.basis.json');
const available=fs.existsSync(filename)&&fs.existsSync(path.join(root,'.extract-runs/extraction-full-background-20260913/inputs.json'));
function fixture(){
  const basis=JSON.parse(fs.readFileSync(filename)),reading=createCombinedLawyerReadingDraft(basis);
  const source_units=require('../.extract-runs/extraction-full-background-20260913/inputs.json').source_units;
  const canonical_bytes=require('../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory:path.join(root,'.extract-runs/combined-product-metsera-20260913')}).readCanonicalBytes();
  const row=prefix=>basis.fact_account.records.find(row=>row.record_ref.record_id.startsWith('candidate:'+prefix));
  const mappings=[['baa9ab29','fdc597cc','Pfizer'],['4642b10a','d1fb4212','Party 2'],['da437c34','d1fb4212','Party 2'],['dcc86bfb','d1fb4212','Party 2'],['0ebeaf4a','b7ff8a46','Party 1'],
    ['771b8881','fdc597cc','Pfizer'],['a242ab8e','b7ff8a46','Party 1']];
  const links=mappings.map(([activityId,identityId,party])=>{
    const activity=row(activityId),identity=row(identityId),event=basis.event_account.events.find(event=>event.members.some(member=>member.record_ref.record_id===activity.record_ref.record_id));
    const reference=(record,field)=>({record_ref:record.record_ref,field,expected_value:record.record.value[field],evidence_span_ids:record.selected_evidence_span_ids});
    return {event_id:event.event_id,membership_id:event.membership_id,party,capacity:activityId==='a242ab8e'?'LEGAL_COUNSEL':'REPRESENTATIVES',
      identity:reference(identity,'parties'),activity:reference(activity,'actors'),source_assessment:{state:'SUPPORTED_PROPOSED',method:'AGENT_SOURCE_COMPARISON',
        rationale:'The complete cited activity passage expressly names representatives or legal counsel of '+party+'. The identity record names the same party. This is participant grouping only, not NDA governance, causation, access continuity or timing.',
        human_review:'NOT_REVIEWED',provider_call:null}};
  });
  return {basis,reading,links,source_units,canonical_bytes};
}
test('actual seven participant links add Process membership without changing events, claims, topics or facts',{skip:!available},()=>{
  const input=fixture(),before=structuredClone(input.basis),review=create(input),next=apply({...input,review});
  assert.equal(review.purpose,'PROCESS_PARTICIPANT_ONLY');assert.equal(review.fact_acceptance,false);
  assert.deepEqual(input.basis,before);assert.deepEqual(next.basis.event_account,before.event_account);
  assert.deepEqual(next.basis.fact_account,before.fact_account);assert.deepEqual(next.reading.draft,input.reading.draft);
  assert.deepEqual(next.reading.viewSelections.board_topics,input.reading.viewSelections.board_topics);
  assert.equal(next.reading.viewSelections.board_topics.length,89);
  for(const link of review.links){
    const lane=next.basis.layout.views.process.find(row=>row.party_record_id===link.identity.record_ref.record_id&&row.party_label===link.party);
    assert.equal(lane.event_ids.filter(id=>id===link.event_id).length,1);
  }
  assert.deepEqual(createCombinedLawyerReadingDraft(next.basis),createCombinedLawyerReadingDraft(JSON.parse(JSON.stringify(next.basis))));
  assert.throws(()=>apply({basis:next.basis,reading:next.reading,review}),/ALREADY_APPLIED/);
});
test('source substitution, stale actor and wrong ownership are rejected',{skip:!available},()=>{
  for(const mutate of [input=>input.canonical_bytes=Buffer.from('different'),input=>input.source_units=input.source_units.map(row=>({...row,text:'different'})),
    input=>input.links[0].activity.expected_value=['Other party'],input=>input.links[0].membership_id='other',
    input=>input.links[0].party='Party 1',input=>input.links[0].activity.evidence_span_ids=[],
    input=>input.links[0].source_assessment.human_review='ACCEPTED']){
    const input=fixture();mutate(input);assert.throws(()=>create(input));
  }
});
test('resealing a changed link cannot bypass its binding and wrong lane use is refused',{skip:!available},()=>{
  const input=fixture(),review=create(input),changed=structuredClone(review);
  changed.links[0].party='Party 1';delete changed.review_id;changed.review_id=contentId('combined-process-participants',changed);
  assert.throws(()=>validate({basis:input.basis,review:changed}),/LINK_INVALID/);
  const next=apply({...input,review}),lane=next.basis.layout.views.process.find(row=>row.participant_links?.length);
  lane.participant_links[0].event_id=lane.event_ids[0];delete next.basis.layout.layout_id;
  next.basis.layout.layout_id=contentId('combined-lawyer-reading-layout',next.basis.layout);
  assert.throws(()=>createCombinedLawyerReadingDraft(next.basis),/PROCESS_VIEW_INVALID/);
});
test('Process review accepts legacy singular actor and normal plural parties activity fields',()=>{
  const {fixture:small}=require('./helpers/inphi-connected-view-fixture');
  for(const field of ['actor','parties']){
    const value=small({activityField:field}),identity=value.basis.fact_account.records[0],activity=value.basis.fact_account.records[1],
      event=value.basis.event_account.events[0],reference=(row,name)=>({record_ref:row.record_ref,field:name,
        expected_value:row.record.value[name],evidence_span_ids:row.selected_evidence_span_ids});
    const link={event_id:event.event_id,membership_id:event.membership_id,party:'Inphi',capacity:'PRINCIPAL',identity:reference(identity,'parties'),
      activity:reference(activity,field),source_assessment:{state:'SUPPORTED_PROPOSED',method:'AGENT_SOURCE_COMPARISON',
        rationale:'The cited source identifies the party and activity.',human_review:'NOT_REVIEWED',provider_call:null}};
    const review=create({basis:value.basis,links:[link],source_units:value.source_units,canonical_bytes:value.canonical_bytes});
    assert.equal(review.links[0].activity.field,field);
  }
});
