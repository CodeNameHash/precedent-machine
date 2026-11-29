'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {createCombinedEventAccount}=require('../lib/server/combined-event-account');
const {applyReviewedGroupingOwnershipAmendment:apply}=require('../lib/server/combined-grouping-ownership-amendment');
const {buildCombinedReadingGenerationRequest}=require('../lib/server/combined-reading-generation');
const id=(kind,n)=>kind+':'+n.toString(16).padStart(64,'0');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const clone=x=>structuredClone(x);
function seal(value,key,kind){delete value[key];value[key]=contentId(kind,value);return value;}
function fixture() {
  const specs=[
    ['meeting.occurrence','2024-07-10','The Board held a meeting on July 10.'],
    ['meeting.occurrence','2024-07-12','The July 10 Meeting resumed on July 12.'],
    ['process.material_event','2024-07-12','In executive session, the Board continued discussing the Projections.'],
    ['bid.proposal','2024-09-25','Thoma Bravo/Sophos submitted an updated indication of interest for $7.50 per share.'],
    ['bid.change','2024-09-25','Thoma Bravo/Sophos had not increased its offer price in the updated indication.'],
    ['meeting.occurrence','2024-10-18','Also on October 18, 2024, the Board held a meeting.'],
    ['governance.decision','2024-10-18','At the meeting, the Board directed representatives to ask for the best and final offer.'],
    ['meeting.occurrence','2024-10-20','Also on October 20, 2024, the Board held a meeting.'],
    ['governance.decision','2024-10-20','After considering the foregoing and taking into consideration the additional factors described under “Recommendation of the Board; Reasons for the Merger,” the Board unanimously adopted resolutions (i) determining that the Merger Agreement and the Transactions, including the Merger, are advisable, fair\nto, and in the best interests of the Company and the Company’s stockholders, (ii) approving the Merger Agreement and the Transactions, including the Merger, and declaring that the Merger Agreement and the Transactions, including the Merger, are advisable, fair to and in the best interests of the Company and the Company’s stockholders, (iii) directing that the Merger Agreement be submitted to the Company’s stockholders for its adoption and (iv) resolving to recommend that the Company’s stockholders adopt the Merger Agreement and approve the Merger in accordance with the DGCL.'],
  ];
  const canonical_bytes=Buffer.from(specs.map(row=>row[2]).join('\n')),document_id='a'.repeat(64);let offset=0;
  const source_units=specs.flatMap(row=>row[2].split('\n')).map((text,index)=>{const start_byte=offset;offset+=Buffer.byteLength(text);
    const unit={index,source_unit_id:id('source-unit',index+1),document_id,start_byte,end_byte:offset,text,text_sha256:sha(text)};offset++;return unit;});
  const records=specs.map(([concept,date],index)=>{
    const reference={occurrence_id:id('occurrence',index+1),concept_id:concept,record_kind:'DRAFT_PROPOSAL',
      record_id:id('candidate',index+1),selected_revision_id:id('revision',index+1)};
    const value={event_date:date,relative_time:concept==='meeting.occurrence'?null:'At the meeting'};
    if(concept==='bid.proposal')Object.assign(value,{bidder:'Thoma Bravo/Sophos',proposal_date:date,consideration:'$7.50 cash',relative_time:null});
    if(concept==='bid.change')Object.assign(value,{change_date:date,revised_bid_reference:null,relative_time:null});
    return {record_ref:reference,record:{...reference,value,evidence_span_ids:[id('evidence-span',index+1)],later_revisions:[]},
      selected_evidence_span_ids:[id('evidence-span',index+1)],checks:{structural:{state:'PASS'},model:{state:'NOT_CHECKED'},human:{state:'NOT_REVIEWED'}}};
  });
  records[8].record.evidence_span_ids.push(id('evidence-span',10));
  records[8].selected_evidence_span_ids.push(id('evidence-span',10));
  records[2].record.value.related_event_references=[0,1].map(index=>({kind:'CANDIDATE',candidate_id:records[index].record_ref.record_id,
    concept_id:'meeting.occurrence',evidence_span_id:id('evidence-span',index+1)}));
  const source_account={schema:'storylines-ordinary-chronological-account/1.0.0',scope_kind:'ANALYSIS_RUN',
    read_scope:{analysis_run_id:id('analysis-run',1)},analysis_snapshot_id:id('analysis-snapshot',1),
    record_count:records.length,occurrence_count:records.length,uncertain_occurrences:[],
    dated_occurrences:records.map((row,index)=>({occurrence_id:row.record_ref.occurrence_id,
      timing:{state:'EXACT_DATE',sort_key:specs[index][1]},records:[row.record]}))};
  const fact_account=seal({schema:'storylines-combined-fact-account/1.0.0',
    source_account_id:contentId('ordinary-chronological-account',source_account),source_binding:{analysis_snapshot_id:source_account.analysis_snapshot_id,
      document_id,canonical_sha256:sha(canonical_bytes),background_range:{start_byte:0,end_byte:canonical_bytes.length,
        text_sha256:sha(canonical_bytes),source_unit_ids:source_units.map(unit=>unit.source_unit_id)}},records,held_records:[],
    coverage:{source_examination:'NOT_ESTABLISHED'},evidence_catalog:source_units.map((unit,index)=>({
      evidence_span_id:id('evidence-span',index+1),document_id,source_unit_id:unit.source_unit_id,
      start_byte:unit.start_byte,end_byte:unit.end_byte,quotation:unit.text}))},'account_id','combined-fact-account');
  const ref=index=>({record_ref:clone(records[index].record_ref),evidence_span_ids:clone(records[index].selected_evidence_span_ids)});
  const event_draft={fact_account_id:fact_account.account_id,events:[0,1,3,5,7].map(index=>({anchor:ref(index),members:[],
    context:index===1?[ref(2)]:index===0?[ref(6)]:[],claims:[]}))};
  const event_account=createCombinedEventAccount({fact_account,source_account,event_draft});
  const prior_preparation=seal({event_account,event_draft,membership_links:[],assessments:[],meeting_anchors:null,
    unassigned_record_ids:[2,4,6,8].map(index=>records[index].record_ref.record_id)},'preparation_id','combined-reviewed-grouping-packet-preparation');
  const prior_outcomes=records.map((row,index)=>({record_ref:clone(row.record_ref),disposition:[2,4,6,8].includes(index)?'CONTEXT':'SEPARATE',
    owner_record_id:null,decision_id:id('decision',index+1),review_id:id('review',1),review_state:'SUPPORTED',
    context_anchor_record_ids:index===2?[records[1].record_ref.record_id]:index===6?[records[0].record_ref.record_id]:[],reason:'Earlier review',withheld_reason:null}));
  const quote=index=>{const e=fact_account.evidence_catalog[index];return {record_id:records[index].record_ref.record_id,
    evidence_span_id:e.evidence_span_id,source_unit_id:e.source_unit_id,quotation:e.quotation};};
  const review=seal({schema:'combined-grouping-ownership-review/1',fact_account_id:fact_account.account_id,
    prior_preparation_id:prior_preparation.preparation_id,prior_preparation_sha256:'b'.repeat(64),reviewer_kind:'AGENT_SOURCE_REVIEW',
    human_review:'NOT_REVIEWED',fact_acceptance:false,changes:[[2,1],[4,3],[6,5],[8,7]].map(([child,owner])=>({
      member:clone(records[child].record_ref),owner:clone(records[owner].record_ref),prior_outcome:clone(prior_outcomes[child]),
      state:'SUPPORTED',rationale:'Source review identifies this event, not historical context.',evidence:[quote(child),
        ...(child===8?[{...quote(child),evidence_span_id:id('evidence-span',10),source_unit_id:source_units[9].source_unit_id,quotation:source_units[9].text}]:[]),quote(owner)]}))},
  'review_id','combined-grouping-ownership-review');
  return {fact_account,source_account,source_units,canonical_bytes,prior_preparation,prior_preparation_sha256:'b'.repeat(64),prior_outcomes,review};
}
test('reviewed additions preserve facts and unrelated context, with new membership identities',()=>{
  const f=fixture(),before=JSON.stringify(f),result=apply(f);
  assert.equal(JSON.stringify(f),before);assert.equal(result.receipt.history.length,4);
  assert.equal(result.preparation.event_account.events.length,5);
  assert.deepEqual(result.preparation.event_account.events[0],f.prior_preparation.event_account.events[0]);
  for(const [child,owner] of [[3,2],[5,4],[7,6],[9,8]]) {
    const event=result.preparation.event_account.events.find(row=>row.anchor.record_ref.record_id===id('candidate',owner));
    assert(event.members.some(row=>row.record_ref.record_id===id('candidate',child)));
    assert(!event.context.some(row=>row.record_ref.record_id===id('candidate',child)));
    assert.equal(event.membership_checks.model.state,'NOT_CHECKED');
  }
  assert.equal(result.receipt.provider_calls,0);assert.equal(result.receipt.fact_acceptance,false);
  assert.equal(result.preparation.meeting_anchors.anchors.length,3);
  const resolution=result.preparation.event_account.events.find(row=>row.anchor.record_ref.record_id===id('candidate',8));
  assert.deepEqual(resolution.members.find(row=>row.record_ref.record_id===id('candidate',9)).evidence_span_ids,
    [id('evidence-span',9),id('evidence-span',10)]);
  const request=buildCombinedReadingGenerationRequest({...f,event_account:result.preparation.event_account,
    event_ids:[resolution.event_id]});
  for(const index of [8,9])assert(JSON.stringify(request).includes(f.source_units[index].text));
});
test('a coherent historical owner and its own evidence still cannot replace the resumed session',()=>{
  const f=fixture(),change=f.review.changes[0],e=f.fact_account.evidence_catalog[0];
  change.owner=clone(f.fact_account.records[0].record_ref);
  change.evidence[1]={record_id:change.owner.record_id,evidence_span_id:e.evidence_span_id,
    source_unit_id:e.source_unit_id,quotation:e.quotation};
  seal(f.review,'review_id','combined-grouping-ownership-review');
  assert.throws(()=>apply(f),/ORDINARY_READING_DISPLAY_GROUPS_INVALID/);
});
function rebuildParent(f) {
  const p=f.prior_preparation;
  p.event_account=createCombinedEventAccount({fact_account:f.fact_account,source_account:f.source_account,
    event_draft:p.event_draft,membership_links:p.membership_links,assessments:p.assessments,meeting_anchors:p.meeting_anchors});
  seal(p,'preparation_id','combined-reviewed-grouping-packet-preparation');
  f.review.prior_preparation_id=p.preparation_id;
  seal(f.review,'review_id','combined-grouping-ownership-review');
}
test('held membership is refused and independent claim holds survive changed membership IDs',()=>{
  const f=fixture(),p=f.prior_preparation;
  p.assessments.push({target_id:p.event_account.events[1].membership_id,state:'UNRESOLVED',assessment_id:'existing-hold'});
  rebuildParent(f);assert.throws(()=>apply(f),/Held event membership/);
  const g=fixture(),q=g.prior_preparation;
  q.event_draft.events[1].claims=[{text:'A disputed description.',references:[clone(q.event_draft.events[1].anchor)]}];
  rebuildParent(g);
  const oldClaim=q.event_account.events[1].claims[0].claim_id;
  q.assessments.push({target_id:oldClaim,state:'CONFLICTING',assessment_id:'existing-claim-hold'});
  rebuildParent(g);
  const result=apply(g),claim=result.preparation.event_account.events[1].claims[0];
  assert.notEqual(claim.claim_id,oldClaim);assert.equal(claim.presentation.state,'HELD');
  assert.equal(claim.checks.model.assessment_id,'existing-claim-hold');
});
test('stale parent, review, old outcome and selected evidence cannot be applied',()=>{
  for(const change of [
    f=>f.prior_preparation_sha256='c'.repeat(64),
    f=>f.review.changes[0].owner=clone(f.fact_account.records[0].record_ref),
    f=>f.prior_outcomes[2].reason='Changed old decision',
    f=>f.review.changes[0].evidence[0].quotation+=' invented',
    f=>f.review.changes[0].member.selected_revision_id=id('revision',99),
    f=>f.canonical_bytes=Buffer.from('changed source'),
    f=>f.source_units[0].text='changed passage',
  ]) {const f=fixture();change(f);assert.throws(()=>apply(f));}
});
test('even a newly reviewed amendment cannot duplicate children or omit endpoint evidence',()=>{
  for(const change of [
    f=>f.review.changes.push(clone(f.review.changes[0])),
    f=>f.review.changes[0].evidence.pop(),
    f=>f.review.changes[0].evidence.shift(),
    f=>f.review.changes[0].evidence[0].quotation+=' invented',
    f=>f.review.changes[0].owner=clone(f.fact_account.records[0].record_ref),
    f=>f.review.human_review='APPROVED',
  ]) {const f=fixture();change(f);seal(f.review,'review_id','combined-grouping-ownership-review');assert.throws(()=>apply(f));}
});
