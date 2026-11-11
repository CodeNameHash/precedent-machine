'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
const cheerio=require('cheerio');
require.extensions['.css']=module=>{module.exports=new Proxy({},{get:(_target,key)=>key});};
const {LawyerEventBody,informativePoints}=require('../components/storylines/LawyerEventBody');
const {LawyerProposalHistory}=require('../components/storylines/LawyerProposalHistory');
const {LawyerAdvisersView}=require('../components/storylines/LawyerAdvisersView');
const {LawyerDocumentsView,documentFamilies}=require('../components/storylines/LawyerDocumentsView');
const {LawyerProcessView}=require('../components/storylines/LawyerProcessView');
const file='.extract-runs/inphi-reviewed-connected-private-20261028-v1/f968922dd8625da134a5ed1d63e3b8473e917777a5b7fa0d272e9c0120f0098b.json';
const saved=fs.existsSync(file)?JSON.parse(fs.readFileSync(file)):null;
const styles=new Proxy({},{get:(_target,key)=>key});

test('repeated Inphi timeline copy is suppressed while material detail remains',{skip:!saved},()=>{
  const repeated=saved.draft.events.find(event=>/possible strategic transaction/i.test(event.card.title));
  const detailed=saved.draft.events.find(event=>/Ignatin contacts Tamer/i.test(event.card.title));
  assert.equal(informativePoints(repeated.card).length,0);
  assert.equal(informativePoints(detailed.card).length,1);
});

test('NDA and board cards use concise identity and inline detail controls',()=>{
  const nda=cheerio.load(renderToStaticMarkup(React.createElement(LawyerEventBody,{styles,card:{kind:'nda',title:'Marvell and Inphi enter mutual non-disclosure agreement',parties:['Marvell','Inphi'],standstill:'No standstill'}})));
  assert.equal(nda('.identityHeading').text(),'NDA signed');
  assert.equal(nda('.ndaBodyB h3').text(),'Marvell ↔ Inphi');
  const board=cheerio.load(renderToStaticMarkup(React.createElement(LawyerEventBody,{styles,card:{kind:'board',title:'Board meeting',attendees:[],subject:'Discussed strategic alternatives',determinations:[]},boardExpanded:false})));
  assert.equal(board('.boardMoreCue').text(),'See more detail');
  assert.equal(board('.boardMore').attr('open'),undefined);
});

test('Inphi proposals separate consideration and non-price comparison',{skip:!saved},()=>{
  const events=saved.draft.events.filter(event=>event.card.kind==='proposal');
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProposalHistory,{events})));
  assert.equal($('.priceTable tbody tr').length,6);
  assert.equal($('.feeTable tbody tr').length,0);
  assert.deepEqual($('.priceTable thead th').map((_index,node)=>$(node).text()).get(),
    ['Date','From','Total consideration','Upfront / form','CVR','Conditions']);
  assert.equal($('section.group').length,0);
  assert.match($('.priceTable tbody tr').first().text(),/September 29, 2020.*Marvell.*\$145\.00 per share.*25% cash and 75% stock/);
  const nonPrice=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProposalHistory,{events,initialMode:'non-price'})));
  assert.equal(nonPrice('.priceTable').length,0);
  assert.equal(nonPrice('.feeTable tbody tr').length,4);
});

test('Inphi advisers render as a role-by-party matrix',{skip:!saved},()=>{
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerAdvisersView,{selections:saved.viewSelections.advisers,
    targetName:'Inphi',partyNames:['Inphi','Marvell']})));
  assert.deepEqual($('thead th').map((_index,node)=>$(node).text()).get(),['Adviser type','Inphi','Marvell']);
  assert.match($('tbody tr').text(),/Financial adviser.*Qatalyst Partners.*J\.P\. Morgan/);
  assert.doesNotMatch($.text(),/selected based on|qualifications|reputation/);
});

test('Inphi documents merge exclusivity and expose merger draft history',{skip:!saved},()=>{
  const families=documentFamilies(saved.draft.events,saved.viewSelections.documents,saved.viewSelections.draft_revision,'Inphi');
  assert.equal(families.filter(row=>row.name==='Exclusivity agreement').length,1);
  assert(families.find(row=>row.name==='Merger agreement').rows.length>=4);
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerDocumentsView,{draft:saved.draft,
    selections:saved.viewSelections.documents,readingRevision:saved.viewSelections.draft_revision,targetName:'Inphi'})));
  assert.equal($('[data-document-family="Exclusivity agreement"]').length,1);
  assert.match($('[data-document-family="Merger agreement"]').text(),/Hogan Lovells.*4%.*Pillsbury.*7\.5%/i);
});

test('Inphi process shows participation and keeps the complete chronology expandable',{skip:!saved},()=>{
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProcessView,{draft:saved.draft,
    selections:saved.viewSelections.process,readingRevision:saved.viewSelections.draft_revision,
    targetName:'Inphi',chartRows:saved.viewSelections.proposal_chart})));
  assert.equal($('h2').length,0);
  assert.equal($('h3').filter((_index,node)=>$(node).text()==='Participation and progress').length,1);
  assert.equal($('.supportingChronology').length,1);assert.equal($('.supportingChronology').attr('open'),undefined);
  assert.equal($('[data-process-stage], .viewSwitch, .activityTiles').length,0);
});
