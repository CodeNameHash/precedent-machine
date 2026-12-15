'use strict';
if (require('./helpers/local-artefacts').skipFileWithoutLocalRun(__filename,
  '.extract-runs/compiled-private-readers-20261018')) return;
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {prepareProposalHistoryPresentation:prepare}=require('../lib/server/combined-proposal-history-presentation');
const review=require('../server-data/metsera-proposal-history-review.json');
const compiled=JSON.parse(fs.readFileSync(require('node:path').join(__dirname,'../.extract-runs/compiled-private-readers-20261018/metsera-board-premiums.json')));
const fixture=()=>structuredClone({preview:compiled.preview,details:compiled.event_details,review,sources:compiled.sources});
const extra=review.entries[0].event_id;
function reseal(input){const d=input.details.find(d=>d.event.event_id===extra);delete d.detail_id;d.detail_id=contentId('combined-event-detail',d);
  input.review.entries[0].detail_id=d.detail_id;delete input.review.review_id;input.review.review_id=contentId('proposal-history-presentation-review',input.review);}

test('checked source selection adds only Sep9, retains20original cards and puts typed per-share before aggregate',()=>{
  const input=fixture(),before=JSON.stringify(input),value=prepare(input);
  assert.equal(value.entries.length,21);assert.equal(value.entries.filter(e=>e.is_bidder_proposal).length,16);
  assert.deepEqual(value.entries[0].values.map(v=>v.amount_basis),['PER_SHARE','AGGREGATE']);
  assert.equal(value.entries[0].values[0].qualifier,'STATED');
  assert.equal(value.entries[0].values[0].metric,'EQUIVALENT');
  assert.equal(value.entries[0].values[1].qualifier,null);
  assert.equal(value.entries[0].values[1].components[0].payment_timing,null);
  assert.equal(value.entries[0].values[1].components[0].amount,'2000000000');
  const row=value.entries.find(e=>e.event_id===extra);assert.equal(row.party,'Metsera');
  assert.equal(row.counterparty,'Pfizer');
  assert.equal(row.eligibility,'AGENT_SOURCE_REVIEW');assert.deepEqual(row.values.map(v=>v.amount),['50.00','15.00','20.00']);
  assert(row.values.every(v=>v.amount_basis===null&&v.source_units[0]===53));
  assert.match(row.values[1].text,/risk-adjusted net present value.*not a stated nominal/);
  assert.match(row.values[0].text,/payment timing and amount basis not stated/);
  assert.match(row.terms[0].text,/These were requested terms/);
  assert.match(row.note,/not nominal payouts.*cash payment timing are not stated/);
  assert.equal(input.preview.draft.events.find(e=>e.id===extra).card.kind,'event');
  for(const audited of review.audited_excluded_events)assert.equal(value.entries.some(e=>e.event_id===audited.event_id),audited.event_id===extra);
  assert.equal(JSON.stringify(input),before);
});
test('qualifier metadata requires one exact chart calculation binding and does not infer aggregate qualifiers',()=>{
  for(const mutate of [m=>m.calculation_record_id='wrong',m=>m.proposal_record_id='wrong',
    m=>m.event_id='wrong',m=>m.currency='USD',m=>m.value=21.14,m=>m.basis='AGGREGATE']){
    const input=fixture(),first=prepare(input).entries[0];
    const detail=input.details.find(row=>row.event.event_id===first.event_id);
    mutate(detail.proposal.chart_metrics[0]);
    assert.equal(prepare(input).entries[0].values[0].qualifier,null);
  }
  const input=fixture(),first=prepare(input).entries[0],detail=input.details.find(row=>row.event.event_id===first.event_id);
  detail.proposal.chart_metrics.push(structuredClone(detail.proposal.chart_metrics[0]));
  assert.equal(prepare(input).entries[0].values[0].qualifier,null);
});
test('same amount and passage from a foreign proposal cannot reorder the current proposal',()=>{
  const {orderedConsiderationTerm}=require('../lib/storylines/proposal-consideration-order');
  for(const foreignField of ['owner','target']){
    const input=fixture(),entry=prepare(input).entries[0];
    const event=input.preview.draft.events.find(row=>row.id===entry.event_id);
    const detail=input.details.find(row=>row.event.event_id===entry.event_id);
    const foreign=input.details.find(row=>row.proposal&&row.event.event_id!==entry.event_id);
    const calculation=detail.fallback.owned_records.find(row=>row.concept_id==='process.consideration_calculation'
      &&row.value.result_basis==='PER_SHARE');
    const original={amount:calculation.value.result_amount,currency:calculation.value.result_currency,
      source_indices:calculation.references.map(ref=>ref.source_indices)};
    if(foreignField==='owner')calculation.references.forEach(ref=>{ref.owner_event_id=foreign.event.event_id;});
    else calculation.value.related_event_references.forEach(ref=>{ref.candidate_id=foreign.event.reference.record_ref.record_id;});
    assert.deepEqual({amount:calculation.value.result_amount,currency:calculation.value.result_currency,
      source_indices:calculation.references.map(ref=>ref.source_indices)},original);
    const values=prepare(input).entries[0].values;
    assert.equal(values.some(value=>value.amount_basis==='PER_SHARE'),false);
    const term=event.card.terms.find(term=>term.label==='Consideration');
    assert.equal(orderedConsiderationTerm(term,values),term);
  }
});
test('bidder coverage distinguishes checked false from unknown or foreign-owned origin',()=>{
  const base=fixture(),history=prepare(base);
  assert.equal(history.entries.filter(row=>row.bidder_origin_checked&&row.is_bidder_proposal).length,16);
  for(const mutate of [origin=>{origin.status='UNKNOWN';},origin=>{origin.references=[];},
    origin=>{origin.references[0].owner_event_id='foreign';},origin=>{origin.actor='';},
    origin=>{origin.references[0].record_ref.concept_id='negotiation.event';}]){
    const input=fixture(),id=history.entries.find(row=>row.is_bidder_proposal).event_id;
    mutate(input.details.find(row=>row.event.event_id===id).proposal.origin);
    assert.equal(prepare(input).entries.find(row=>row.event_id===id).bidder_origin_checked,false);
  }
});
test('defined proposal name comes only from its exact stated unheld owned proposal record',()=>{
  const base=fixture(),first=prepare(base).entries[0];
  assert.equal(first.defined_name.text,'January 23 Party 1 Proposal');
  assert.deepEqual(first.defined_name.source_units,[2]);
  for(const mutate of [row=>{row.status='UNKNOWN';},row=>{row.held_fields=['proposal_label'];},
    row=>{delete row.value.proposal_label;},row=>{row.value.proposal_label=null;},
    row=>{row.references[0].owner_event_id='foreign';},row=>{row.references[0].record_ref.record_id='foreign';},
    row=>{row.references[0].evidence_span_ids=['foreign'];}]){
    const input=fixture(),detail=input.details.find(row=>row.event.event_id===first.event_id);
    mutate(detail.fallback.owned_records.find(row=>row.concept_id==='bid.proposal'));
    assert.equal(prepare(input).entries[0].defined_name,null);
  }
  const stale=fixture();stale.details.find(row=>row.event.event_id===first.event_id).binding.reading_revision='stale';
  assert.throws(()=>prepare(stale),/PROPOSAL_HISTORY_REVIEW_INVALID/);
});
test('reviewed counterparty is separately bound to exact owned field, named actor and current source quotation',()=>{
  for(const mutate of [i=>i.review.entries[0].counterparty.name='Party 1',
    i=>i.review.entries[0].counterparty.name='Pfiz',i=>i.review.entries[0].counterparty.name='Metsera',
    i=>i.review.entries[0].counterparty.field='subject',
    i=>i.review.entries[0].counterparty.field_value+=' changed',
    i=>i.review.entries[0].counterparty.source_quotation='Pfizer made the proposal',
    i=>i.details.find(d=>d.event.event_id===extra).negotiation.positions[0].fields.actors.status='UNKNOWN',
    i=>i.details.find(d=>d.event.event_id===extra).negotiation.positions[0].fields.actors.value=['Metsera']]){
    const input=fixture();mutate(input);reseal(input);assert.throws(()=>prepare(input),/PROPOSAL_HISTORY_REVIEW_INVALID/);
  }
  const prior=fixture();delete prior.review.entries[0].counterparty;reseal(prior);
  const row=prepare(prior).entries.find(e=>e.event_id===extra);
  assert.equal(row.counterparty,undefined);assert.equal(row.party,'Metsera');
});
test('stale revision, detail, source, claim and ownership refuse even with a resealed review',()=>{
  for(const mutate of [i=>i.preview.revision='0'.repeat(64),i=>i.details.find(d=>d.event.event_id===extra).detail_id+='x',
    i=>i.sources[53].text+=' changed',i=>i.review.entries[0].claim_ids=['missing'],
    i=>i.review.entries[0].evidence_span_ids=['missing'],
    i=>i.details.find(d=>d.event.event_id===extra).negotiation.positions[0].references[0].owner_event_id='wrong']){
    const i=fixture();mutate(i);delete i.review.review_id;i.review.review_id=contentId('proposal-history-presentation-review',i.review);
    assert.throws(()=>prepare(i),/PROPOSAL_HISTORY_REVIEW_INVALID/);
  }
  const i=fixture();i.details.find(d=>d.event.event_id===extra).negotiation.positions[0].fields.position_owner.status='UNKNOWN';reseal(i);
  assert.throws(()=>prepare(i),/PROPOSAL_HISTORY_REVIEW_INVALID/);
});
test('held, unowned, calculated and wrongly targeted amounts are not promoted to displayed source values',()=>{
  for(const mutate of [r=>r.held_fields=[{field:'subject'}],r=>r.references[0].owner_event_id=null,
    r=>r.value.result_origin='CALCULATED',r=>r.value.related_event_references[0].concept_id='bid.proposal',
    r=>r.value.related_event_references[0].evidence_span_id='missing']){
    const i=fixture(),d=i.details.find(d=>d.event.event_id===extra),r=d.fallback.owned_records.find(r=>r.concept_id==='process.consideration_calculation');
    mutate(r);reseal(i);assert.equal(prepare(i).entries.find(e=>e.event_id===extra).values.length,2);
  }
});
test('actual default compiled and full metadata/search agree while legacy page and saved cards remain unchanged',async()=>{
  const R=require('../lib/server/registered-combined-reading-runtime'),r=R.METSERA_BOARD_PREMIUMS_20261018,s=R.selectionOf(r),
    fast=R.createRegisteredCombinedReadingRuntime(),full=R.createRegisteredCombinedReadingRuntime({useCompiled:false});
  const page=await fast.readPage(s);assert.deepEqual(page,await full.readPage(s));
  const query={mode:'search',view:'proposals',kind:'all',q:'risk-adjusted',revision:r.reading_revision,preview_id:r.preview_id};
  const result=await fast.demand(s,query);assert(result.event_ids.includes(extra));assert.deepEqual(result,await full.demand(s,query));
  const detailOnly='the proposal to Metsera';
  const proposal=compiled.preview.draft.events.find(event=>event.id==='occurrence:84112bf4076416eed3b655b64b81dd7e8007371ec2f326ac0a65839f1f097190');
  const {cardText,selectEvents}=require('../lib/storylines/lawyer-reading-views');
  assert(!cardText(proposal).includes(detailOnly));
  const originalMatches=selectEvents(compiled.preview.draft.events,{view:'proposals',query:detailOnly}).map(event=>event.id);
  assert(originalMatches.includes(proposal.id));
  const detailed=await fast.demand(s,{...query,q:detailOnly});
  for(const id of originalMatches)assert(detailed.event_ids.includes(id));
  assert.deepEqual(detailed,await full.demand(s,{...query,q:detailOnly}));
  assert.deepEqual(page.preview.draft.events.map(e=>e.card),compiled.preview.draft.events.map(e=>e.card));
  assert.equal((await fast.readPage(R.selectionOf(R.METSERA_BOARD_CLARITY_20261018))).preview.presentation.proposal_history,undefined);
  await assert.rejects(fast.demand(s,{...query,revision:R.METSERA_BOARD_CLARITY_20261018.reading_revision}),/REVISION_CHANGED/);
});
