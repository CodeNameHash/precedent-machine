'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {contingentConsiderationSchedules,reviewedContingentSchedule}=require('../lib/storylines/contingent-consideration-schedule');
function fixture(){const component=(timing,amount,label)=>({input_role:'CONSIDERATION_COMPONENT',payment_timing:timing,amount,amount_basis:'PER_SHARE',currency:'$',label});
  return {schema:'combined-event-detail/1',detail_id:'detail',event:{event_id:'event',kind:'PROPOSAL'},proposal:{origin:{status:'STATED',references:[{owner_event_id:'event',source_indices:[0],evidence_span_ids:['bid-quote'],record_ref:{concept_id:'bid.proposal',record_id:'bid'}}]},calculations:[{
    status:'STATED',value:{calculation_kind:'CONSIDERATION',result_origin:'SOURCE_REPORTED',subject:'Conditional stock consideration',formula:'Upfront plus up to the stated contingent amount.',
      related_event_references:[{kind:'CANDIDATE',concept_id:'bid.proposal',candidate_id:'bid',evidence_span_id:'bid-quote'}],inputs:[component('UPFRONT','10','Stock at closing'),component('CONTINGENT','2.50','Stock if trial starts by December 31'),component('CONTINGENT','3.25','Stock if approval obtained by March 31')]},
    references:[{owner_event_id:'event',record_ref:{concept_id:'process.consideration_calculation',record_id:'calc'},evidence_span_ids:['quote'],source_indices:[0]}],claim_ids:['claim']}]}};}
test('typed contingent components preserve decimals, labels, conditions, order, formula and exact references',()=>{
  const d=fixture(),before=structuredClone(d),[schedule]=contingentConsiderationSchedules(d);
  assert.deepEqual(schedule.components,d.proposal.calculations[0].value.inputs.slice(1));assert.deepEqual(d,before);
  assert.match(schedule.formula,/up to/);assert.deepEqual(schedule.references,d.proposal.calculations[0].references);
  assert.equal(schedule.claim_association,'SHARED_RECORD_REFERENCE_NOT_FIELD_IDENTITY');
});
test('ordinary semicolon or decimal prose is never split or treated as a schedule',()=>{
  const d=fixture();d.proposal.calculations[0].value.inputs='Terms: $2.50; $3.25, subject to conditions.';
  assert.deepEqual(contingentConsiderationSchedules(d),[]);
  d.proposal.calculations[0].value.inputs=[];assert.deepEqual(contingentConsiderationSchedules(d),[]);
});
test('held, foreign, non-bid, unknown and untyped components remain untouched',()=>{
  for(const change of [d=>d.proposal.calculations[0].held_fields=['inputs'],d=>d.proposal.calculations[0].references[0].owner_event_id='foreign',
    d=>d.proposal.origin.status='UNKNOWN',d=>d.proposal.origin.held_fields=['actor'],d=>d.proposal.origin.references=[],
    d=>d.proposal.origin.references[0].owner_event_id='foreign',d=>d.proposal.origin.references[0].source_indices=[-1],
    d=>d.proposal.calculations[0].references[0].source_indices=[0.5],
    d=>d.proposal.origin.references[0].record_ref.concept_id='negotiation.event',d=>d.proposal.calculations[0].value.inputs[1].amount=null,
    d=>d.proposal.calculations[0].value.inputs[1].payment_timing=null]){
    const d=fixture();change(d);assert.deepEqual(contingentConsiderationSchedules(d),[]);
  }
});
const file=path.join(__dirname,'../.extract-runs/compiled-private-readers-20261018/metsera-board-valuations.json');
test('actual August17 five conditional stock milestones remain exact',{skip:!fs.existsSync(file)},()=>{
  const c=JSON.parse(fs.readFileSync(file,'utf8')),d=c.event_details.find(d=>d.event.event_id.startsWith('occurrence:77b727'));
  const [schedule]=contingentConsiderationSchedules(d);assert.ok(schedule);assert.equal(schedule.components.length,5);
  assert.deepEqual(schedule.components.map(c=>c.amount),['2.50','10.00','10.00','10.00','15.00']);
  assert.ok(schedule.components.every(c=>c.label.includes('Party 2 stock under the non-tradeable CVR')));
  assert.match(schedule.components[0].label,/December 31, 2026/);assert.match(schedule.components[4].label,/December 31, 2030/);
  assert.match(schedule.formula,/up to \$47\.50/);
});
test('explicit display review binds exact revision, detail, full original claim and full typed schedule',{skip:!fs.existsSync(file)},()=>{
  const data=JSON.parse(fs.readFileSync(file,'utf8')),detail=data.event_details.find(d=>d.event.event_id.startsWith('occurrence:77b727'));
  const review=require('../server-data/metsera-aug17-contingent-schedule-review.json');
  const result=reviewedContingentSchedule(detail,review);assert.ok(result);assert.deepEqual(result.claim,review.claim);
  for(const change of [d=>d.binding.reading_revision='stale',d=>d.detail_id='stale',
    d=>d.display_claims.find(c=>c.claim_id===review.claim.claim_id).text+=' changed',
    d=>d.proposal.calculations[0].value.inputs[1].label+=' changed',
    d=>d.proposal.calculations[0].references[0].source_indices=[94]]){
    const d=structuredClone(detail);change(d);assert.equal(reviewedContingentSchedule(d,review),null);
  }
});
test('actual primary panel shows five bullets once and preserves original full claim in closed description',{skip:!fs.existsSync(file)},()=>{
  const data=JSON.parse(fs.readFileSync(file,'utf8')),detail=data.event_details.find(d=>d.event.event_id.startsWith('occurrence:77b727'));
  const review=require('../server-data/metsera-aug17-contingent-schedule-review.json');
  const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
  const {renderLawyerEventDetails}=require('../components/storylines/LawyerEventDetails');
  const event=data.preview.draft.events.find(e=>e.id===detail.event.event_id);
  const html=renderToStaticMarkup(renderLawyerEventDetails({event,events:data.preview.draft.events,preparedDetail:detail,styles:{},
    inlineSource(indices){return React.createElement('cite',{'data-source':indices.join(',')});},onJump(){}}));
  const $=require('cheerio').load(html),schedule=$('[data-detail-section="contingent-schedule"]');
  assert.equal(schedule.length,1);assert.equal(schedule.find('li').length,5);
  assert.match(schedule.find('ul').attr('style'),/list-style-type:disc/);
  assert.match(schedule.find('ul').attr('style'),/padding-inline-start:1.25rem/);
  assert.equal(schedule.find('details').attr('open'),undefined);
  assert.equal(schedule.find('details p').first().text(),review.claim.text);
  assert.equal(schedule.find('details p').last().text(),review.schedule.formula);
  assert.equal($('[id="lawyer-record-'+review.claim.claim_id+'"]').length,1);
  assert.equal(schedule.find('cite').attr('data-source'),'27,35');
  assert.match(schedule.find('li').first().text(),/\$2\.50 per share: Party 2 stock.*December 31, 2026/);
});
