'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),cheerio=require('cheerio');
require.extensions['.css']=module=>{module.exports=new Proxy({},{get:(_target,key)=>key});};
const {LawyerProcessView,processOverview,checkedStandaloneActivities,groupStandaloneActivities}=require('../components/storylines/LawyerProcessView');
const events=[
  {id:'nda',date:{start:'2025-01-01',label:'1 January'},source_units:[1],card:{kind:'nda',title:'NDA signed',parties:['Target','Party A'],standstill:'None'}},
  {id:'bid',date:{start:'2025-01-02',label:'2 January'},source_units:[2],card:{kind:'proposal',title:'Offer',partyLabel:'FROM',party:'Party A',terms:[]}},
  {id:'talk',date:{start:'2025-01-03',label:'3 January'},source_units:[3],card:{kind:'event',title:'Discussion',points:[]}}
];
const selections=[{party:'Party A',event_ids:['nda','bid','talk']}];
test('process layout shrinks beside the detail panel and confines table overflow to its scroll wrapper',()=>{
  const css=fs.readFileSync(require.resolve('../components/storylines/LawyerProcessView.module.css'),'utf8');
  assert.match(css,/\.freshProcess\{grid-template-columns:minmax\(0,1fr\);min-width:0;width:100%;max-width:100%\}/);
  assert.match(css,/\.freshProcess>\*\s*,\.processHero dl>div,\.exclusivityStrip>li\{min-width:0;max-width:100%\}/);
  assert.match(css,/\.freshTableWrap\{min-width:0;width:100%;max-width:100%;overflow-x:auto\}/);
});
test('process overview keeps groups, NDAs and bidder offers as separate measures',()=>{
  const overview=processOverview(events,selections,{targetName:'Target'});assert.equal(overview.participants.length,1);assert.equal(overview.ndas.length,1);assert.equal(overview.proposalCount,1);
});
// A metric's <dd> holds its value and, in a <small>, its detail; read the value alone.
const metricValue=($,node)=>$(node).clone().children('small').remove().end().text();
test('Process pending figures are loading, while a completed unavailable read stays unavailable',()=>{
  const props={draft:{events},selections,targetName:'Target',typedDataRequired:true,typedDataReady:false};
  const pending=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProcessView,{...props,typedDataLoading:true})));
  assert.equal(pending('.processHero dd').length,4);
  assert(pending('.processHero dd').toArray().every(node=>metricValue(pending,node)==='Loading…'));
  assert.match(pending('.processHero').text(),/Parties with recorded offers/);
  const unavailable=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProcessView,props)));
  assert(unavailable('.processHero dd').slice(0,3).toArray().every(node=>metricValue(unavailable,node)==='Not available'));
  assert.equal(metricValue(unavailable,unavailable('.processHero dd').last()),'1');
});
test('process view merges parent and parent affiliate under the named buyer',()=>{
  const duplicate=[{party:'Parent',event_ids:['bid']},{party:'Affiliate of Parent',event_ids:['talk']}];
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProcessView,{draft:{events},selections:duplicate,
    targetName:'Target',dealName:'Target / Johnson & Johnson'})));
  const tabs=$('[role="tablist"][aria-label="Process parties"] button').map((_i,node)=>$(node).text()).get();
  assert.deepEqual(tabs,['Johnson & Johnson']);
  assert.doesNotMatch($.text(),/Affiliate of Parent|\bParent\b/);
});
test('process view leads with participation and keeps the event list in a closed disclosure',()=>{
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProcessView,{draft:{events},selections,targetName:'Target'})));
  assert.equal($('h2').length,0);assert.equal($('h3').filter((_index,node)=>$(node).text()==='Participation and progress').length,1);
  assert.equal($('[role="tablist"][aria-label="Process parties"]').length,1);
  assert.match($('nav[aria-label="Process section navigation"]').text(),/Party history.*All recorded events/);
  assert.equal($('.supportingChronology tbody tr').length,3);assert.equal($('.supportingChronology').attr('open'),undefined);
  assert.equal($('.viewSwitch,.activityTiles,[data-process-stage]').length,0);
});
test('chronology retains event and source controls',()=>{
  const opened=[],sourced=[],tree=LawyerProcessView({draft:{events},selections,targetName:'Target',onOpen:id=>opened.push(id),onSource:(...args)=>sourced.push(args)});
  const buttons=[];function walk(node){if(!node||typeof node!=='object')return;if(typeof node.type==='function')return walk(node.type.prototype?.render?new node.type(node.props).render():node.type(node.props));if(node.type==='button')buttons.push(node);React.Children.forEach(node.props?.children,walk);}walk(tree);
  buttons.find(button=>button.props.children==='Offer').props.onClick();buttons.filter(button=>button.props.children==='Source')[1].props.onClick();
  assert.deepEqual(opened,['bid']);assert.deepEqual(sourced,[['bid',[2]]]);
});
test('standalone activity helpers keep reading bindings and source order',()=>{
  const rows=[{record_id:'b',text:'Later',period:'Later',reported_count:null,count_qualifier:'UNKNOWN',conditions:[],source_units:[2]},
    {record_id:'a',text:'Earlier',period:'Earlier',reported_count:null,count_qualifier:'UNKNOWN',conditions:[],source_units:[1]}];
  assert.deepEqual(groupStandaloneActivities(rows).map(group=>group.row.record_id),['a','b']);
  assert.equal(checkedStandaloneActivities(rows,'current','current').length,2);assert.equal(checkedStandaloneActivities(rows,'old','current').length,0);
});
test('installed Process headlines retain Rayze cash rises and show complete Mirati and Karuna upfront tracks',async t=>{
  const {loadCompletedDealCatalogue}=require('../lib/server/completed-deal-catalogue');
  const {readingRuntimeForSelection}=require('../lib/server/registered-combined-reading-page');
  const deals=(await loadCompletedDealCatalogue()).deals;
  for(const [key,label,count] of [['rayzebio','Price increases','3'],['mirati','Upfront increases','3'],['karuna','Upfront increases','1']]){
    const deal=deals.find(row=>row.key===key);if(!deal){t.diagnostic(key+' is not installed');continue;}
    const runtime=await readingRuntimeForSelection(deal.selection),page=await runtime.readPage(deal.selection);
    const detail=await runtime.demand(deal.selection,{mode:'view',view:'process',revision:deal.revision,preview_id:page.preview.previewId});
    const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProcessView,{draft:{events:detail.events},
      selections:page.preview.viewSelections.process,readingRevision:deal.revision,typedDataRequired:true,typedDataReady:true,
      chartRows:page.preview.viewSelections.proposal_chart,targetName:deal.label.split(' / ')[0],dealName:deal.label})));
    const metric=$('.processHero dl>div').eq(2);assert.equal(metric.find('dt').text(),label,key);
    assert.equal(metricValue($,metric.find('dd')),count,key);
  }
});
const inphi='.extract-runs/inphi-reviewed-connected-private-20261028-v1/f968922dd8625da134a5ed1d63e3b8473e917777a5b7fa0d272e9c0120f0098b.json';
test('current Inphi process renders its saved chronology in one table',{skip:!fs.existsSync(inphi)},()=>{
  const saved=JSON.parse(fs.readFileSync(inphi));const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProcessView,{draft:saved.draft,
    selections:saved.viewSelections.process,readingRevision:saved.viewSelections.draft_revision,targetName:'Inphi',chartRows:saved.viewSelections.proposal_chart})));
  assert.equal($('h3').filter((_index,node)=>$(node).text()==='Participation and progress').length,1);assert($('.supportingChronology tbody tr').length>=10);
});
