'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),cheerio=require('cheerio');
require.extensions['.css']=module=>{module.exports=new Proxy({},{get:(_target,key)=>key});};
const {LawyerDocumentsView,documentFamilies,documentFamilyName,documentHeading,standaloneProposalDocument}=require('../components/storylines/LawyerDocumentsView');
test('document family labels merge equivalent agreement names',()=>{
  for(const title of ['Exclusivity agreement','Inphi agreed not to solicit proposals through November 3'])assert.equal(documentFamilyName(title),'Exclusivity agreement');
  for(const title of ['Initial merger agreement draft','Pillsbury revised draft','Termination fee left open'])assert.equal(documentFamilyName(title),'Merger agreement');
  assert.equal(documentFamilyName('Mutual non-disclosure agreement'),'Non-disclosure agreement');
});
test('literal checked headings are shortened without inventing document types',()=>{
  assert.equal(documentHeading('The merger agreement'),'Merger agreement');assert.equal(documentHeading('Unclassified exchange'),'Unclassified exchange');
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
  assert.deepEqual($('[data-document-family="Merger agreement"] thead th').map((_index,node)=>$(node).text()).get(),['Date','Sending party','Key terms or change','Evidence']);
  assert.match($('[data-document-family="Merger agreement"]').text(),/Hogan Lovells.*Pillsbury.*termination fee/i);
});
