'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {selectProposalChartRows,proposalChart}=require('../lib/storylines/lawyer-proposal-chart');
const directory='.extract-runs/secureworks-product-chart-20261018';
const present=fs.existsSync(directory+'/basis.json');
function input(){
  const basis=JSON.parse(fs.readFileSync(directory+'/basis.json'));
  const reading=JSON.parse(fs.readFileSync(directory+'/reading.json'));
  const spans=new Map(basis.fact_account.evidence_catalog.map(row=>[row.evidence_span_id,row]));
  const units=new Map(basis.source_index.source_units.map(row=>[row.source_unit_id,row.index]));
  return {events:reading.draft.events,selection_version:3,selections:structuredClone(basis.layout.views.proposal_chart),
    records:basis.fact_account.records.map(row=>({...row,source_units:[...new Set(row.selected_evidence_span_ids.map(id=>units.get(spans.get(id).source_unit_id)))]})),
    event_bindings:basis.layout.events.filter(row=>row.kind==='PROPOSAL').map(row=>{
      const event=basis.event_account.events.find(event=>event.event_id===row.event_id);
      return {event_id:row.event_id,proposal_record_id:event.anchor.record_ref.record_id,record_ids:event.members.map(member=>member.record_ref.record_id)};
    })};
}
test('SecureWorks v3 covers all 14 offers without inventing upfront timing or merging holder prices',{skip:!present},()=>{
  const data=input(),rows=selectProposalChartRows(data);
  assert.equal(rows.length,21);assert.equal(new Set(rows.map(row=>row.event_id)).size,14);
  assert.equal(rows.filter(row=>row.metric==='INITIAL').length,0);
  assert.equal(rows.filter(row=>row.metric==='SOURCE_ADJUSTED_PRICE').length,4);
  assert.deepEqual(rows.filter(row=>row.range_role==='LOWER').map(row=>row.value),[8.9,8.57]);
  assert.deepEqual(rows.filter(row=>row.range_role==='UPPER').map(row=>row.value),[9.65,9.29]);
  const tender=rows.filter(row=>row.calculation_record_id.includes('266a7050'));
  assert.deepEqual(tender.map(row=>row.value),[9,9]);assert.notEqual(tender[0].input_label,tender[1].input_label);
  const chart=proposalChart(data.events,'Company',rows);
  assert.equal(chart.points.length,14);assert.equal(chart.unplotted.length,5);
  assert.ok(chart.unplotted.every(id=>!rows.some(row=>row.event_id===id)));
  const october=chart.points.find(point=>point.date==='2024-10-11');
  assert.deepEqual(october.scoped.map(row=>row.value),[7.5,9]);
  assert.equal(rows.some(row=>row.value===200000000),false);
});
test('v3 rejects comparison amounts, lone range bounds, stale ownership and invented upfront metrics',{skip:!present},()=>{
  for(const change of [
    data=>{data.selections.find(row=>row.calculation_record_id.includes('192e2f62')).amount_source.input_index=0;},
    data=>{data.selections=data.selections.filter(row=>row.range_role!=='UPPER');},
    data=>{data.selections[0].event_id=data.selections.at(-1).event_id;},
    data=>{data.selections[0].metric='INITIAL';}
  ]){const data=input();change(data);assert.throws(()=>selectProposalChartRows(data),/PROPOSAL_CHART_/);}
});

test('the SecureWorks chart renders all offered-price points with holder and range context',{skip:!present},()=>{
  const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),cheerio=require('cheerio');
  const {ProposalValueChart}=require('../components/storylines/ProposalValueChart');
  const data=input(),rows=selectProposalChartRows(data);
  const $=cheerio.load(renderToStaticMarkup(React.createElement(ProposalValueChart,{
    events:data.events,targetName:'Company',limitations:[],styles:{},chartRows:rows,onOpen:()=>{}})));
  assert.equal($('svg [role="button"]').length,17);
  assert.match($.text(),/14 offers plotted/);
  assert.match($('svg').text(),/lower bound/);assert.match($('svg').text(),/upper bound/);
  assert.match($('svg').text(),/owned by Dell/);assert.match($('svg').text(),/all other Company shares/);
  assert.equal($('button').filter((_,node)=>$(node).text()==='Upfront consideration').length,0);
});

test('full reading preparation refuses changed chart dependencies under an unchanged saved identity',{skip:!present},()=>{
  const {createCombinedLawyerReadingDraft}=require('../lib/server/combined-lawyer-reading-draft');
  const bytes=fs.readFileSync(directory+'/basis.json'),original=JSON.parse(bytes);
  for(const mutate of [
    row=>{row.record.value.inputs[1].amount='99.00';},
    row=>{row.record_ref.selected_revision_id='revision:'+'f'.repeat(64);},
    row=>{row.selected_evidence_span_ids=[];}
  ]){
    const basis=structuredClone(original);
    mutate(basis.fact_account.records.find(row=>row.record.record_id==='candidate:192e2f62c8825d709e8d23bff16bf0655f13cbc4ceeff6e5ebf2341d01e1f691'));
    assert.throws(()=>createCombinedLawyerReadingDraft(basis),/COMBINED_LAWYER_READING_DRAFT_ACCOUNT_ID_INVALID/);
  }
  assert.deepEqual(fs.readFileSync(directory+'/basis.json'),bytes);
});
