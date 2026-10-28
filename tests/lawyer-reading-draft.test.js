'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {inspectLawyerReadingDraft,eventSourceIndices}=require('../lib/storylines/lawyer-reading-draft');
const {readingFixture}=require('./fixtures/lawyer-reading-account.cjs');
test('the complete typed draft retains its citations without changing input',()=>{
  const {draft}=readingFixture();const before=JSON.stringify(draft);
  assert.deepEqual(inspectLawyerReadingDraft(draft,3),[]);
  assert.deepEqual(eventSourceIndices(draft.events[2]),[1,2]);
  assert.equal(JSON.stringify(draft),before);
});
test('malformed data returns issues instead of crashing the reader',()=>{
  const changes=[d=>{d.events[0].related={};},d=>{delete d.events[0].id;d.events[0].related=[null];},
    d=>{d.events[2].card.attendees=[null];},d=>{d.events[1].card.terms={};},
    d=>{d.events[0]=null;},d=>{d.coverage=[null];},d=>{d.events[1].detail.terms=[null];}];
  for(const change of changes){const {draft}=readingFixture();change(draft);assert.ok(inspectLawyerReadingDraft(draft,3).length>0);}
});
test('cross-event detail links, bad dates and foreign source passages cannot pass',()=>{
  for(const change of [d=>{d.events[2].card.determinations[0].record_ids=['proposal-price'];},
    d=>{d.events[0].date.start='2025-02-30';},d=>{d.events[0].source_units=[3];},
    d=>{d.events[2].related[0].event_id='missing';},d=>{d.events[2].card.determinations[0].condition.operator='WHATEVER';},
    d=>{d.events[0].card.standstill=true;},d=>{d.events[1].card.partyLabel='TO';}]) {
    const {draft}=readingFixture();change(draft);assert.ok(inspectLawyerReadingDraft(draft,3).length>0);
  }
});
test('coverage includes contextual links and duplicates are rejected',()=>{
  const {draft}=readingFixture();draft.coverage[1].events=['proposal'];
  assert.match(JSON.stringify(inspectLawyerReadingDraft(draft,3)),/Passage 1 must include board/);
  draft.coverage[1].events.push('board');draft.events[2].related.push({...draft.events[2].related[0]});
  assert.match(JSON.stringify(inspectLawyerReadingDraft(draft,3)),/Duplicate related-event/);
});
test('irrelevant card fields do not become unvalidated citations',()=>{
  const {draft}=readingFixture();draft.events[2].card.terms={};
  draft.events[0].card.attendees={};draft.events[1].card.attendees=[null];
  assert.deepEqual(inspectLawyerReadingDraft(draft,3),[]);
  assert.deepEqual(eventSourceIndices(draft.events[2]),[1,2]);
});
test('the visible word target is indicative while the detail limit remains enforced',()=>{
  let {draft}=readingFixture();draft.events[2].card.assessment='word '.repeat(2401);
  assert.deepEqual(inspectLawyerReadingDraft(draft,3),[]);
  ({draft}=readingFixture());draft.events[2].detail.discussion[0].text='a '.repeat(5001);
  assert.match(JSON.stringify(inspectLawyerReadingDraft(draft,3)),/5,000/);
});

test('shared detailed accounts retain a bounded larger detail budget',()=>{
  const {draft}=readingFixture();draft.events[2].detail.discussion[0].text='a '.repeat(6000);
  assert.match(JSON.stringify(inspectLawyerReadingDraft(draft,3)),/5,000/);
  assert.deepEqual(inspectLawyerReadingDraft(draft,3,{detailWordLimit:15000}),[]);
  draft.events[2].card.assessment='a '.repeat(2401);
  assert.deepEqual(inspectLawyerReadingDraft(draft,3,{detailWordLimit:15000}),[]);
  draft.events[2].timeline_visibility='DETAIL_ONLY';
  assert.deepEqual(inspectLawyerReadingDraft(draft,3,{detailWordLimit:15000}),[]);
  draft.events[2].timeline_visibility='HIDDEN';
  assert.match(JSON.stringify(inspectLawyerReadingDraft(draft,3,{detailWordLimit:15000})),/detail-only/);
  assert.throws(()=>inspectLawyerReadingDraft(draft,3,{detailWordLimit:Infinity}),/DETAIL_WORD_LIMIT_INVALID/);
});
