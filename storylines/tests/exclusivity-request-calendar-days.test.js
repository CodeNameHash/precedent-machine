'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {exclusivityRequestCalendarDays}=require('../lib/storylines/exclusivity-request-calendar-days');
function fixture(){return {schema:'combined-event-detail/1',event:{event_id:'event',kind:'PROPOSAL',reference:{owner_event_id:'event',record_ref:{concept_id:'bid.proposal',record_id:'bid'},evidence_span_ids:['bid-source']}},
  proposal:{origin:{status:'STATED'},current:{terms_and_conditions:[{concept_id:'exclusivity.request',status:'STATED',
    value:{request_date:'2025-08-15',scheduled_end_at:'2025-09-15 09:00 a.m. Eastern Time',related_bid_reference:{kind:'CANDIDATE',concept_id:'bid.proposal',candidate_id:'bid',evidence_span_id:'bid-source'}},
    references:[{owner_event_id:'event',record_ref:{concept_id:'exclusivity.request',record_id:'request'},evidence_span_ids:['request-source'],source_indices:[0]}]}]}}};}
test('31 elapsed calendar dates preserve request, deadline time and non-agreement qualification',()=>{
  const detail=fixture(),before=structuredClone(detail),[result]=exclusivityRequestCalendarDays(detail);
  assert.equal(result.calendar_days,31);assert.equal(result.status,'REQUESTED_NOT_AGREED');
  assert.equal(result.requested_deadline,'2025-09-15 09:00 a.m. Eastern Time');
  assert.match(result.qualification,/not an agreed exclusivity period/);assert.deepEqual(detail,before);
});
test('calendar date difference handles leap years and daylight-saving dates without inclusive counting',()=>{
  for(const [start,end,days]of [['2024-02-28','2024-03-01',2],['2025-03-08','2025-03-10',2],['2025-08-15','2025-08-15',0]]){
    const d=fixture(),v=d.proposal.current.terms_and_conditions[0].value;v.request_date=start;v.scheduled_end_at=end;
    assert.equal(exclusivityRequestCalendarDays(d)[0].calendar_days,days);
  }
});
test('missing, relative, invalid, held, foreign and agreement inputs do not imply a duration',()=>{
  const mutations=[d=>d.proposal.current.terms_and_conditions[0].value.request_date=null,
    d=>d.proposal.current.terms_and_conditions[0].value.request_date='August 2025',
    d=>d.proposal.current.terms_and_conditions[0].value.request_date='2025-02-30',
    d=>d.proposal.current.terms_and_conditions[0].value.scheduled_end_at='2025-09-15 or later',
    d=>d.proposal.current.terms_and_conditions[0].value.scheduled_end_at='2025-08-14',
    d=>d.proposal.current.terms_and_conditions[0].held_fields=['request_date'],
    d=>d.proposal.current.terms_and_conditions[0].references[0].owner_event_id='foreign',
    d=>d.proposal.current.terms_and_conditions[0].value.related_bid_reference.candidate_id='foreign',
    d=>d.proposal.current.terms_and_conditions[0].concept_id='exclusivity.agreement'];
  for(const mutate of mutations){const d=fixture();mutate(d);assert.deepEqual(exclusivityRequestCalendarDays(d),[]);}
});
const file=path.join(__dirname,'../.extract-runs/compiled-private-readers-20261018/metsera-board-valuations.json');
test('actual August15 request is31calendar days; other requests remain separate and unknown remains unknown',{skip:!fs.existsSync(file)},()=>{
  const data=JSON.parse(fs.readFileSync(file,'utf8')),rows=data.event_details.flatMap(exclusivityRequestCalendarDays);
  assert.equal(rows.find(r=>r.event_id.startsWith('occurrence:55988f03')).calendar_days,31);
  assert.deepEqual(rows.map(r=>r.calendar_days),[35,31,22]);
  assert.equal(rows.some(r=>r.event_id.startsWith('occurrence:2845e83')),false);
});
test('actual request panel keeps31days qualified, original deadline time and source links',{skip:!fs.existsSync(file)},()=>{
  const data=JSON.parse(fs.readFileSync(file,'utf8')),detail=data.event_details.find(d=>d.event.event_id.startsWith('occurrence:55988f03'));
  const event=data.preview.draft.events.find(e=>e.id===detail.event.event_id),React=require('react');
  const html=require('react-dom/server').renderToStaticMarkup(require('../components/storylines/LawyerEventDetails').renderLawyerEventDetails({
    event,events:data.preview.draft.events,preparedDetail:detail,styles:{},inlineSource(indices){return React.createElement('cite',{'data-source':indices.join(',')});},onJump(){}}));
  const $=require('cheerio').load(html),note=$('[data-request-calendar-days="31"]'),row=note.closest('tr');
  assert.equal(note.length,1);assert.equal(row.length,1);
  assert.match(row.text(),/September 15, 2025, 9:00 a\.m\. Eastern Time/);
  assert.equal(note.text(),'31 calendar days. Calculated from request date, not an agreed term.');
  assert.match(note.attr('title'),/Time of day is not used/);
  assert.equal(row.find('cite').attr('data-source'),'28');
  assert.equal($('[data-detail-section="requested-exclusivity-intervals"]').length,0);
});
