'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {reviewedAdviceList}=require('../lib/storylines/reviewed-advice-list');
const review=require('../server-data/metsera-aug12-open-items-review.json');
function fixture(){return {schema:'combined-event-detail/1',detail_id:review.detail_id,event:{event_id:review.event_id,kind:'BOARD'},
  binding:{reading_revision:review.reading_revision},display_claims:[structuredClone(review.claim)],
  board:{advice:[structuredClone(review.record)]},fallback:{owned_records:[structuredClone(review.record)]},
  evidence_bank:[structuredClone(review.evidence)]};}
test('six literal open items preserve joint attribution, proposal scope and full fee conditions',()=>{
  const detail=fixture(),before=structuredClone(detail),list=reviewedAdviceList(detail,review);
  assert.equal(list.items.length,6);assert.match(list.introduction,/Management, Board members and Paul, Weiss/);
  assert.match(list.introduction,/Party 2’s August 11 proposal letter/);
  assert.match(list.items[4],/3\.9%.*fully diluted equity value to be paid.*customary circumstances.*recommendation/);
  assert.match(list.items[5],/over a month/);assert.deepEqual(detail,before);
});
test('changed claim, record, evidence, owner, held fields and version retain original display',()=>{
  for(const mutate of [d=>{d.detail_id='stale';},d=>{d.binding.reading_revision='stale';},
    d=>{d.display_claims[0].text+=' changed';},d=>{d.board.advice[0].value.disclosed_substance+=' changed';},
    d=>{d.board.advice[0].references[0].owner_event_id='foreign';},d=>{d.evidence_bank[0].quotation+=' changed';},
    d=>{d.fallback.owned_records[0].held_fields=['disclosed_substance'];},d=>{d.fallback.owned_records[0].status='UNKNOWN';}]){
    const detail=fixture();mutate(detail);assert.equal(reviewedAdviceList(detail,review),null);
  }
  for(const mutate of [r=>{r.items[4]=r.items[4].replace('3.9%','4%');},r=>{r.items.reverse();},r=>{r.items.push(r.items[0]);},r=>{r.items.splice(3,1);}]){
    const changed=structuredClone(review);mutate(changed);assert.equal(reviewedAdviceList(fixture(),changed),null);
  }
});
const file='.extract-runs/compiled-private-readers-20261018/metsera-board-valuations.json';
test('current Board detail renders six bullets at the original advice anchor and keeps full description',{skip:!fs.existsSync(file)},()=>{
  const c=JSON.parse(fs.readFileSync(file)),event=c.preview.draft.events.find(e=>e.id===review.event_id),detail=c.event_details.find(d=>d.event.event_id===review.event_id);
  const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),cheerio=require('cheerio');
  const {LawyerEventDetails}=require('../components/storylines/LawyerEventDetails');
  const props={event,events:c.preview.draft.events,preparedDetail:detail,styles:{},inlineSource:()=>null,onJump(){}};
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerEventDetails,props)));
  const row=$(`[id="lawyer-record-${review.claim.claim_id}"]`);
  assert.equal(row.find('ul[data-advice-list] li').length,6);assert.equal(row.find('details p').text(),review.claim.text);
  assert(row.text().includes('Management, Board members and Paul, Weiss'));
  assert($.text().includes('tax-deferred'));assert($.text().includes('fiduciary duties'));
  const changed=structuredClone(detail);changed.binding.reading_revision='stale';
  const fallback=cheerio.load(renderToStaticMarkup(React.createElement(LawyerEventDetails,{...props,preparedDetail:changed})));
  assert.equal(fallback('[data-advice-list]').length,0);assert(fallback.text().includes(review.claim.text));
});
