'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {statedAmount,proposalChart}=require('../lib/storylines/lawyer-proposal-chart');
const {readingFixture}=require('./fixtures/lawyer-reading-account.cjs');

const fs=require('node:fs'),path=require('node:path');
test('coverage counts checked bidder origins, not joint negotiation cards, and incomplete origins have no total',()=>{
  const {proposalChartCoverage}=require('../lib/storylines/lawyer-proposal-chart');
  const events=['offer','joint','counter'].map(id=>({id,card:{kind:'proposal',partyLabel:'FROM',party:'Bidder'}}));
  const entries=new Map(events.map(event=>[event.id,{bidder_origin_checked:true,is_bidder_proposal:event.id==='offer'}]));
  assert.deepEqual([...proposalChartCoverage(events,entries)],['offer']);
  assert.equal(proposalChartCoverage(events,new Map([...entries].slice(0,2))),null);
  entries.get('joint').bidder_origin_checked=false;assert.equal(proposalChartCoverage(events,entries),null);
  assert.equal(proposalChartCoverage(events),null);
});
const currentFile=path.join(__dirname,'../.extract-runs/compiled-private-readers-20261018/metsera-board-valuations.json');
test('current Metsera plots the same16 points and reports16 checked bidder proposals, not17',{skip:!fs.existsSync(currentFile)},()=>{
  const current=JSON.parse(fs.readFileSync(currentFile)),{prepareProposalHistoryPresentation}=require('../lib/server/combined-proposal-history-presentation');
  const history=prepareProposalHistoryPresentation({preview:current.preview,details:current.event_details,sources:current.sources,
    review:require('../server-data/metsera-board-valuations-proposal-history-review.json')});
  const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),cheerio=require('cheerio');
  const {ProposalValueChart}=require('../components/storylines/ProposalValueChart');
  const props={events:current.preview.draft.events,targetName:'Metsera',limitations:[],onOpen(){},styles:{},
    chartRows:current.preview.viewSelections.proposal_chart,proposalEntries:new Map(history.entries.map(row=>[row.event_id,row]))};
  const html=renderToStaticMarkup(React.createElement(ProposalValueChart,props)),page=cheerio.load(html);
  assert.equal(page('svg [role=button]').length,16);assert.match(page.text(),/16 of 16 bidder proposals plotted/);
  assert.doesNotMatch(page.text(),/of 17|Some proposals lack a supported/);
  const original=cheerio.load(renderToStaticMarkup(React.createElement(ProposalValueChart,{...props,proposalEntries:undefined})));
  assert.deepEqual(page('svg [role=button]').map((i,node)=>page(node).attr('aria-label')).get(),
    original('svg [role=button]').map((i,node)=>original(node).attr('aria-label')).get());
  const first=history.entries.find(row=>row.is_bidder_proposal);props.proposalEntries.delete(first.event_id);
  const partial=renderToStaticMarkup(React.createElement(ProposalValueChart,props));
  assert.match(partial,/16 proposals plotted/);assert.doesNotMatch(partial,/of 16 bidder proposals/);
});
const savedFile=path.join(__dirname,'../.extract-runs/combined-product-metsera-20260913/lawyer-reading-previews/e739f051eaedecf9c67d282de5444f5fcefc2bcad79bde8ad52e10ea05341e12.json');
test('saved headline graph includes every bidder proposal and upfront view discloses its coding gaps',{
  skip:!fs.existsSync(savedFile)
},()=>{
  const saved=JSON.parse(fs.readFileSync(savedFile,'utf8'));
  const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),cheerio=require('cheerio');
  const {ProposalValueChart}=require('../components/storylines/ProposalValueChart');
  const props={events:saved.draft.events,allEvents:saved.draft.events,targetName:'Metsera',limitations:[],onOpen(){},styles:{},chartRows:saved.viewSelections.proposal_chart};
  const headline=cheerio.load(renderToStaticMarkup(React.createElement(ProposalValueChart,props)));
  assert.equal(headline('svg [role=button]').length,16);
  assert.match(headline.text(),/16 proposals plotted/);
  assert.doesNotMatch(headline.text(),/of 16 bidder proposals/);
  assert.match(headline.text(),/Headline \(inc\. CVR\)/);
  assert.match(headline.text(),/Upfront consideration/);
  const useState=React.useState;
  try{
    React.useState=value=>[value==='maximum'?'initial':value,()=>{}];
    const upfront=cheerio.load(renderToStaticMarkup(ProposalValueChart(props)));
    assert.equal(upfront('svg [role=button]').length,3);
    assert.match(upfront.text(),/3 proposals plotted/);
    assert.match(upfront.text(),/do not yet have a separately checked upfront amount/);
  }finally{React.useState=useState;}
});

test('chart refuses unstated units, aggregate amounts, ranges and calculated totals',()=>{
  const term={emphasis:'Up to $39.00',text:'per share',prefix:null,source_units:[1]};
  assert.equal(statedAmount(term).value,39);
  assert.equal(statedAmount({...term,text:'aggregate'}),null);
  assert.equal(statedAmount({...term,emphasis:'$6.5 billion'}),null);
  assert.equal(statedAmount({...term,emphasis:'$15–$20'}),null);
  assert.equal(statedAmount({...term,prefix:'Estimated'}),null);
});
test('chart counterproposal note names the selected target, not the development deal',()=>{
  const {draft}=readingFixture(),proposal=draft.events.find(event=>event.card.kind==='proposal');
  proposal.card.partyLabel='FROM';proposal.card.party='Bidder';
  proposal.card.terms=[{label:'Upfront consideration',emphasis:'$8.50',text:'per share',source_units:[1]}];
  const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
  const {ProposalValueChart}=require('../components/storylines/ProposalValueChart');
  const html=renderToStaticMarkup(React.createElement(ProposalValueChart,{events:[proposal],targetName:'SecureWorks',
    limitations:[],onOpen(){},styles:{}}));
  assert.match(html,/SecureWorks counterproposals/);assert.doesNotMatch(html,/Metsera counterproposals/);
});

test('chart separates target counterproposals, preserves form and never computes maximum from components',()=>{
  const {draft}=readingFixture();
  const proposal=draft.events.find(event=>event.card.kind==='proposal');
  proposal.card.partyLabel='FROM';
  proposal.card.terms=[{label:'Initial consideration',emphasis:'$34.00',text:'stock per share',source_units:[1]},
    {label:'Contingent consideration',emphasis:'Up to $5.00',text:'cash per share',source_units:[1]}];
  const counter=structuredClone(proposal);counter.id='counter';counter.card.party='Example Company';
  const result=proposalChart([proposal,counter],'Example Company');
  assert.equal(result.points.length,1);
  assert.equal(result.points[0].maximum,null);
  assert.match(result.points[0].paymentTerms,/stock per share; Up to \$5.00 cash per share/);
  proposal.date.precision='RANGE';
  assert.deepEqual(proposalChart([proposal],'Example Company').unplotted,['proposal']);
});
