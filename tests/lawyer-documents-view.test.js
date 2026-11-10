'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),cheerio=require('cheerio');
require.extensions['.css']=module=>{module.exports=new Proxy({},{get:(_target,key)=>key});};
const {LawyerDocumentsView,documentFamilies,documentFamilyName,documentHeading,standaloneProposalDocument,mergerPositions}=require('../components/storylines/LawyerDocumentsView');
test('document family labels merge equivalent agreement names',()=>{
  for(const title of ['Exclusivity agreement','Inphi agreed not to solicit proposals through November 3'])assert.equal(documentFamilyName(title),'Exclusivity agreement');
  for(const title of ['Initial merger agreement draft','Pillsbury revised draft','Termination fee left open'])assert.equal(documentFamilyName(title),'Merger agreement');
  assert.equal(documentFamilyName('Mutual non-disclosure agreement'),'Non-disclosure agreement');
});
test('literal checked headings are shortened without inventing document types',()=>{
  assert.equal(documentHeading('The merger agreement'),'Merger agreement');assert.equal(documentHeading('Unclassified exchange'),'Unclassified exchange');
  for(const title of ['Transaction documents','Document negotiations','Documentation of financial adviser engagements']){
    assert.equal(documentHeading(' '+title+' '),title);assert.equal(documentFamilyName(' '+title+' '),title);
  }
});
test('standalone offers remain excluded from document families',()=>{
  assert.equal(standaloneProposalDocument({title:'Non-binding proposal'},[{event:{card:{kind:'proposal'}}}]),true);
  assert.equal(standaloneProposalDocument({title:'Merger agreement'},[{event:{card:{kind:'proposal'}}}]),false);
});
const inphi='.extract-runs/inphi-reviewed-connected-private-20261028-v1/f968922dd8625da134a5ed1d63e3b8473e917777a5b7fa0d272e9c0120f0098b.json';
test('Inphi documents contain one family per instrument and merger draft history',{skip:!fs.existsSync(inphi)},()=>{
  const saved=JSON.parse(fs.readFileSync(inphi)),families=documentFamilies(saved.draft.events,saved.viewSelections.documents,saved.viewSelections.draft_revision,'Inphi');
  assert.equal(families.filter(row=>row.name==='Exclusivity agreement').length,1);
  assert.equal(families.filter(row=>row.name==='Non-disclosure agreement').length,1);
  assert(families.find(row=>row.name==='Merger agreement').rows.length>=4);
});
test('document view is a chronological table with exact evidence controls',{skip:!fs.existsSync(inphi)},()=>{
  const saved=JSON.parse(fs.readFileSync(inphi)),opened=[],sourced=[];
  const tree=React.createElement(LawyerDocumentsView,{draft:saved.draft,selections:saved.viewSelections.documents,
    readingRevision:saved.viewSelections.draft_revision,targetName:'Inphi',onOpen:(...args)=>opened.push(args),onSource:(...args)=>sourced.push(args)});
  const $=cheerio.load(renderToStaticMarkup(tree));assert.equal($('[data-document-family="Exclusivity agreement"]').length,1);
  assert.equal($('[role="tablist"][aria-label="Document instruments"] [role="tab"]').length,5);
  assert.equal($('[role="tabpanel"][hidden]').length,4);
  assert.equal($('.familyHeader,h3').length,0,'instrument tabs serve as the titles directly above each table');
  assert.deepEqual($('[data-document-family="Merger agreement"] .mergerComparison thead th').map((_index,node)=>$(node).text()).get(),['Date / draft from','Inphi fiduciary fee','Marvell fiduciary fee','Marvell regulatory fee','Marvell shareholder rejection fee','Evidence']);
  assert.match($('[data-document-family="Merger agreement"]').text(),/Hogan Lovells.*4%.*Pillsbury.*7\.5%/i);
  assert.match($('[data-document-family="Merger agreement"]').text(),/October 23, 2020.*3%.*6%.*October 27, 2020.*390.*October 28, 2020.*300.*400.*460/i);
  assert.equal($('h2').length,0);assert.equal($('[data-document-family="Engagement letter · Marvell / J.P. Morgan"]').length,1);
  assert.equal($('[data-document-family="Engagement letter · Inphi / Qatalyst Partners"]').length,1);
  const nda=$('[data-document-family="Non-disclosure agreement"]');assert.equal(nda.find('tbody tr').length,2);
  assert.match(nda.text(),/September 20, 2020.*No standstill.*October 10, 2020.*180-day.*mutual employee non-solicitation/);
});
test('document versions consolidate repeated claims and compare only actual drafts',{skip:!fs.existsSync(inphi)},()=>{
  const saved=JSON.parse(fs.readFileSync(inphi));
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerDocumentsView,{draft:saved.draft,selections:saved.viewSelections.documents,
    readingRevision:saved.viewSelections.draft_revision,targetName:'Inphi'})));
  const matrix=$('[data-document-family="Merger agreement"] .mergerComparison');
  assert.equal(matrix.find('tbody tr').length,7);
  assert.equal(matrix.find('tbody tr[data-version-change="initial"]').length,1);
  assert(matrix.find('tbody tr[data-version-change="changed"]').length>=1);
  for(const day of [18,20,24,29])assert.doesNotMatch(matrix.text(),new RegExp(`October ${day}, 2020`));
  assert.match(matrix.find('tbody tr').eq(2).text(),/October 22.*300 millionPreviously: Reduced.*300 millionPreviously: Increased/);
  assert.match(matrix.find('tbody tr').eq(4).text(),/October 27.*390 millionPreviously: 3%.*390 millionPreviously: 6%/);
  const activity=$('[data-document-activity]');assert.equal(activity.attr('open'),undefined);
  assert.match(activity.text(),/October 29, 2020/);
  const engagement=$('[data-document-family="Engagement letter · Marvell / J.P. Morgan"]');
  assert.equal(engagement.find('tbody tr').length,1);assert.match(engagement.text(),/formally engage J\.P\. Morgan/);
  assert.doesNotMatch(engagement.text(),/Discussion|After the event/);
  const exclusivity=$('[data-document-family="Exclusivity agreement"]');
  assert.equal(exclusivity.find('tbody tr').length,1);assert.match(exclusivity.text(),/through November 3, 2020/);
});
test('thin generic draft summaries retain Oct 23 and Oct 27 fee positions',{skip:!fs.existsSync(inphi)},()=>{
  const saved=JSON.parse(fs.readFileSync(inphi));const events=saved.draft.events.map(event=>({...event,detail:{discussion:[],advice:[],decisions:[],terms:[],follow_up:[]}}));
  const family=documentFamilies(events,[],saved.revision,'Inphi').find(row=>row.name==='Merger agreement');
  const rows=mergerPositions(family,'Inphi').rows;
  assert.match(rows.find(row=>row.event.date.start==='2020-10-23').values.join(' '),/3%.*6%.*6%.*Removal accepted/);
  assert.match(rows.find(row=>row.event.date.start==='2020-10-27'&&/Hogan/.test(row.event.card.title)).values.join(' '),/390.*390.*390/);
});
test('document tables scroll inside a shrinkable mobile grid',()=>{
  const css=fs.readFileSync(require('node:path').join(__dirname,'../components/storylines/LawyerDocumentsView.module.css'),'utf8');
  assert.match(css,/\.root\{grid-template-columns:minmax\(0,1fr\)\}/);
  assert.match(css,/\.family\{min-width:0\}/);
  assert.match(css,/\.tableWrap\{max-width:100%\}/);
  assert.match(css,/\.tableWrap\{overflow-x:auto\}/);
});
