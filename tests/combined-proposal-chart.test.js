'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {selectProposalChartRows,proposalChart}=require('../lib/storylines/lawyer-proposal-chart');
const clone=value=>structuredClone(value);
const id=(kind,n)=>`${kind}:${String(n).padStart(64,'0')}`;

function fact(concept,idNumber,value,source=0) {
  const record_id=id('candidate',idNumber);
  return {record_ref:{occurrence_id:id('occurrence',idNumber),concept_id:concept,
    record_kind:'DRAFT_PROPOSAL',record_id,selected_revision_id:id('revision',idNumber)},
    record:{occurrence_id:id('occurrence',idNumber),concept_id:concept,record_kind:'DRAFT_PROPOSAL',
      record_id,selected_revision_id:id('revision',idNumber),value,evidence_span_ids:[id('evidence-span',idNumber)],later_revisions:[]},
    selected_evidence_span_ids:[id('evidence-span',idNumber)],source_units:[source]};
}
function proposal(idNumber=1) {
  return fact('bid.proposal',idNumber,{proposal_date:'2025-08-11',bidder:'Party 1',target:'Metsera',
    consideration:'$34.00 in cash plus a CVR',proposal_label:'August 11 proposal',
    source_binding_characterisation:'non-binding proposal'},0);
}
function calculation(proposalRecord,idNumber=2) {
  return fact('process.consideration_calculation',idNumber,{calculation_kind:'CONSIDERATION',
    subject:'Maximum consideration under the proposal',inputs:[
      {label:'Cash at closing',amount:'34.00',amount_basis:'PER_SHARE',currency:'$',
        input_role:'CONSIDERATION_COMPONENT',payment_timing:'UPFRONT'},
      {label:'Maximum CVR',amount:'5.00',amount_basis:'PER_SHARE',currency:'$',
        input_role:'CONSIDERATION_COMPONENT',payment_timing:'CONTINGENT'}],
    formula:'$34.00 plus up to $5.00 equals up to $39.00 per share.',result_amount:'39.00',
    result_unit:'MONEY',result_currency:'$',result_basis:'PER_SHARE',conversion_inputs:[],
    conversion_formula:null,result_origin:'SOURCE_REPORTED',related_event_references:[{
      kind:'CANDIDATE',candidate_id:proposalRecord.record_ref.record_id,concept_id:'bid.proposal',
      evidence_span_id:proposalRecord.selected_evidence_span_ids[0]}]},1);
}
function event(proposalRecord,idValue='proposal') {
  return {id:idValue,date:{label:'11 August 2025',start:'2025-08-11',end:'2025-08-11',precision:'DAY'},
    card:{kind:'proposal',title:'August 11 proposal',partyLabel:'FROM',party:'Party 1',terms:[
      {label:'Consideration',prefix:null,emphasis:null,text:'Party 1 proposed cash and a CVR.',source_units:[0]}]}};
}
function selections(proposalRecord,calculationRecord,eventId='proposal') {
  return [
    {event_id:eventId,proposal_record_id:proposalRecord.record_ref.record_id,
      calculation_record_id:calculationRecord.record_ref.record_id,metric:'INITIAL',
      amount_source:{kind:'INPUT',input_index:0},qualifier:'STATED'},
    {event_id:eventId,proposal_record_id:proposalRecord.record_ref.record_id,
      calculation_record_id:calculationRecord.record_ref.record_id,metric:'MAXIMUM',
      amount_source:{kind:'RESULT',input_index:null},qualifier:'UP_TO'}
  ];
}
function bindings(proposalRecord,calculationRecord,eventId='proposal') {
  return [{event_id:eventId,proposal_record_id:proposalRecord.record_ref.record_id,
    record_ids:[proposalRecord.record_ref.record_id,calculationRecord.record_ref.record_id]}];
}

test('selected calculation values become source-grounded chart rows without parsing display text',()=>{
  const origin=proposal(),calc=calculation(origin),shown=event(origin);
  const rows=selectProposalChartRows({events:[shown],records:[origin,calc],
    selections:selections(origin,calc),event_bindings:bindings(origin,calc)});
  assert.deepEqual(rows,[
    {event_id:'proposal',proposal_record_id:origin.record_ref.record_id,
      calculation_record_id:calc.record_ref.record_id,metric:'INITIAL',value:34,currency:'$',
      basis:'PER_SHARE',qualifier:'STATED',label:'$34.00 per share',source_units:[1]},
    {event_id:'proposal',proposal_record_id:origin.record_ref.record_id,
      calculation_record_id:calc.record_ref.record_id,metric:'MAXIMUM',value:39,currency:'$',
      basis:'PER_SHARE',qualifier:'UP_TO',label:'Up to $39.00 per share',source_units:[1]}
  ]);
  assert.equal(shown.card.terms[0].emphasis,null);
  const chart=proposalChart([shown],'Metsera',rows);
  assert.equal(chart.points.length,1);
  assert.equal(chart.points[0].initial.value,34);
  assert.equal(chart.points[0].maximum.value,39);
  assert.match(chart.points[0].paymentTerms,/Party 1 proposed cash and a CVR/);
});

test('selection requires the displayed proposal origin and an exact typed calculation reference',()=>{
  const origin=proposal(),calc=calculation(origin),shown=event(origin);
  const attempts=[
    value=>{value.selections[0].proposal_record_id=id('candidate',9);},
    value=>{value.records[1].record.value.related_event_references[0].candidate_id=id('candidate',9);},
    value=>{value.records[1].record.value.related_event_references[0].concept_id='meeting.occurrence';},
    value=>{value.records[1].record.value.related_event_references=[];},
    value=>{value.records[0].record_ref.concept_id='meeting.occurrence';value.records[0].record.concept_id='meeting.occurrence';},
    value=>{value.events[0].card.kind='board';}
  ];
  for(const mutate of attempts) {
    const value={events:[clone(shown)],records:[clone(origin),clone(calc)],selections:clone(selections(origin,calc)),
      event_bindings:clone(bindings(origin,calc))};
    mutate(value);assert.throws(()=>selectProposalChartRows(value),/PROPOSAL_CHART_/);
  }
});

test('chart selection refuses board values, adviser values, premiums, aggregates and inferred totals',()=>{
  const origin=proposal(),calc=calculation(origin),shown=event(origin);
  const attempts=[
    value=>{value.record.value.calculation_kind='PREMIUM';},
    value=>{value.record.value.result_unit='PERCENT';value.record.value.result_currency=null;value.record.value.result_basis=null;},
    value=>{value.record.value.result_basis='AGGREGATE';},
    value=>{value.record.value.result_origin='MODEL_CALCULATED';},
    value=>{value.record.value.result_amount=null;},
    value=>{value.record.value.result_amount='34 + 5';},
    value=>{value.record.value.result_amount='37.25';},
    value=>{value.record.value.inputs[0].payment_timing='CONTINGENT';},
    value=>{value.record.value.related_event_references=[{kind:'CANDIDATE',candidate_id:id('candidate',8),
      concept_id:'meeting.occurrence',evidence_span_id:id('evidence-span',8)}];}
  ];
  for(const mutate of attempts) {
    const changed=clone(calc);mutate(changed);
    assert.throws(()=>selectProposalChartRows({events:[shown],records:[origin,changed],
      selections:selections(origin,changed),event_bindings:bindings(origin,changed)}),/PROPOSAL_CHART_/);
  }
});

test('a proposal-linked adviser NPV and a CVR-only subtotal cannot become the proposal maximum',()=>{
  const origin=proposal(),shown=event(origin),maximum=selections(origin,calculation(origin))[1];
  const npv=calculation(origin);npv.record.value.result_amount='36.25';npv.record.value.formula=null;
  assert.throws(()=>selectProposalChartRows({events:[shown],records:[origin,npv],selections:[maximum],
    event_bindings:bindings(origin,npv)}),/PROPOSAL_CHART_METRIC_INVALID/);
  const cvr=calculation(origin);cvr.record.value.inputs=[cvr.record.value.inputs[1]];
  cvr.record.value.result_amount='5.00';
  assert.throws(()=>selectProposalChartRows({events:[shown],records:[origin,cvr],selections:[maximum],
    event_bindings:bindings(origin,cvr)}),/PROPOSAL_CHART_METRIC_INVALID/);
});

test('metric and amount source are closed and initial cash stays separate from total maximum',()=>{
  const origin=proposal(),calc=calculation(origin),shown=event(origin);
  const attempts=[
    rows=>{rows[0].metric='MAXIMUM';},
    rows=>{rows[0].qualifier='UP_TO';},
    rows=>{rows[0].amount_source.input_index=1;},
    rows=>{rows[1].metric='INITIAL';},
    rows=>{rows[1].qualifier='STATED';},
    rows=>{rows[1].amount_source={kind:'INPUT',input_index:0};},
    rows=>{rows[1].extra=true;}
  ];
  for(const mutate of attempts) {
    const rows=clone(selections(origin,calc));mutate(rows);
    assert.throws(()=>selectProposalChartRows({events:[shown],records:[origin,calc],selections:rows,
      event_bindings:bindings(origin,calc)}),
      /PROPOSAL_CHART_/);
  }
});

test('same source anchor references are accepted only against selected proposal evidence',()=>{
  const origin=proposal(),calc=calculation(origin),shown=event(origin);
  calc.record.value.related_event_references=[{kind:'SOURCE_ANCHOR',concept_id:'bid.proposal',
    evidence_span_id:origin.selected_evidence_span_ids[0]}];
  assert.equal(selectProposalChartRows({events:[shown],records:[origin,calc],
    selections:selections(origin,calc),event_bindings:bindings(origin,calc)}).length,2);
  calc.record.value.related_event_references[0].evidence_span_id=id('evidence-span',99);
  assert.throws(()=>selectProposalChartRows({events:[shown],records:[origin,calc],
    selections:selections(origin,calc),event_bindings:bindings(origin,calc)}),/PROPOSAL_CHART_REFERENCE_INVALID/);
});

test('chart excludes target counterproposals and records unsupported dates or metrics as unplotted',()=>{
  const origin=proposal(),calc=calculation(origin),shown=event(origin),rows=selectProposalChartRows({events:[shown],
    records:[origin,calc],selections:selections(origin,calc),event_bindings:bindings(origin,calc)});
  const counter=clone(shown);counter.id='counter';counter.card.party='Metsera';
  const noRows=clone(shown);noRows.id='no-rows';
  const ranged=clone(shown);ranged.id='ranged';ranged.date.precision='RANGE';
  const result=proposalChart([shown,counter,noRows,ranged],'Metsera',rows);
  assert.equal(result.points.length,1);
  assert.deepEqual(result.unplotted,['no-rows','ranged']);
});

test('duplicate metrics, mixed currencies and stale chart rows fail closed',()=>{
  const origin=proposal(),calc=calculation(origin),shown=event(origin),base=selections(origin,calc);
  assert.throws(()=>selectProposalChartRows({events:[shown],records:[origin,calc],selections:[base[0],base[0]],
    event_bindings:bindings(origin,calc)}),
    /PROPOSAL_CHART_SELECTION_DUPLICATE/);
  const rows=selectProposalChartRows({events:[shown],records:[origin,calc],selections:base,
    event_bindings:bindings(origin,calc)});
  assert.throws(()=>proposalChart([shown],'Metsera',[...rows,{...rows[0],event_id:'missing'}]),
    /PROPOSAL_CHART_ROW_INVALID/);
  assert.throws(()=>proposalChart([shown],'Metsera',[rows[0],{...rows[1],currency:'EUR'}]),
    /PROPOSAL_CHART_CURRENCY_MISMATCH/);
});

test('event binding proves the selected proposal origin and calculation membership',()=>{
  const origin=proposal(),calc=calculation(origin),shown=event(origin),base={events:[shown],records:[origin,calc],
    selections:selections(origin,calc),event_bindings:bindings(origin,calc)};
  for(const mutate of [
    value=>{value.event_bindings[0].proposal_record_id=id('candidate',9);},
    value=>{value.event_bindings[0].record_ids=[origin.record_ref.record_id];},
    value=>{value.event_bindings[0].record_ids.push(origin.record_ref.record_id);},
    value=>{value.event_bindings[0].event_id='missing';}
  ]) {
    const changed=clone(base);mutate(changed);
    assert.throws(()=>selectProposalChartRows(changed),/PROPOSAL_CHART_EVENT_BINDING_INVALID/);
  }
});

test('historical drafts retain the explicit display-term fallback when no shared rows are supplied',()=>{
  const origin=proposal(),shown=event(origin);
  shown.card.terms=[
    {label:'Initial consideration',prefix:null,emphasis:'$34.00',text:'cash per share',source_units:[0]},
    {label:'Contingent consideration',prefix:null,emphasis:'Up to $5.00',text:'cash per share',source_units:[0]},
    {label:'Total value',prefix:null,emphasis:'Up to $39.00',text:'per share',source_units:[0]}
  ];
  const historical=proposalChart([shown],'Metsera');
  assert.equal(historical.points[0].initial.value,34);
  assert.equal(historical.points[0].maximum.value,39);
  assert.equal(historical.currency,'$');
  assert.equal(proposalChart([shown],'Metsera',[]).points.length,0);
});

test('v2 requires an explicit upfront input, while v1 saved selections remain readable',()=>{
  const origin=proposal(),calc=calculation(origin),shown=event(origin);
  calc.record.value.calculation_kind='PRICE';
  calc.record.value.result_amount='21.13';calc.record.value.inputs=[];
  const selection={...selections(origin,calc)[0],amount_source:{kind:'RESULT',input_index:null}};
  const input={events:[shown],records:[origin,calc],selections:[selection],event_bindings:bindings(origin,calc)};
  assert.equal(selectProposalChartRows(input)[0].metric,'INITIAL');
  assert.throws(()=>selectProposalChartRows({...input,selection_version:2}),/PROPOSAL_CHART_METRIC_INVALID/);
  const rows=selectProposalChartRows({...input,selection_version:2,
    selections:[{...selection,metric:'EQUIVALENT'}]});
  assert.equal(rows[0].label,'$21.13 per share');
  assert.equal(proposalChart([shown],'Metsera',rows).points[0].initial,null);
  calc.record.value.inputs=[{label:'Price, timing not stated',amount:'21.13',currency:'$',
    amount_basis:'PER_SHARE',input_role:'CONSIDERATION_COMPONENT',payment_timing:null}];
  assert.throws(()=>selectProposalChartRows({...input,selection_version:2,
    selections:[{...selection,amount_source:{kind:'INPUT',input_index:0}}]}),/PROPOSAL_CHART_METRIC_INVALID/);
  calc.record.value.inputs[0].payment_timing='UPFRONT';
  assert.equal(selectProposalChartRows({...input,selection_version:2,
    selections:[{...selection,amount_source:{kind:'INPUT',input_index:0}}]})[0].metric,'INITIAL');
  for(const version of [null,0,4,'2',true])assert.throws(
    ()=>selectProposalChartRows({...input,selection_version:version}),/PROPOSAL_CHART_VERSION_INVALID/);
});

test('v2 preserves an approximate maximum equivalent without presenting it as initial value',()=>{
  const origin=proposal(),calc=calculation(origin),shown=event(origin);
  shown.card.title='Party 1 oral indication';
  calc.record.value.calculation_kind='PRICE';calc.record.value.result_amount='90.68';
  calc.record.value.inputs=[];
  const selection={...selections(origin,calc)[0],metric:'EQUIVALENT',
    amount_source:{kind:'RESULT',input_index:null},qualifier:'APPROXIMATE_UP_TO'};
  const input={events:[shown],records:[origin,calc],selections:[selection],event_bindings:bindings(origin,calc)};
  assert.throws(()=>selectProposalChartRows(input),/PROPOSAL_CHART_METRIC_INVALID/);
  const rows=selectProposalChartRows({...input,selection_version:2});
  assert.equal(rows[0].label,'Up to approximately $90.68 per share');
  assert.equal(rows[0].qualifier,'APPROXIMATE_UP_TO');
  const point=proposalChart([shown],'Metsera',rows).points[0];
  assert.equal(point.initial,null);assert.equal(point.maximum,null);
  assert.equal(point.equivalent.value,90.68);assert.equal(point.status,'Party 1 oral indication');
  for(const metric of ['INITIAL','MAXIMUM'])assert.throws(()=>selectProposalChartRows({...input,
    selection_version:2,selections:[{...selection,metric}]}),/PROPOSAL_CHART_METRIC_INVALID/);
});

test('v2 keeps indicated total and explicit signing cash distinct without deriving remaining consideration',()=>{
  const origin=proposal(),calc=calculation(origin),shown=event(origin);
  shown.card.title='Party 1 indication, not a concrete proposal';
  calc.record.value.calculation_kind='PRICE';calc.record.value.result_amount='87.00';
  calc.record.value.inputs=[{label:'Indicated total',amount:'87.00',currency:'$',amount_basis:'PER_SHARE',
    input_role:'CONSIDERATION_COMPONENT',payment_timing:null}];
  const cash=clone(calc);cash.record_ref.record_id=id('candidate',3);cash.record.record_id=id('candidate',3);
  cash.record.value.result_amount='50.00';cash.record.value.inputs=[{label:'Cash after signing',amount:'50.00',
    currency:'$',amount_basis:'PER_SHARE',input_role:'CONSIDERATION_COMPONENT',payment_timing:'UPFRONT'}];
  const base=selections(origin,calc)[0];
  const rows=selectProposalChartRows({selection_version:2,events:[shown],records:[origin,calc,cash],selections:[
    {...base,metric:'EQUIVALENT',amount_source:{kind:'RESULT',input_index:null},qualifier:'APPROXIMATE'},
    {...base,calculation_record_id:cash.record_ref.record_id}
  ],event_bindings:[{...bindings(origin,calc)[0],record_ids:[origin.record_ref.record_id,
    calc.record_ref.record_id,cash.record_ref.record_id]}]});
  const point=proposalChart([shown],'Metsera',rows).points[0];
  assert.equal(point.initial.value,50);assert.equal(point.equivalent.value,87);
  assert.equal(point.maximum,null);assert.match(point.status,/not a concrete proposal/);
  assert.equal(point.equivalent.label,'Approximately $87.00 per share');
});

test('chart helper remains usable without server-only modules in a browser bundle',()=>{
  const fs=require('node:fs'),vm=require('node:vm');
  const context={module:{exports:{}}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../lib/storylines/lawyer-proposal-chart'),'utf8'),context);
  assert.equal(typeof context.module.exports.selectProposalChartRows,'function');
  assert.equal(typeof context.module.exports.proposalChart,'function');
  assert.equal(context.module.exports.proposalChart([],'Metsera',[]).points.length,0);
});

test('a comparison-only market price cannot be selected as an offered price in any chart version',()=>{
  const origin=proposal(),calc=calculation(origin),shown=event(origin);
  calc.record.value.calculation_kind='PRICE';calc.record.value.result_amount='85.49';
  calc.record.value.inputs=[{label:'One-day prior closing price',amount:'85.49',currency:'$',
    amount_basis:'PER_SHARE',input_role:'COMPARISON_PRICE',payment_timing:null}];
  const base={...selections(origin,calc)[0],metric:'EQUIVALENT',amount_source:{kind:'RESULT',input_index:null}};
  const input={events:[shown],records:[origin,calc],event_bindings:bindings(origin,calc)};
  for(const selection_version of [1,2])assert.throws(()=>selectProposalChartRows({...input,selection_version,selections:[base]}),/PROPOSAL_CHART_METRIC_INVALID/);
  for(const metric of ['OFFERED_PRICE','SOURCE_ADJUSTED_PRICE'])assert.throws(()=>selectProposalChartRows({...input,selection_version:3,
    selections:[{...base,metric,range_role:'POINT'}]}),/PROPOSAL_CHART_METRIC_INVALID/);
  calc.record.value.inputs.push({label:'Source-stated cash adjustment',amount:'2.00',currency:'$',
    amount_basis:'PER_SHARE',input_role:'OTHER_INPUT',payment_timing:null});
  calc.record.value.result_amount='87.49';
  assert.equal(selectProposalChartRows({...input,selection_version:3,
    selections:[{...base,metric:'SOURCE_ADJUSTED_PRICE',range_role:'POINT'}]})[0].value,87.49);
});
