'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {contentId}=require('../lib/storylines/phase0-analysis'),{createHash}=require('node:crypto');
const {prepareBoardTimingPresentation:prepare}=require('../lib/server/combined-board-timing-presentation');
const sha=text=>createHash('sha256').update(text).digest('hex');
function fixture(){
  const date={label:'2025-01-23',start:'2025-01-23',end:'2025-01-23',precision:'DAY'},record_ref={concept_id:'meeting.occurrence',record_id:'meeting'};
  const source={index:4,source_unit_id:'source',text:'Later on January 23, 2025, the Board held a meeting.'};
  const meeting={meeting_date:'2025-01-23',meeting_label:'Board meeting'};
  const detail={event:{event_id:'event',kind:'BOARD',date},binding:{reading_revision:'revision'},
    fallback:{owned_records:[{concept_id:'meeting.occurrence',status:'STATED',value:meeting,
      references:[{record_ref,owner_event_id:'event',source_indices:[4],evidence_span_ids:['evidence']}]}]},
    evidence_bank:[{evidence_span_id:'evidence',source_index:4,source_unit_id:'source',quotation:source.text}]};
  detail.detail_id=contentId('combined-event-detail',detail);
  const review={schema:'reviewed-board-timing-labels/1',reading_revision:'revision',reviewer_kind:'AGENT_SOURCE_REVIEW',
    fact_acceptance:false,human_review:'NOT_REVIEWED',entries:[{event_id:'event',detail_id:detail.detail_id,date,label:'Later',record_ref,
      meeting,evidence_span_id:'evidence',quotation:source.text,source:{index:4,source_unit_id:'source',sha256:sha(source.text)}}]};
  review.review_id=contentId('board-timing-presentation-review',review);
  return {preview:{revision:'revision',draft:{events:[{id:'event',card:{kind:'board'},date}]}},details:[detail],sources:[source],review};
}
function reseal(input){const d=input.details[0];delete d.detail_id;d.detail_id=contentId('combined-event-detail',d);
  input.review.entries[0].detail_id=d.detail_id;delete input.review.review_id;input.review.review_id=contentId('board-timing-presentation-review',input.review);}
test('timing labels retain exact saved dates and never infer from Also',()=>{
  const input=fixture(),before=structuredClone(input);assert.equal(prepare(input).event.date_qualifier.text,'Later');assert.deepEqual(input,before);
  const also=fixture();also.sources[0].text=also.sources[0].text.replace('Later','Also');
  also.details[0].evidence_bank[0].quotation=also.sources[0].text;also.review.entries[0].quotation=also.sources[0].text;
  also.review.entries[0].source.sha256=sha(also.sources[0].text);reseal(also);
  assert.throws(()=>prepare(also),/BOARD_TIMING_PRESENTATION_REVIEW_INVALID/);
});
test('stale date, source, held and foreign-owned meeting evidence refuse',()=>{
  for(const mutate of [i=>{i.preview.revision='stale';},i=>{i.details[0].binding.reading_revision='stale';},
    i=>{i.details[0].fallback.owned_records[0].held_fields=['meeting_label'];},
    i=>{i.details[0].fallback.owned_records[0].status='UNKNOWN';},
    i=>{i.details[0].fallback.owned_records[0].references[0].owner_event_id='foreign';},
    i=>{i.review.entries[0].record_ref={concept_id:'meeting.occurrence',record_id:'foreign'};},
    i=>{i.sources[0].text+=' changed';},i=>{i.review.entries[0].date={...i.review.entries[0].date,label:'Later day'};}]){
    const input=fixture();mutate(input);reseal(input);assert.throws(()=>prepare(input),/BOARD_TIMING_PRESENTATION_REVIEW_INVALID/);
  }
});
const file='.extract-runs/compiled-private-readers-20261018/metsera-board-valuations.json';
test('seven current labels retain all119 events and original order; Also September2 stays unqualified',{skip:!fs.existsSync(file)},async()=>{
  const c=JSON.parse(fs.readFileSync(file)),before=JSON.stringify(c.preview);
  const review=require('../server-data/metsera-board-valuations-board-timing-review.json');
  const result=prepare({preview:c.preview,details:c.event_details,sources:c.sources,review});
  assert.equal(Object.keys(result).length,7);assert.equal(JSON.stringify(c.preview),before);
  assert.deepEqual(Object.values(result).map(r=>r.date_qualifier.text),['Later','Later','Later','Later','Later','Evening','Later in the evening']);
  const sep2=c.preview.draft.events.find(e=>e.card.kind==='board'&&e.date.start==='2025-09-02');assert.equal(result[sep2.id],undefined);
  const R=require('../lib/server/registered-combined-reading-runtime'),page=await R.createRegisteredCombinedReadingRuntime().readPage(R.selectionOf(R.METSERA_BOARD_VALUATIONS_20261018));
  assert.deepEqual(page.preview.draft.events.map(e=>e.id),c.preview.draft.events.map(e=>e.id));
  assert.equal(Object.values(page.preview.presentation.events).filter(e=>e?.date_qualifier).length,7);
  assert.equal(Object.values(page.preview.presentation.events).filter(e=>e?.board_subjects).length,18);
});
