'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {createCombinedEventAccount,resolveCombinedEvent}=require('../lib/server/combined-event-account');
const {MEETING_ANCHORS_SCHEMA}=require('../lib/storylines/ordinary-reading-display-groups');
const id=(kind,n)=>`${kind}:${n.toString(16).padStart(64,'0')}`;
const taleoPacket=require('node:path').resolve(__dirname,'../.extract-runs/taleo-grouping-prepared-20261019-v2/packets/combined-event-grouping-request:9df8cedab5b64bc3abb76359d25c841b163a837a0aaeb3aeb4ba473e37c79061');
const kcsMarchPacket=require('node:path').resolve(__dirname,'../.extract-runs/kcs-grouping-prepared-20261019-v2/packets/combined-event-grouping-request:6b63befc4366ab5cacf7dfeb843635197cc4405682bd5cfd47b1fe8819581619');
test('actual cross-page CPRL proposal keeps complete original value without releasing its held duplicate',{
  skip:!require('node:fs').existsSync(require('node:path').join(kcsMarchPacket,'independent-review-input.json'))
},()=>{
  const fs=require('node:fs'),path=require('node:path');
  const read=name=>JSON.parse(fs.readFileSync(path.join(kcsMarchPacket,name)));
  const files=['request.json','decoded-output.json','fact-account.json'];
  const before=files.map(name=>fs.readFileSync(path.join(kcsMarchPacket,name)));
  const complete='candidate:cf24ee22b95d707876b2ac1e8a7df49399e9a3ff1c21e704a5884fd592c86797';
  const held='candidate:8b8522ebffce87e1f74f8ad40241c481caaaa944907510ff5a35acf76a54ca02';
  const result=require('../scripts/experiments/assemble-existing-deal-grouping.cjs').assemble({
    directory:kcsMarchPacket,review:read('independent-review-input.json')});
  const facts=read('request.json').records;
  assert.equal(facts.find(row=>row.record_ref.record_id===held).value.consideration,null);
  const value=facts.find(row=>row.record_ref.record_id===complete).value;
  assert.equal(value.proposal_date,'2021-03-03');assert.equal(value.bidder,'CPRL');
  assert.equal(value.consideration,'0.489 of a CPRL common share (equivalent to 2.445 CPRL common shares after giving effect to the share split) and $81.00 in cash per share of KCS common stock, equal to approximately $260.00 per share of KCS common stock based on the market price of CPRL common shares at the time');
  const event=result.preparation.event_account.events.find(row=>row.anchor.record_ref.record_id===complete);
  assert(event);assert(!event.members.some(row=>row.record_ref.record_id===held));
  assert(result.preparation.unassigned_record_ids.includes(held));
  assert.equal(result.preparation.fact_acceptance,false);
  assert.equal(result.preparation.human_review,'NOT_REVIEWED');
  files.forEach((name,i)=>assert.deepEqual(fs.readFileSync(path.join(kcsMarchPacket,name)),before[i]));
});
test('actual cross-page recurring discussion retains reviewed membership and unknown count without rewriting failed output',{
  skip:!require('node:fs').existsSync(require('node:path').join(taleoPacket,'independent-review-input.json'))
},()=>{
  const fs=require('node:fs'),path=require('node:path');
  const read=name=>JSON.parse(fs.readFileSync(path.join(taleoPacket,name)));
  const names=['failure.json','original-validation-failure.json','decoded-output.json','converted-output.json'];
  const original=names.map(name=>fs.readFileSync(path.join(taleoPacket,name)));
  const request=read('request.json');
  const result=require('../scripts/experiments/assemble-existing-deal-grouping.cjs').assemble({
    directory:taleoPacket,review:read('independent-review-input.json')});
  const owner='candidate:730af2baf787856f61b2a2e3ff7dc3d42099d2faf2221ed82b324f6856f91f45';
  const child='candidate:4e47a90bac73bb9f6c3058482f0a4aefd8627d1cb4fdb302398f72bd43cd7e0f';
  const event=result.preparation.event_account.events.find(row=>row.anchor.record_ref.record_id===owner);
  assert.deepEqual(event.members.map(row=>row.record_ref.record_id),[owner,child]);
  const value=request.records.find(row=>row.record_ref.record_id===owner).value;
  assert.equal(value.reported_count,null);
  assert.equal(Object.hasOwn(value,'event_date'),false);
  assert.deepEqual(read('request.json').records.find(row=>row.record_ref.record_id===owner).value,value);
  assert.equal(result.source_review.human_review,'NOT_REVIEWED');
  assert.equal(result.source_review.fact_acceptance,false);
  names.forEach((name,index)=>assert.deepEqual(fs.readFileSync(path.join(taleoPacket,name)),original[index]));
});
function fixture() {
  const concepts=['bid.proposal','meeting.occurrence','governance.decision','governance.decision',
    'governance.decision','contact.event','meeting.occurrence'];
  const rows=concepts.map((concept,i)=>({record_ref:{occurrence_id:id('occurrence',i+1),concept_id:concept,
    record_kind:'DRAFT_PROPOSAL',record_id:id('candidate',i+1),selected_revision_id:id('revision',i+1)},
    record:{record_id:id('candidate',i+1),occurrence_id:id('occurrence',i+1),record_kind:'DRAFT_PROPOSAL',
      selected_revision_id:id('revision',i+1),concept_id:concept,value:i>=2&&i<=4?{
        related_event_references:[{kind:'CANDIDATE',candidate_id:id('candidate',2),concept_id:'meeting.occurrence',
          evidence_span_id:id('evidence-span',2)}]}:{subject:`Source fact ${i+1}`},
      evidence_span_ids:[id('evidence-span',i+1)],later_revisions:[]},
    selected_evidence_span_ids:[id('evidence-span',i+1)],checks:{structural:{state:'PASS'},model:{state:'NOT_CHECKED'},human:{state:'NOT_REVIEWED'}}}));
  const source={schema:'storylines-ordinary-chronological-account/1.0.0',scope_kind:'ANALYSIS_RUN',
    read_scope:{analysis_run_id:id('analysis-run',1)},analysis_snapshot_id:id('analysis-snapshot',1),
    record_count:rows.length,occurrence_count:rows.length,
    dated_occurrences:rows.map(row=>({occurrence_id:row.record_ref.occurrence_id,
      timing:{state:'EXACT_DATE',sort_key:'2025-06-03'},records:[row.record]})),uncertain_occurrences:[]};
  const body={schema:'storylines-combined-fact-account/1.0.0',source_account_id:contentId('ordinary-chronological-account',source),
    source_binding:{analysis_snapshot_id:source.analysis_snapshot_id},records:rows,held_records:[],
    evidence_catalog:rows.map((row,i)=>({evidence_span_id:id('evidence-span',i+1),quotation:`Source ${i+1}`})),
    coverage:{source_examination:'NOT_ESTABLISHED'}};
  const facts={...body,account_id:contentId('combined-fact-account',body)};
  const ref=n=>({record_ref:structuredClone(rows[n-1].record_ref),evidence_span_ids:[id('evidence-span',n)]});
  const event=(anchor,members=[],context=[])=>({anchor:ref(anchor),members:members.map(ref),context:context.map(ref),
    claims:[{text:`A concise point for ${anchor}.`,references:[ref(anchor)]}]});
  const draft={fact_account_id:facts.account_id,events:[event(1),event(2,[3,4,5],[1]),event(6,[],[3]),event(7,[],[1])]};
  return {facts,source,ref,draft};
}
const build=f=>createCombinedEventAccount({fact_account:f.facts,source_account:f.source,event_draft:f.draft});
function rebind(f) {
  f.facts.source_account_id=contentId('ordinary-chronological-account',f.source);
  delete f.facts.account_id;
  f.facts.account_id=contentId('combined-fact-account',f.facts);
  f.draft.fact_account_id=f.facts.account_id;
}
test('held meeting detail remains unassigned without breaking ordinary event preparation',()=>{
  for(const state of ['CONFLICTING','UNRESOLVED']) {
    const f=fixture(),row=f.facts.records[2];
    row.record_ref.concept_id=row.record.concept_id='process.material_event';
    row.record.value={occurrence_scope:'MEETING_DETAIL',description:'A disputed meeting detail.',
      meeting_reference:{kind:'CANDIDATE',candidate_id:id('candidate',2),concept_id:'meeting.occurrence',
        evidence_span_id:id('evidence-span',2)},related_event_references:[]};
    row.checks.model={state,assessment_id:'independent-negative-observation'};
    rebind(f);
    const prepared=require('../lib/server/combined-event-preparation').prepareCombinedEvents({
      fact_account:f.facts,source_account:f.source});
    assert(prepared.event_account.unassigned_fact_refs.some(ref=>ref.record_id===row.record_ref.record_id));
    assert(!prepared.event_account.events.some(event=>event.members.some(member=>
      member.record_ref.record_id===row.record_ref.record_id)));
    assert.equal(row.checks.model.state,state);
  }
});
test('unheld meeting detail cannot bypass required ownership, while assigned held detail stays held',()=>{
  for(const state of ['NOT_CHECKED','SUPPORTED','CONFLICTING','UNRESOLVED']) {
    const f=fixture(),row=f.facts.records[2];
    row.record_ref.concept_id=row.record.concept_id='process.material_event';
    row.record.value={occurrence_scope:'MEETING_DETAIL',description:'A meeting detail.',
      meeting_reference:{kind:'CANDIDATE',candidate_id:id('candidate',2),concept_id:'meeting.occurrence',
        evidence_span_id:id('evidence-span',2)},related_event_references:[]};
    row.checks.model={state,assessment_id:'source-check'};
    for(const event of f.draft.events)for(const reference of [event.anchor,...event.members,...event.context,
      ...event.claims.flatMap(claim=>claim.references)]) {
      if(reference.record_ref.record_id===row.record_ref.record_id)reference.record_ref=structuredClone(row.record_ref);
    }
    rebind(f);
    if(['CONFLICTING','UNRESOLVED'].includes(state)) {
      assert.equal(build(f).events.find(event=>event.event_id===id('occurrence',2))
        .presentation.membership.state,'HELD');
    } else {
      f.draft.events[1].members=f.draft.events[1].members.filter(member=>member.record_ref.record_id!==row.record_ref.record_id);
      assert.throws(()=>build(f),/READING_DISPLAY_GROUPS_INVALID/);
    }
  }
});
test('explicit pending records defer partial grouping only, without changing facts or allowing assignment',()=>{
  const f=fixture(),row=f.facts.records[2];
  row.record_ref.concept_id=row.record.concept_id='process.material_event';
  row.record.value={occurrence_scope:'MEETING_DETAIL',description:'A later meeting detail.',
    meeting_reference:{kind:'CANDIDATE',candidate_id:id('candidate',2),concept_id:'meeting.occurrence',
      evidence_span_id:id('evidence-span',2)},related_event_references:[]};
  f.draft.events=[f.draft.events[0]];
  rebind(f);
  const before=structuredClone(f.facts),pending=[row.record_ref.record_id];
  const input={fact_account:f.facts,source_account:f.source,event_draft:f.draft};
  assert.throws(()=>createCombinedEventAccount(input),/READING_DISPLAY_GROUPS_INVALID/);
  const account=createCombinedEventAccount({...input,pending_record_ids:pending});
  assert.deepEqual(account.pending_record_ids,pending);
  assert(account.unassigned_fact_refs.some(ref=>ref.record_id===pending[0]));
  assert.deepEqual(f.facts,before);
  assert.throws(()=>require('../lib/server/combined-reading-batches').prepareCombinedReadingBatches({
    fact_account:f.facts,source_account:f.source,event_account:account}),/GROUPING_INCOMPLETE/);
  assert.throws(()=>require('../lib/server/combined-reading-generation').buildCombinedReadingGenerationRequest({
    fact_account:f.facts,source_account:f.source,event_account:account}),/GROUPING_INCOMPLETE/);
  for(const invalid of [[...pending,...pending],['unknown'],[id('candidate',1)]]) {
    assert.throws(()=>createCombinedEventAccount({...input,pending_record_ids:invalid}),/PENDING_RECORD/);
  }
});
function sharedOccurrenceFixture() {
  const f=fixture(),a=f.facts.records[2],b=f.facts.records[3];
  a.record.value={decision_action:'A decision without a meeting reference.'};
  b.record_ref.occurrence_id=a.record_ref.occurrence_id;
  b.record.occurrence_id=a.record_ref.occurrence_id;
  f.source.dated_occurrences[2].records=[a.record,b.record];
  f.source.dated_occurrences.splice(3,1);f.source.occurrence_count--;
  f.draft.events[1].members[1]=f.ref(4);
  rebind(f);
  return f;
}
function approvedAnchor(f) {
  return {schema:MEETING_ANCHORS_SCHEMA,ordinary_chronological_account_id:f.facts.source_account_id,
    analysis_snapshot_id:f.source.analysis_snapshot_id,source_links:[],anchors:[{
      child_occurrence_id:id('occurrence',3),meeting_occurrence_id:id('occurrence',2),
      child_candidate_id:id('candidate',3),meeting_candidate_id:id('candidate',2),
      document_id:'a'.repeat(64),source_unit_id:id('source-unit',1),
      child_evidence_span_id:id('evidence-span',3),meeting_evidence_span_id:id('evidence-span',2),
      basis:'EXPLICIT_SOURCE_MEETING_REFERENCE',unresolved_reference_id:null}]};
}
test('one meeting owns its decisions; a proposal can be context for several meetings',()=>{
  const f=fixture(),before=structuredClone({facts:f.facts,draft:f.draft}),account=build(f);
  assert.equal(account.events[1].members.length,4);
  assert.equal(account.events[1].context[0].record_ref.record_id,id('candidate',1));
  assert.equal(account.events[3].context[0].record_ref.record_id,id('candidate',1));
  assert.equal(account.events[2].event_id,id('occurrence',6));
  assert.deepEqual(account.unassigned_fact_refs,[]);
  assert.deepEqual(f.facts,before.facts);assert.deepEqual(f.draft,before.draft);
  const resolved=resolveCombinedEvent({event_account:account,fact_account:f.facts,
    event_id:id('occurrence',2),expected_event_account_id:account.event_account_id});
  assert.equal(resolved.records.length,5);assert.equal(resolved.evidence.length,5);
});
test('two meetings cannot own the same decision or absorb a later communication',()=>{
  const f=fixture();f.draft.events[3].members.push(f.ref(3));
  assert.throws(()=>build(f),/MEMBERSHIP_DUPLICATE/);
  const g=fixture();g.draft.events[1].members.push(g.ref(6));g.draft.events.splice(2,1);
  assert.throws(()=>build(g),/READING_DISPLAY_GROUPS_INVALID/);
});
test('a genuine quotation from a different fact cannot support a claim',()=>{
  const f=fixture();f.draft.events[0].claims[0].references[0].evidence_span_ids=[id('evidence-span',2)];
  assert.throws(()=>build(f),/EVIDENCE_OUTSIDE_FACT/);
  const g=fixture();g.draft.events[0].claims[0].references=[g.ref(2)];
  assert.throws(()=>build(g),/CLAIM_OUTSIDE_EVENT/);
});
test('valid references do not prove summary meaning or human review',()=>{
  const f=fixture();f.draft.events[0].claims[0].text='The proposal was accepted, without its condition.';
  const account=build(f),claim=account.events[0].claims[0];
  assert.deepEqual(claim.checks,{structural:'PASS',model:{state:'NOT_CHECKED',assessment_id:null},human:'NOT_REVIEWED'});
  const checked=createCombinedEventAccount({fact_account:f.facts,source_account:f.source,event_draft:f.draft,
    assessments:[{target_id:claim.claim_id,state:'CONFLICTING',assessment_id:'saved-source-review'}]});
  assert.equal(checked.events[0].claims[0].checks.model.state,'CONFLICTING');
  assert.equal(checked.events[0].claims[0].checks.human,'NOT_REVIEWED');
  const changed=structuredClone(f.draft);changed.events[0].claims[0].text='Changed wording.';
  assert.throws(()=>createCombinedEventAccount({fact_account:f.facts,source_account:f.source,event_draft:changed,
    assessments:[{target_id:claim.claim_id,state:'SUPPORTED',assessment_id:'saved-source-review'}]}),/ASSESSMENT_BINDING_INVALID/);
});
test('changed selected revisions invalidate dependent events, while historical targets remain addressable',()=>{
  const f=fixture(),account=build(f),newFacts=structuredClone(f.facts);
  newFacts.records[0].record_ref.selected_revision_id=id('revision',99);
  delete newFacts.account_id;newFacts.account_id=contentId('combined-fact-account',newFacts);
  assert.throws(()=>resolveCombinedEvent({event_account:account,fact_account:newFacts,event_id:id('occurrence',1),
    expected_event_account_id:account.event_account_id}),/VERSION_MISMATCH/);
  assert.equal(resolveCombinedEvent({event_account:account,fact_account:f.facts,event_id:id('occurrence',1),
    expected_event_account_id:account.event_account_id}).event.event_id,id('occurrence',1));
});
test('held records cannot support events, while unrelated records remain usable',()=>{
  const f=fixture(),held=f.facts.records.pop();
  f.facts.held_records.push({record_ref:held.record_ref});delete f.facts.account_id;
  f.facts.account_id=contentId('combined-fact-account',f.facts);f.draft.fact_account_id=f.facts.account_id;
  assert.throws(()=>build(f),/RECORD_REFERENCE_INVALID/);
  f.draft.events.pop();const account=build(f);
  assert.equal(account.events.length,3);assert.equal(account.held_fact_refs.length,1);
});
test('each selected member must supply its own meeting proof, including shared occurrences',()=>{
  const unassigned=sharedOccurrenceFixture();
  unassigned.draft.events[1].members.splice(1,1);
  assert.throws(()=>build(unassigned),/READING_DISPLAY_GROUPS_INVALID/);
  const both=sharedOccurrenceFixture();
  assert.throws(()=>build(both),/READING_DISPLAY_GROUPS_INVALID/);
  const supported=sharedOccurrenceFixture();
  supported.draft.events[1].members.splice(0,1);
  const result=build(supported);
  assert(result.unassigned_fact_refs.some(row=>row.record_id===id('candidate',3)));
  assert(result.events[1].members.some(row=>row.record_ref.record_id===id('candidate',4)));
});
test('membership cannot borrow historical evidence from a meeting target',()=>{
  const f=fixture(),historical=id('evidence-span',99);
  f.source.dated_occurrences[1].records=[{...f.facts.records[1].record,
    evidence_span_ids:[id('evidence-span',2),historical]}];
  f.facts.records[2].record.value.related_event_references[0].evidence_span_id=historical;
  rebind(f);
  assert.throws(()=>build(f),/READING_DISPLAY_GROUPS_INVALID/);
});
test('unassigned meeting targets remain available when rejecting ambiguous member references',()=>{
  const f=fixture();
  f.facts.records[2].record.value.related_event_references.push({kind:'CANDIDATE',
    candidate_id:id('candidate',7),concept_id:'meeting.occurrence',evidence_span_id:id('evidence-span',7)});
  f.draft.events.pop();rebind(f);
  assert.throws(()=>build(f),/READING_DISPLAY_GROUPS_INVALID/);
});
test('approved anchors do not override ambiguous selected meeting targets',()=>{
  for(const kind of ['CANDIDATE','SOURCE_ANCHOR']) {
    const f=fixture();
    if(kind==='CANDIDATE') {
      f.facts.records[2].record.value.related_event_references.push({kind,
        candidate_id:id('candidate',7),concept_id:'meeting.occurrence',evidence_span_id:id('evidence-span',7)});
    } else {
      f.facts.records[2].record.value.related_event_references=[{kind,concept_id:'meeting.occurrence',
        evidence_span_id:id('evidence-span',2)}];
      f.facts.records[6].record.evidence_span_ids=[id('evidence-span',2)];
      f.facts.records[6].selected_evidence_span_ids=[id('evidence-span',2)];
    }
    f.draft.events.pop();rebind(f);
    assert.throws(()=>createCombinedEventAccount({fact_account:f.facts,source_account:f.source,
      event_draft:f.draft,meeting_anchors:approvedAnchor(f)}),/READING_DISPLAY_GROUPS_INVALID/);
  }
  const supported=fixture();supported.facts.records[2].record.value.related_event_references=[];
  rebind(supported);
  assert.doesNotThrow(()=>createCombinedEventAccount({fact_account:supported.facts,source_account:supported.source,
    event_draft:supported.draft,meeting_anchors:approvedAnchor(supported)}));
});
test('resolver separates conflicting claims from readable draft claims without hiding their records',()=>{
  const f=fixture();
  f.draft.events[0].claims.push({text:'A second source-backed point.',references:[f.ref(1)]});
  const initial=build(f),event=initial.events[0];
  const account=createCombinedEventAccount({fact_account:f.facts,source_account:f.source,event_draft:f.draft,
    assessments:[{target_id:event.claims[0].claim_id,state:'CONFLICTING',assessment_id:'conflict'},
      {target_id:event.claims[1].claim_id,state:'SUPPORTED',assessment_id:'support'}]});
  const result=resolveCombinedEvent({event_account:account,fact_account:f.facts,event_id:event.event_id,
    expected_event_account_id:account.event_account_id});
  assert.equal(result.event.claims.length,1);
  assert.equal(result.held_claims.length,1);
  assert.equal(result.held_claims[0].checks.model.state,'CONFLICTING');
  assert.equal(result.event.claims[0].presentation.state,'DRAFT');
  assert.equal(result.event.presentation.membership.state,'DRAFT');
  assert.equal(result.event.claims[0].checks.human,'NOT_REVIEWED');
  assert.equal(result.records.length,1);
  assert.equal(account.events[0].claims.length,2);
});
test('conflicting or unresolved membership holds all claims while supported membership is still not human review',()=>{
  const f=fixture(),initial=build(f),event=initial.events[1];
  for(const state of ['CONFLICTING','UNRESOLVED','SUPPORTED']) {
    const account=createCombinedEventAccount({fact_account:f.facts,source_account:f.source,event_draft:f.draft,
      assessments:[{target_id:event.membership_id,state,assessment_id:'membership-review'},
        {target_id:event.claims[0].claim_id,state:'SUPPORTED',assessment_id:'claim-review'}]});
    const result=resolveCombinedEvent({event_account:account,fact_account:f.facts,event_id:event.event_id,
      expected_event_account_id:account.event_account_id});
    assert.equal(result.event.presentation.membership.state,state==='SUPPORTED'?'MODEL_SUPPORTED':'HELD');
    assert.equal(result.event.claims.length,state==='SUPPORTED'?1:0);
    assert.equal(result.held_claims.length,state==='SUPPORTED'?0:1);
    assert.equal(result.records.length,5);
    assert.equal(result.event.membership_checks.human,'NOT_REVIEWED');
    assert.equal(resolveCombinedEvent({event_account:account,fact_account:f.facts,event_id:initial.events[0].event_id,
      expected_event_account_id:account.event_account_id}).event.claims.length,1);
  }
});

test('conflicting or unresolved anchor and member facts hold membership despite supported event assessments',()=>{
  for(const state of ['CONFLICTING','UNRESOLVED'])for(const recordIndex of [1,2]) {
    const f=fixture();f.facts.records[recordIndex].checks.model={state,assessment_id:'fact-review'};
    rebind(f);
    const initial=build(f),event=initial.events[1];
    const account=createCombinedEventAccount({fact_account:f.facts,source_account:f.source,event_draft:f.draft,
      assessments:[{target_id:event.membership_id,state:'SUPPORTED',assessment_id:'membership-review'},
        {target_id:event.claims[0].claim_id,state:'SUPPORTED',assessment_id:'claim-review'}]});
    const result=resolveCombinedEvent({event_account:account,fact_account:f.facts,event_id:event.event_id,
      expected_event_account_id:account.event_account_id});
    assert.equal(result.event.presentation.membership.state,'HELD');
    assert.equal(result.event.claims.length,0);
    assert.equal(result.held_claims.length,1);
    assert.equal(result.records.length,5);
    assert.equal(account.events[0].presentation.membership.state,'DRAFT');
  }
});

test('a conflicting context fact holds only dependent claims and cannot inherit event-level support',()=>{
  for(const state of ['CONFLICTING','UNRESOLVED']) {
    const f=fixture();f.facts.records[0].checks.model={state,assessment_id:'context-fact-review'};
    f.draft.events[1].claims.push({text:'A claim relying on the proposal context.',references:[f.ref(1)]});
    rebind(f);
    const initial=build(f),event=initial.events[1];
    const account=createCombinedEventAccount({fact_account:f.facts,source_account:f.source,event_draft:f.draft,
      assessments:[{target_id:event.membership_id,state:'SUPPORTED',assessment_id:'membership-review'},
        ...event.claims.map(claim=>({target_id:claim.claim_id,state:'SUPPORTED',assessment_id:'claim-review'}))]});
    const result=resolveCombinedEvent({event_account:account,fact_account:f.facts,event_id:event.event_id,
      expected_event_account_id:account.event_account_id});
    assert.equal(result.event.presentation.membership.state,'MODEL_SUPPORTED');
    assert.deepEqual(result.event.claims.map(claim=>claim.claim_id),[event.claims[0].claim_id]);
    assert.equal(result.event.claims[0].presentation.state,'MODEL_SUPPORTED');
    assert.deepEqual(result.held_claims.map(claim=>claim.claim_id),[event.claims[1].claim_id]);
    assert.equal(result.records.length,5);
    assert.equal(result.records.find(row=>row.record_ref.record_id===id('candidate',1)).checks.model.state,state);
    assert.equal(account.events[0].presentation.membership.state,'HELD');
  }
});

test('human review of a source fact alone does not approve generated claims or event grouping',()=>{
  const f=fixture();f.facts.records[0].checks.human={state:'ACCEPTED',review_reference:'fact-review'};
  rebind(f);
  const event=build(f).events[0];
  assert.equal(event.presentation.membership.state,'DRAFT');
  assert.equal(event.claims[0].presentation.state,'DRAFT');
  assert.equal(event.membership_checks.human,'NOT_REVIEWED');
  assert.equal(event.claims[0].checks.human,'NOT_REVIEWED');
});

function nonMeetingFixture(anchorConcept='bid.proposal',memberConcept='negotiation.event',value={}) {
  const f=fixture();
  for(const [index,concept] of [[0,anchorConcept],[2,memberConcept]]) {
    f.facts.records[index].record_ref.concept_id=concept;
    f.facts.records[index].record.concept_id=concept;
  }
  f.facts.records[2].record.value=value;
  f.draft.events=[{anchor:f.ref(1),members:[f.ref(3)],context:[],
    claims:[{text:'A proposed event component.',references:[f.ref(1),f.ref(3)]}]}];
  rebind(f);
  return f;
}
function explicitLink(f,relation='PROPOSAL_COMPONENT') {
  const link={fact_account_id:f.facts.account_id,anchor:f.ref(1),member:f.ref(3),relation};
  return {membership_links:[link],assessments:[{
    target_id:contentId('combined-event-membership-link',link),state:'SUPPORTED',assessment_id:'source-check'}]};
}
function buildLinked(f,proof=explicitLink(f)) {
  return createCombinedEventAccount({fact_account:f.facts,source_account:f.source,event_draft:f.draft,...proof});
}
const exactReference=(concept,number=1)=>({kind:'CANDIDATE',candidate_id:id('candidate',number),
  concept_id:concept,evidence_span_id:id('evidence-span',number)});

function recurringAdviceFixture(){
 const f=nonMeetingFixture('adviser.advice','adviser.advice');
 const value={advice_date:null,relative_time:'During the go-shop period',recipient:'Company',subject:'Regular go-shop updates',
  disclosed_substance:null,meeting_reference:null,substance_disclosure:'ADVICE_REPORTED_ONLY',
  occurrence_scope:'RECURRING_ACTIVITY',attribution_mode:'JOINT_ATTRIBUTION'};
 f.facts.records[0].record.value={...value,adviser:'A',joint_attributors:['B']};
 f.facts.records[2].record.value={...value,adviser:'B',joint_attributors:['A']};
 f.facts.records[2].selected_evidence_span_ids=[id('evidence-span',1)];
 f.facts.records[2].record.evidence_span_ids=[id('evidence-span',1)];
 f.draft.events[0].members=[{record_ref:f.ref(3).record_ref,evidence_span_ids:[id('evidence-span',1)]}];
 f.draft.events[0].claims=[];
 rebind(f);return f;
}
function recurringProof(f){
 const link={fact_account_id:f.facts.account_id,anchor:f.draft.events[0].anchor,member:f.draft.events[0].members[0],relation:'EVENT_COMPONENT'};
 return {membership_links:[link],assessments:[{target_id:contentId('combined-event-membership-link',link),state:'SUPPORTED',assessment_id:'checked-recurring-source'}]};
}
test('checked reciprocal recurring advice shares one activity without changing original values',()=>{
 const f=recurringAdviceFixture(),before=structuredClone(f.facts);
 const out=buildLinked(f,recurringProof(f));assert.equal(out.events[0].members.length,2);
 assert.deepEqual(f.facts,before);assert.equal(out.events[0].membership_checks.human,'NOT_REVIEWED');
 assert.throws(()=>build(f),/MEMBERSHIP_PROOF_REQUIRED/);
});
test('recurring advice refuses foreign scope, source, participant, held and individual activity',()=>{
 for(const change of [
  f=>{f.facts.records[2].record.value.occurrence_scope='INDIVIDUAL_EVENT';},
  f=>{f.facts.records[2].record.value.recipient='Other company';},
  f=>{f.facts.records[2].record.value.subject='Different subject';},
  f=>{f.facts.records[2].record.value.relative_time='Later';},
  f=>{f.facts.records[2].record.value.joint_attributors=['C'];},
  f=>{f.facts.records[2].record.value.joint_attributors=['A','A'];},
  f=>{f.facts.records[2].record.value.adviser='A';},
  f=>{f.facts.records[2].checks.model.state='UNRESOLVED';},
  f=>{f.facts.records[2].record.value.meeting_reference={kind:'CANDIDATE'};},
  f=>{f.facts.records[2].selected_evidence_span_ids=[id('evidence-span',3)];f.draft.events[0].members[0].evidence_span_ids=[id('evidence-span',3)];}
 ]){const f=recurringAdviceFixture();change(f);rebind(f);assert.throws(()=>buildLinked(f,recurringProof(f)),/RECURRING_ADVICE/);}
});

test('only revised-bid and engagement-fee typed references provide non-meeting membership proof',()=>{
  for(const [anchor,member,field] of [['bid.proposal','bid.change','revised_bid_reference'],
    ['adviser.engagement','adviser.fee','engagement_reference']]) {
    const f=nonMeetingFixture(anchor,member,{[field]:exactReference(anchor)});
    const account=build(f);
    assert.equal(account.events[0].members.length,2);
    assert.equal(account.events[0].presentation.membership.state,'DRAFT');
    assert.equal(account.events[0].membership_checks.human,'NOT_REVIEWED');
    assert.deepEqual(account.events[0].members.map(row=>row.record_ref),[f.ref(1).record_ref,f.ref(3).record_ref]);
  }
  for(const [member,value] of [
    ['bid.change',{prior_bid_reference:exactReference('bid.proposal')}],
    ['exclusivity.request',{related_bid_reference:exactReference('bid.proposal')}],
    ['process.consideration_calculation',{related_event_references:[exactReference('bid.proposal')]}],
    ['negotiation.event',{related_event_references:[exactReference('bid.proposal')]}]
  ])assert.throws(()=>build(nonMeetingFixture('bid.proposal',member,value)),/MEMBERSHIP_PROOF_REQUIRED/);
});

test('typed non-meeting proof rejects wrong, historical, ambiguous and conflicting-date targets',()=>{
  for(const change of [
    f=>{f.facts.records[2].record.value.revised_bid_reference.candidate_id=id('candidate',7);},
    f=>{f.facts.records[2].record.value.revised_bid_reference.evidence_span_id=id('evidence-span',99);},
    f=>{f.source.dated_occurrences[2].timing.sort_key='2025-06-04';},
    f=>{f.facts.records[2].record.value.revised_bid_reference={kind:'SOURCE_ANCHOR',concept_id:'bid.proposal',
      evidence_span_id:id('evidence-span',1)};
      f.facts.records[6].record_ref.concept_id='bid.proposal';f.facts.records[6].record.concept_id='bid.proposal';
      f.facts.records[6].selected_evidence_span_ids=[id('evidence-span',1)];
      f.facts.records[6].record.evidence_span_ids=[id('evidence-span',1)];}
  ]) {
    const f=nonMeetingFixture('bid.proposal','bid.change',{revised_bid_reference:exactReference('bid.proposal')});
    change(f);rebind(f);
    assert.throws(()=>build(f),/MEMBERSHIP_(TYPED_TARGET_INVALID|DATE_CONFLICT)/);
  }
  const f=nonMeetingFixture('bid.proposal','bid.change',{revised_bid_reference:{
    kind:'SOURCE_ANCHOR',concept_id:'bid.proposal',evidence_span_id:id('evidence-span',1)}});
  assert.doesNotThrow(()=>build(f));
});

test('a non-meeting engagement decision requires reviewed component proof',()=>{
  const make=()=>nonMeetingFixture('governance.decision','adviser.engagement',{
    adviser:'Bank A',related_event_reference:exactReference('governance.decision')});
  const f=make();
  assert.throws(()=>build(f),/MEMBERSHIP_PROOF_REQUIRED/);
  const proof=explicitLink(f,'EVENT_COMPONENT');
  const result=buildLinked(f,proof);
  assert.equal(result.events[0].members.length,2);
  assert.equal(result.events[0].membership_checks.human,'NOT_REVIEWED');
  assert.equal(result.events[0].presentation.membership.state,'DRAFT');
  const unreviewed=structuredClone(proof);unreviewed.assessments=[];
  assert.throws(()=>buildLinked(f,unreviewed),/MEMBERSHIP_LINK_NOT_SUPPORTED/);
  const dated=make();dated.source.dated_occurrences[2].timing.sort_key='2025-06-04';rebind(dated);
  assert.throws(()=>buildLinked(dated,explicitLink(dated,'EVENT_COMPONENT')),/MEMBERSHIP_DATE_CONFLICT/);
  const meeting=make();meeting.facts.records[2].record.value.meeting_reference=exactReference('meeting.occurrence',2);rebind(meeting);
  assert.throws(()=>buildLinked(meeting,explicitLink(meeting,'EVENT_COMPONENT')),/MEMBERSHIP_TYPED_TARGET_INVALID/);
});

test('contact, exclusivity and valuation episodes require explicit supported membership',()=>{
  for(const [anchor,member,relation] of [
    ['contact.event','negotiation.event','EVENT_COMPONENT'],
    ['exclusivity.entered','exclusivity.term','AGREEMENT_TERM'],
    ['process.consideration_calculation','process.consideration_calculation','EVENT_COMPONENT']
  ]) {
    const f=nonMeetingFixture(anchor,member,{});
    assert.throws(()=>build(f),/MEMBERSHIP_PROOF_REQUIRED/);
    assert.equal(buildLinked(f,explicitLink(f,relation)).events[0].members.length,2);
    const wrong=explicitLink(f,relation==='EVENT_COMPONENT'?'AGREEMENT_TERM':'EVENT_COMPONENT');
    assert.throws(()=>buildLinked(f,wrong),/MEMBERSHIP_PROOF_REQUIRED/);
    const meeting=nonMeetingFixture(anchor,'meeting.attendance',{});
    assert.throws(()=>buildLinked(meeting,explicitLink(meeting,relation)),/NON_MEETING_MEMBER_INVALID/);
  }
});

test('aggregate activity requires checked component links without weakening date or meeting ownership',()=>{
  const f=nonMeetingFixture('process.aggregate_activity','negotiation.event',{});
  const before=structuredClone(f.facts);
  assert.throws(()=>build(f),/MEMBERSHIP_PROOF_REQUIRED/);
  const account=buildLinked(f,explicitLink(f,'EVENT_COMPONENT'));
  assert.equal(account.events[0].members.length,2);
  assert.equal(account.events[0].presentation.membership.state,'DRAFT');
  assert.deepEqual(f.facts,before);
  const unrelated=explicitLink(f,'EVENT_COMPONENT');
  unrelated.membership_links[0].member=f.ref(7);
  unrelated.assessments[0].target_id=contentId('combined-event-membership-link',unrelated.membership_links[0]);
  assert.throws(()=>buildLinked(f,unrelated),/MEMBERSHIP_PROOF_REQUIRED/);
  for(const state of ['UNRESOLVED','CONFLICTING']) {
    const proof=explicitLink(f,'EVENT_COMPONENT');proof.assessments[0].state=state;
    assert.throws(()=>buildLinked(f,proof),/MEMBERSHIP_LINK_NOT_SUPPORTED/);
  }
  for(const member of ['meeting.occurrence','meeting.attendance']) {
    const changed=nonMeetingFixture('process.aggregate_activity',member,{});
    assert.throws(()=>buildLinked(changed,explicitLink(changed,'EVENT_COMPONENT')),/NON_MEETING_MEMBER_INVALID/);
  }
  const typed=nonMeetingFixture('process.aggregate_activity','governance.decision',{
    related_event_references:[exactReference('meeting.occurrence',2)]});
  assert.throws(()=>buildLinked(typed,explicitLink(typed,'EVENT_COMPONENT')),/MEMBERSHIP_TYPED_TARGET_INVALID/);
  const dated=nonMeetingFixture('process.aggregate_activity','negotiation.event',{});
  dated.source.dated_occurrences[2].timing.sort_key='2025-06-04';rebind(dated);
  assert.throws(()=>buildLinked(dated,explicitLink(dated,'EVENT_COMPONENT')),/MEMBERSHIP_DATE_CONFLICT/);
});

test('exclusivity requests and proposed changes retain checked event ownership without implying entry',()=>{
  for(const anchor of ['exclusivity.request','exclusivity.proposed_term_change']) {
    const make=()=>nonMeetingFixture(anchor,'process.consideration_calculation',{});
    const f=make(),before=structuredClone(f.facts);
    assert.throws(()=>build(f),/MEMBERSHIP_PROOF_REQUIRED/);
    const account=buildLinked(f,explicitLink(f,'EVENT_COMPONENT'));
    assert.equal(account.events[0].anchor.record_ref.concept_id,anchor);
    assert.equal(account.events[0].members.length,2);
    assert.equal(account.events[0].membership_checks.human,'NOT_REVIEWED');
    assert.deepEqual(f.facts,before);
    assert.throws(()=>buildLinked(f,explicitLink(f,'AGREEMENT_TERM')),/MEMBERSHIP_PROOF_REQUIRED/);
    const held=explicitLink(f,'EVENT_COMPONENT');held.assessments[0].state='UNRESOLVED';
    assert.throws(()=>buildLinked(f,held),/MEMBERSHIP_LINK_NOT_SUPPORTED/);
    const dated=make();dated.source.dated_occurrences[2].timing.sort_key='2025-06-04';rebind(dated);
    assert.throws(()=>buildLinked(dated,explicitLink(dated,'EVENT_COMPONENT')),/MEMBERSHIP_DATE_CONFLICT/);
    const meeting=nonMeetingFixture(anchor,'meeting.attendance',{});
    assert.throws(()=>buildLinked(meeting,explicitLink(meeting,'EVENT_COMPONENT')),/NON_MEETING_MEMBER_INVALID/);
    const typed=nonMeetingFixture(anchor,'governance.decision',{
      related_event_references:[exactReference('meeting.occurrence',2)]});
    assert.throws(()=>buildLinked(typed,explicitLink(typed,'EVENT_COMPONENT')),/MEMBERSHIP_TYPED_TARGET_INVALID/);
  }
});

test('explicit source-checked links support proposal, counterproposal, agreement and material-event components',()=>{
  for(const [anchor,relation] of [['bid.proposal','PROPOSAL_COMPONENT'],['negotiation.event','PROPOSAL_COMPONENT'],
    ['process.signing','AGREEMENT_TERM'],['process.material_event','EVENT_COMPONENT']]) {
    const f=nonMeetingFixture(anchor),proof=explicitLink(f,relation);
    const original={facts:f.facts,source:f.source,draft:f.draft,proof},before=structuredClone(original);
    const account=buildLinked(f,proof),event=account.events[0];
    assert.equal(event.membership_links[0].link_id,proof.assessments[0].target_id);
    assert.equal(event.membership_links[0].checks.model.state,'SUPPORTED');
    assert.equal(event.membership_links[0].checks.human,'NOT_REVIEWED');
    assert.equal(event.presentation.membership.state,'DRAFT');
    assert.equal(event.claims[0].presentation.state,'DRAFT');
    assert.equal(event.membership_id,contentId('combined-event-membership',{
      fact_account_id:f.facts.account_id,event_id:event.event_id,anchor:event.anchor,members:event.members,
      context:event.context,membership_link_ids:[event.membership_links[0].link_id]}));
    assert.deepEqual(original,before);
    assert.equal(resolveCombinedEvent({event_account:account,fact_account:f.facts,event_id:event.event_id,
      expected_event_account_id:account.event_account_id}).records.length,2);
  }
});

test('explicit links require supported assessments and cannot be reused for changed content',()=>{
  const f=nonMeetingFixture(),proof=explicitLink(f);
  for(const state of ['CONFLICTING','UNRESOLVED',null]) {
    const changed=structuredClone(proof);
    if(state)changed.assessments[0].state=state;else changed.assessments=[];
    assert.throws(()=>buildLinked(f,changed),/MEMBERSHIP_LINK_NOT_SUPPORTED/);
  }
  const changed=structuredClone(proof);changed.assessments[0].target_id=id('combined-event-membership-link',99);
  assert.throws(()=>buildLinked(f,changed),/ASSESSMENT_BINDING_INVALID/);
  const foreign=structuredClone(proof);foreign.membership_links[0].member.evidence_span_ids=[id('evidence-span',1)];
  assert.throws(()=>buildLinked(f,foreign),/EVIDENCE_OUTSIDE_FACT/);
  const wrongRelation=explicitLink(f,'EVENT_COMPONENT');
  assert.throws(()=>buildLinked(f,wrongRelation),/MEMBERSHIP_PROOF_REQUIRED/);
  const oldAccount=buildLinked(f,proof);
  f.facts.records[2].record_ref.selected_revision_id=id('revision',99);
  f.facts.records[2].record.selected_revision_id=id('revision',99);
  f.draft.events[0].members=[f.ref(3)];f.draft.events[0].claims[0].references=[f.ref(1),f.ref(3)];rebind(f);
  assert.throws(()=>buildLinked(f,proof),/MEMBERSHIP_LINK_INVALID/);
  const fresh=buildLinked(f,explicitLink(f));
  assert.notEqual(fresh.events[0].membership_id,oldAccount.events[0].membership_id);
});

test('explicit support cannot override a typed owner by choosing a different anchor concept',()=>{
  const decision=nonMeetingFixture('bid.proposal','governance.decision',{
    related_event_references:[exactReference('meeting.occurrence',2)]});
  assert.throws(()=>buildLinked(decision),/MEMBERSHIP_TYPED_TARGET_INVALID/);
  const fee=nonMeetingFixture('bid.proposal','adviser.fee',{
    engagement_reference:exactReference('adviser.engagement',7)});
  fee.facts.records[6].record_ref.concept_id='adviser.engagement';
  fee.facts.records[6].record.concept_id='adviser.engagement';rebind(fee);
  assert.throws(()=>buildLinked(fee),/MEMBERSHIP_TYPED_TARGET_INVALID/);
  const change=nonMeetingFixture('process.material_event','bid.change',{
    revised_bid_reference:exactReference('bid.proposal',7)});
  change.facts.records[6].record_ref.concept_id='bid.proposal';
  change.facts.records[6].record.concept_id='bid.proposal';rebind(change);
  assert.throws(()=>buildLinked(change,explicitLink(change,'EVENT_COMPONENT')),/MEMBERSHIP_TYPED_TARGET_INVALID/);
  decision.draft.events[0].members=[];decision.draft.events[0].context=[decision.ref(3)];
  assert.doesNotThrow(()=>build(decision));
});

test('non-meeting grouping cannot absorb attendance and conflicting members still hold supported links',()=>{
  const attendance=nonMeetingFixture('bid.proposal','meeting.attendance');
  assert.throws(()=>buildLinked(attendance),/NON_MEETING_MEMBER_INVALID/);
  const meeting=nonMeetingFixture('process.signing','meeting.occurrence');
  assert.throws(()=>buildLinked(meeting,explicitLink(meeting,'AGREEMENT_TERM')),/NON_MEETING_MEMBER_INVALID/);
  const f=nonMeetingFixture();f.facts.records[2].checks.model={state:'CONFLICTING',assessment_id:'fact-conflict'};rebind(f);
  const account=buildLinked(f),event=account.events[0];
  assert.equal(event.presentation.membership.state,'HELD');
  const resolved=resolveCombinedEvent({event_account:account,fact_account:f.facts,event_id:event.event_id,
    expected_event_account_id:account.event_account_id});
  assert.equal(resolved.event.claims.length,0);assert.equal(resolved.records.length,2);
});

test('shared NDA terms remain context for distinct signings rather than being owned twice',()=>{
  const f=nonMeetingFixture('process.signing','confidentiality.standstill_terms',{
    parties:['Metsera','Party 1','Party 2'],contained_standstill_provisions:false});
  f.facts.records[1].record_ref.concept_id='process.signing';f.facts.records[1].record.concept_id='process.signing';
  f.draft.events=[1,2].map(number=>({anchor:f.ref(number),members:[],context:[f.ref(3)],
    claims:[{text:'The applicable confidentiality agreement had no standstill.',references:[f.ref(number),f.ref(3)]}]}));
  rebind(f);
  const account=build(f);
  assert.deepEqual(account.events.map(event=>event.members.length),[1,1]);
  assert(account.events.every(event=>event.context[0].record_ref.record_id===id('candidate',3)));
  assert(account.unassigned_fact_refs.some(ref=>ref.record_id===id('candidate',3)));
  for(const event of f.draft.events){event.members=[f.ref(3)];event.context=[];}
  assert.throws(()=>buildLinked(f,explicitLink(f,'AGREEMENT_TERM')),/MEMBERSHIP_DUPLICATE/);
});
