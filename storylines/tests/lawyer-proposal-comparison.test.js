'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { compareProposalConsideration, priorProposalEvent } = require('../lib/storylines/lawyer-proposal-comparison');

function proposal(id, date, upfront = '40', contingent = '10', source = 0) {
  const reference = { record_ref: { record_id: id + '-proposal', concept_id: 'bid.proposal' },
    source_indices: [source], evidence_span_ids: [id + '-evidence'], owner_event_id: id };
  const calculationRef = { ...reference, record_ref: { record_id: id + '-calculation',
    concept_id: 'process.consideration_calculation' } };
  const total = String(Number(upfront) + Number(contingent));
  const inputs = [
    { input_role: 'CONSIDERATION_COMPONENT', amount: upfront, amount_basis: 'PER_SHARE', currency: '$', payment_timing: 'UPFRONT', label: 'Cash at closing' },
    { input_role: 'CONSIDERATION_COMPONENT', amount: contingent, amount_basis: 'PER_SHARE', currency: '$', payment_timing: 'CONTINGENT', label: 'Up to this amount if the milestones are achieved' }
  ];
  return { schema: 'combined-event-detail/1', binding: { source_account_id: 'source', fact_account_id: 'facts',
    event_account_id: 'events', source_index_id: 'sources', layout_id: 'layout', reading_revision: 'revision' },
  event: { event_id: id, kind: 'PROPOSAL', concept_id: 'bid.proposal',
    date: { precision: 'DAY', start: date, end: date, label: date }, reference },
  proposal: { origin: { status: 'STATED', actor: 'Buyer', target: 'Target', is_bidder_proposal: true },
    current: { consideration: { value: 'Do not parse $999 from this prose.' } },
    calculations: [{ references: [calculationRef], calculation_kind: 'CONSIDERATION', inputs,
      result: { status: 'STATED', origin: 'SOURCE_REPORTED', amount: total, unit: 'MONEY', basis: 'PER_SHARE', currency: '$' } }],
    chart_metrics: ['INITIAL', 'MAXIMUM'].map(metric => ({ event_id: id, proposal_record_id: id + '-proposal',
      calculation_record_id: id + '-calculation', metric, value: Number(metric === 'INITIAL' ? upfront : total),
      currency: '$', basis: 'PER_SHARE', qualifier: metric === 'INITIAL' ? 'STATED' : 'UP_TO', source_units: [source] })) } };
}

function offered(id,date,amount,source){
  const detail=proposal(id,date,amount,'0',source),calculation=detail.proposal.calculations[0];
  calculation.calculation_kind='PRICE';
  calculation.inputs=[{input_role:'CONSIDERATION_COMPONENT',amount,amount_basis:'PER_SHARE',currency:'$',payment_timing:null,label:'Offer price per share'}];
  detail.proposal.chart_metrics=[{...detail.proposal.chart_metrics[0],metric:'OFFERED_PRICE',range_role:'POINT',amount_source:{kind:'INPUT',input_index:0}}];
  return detail;
}
function link(current,prior){
  const reference=detail=>({kind:'CANDIDATE',candidate_id:detail.event.reference.record_ref.record_id,
    concept_id:'bid.proposal',evidence_span_id:detail.event.reference.evidence_span_ids[0]});
  current.proposal.prior_offers=[{event:structuredClone(prior.event),basis:['TYPED_PRIOR_AND_REVISED_REFERENCES'],proofs:[{
    concept_id:'bid.change',value:{prior_bid_reference:reference(prior),revised_bid_reference:reference(current)}}]}];
}
test('checked prior links compare offer prices without claiming cash or relying on unrelated date order',()=>{
  const first=offered('first','2024-10-14','8.25',83),second=offered('second','2024-10-16','8.35',90),third=offered('third','2024-10-18','8.50',101);
  second.proposal.origin.target=null;link(second,first);link(third,second);
  const vague=offered('vague','2024-10-19','8.50',103);vague.event.date.precision='RELATIVE';
  for(const [current,prior,delta]of [[second,first,'0.1'],[third,second,'0.15']]){
    const result=compareProposalConsideration({current_event_id:current.event.event_id,proposals:[first,second,third,vague]});
    assert.equal(result.status,'COMPARABLE');assert.equal(result.prior_event.event_id,prior.event.event_id);
    assert.equal(result.offered_price.amount,delta);assert.equal(result.offered_price.current.includes_contingent,null);
    assert.equal(result.upfront,null);assert.equal(result.nominal_maximum,null);assert.deepEqual(result.components,[]);
    assert.deepEqual(result.offered_price.source_indices,[prior.proposal.chart_metrics[0].source_units[0],current.proposal.chart_metrics[0].source_units[0]]);
  }
});
test('explicit prior refusal never falls back to a different dated proposal',()=>{
  for(const mutate of [
    (current,prior)=>{current.proposal.prior_offers.push(structuredClone(current.proposal.prior_offers[0]));},
    (current,prior)=>{prior.proposal.origin.target='Other target';},
    (current,prior)=>{prior.proposal.origin.actor='Other buyer';},
    current=>{current.proposal.prior_offers[0].proofs[0].value.prior_bid_reference.evidence_span_id='wrong';}
  ]){
    const prior=offered('prior','2024-10-14','8.25',83),current=offered('current','2024-10-16','8.35',90);link(current,prior);mutate(current,prior);
    const result=compareProposalConsideration({current_event_id:'current',proposals:[prior,current,offered('other','2024-10-15','8.30',89)]});
    assert.equal(result.offered_price,null);assert.notEqual(result.status,'COMPARABLE');
  }
});
test('held explicit bid links never fall back to date order',()=>{
  for(const field of ['prior_bid_reference','revised_bid_reference','concept_id']){
    const prior=offered('prior','2024-10-14','8.25',83),current=offered('current','2024-10-16','8.35',90);
    current.proposal.explicit_changes=[{concept_id:'bid.change',value:{prior_bid_reference:null,revised_bid_reference:null},
      held_fields:[{field,state:'UNRESOLVED'}]}];
    const result=compareProposalConsideration({current_event_id:'current',proposals:[prior,current]});
    assert.equal(result.status,'EXPLICIT_PRIOR_UNAVAILABLE');
    assert.equal(result.offered_price,null);
  }
});
test('an explicit link tolerates Company article spelling but not a named different target',()=>{
  const prior=offered('prior','2024-10-11','7.50',83),current=offered('current','2024-10-14','8.25',90);
  prior.proposal.origin.target='Company';current.proposal.origin.target='the Company';link(current,prior);
  prior.proposal.chart_metrics.push({...prior.proposal.chart_metrics[0],value:9});
  const result=compareProposalConsideration({current_event_id:'current',proposals:[prior,current]});
  assert.equal(result.prior_event.event_id,'prior');assert.equal(result.offered_price,null);
  current.proposal.origin.target='Other Company';
  assert.equal(compareProposalConsideration({current_event_id:'current',proposals:[prior,current]}).offered_price,null);
});
test('offer price comparison rejects range, adjusted, currency and comparison-input substitutions',()=>{
  for(const mutate of [
    p=>{p.proposal.chart_metrics[0].range_role='LOWER';},
    p=>{p.proposal.chart_metrics[0].metric='SOURCE_ADJUSTED_PRICE';},
    p=>{p.proposal.chart_metrics.push(structuredClone(p.proposal.chart_metrics[0]));},
    p=>{p.proposal.calculations[0].inputs[0].input_role='COMPARISON_PRICE';},
    p=>{p.proposal.calculations[0].inputs[0].currency='EUR';},
    p=>{p.proposal.chart_metrics[0].amount_source.input_index=1;}
  ]){
    const prior=offered('prior','2024-10-14','8.25',83),current=offered('current','2024-10-16','8.35',90);link(current,prior);mutate(current);
    assert.equal(compareProposalConsideration({current_event_id:'current',proposals:[prior,current]}).offered_price,null);
  }
});

test('the previous same-bidder proposal supplies separate exact upfront and contingent maximum deltas', () => {
  const first = proposal('first', '2025-09-01', '40', '10', 1);
  const prior = proposal('prior', '2025-09-08', '45', '15', 2);
  const current = proposal('current', '2025-09-14', '47.50', '22.50', 3);
  const target = proposal('counter', '2025-09-13', '80', '20', 4);
  Object.assign(target.proposal.origin, { actor: 'Target', is_bidder_proposal: false });
  const other = proposal('other', '2025-09-13'); other.proposal.origin.actor = 'Other buyer';
  const proposals = [current, target, other, first, prior], before = structuredClone(proposals);
  const result = compareProposalConsideration({ current_event_id: 'current', proposals });
  assert.equal(result.prior_event.event_id, 'prior');
  assert.equal(result.prior_event.date.start, '2025-09-08');
  assert.equal(result.upfront.value, 2.5);
  assert.equal(result.nominal_maximum.value, 10);
  assert.equal(result.nominal_maximum.includes_contingent, true);
  assert.deepEqual(result.nominal_maximum.prior.source_indices, [2]);
  assert.deepEqual(result.nominal_maximum.current.source_indices, [3]);
  assert.match(result.nominal_maximum.current.components[1].label, /if the milestones/);
  assert.deepEqual(proposals, before);
});

test('same-day alternatives and unknown date order never produce a numeric comparison', () => {
  for (const ambiguous of [proposal('same', '2025-09-14'), proposal('same', '2025-09-08')]) {
    const rows = [proposal('prior', '2025-09-08'), proposal('current', '2025-09-14'), ambiguous];
    const result = compareProposalConsideration({ current_event_id: 'current', proposals: rows });
    assert.equal(result.status, 'AMBIGUOUS_PRIOR'); assert.equal(result.prior_event, null);
    assert.equal(result.upfront, null); assert.equal(result.nominal_maximum, null);
  }
  const rows = [proposal('prior', '2025-09-08'), proposal('current', '2025-09-14')];
  rows[0].event.date.precision = 'RANGE';
  assert.equal(compareProposalConsideration({ current_event_id: 'current', proposals: rows }).status, 'AMBIGUOUS_PRIOR');
});

test('a newer proposal without numeric fields is not skipped in favour of an older price', () => {
  const prior = proposal('prior', '2025-09-08'); prior.proposal.chart_metrics = [];
  const result = compareProposalConsideration({ current_event_id: 'current',
    proposals: [proposal('old', '2025-09-01'), prior, proposal('current', '2025-09-14')] });
  assert.equal(result.prior_event.event_id, 'prior');
  assert.equal(result.upfront, null); assert.equal(result.nominal_maximum, null);
});

test('timing, currency, basis and reference ambiguity cannot be filled from prose', () => {
  const mutations = [
    row => { row.proposal.calculations[0].inputs[0].payment_timing = null; },
    row => { row.proposal.calculations[0].inputs[0].currency = null; }
  ];
  for (const mutate of mutations) {
    const prior = proposal('prior', '2025-09-08'); mutate(prior);
    const result = compareProposalConsideration({ current_event_id: 'current', proposals: [prior, proposal('current', '2025-09-14')] });
    assert.equal(result.upfront, null);
  }
  for (const mutate of [
    row => { row.proposal.chart_metrics.forEach(m => { m.currency = 'EUR'; }); row.proposal.calculations[0].result.currency = 'EUR'; row.proposal.calculations[0].inputs.forEach(i => { i.currency = 'EUR'; }); },
    row => { row.proposal.chart_metrics.forEach(m => { m.basis = 'AGGREGATE'; }); },
    row => { row.proposal.chart_metrics.forEach(m => { m.calculation_record_id = 'other'; }); },
    row => { row.proposal.chart_metrics.forEach(m => { m.source_units = [99]; }); }
  ]) {
    const prior = proposal('prior', '2025-09-08'); mutate(prior);
    const result = compareProposalConsideration({ current_event_id: 'current', proposals: [prior, proposal('current', '2025-09-14')] });
    assert.equal(result.upfront, null); assert.equal(result.nominal_maximum, null);
  }
});

test('nominal maximum rejects discounted values and standalone contingent subtotals', () => {
  for (const mutate of [
    row => { row.proposal.calculations[0].result.amount = '54.66'; row.proposal.chart_metrics[1].value = 54.66; },
    row => { row.proposal.calculations[0].inputs.forEach(i => { i.payment_timing = 'CONTINGENT'; }); },
    row => { row.proposal.chart_metrics[1].metric = 'EQUIVALENT'; }
  ]) {
    const current = proposal('current', '2025-09-14'); mutate(current);
    assert.equal(compareProposalConsideration({ current_event_id: 'current', proposals: [proposal('prior', '2025-09-08'), current] }).nominal_maximum, null);
  }
});

test('zero and negative changes retain exact decimal arithmetic and approximate qualifiers', () => {
  const prior = proposal('prior', '2025-09-08', '47.50', '22.50');
  const current = proposal('current', '2025-09-14', '47.50', '17.40');
  current.proposal.calculations[0].result.amount = '64.90'; current.proposal.chart_metrics[1].value = 64.9;
  current.proposal.chart_metrics[1].qualifier = 'APPROXIMATE_UP_TO';
  const result = compareProposalConsideration({ current_event_id: 'current', proposals: [prior, current] });
  assert.equal(result.upfront.value, 0); assert.equal(result.upfront.direction, 'UNCHANGED');
  assert.equal(result.nominal_maximum.amount, '-5.1'); assert.equal(result.nominal_maximum.approximate, true);
});

test('mixed saved accounts fail and a target counteroffer never becomes a bidder comparison', () => {
  const rows = [proposal('prior', '2025-09-08'), proposal('current', '2025-09-14')];
  rows[0].binding.reading_revision = 'other';
  assert.throws(() => compareProposalConsideration({ current_event_id: 'current', proposals: rows }), /BINDING/);
  rows[0].binding.reading_revision = 'revision'; rows[1].proposal.origin.is_bidder_proposal = false;
  assert.equal(compareProposalConsideration({ current_event_id: 'current', proposals: rows }).status, 'NOT_BIDDER_PROPOSAL');
});

test('summary selection needs only current and prior details, and never skips an unloaded newer proposal', () => {
  const prior = proposal('prior', '2025-09-08'), current = proposal('current', '2025-09-14');
  const summary = detail => ({ id: detail.event.event_id, date: detail.event.date,
    card: { kind: 'proposal', partyLabel: 'FROM', party: detail.proposal.origin.actor } });
  const summaries = [summary(prior), summary(current), summary(proposal('old', '2025-09-01'))];
  const selected = priorProposalEvent(summaries[1], summaries);
  assert.equal(selected.prior_event.id, 'prior');
  const result = compareProposalConsideration({ current_event_id: 'current', proposals: [current, prior], summary_events: summaries });
  assert.equal(result.prior_event.event_id, 'prior'); assert.equal(result.nominal_maximum.value, 0);
  summaries.push(summary(proposal('newer-unloaded', '2025-09-10')));
  const missing = compareProposalConsideration({ current_event_id: 'current', proposals: [current, prior], summary_events: summaries });
  assert.equal(missing.status, 'PRIOR_DETAIL_UNAVAILABLE');
  assert.equal(missing.prior_event.id, 'newer-unloaded'); assert.equal(missing.nominal_maximum, null);
});

const revision = 'e739f051eaedecf9c67d282de5444f5fcefc2bcad79bde8ad52e10ea05341e12';
const base = path.join(__dirname, '../.extract-runs/combined-product-metsera-20260913/lawyer-reading-previews', revision);
test('saved Metsera comparisons preserve preceding dates, nominal CVR totals and unknown timing', {
  skip: fs.existsSync(base + '.json') && fs.existsSync(base + '.basis.json') ? false : 'Private saved reading and basis are not present.'
}, async () => {
  const preview = await require('../lib/server/lawyer-reading-preview').loadLawyerReadingPreview({ source: 'shared', revision, directory: path.resolve(__dirname, '..') });
  const basis = JSON.parse(fs.readFileSync(base + '.basis.json', 'utf8'));
  const prepared = require('../lib/server/lawyer-reading-prepared-detail').createBoundSharedEventDetails({ preview, basis });
  const proposals = preview.draft.events.filter(e => e.card.kind === 'proposal').map(e => prepared.getEventDetail(e.id));
  const find = (actor, date) => proposals.find(p => p.proposal.origin.actor === actor && p.event.date.start === date);
  const compare = (actor, date) => compareProposalConsideration({ current_event_id: find(actor, date).event.event_id, proposals });
  const final = compare('Pfizer', '2025-09-21');
  assert.equal(final.prior_event.date.start, '2025-09-14');
  assert.equal(final.nominal_maximum.value, 5); assert.equal(final.nominal_maximum.current.value, 70);
  assert.equal(final.upfront, null);
  assert.deepEqual(final.nominal_maximum.current.source_indices, [88]);
  assert.deepEqual(final.nominal_maximum.prior.source_indices, [66]);
  const changedMilestones = compare('Party 2', '2025-08-17');
  assert.equal(changedMilestones.prior_event.date.start, '2025-08-16');
  assert.equal(changedMilestones.upfront.value, 0); assert.equal(changedMilestones.nominal_maximum.value, 0);
  assert.equal(compare('Pfizer', '2025-09-10').nominal_maximum.value, 10);
  assert.equal(compare('Party 1', '2025-09-11').upfront, null);
  assert.equal(compare('Party 1', '2025-09-20').nominal_maximum.value, -4);
  assert.equal(compare('Party 1', '2025-09-20').nominal_maximum.approximate, true);
  const august = find('Pfizer', '2025-08-11');
  const priorSummary = priorProposalEvent(preview.draft.events.find(e => e.id === august.event.event_id), preview.draft.events);
  assert.equal(priorSummary.prior_event.date.start, '2025-06-02');
  const pair = compareProposalConsideration({ current_event_id: august.event.event_id,
    proposals: [august, find('Pfizer', '2025-06-02')], summary_events: preview.draft.events });
  assert.equal(pair.nominal_maximum.value, 9);
  assert.equal(pair.nominal_maximum.current.qualifier, 'UP_TO');
  assert.equal(pair.nominal_maximum.prior.qualifier, 'STATED');
  assert.equal(pair.nominal_maximum.prior.includes_contingent, null);
  assert.equal(pair.nominal_maximum.comparison_basis, 'STATED_PER_SHARE_VALUES_WITH_OPERAND_QUALIFIERS');
  assert.equal(pair.prior_consideration.value, find('Pfizer', '2025-06-02').proposal.current.consideration.value);
  for (const proposal of proposals.filter(p => !p.proposal.origin.is_bidder_proposal)) {
    assert.equal(compareProposalConsideration({ current_event_id: proposal.event.event_id, proposals }).status, 'NOT_BIDDER_PROPOSAL');
  }
});

test('the comparison helper has no imports or Node-only dependencies', () => {
  const text = fs.readFileSync(path.join(__dirname, '../lib/storylines/lawyer-proposal-comparison.js'), 'utf8');
  assert(!/\brequire\s*\(|\bimport\b|\bBuffer\b|\bprocess\.(?:env|cwd|argv)\b/.test(text));
});

function componentPair(priorCash='40',priorCVR='10',cash='45',cvr='15') {
  const prior=proposal('prior','2025-09-08',priorCash,priorCVR,2);
  const current=proposal('current','2025-09-14',cash,cvr,3);
  for(const detail of [prior,current])detail.proposal.calculations[0].inputs[1].label='CVR, up to the stated milestone payments';
  return [prior,current];
}
const compareComponents=proposals=>compareProposalConsideration({current_event_id:'current',proposals}).components;

test('cash and CVR changes are separate, source-bound and do not infer payment completion',()=>{
  const pair=componentPair(),before=structuredClone(pair),rows=compareComponents(pair);
  assert.deepEqual(rows.map(row=>[row.kind,row.current.value,row.prior.value,row.delta.value]),[['CASH',45,40,5],['CVR',15,10,5]]);
  assert.equal(rows[0].current.qualifier,'STATED');assert.equal(rows[0].current.includes_contingent,false);
  assert.equal(rows[1].current.qualifier,'UP_TO');assert.equal(rows[1].current.includes_contingent,true);
  assert.deepEqual(rows[1].delta.source_indices,[2,3]);assert.deepEqual(pair,before);
  pair.forEach(detail=>{detail.proposal.calculations[0].inputs[0].payment_timing=null;});
  assert.equal(compareComponents(pair)[0].delta.value,5);
  assert.equal(compareProposalConsideration({current_event_id:'current',proposals:pair}).upfront,null);
});

test('missing CVR identification is not zero, but expressly stated zero remains a comparable amount',()=>{
  const pair=componentPair('40','0','45','5');
  let cvr=compareComponents(pair).find(row=>row.kind==='CVR');
  assert.equal(cvr.prior.value,0);assert.equal(cvr.delta.value,5);
  pair[0].proposal.calculations[0].inputs[1].label='Contingent consideration, type not identified';
  cvr=compareComponents(pair).find(row=>row.kind==='CVR');
  assert.equal(cvr.prior,null);assert.equal(cvr.delta,null);assert.equal(cvr.current.value,5);
  pair[1].proposal.calculations[0].inputs[1].label='Contingent consideration, type not identified';
  assert.equal(compareComponents(pair).some(row=>row.kind==='CVR'),false);
});

test('mixed stock and cash consideration cannot become a cash component',()=>{
  for(const label of ['Cash and stock consideration','Stock and cash consideration','Cash/stock mix',
    'Cash/stock consideration','Stock/cash consideration','Cash or stock consideration','Stock or cash consideration',
    'Cash + stock consideration','Stock + cash consideration']) {
    const pair=componentPair();pair[1].proposal.calculations[0].inputs[0].label=label;
    assert.equal(compareComponents(pair).some(row=>row.kind==='CASH'),false,label);
  }
  const pair=componentPair();pair[0].proposal.calculations[0].inputs[0].label='Cash and stock consideration';
  const cash=compareComponents(pair).find(row=>row.kind==='CASH');assert.equal(cash.prior,null);assert.equal(cash.delta,null);
  for(const label of ['Cash per share of common stock','Cash consideration for each common-stock share']) {
    pair[0].proposal.calculations[0].inputs[0].label=label;
    const comparable=compareComponents(pair).find(row=>row.kind==='CASH');
    assert.equal(comparable.prior.value,40,label);assert.equal(comparable.delta.value,5,label);
  }
});

test('separate CVR milestone amounts sum exactly while approximate and capped qualifiers remain',()=>{
  const pair=componentPair(),calculation=pair[1].proposal.calculations[0];
  const template=calculation.inputs[1];
  calculation.inputs.splice(1,1,{...template,amount:'5.25',label:'CVR: first milestone, up to $5.25'},
    {...template,amount:'9.75',label:'CVR: second milestone, up to $9.75'});
  pair[1].proposal.chart_metrics[1].qualifier='APPROXIMATE_UP_TO';
  const cvr=compareComponents(pair).find(row=>row.kind==='CVR');
  assert.equal(cvr.current.amount,'15.00');assert.equal(cvr.current.qualifier,'APPROXIMATE_UP_TO');
  assert.equal(cvr.current.components.length,2);assert.equal(cvr.delta.value,5);assert.equal(cvr.delta.approximate,true);
  calculation.inputs[1].currency=null;
  assert.equal(compareComponents(pair).some(row=>row.kind==='CVR'),false);
});
test('source-reported equivalents with undisclosed components do not imply no contingent payment',()=>{
  const pair=componentPair();
  for(const detail of pair){
    detail.proposal.calculations[0].calculation_kind='PRICE';detail.proposal.calculations[0].inputs=[];
    detail.proposal.chart_metrics=detail.proposal.chart_metrics.filter(row=>row.metric==='MAXIMUM').map(row=>({...row,metric:'EQUIVALENT',qualifier:'APPROXIMATE_UP_TO'}));
  }
  const result=compareProposalConsideration({current_event_id:'current',proposals:pair});
  assert.equal(result.nominal_maximum.value,10);assert.equal(result.nominal_maximum.includes_contingent,null);
  assert.equal(result.nominal_maximum.current.qualifier,'APPROXIMATE_UP_TO');assert.deepEqual(result.components,[]);
});
const finalRevision='5d25b8d9accf133656257968a9f475d0ed4919c12accd10132af637da11261fd';
test('final119 retains13 dated bidder comparisons, three first offers and no target or joint offer comparison',{
  skip:!fs.existsSync(path.join(__dirname,'../.extract-runs/combined-product-metsera-20260913/lawyer-reading-previews',finalRevision+'.basis.json'))
},async()=>{
  const preview=await require('../lib/server/lawyer-reading-preview').loadLawyerReadingPreview({source:'shared',revision:finalRevision,directory:path.resolve(__dirname,'..')});
  const prepared=await require('../lib/server/lawyer-reading-prepared-detail').loadPreparedSharedEventDetails({preview,directory:path.resolve(__dirname,'..')});
  const details=preview.draft.events.map(event=>prepared.getEventDetail(event.id));
  const results=preview.draft.events.filter(event=>event.card.kind==='proposal').map(event=>({event,result:compareProposalConsideration({
    current_event_id:event.id,proposals:details,summary_events:preview.draft.events})}));
  assert.equal(results.filter(row=>row.result.status==='COMPARABLE').length,13);
  assert.equal(results.filter(row=>row.result.status==='NO_PRIOR').length,3);
  assert.equal(results.filter(row=>row.result.status==='NOT_BIDDER_PROPOSAL').length,4);
  assert.equal(preview.viewSelections.proposal_chart.length,19);
  const expected=[['Pfizer','2025-08-11','2025-06-02',9],['Pfizer','2025-09-08','2025-08-11',11],
    ['Pfizer','2025-09-10','2025-09-08',10],['Pfizer','2025-09-14','2025-09-10',5],['Pfizer','2025-09-21','2025-09-14',5],
    ['Party 1','2025-08-15','2025-01-23',18.38],['Party 1','2025-08-17','2025-08-15',51.17],
    ['Party 1','2025-09-08','2025-08-17',0.32],['Party 1','2025-09-11','2025-09-08',0],['Party 1','2025-09-20','2025-09-11',-4],
    ['Party 2','2025-08-15','2025-08-11',5],['Party 2','2025-08-16','2025-08-15',0],['Party 2','2025-08-17','2025-08-16',0]];
  for(const [party,date,prior,delta] of expected){
    const {result}=results.find(row=>row.event.card.party===party&&row.event.date.start===date);
    assert.equal(result.prior_event.date.start,prior);assert.equal(result.nominal_maximum.value,delta);
    assert.equal(result.nominal_maximum.current.basis,'PER_SHARE');assert.equal(result.nominal_maximum.prior.basis,'PER_SHARE');
    assert(result.nominal_maximum.current.source_indices.length);assert(result.nominal_maximum.prior.source_indices.length);
  }
  const find=(party,date)=>results.find(row=>row.event.card.party===party&&row.event.date.start===date).result;
  const august=find('Pfizer','2025-08-11');assert.equal(august.upfront,null);
  assert.equal(august.nominal_maximum.current.qualifier,'UP_TO');assert.equal(august.nominal_maximum.prior.qualifier,'STATED');
  assert.equal(august.components.find(row=>row.kind==='CASH').delta.value,4);
  assert.equal(august.components.find(row=>row.kind==='CVR').prior,null);
  const stock=find('Party 2','2025-08-17');assert.equal(stock.upfront.value,0);assert(!stock.components.some(row=>row.kind==='CASH'));
  const equivalent=find('Party 1','2025-08-17');assert.equal(equivalent.nominal_maximum.current.qualifier,'APPROXIMATE_UP_TO');
  assert.equal(equivalent.nominal_maximum.includes_contingent,null);assert.deepEqual(equivalent.components,[]);
  assert.equal(find('Party 1','2025-09-20').nominal_maximum.approximate,true);
});
