'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),cheerio=require('cheerio');
require.extensions['.css']=module=>{module.exports=new Proxy({},{get:(_target,key)=>key});};
const {LawyerAdvisersView,adviserGroups,adviserMatrix,adviserType}=require('../components/storylines/LawyerAdvisersView');
const rows=[{adviser:'Bank A',client:'Target',role:'financial advisor'},{adviser:'Firm A',client:'Target',role:'legal counsel'},
  {adviser:'Bank B',client:'Buyer',role:'Financial adviser'}];
test('adviser role labels collapse to stable matrix rows',()=>{assert.equal(adviserType('financial advisor to the board'),'Financial adviser');assert.equal(adviserType('legal counsel'),'Legal adviser');});
test('legacy grouping helper preserves exact client and adviser identities',()=>{assert.deepEqual(adviserGroups(rows,'Target').map(row=>row.client),['Target','Buyer']);});
test('advisers render as role rows and party columns with names only',()=>{
  const matrix=adviserMatrix(rows,'Target',['Target','Buyer']);assert.deepEqual(matrix.parties,['Target','Buyer']);
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerAdvisersView,{selections:rows,targetName:'Target',partyNames:['Target','Buyer']})));
  assert.deepEqual($('thead th').map((_index,node)=>$(node).text()).get(),['Adviser type','Target','Buyer']);
  assert.match($('tbody').text(),/Financial adviserBank ABank B.*Legal adviserFirm A/);assert.equal($('details').length,0);
});
test('missing selections do not infer advisers',()=>{assert.match(renderToStaticMarkup(React.createElement(LawyerAdvisersView,{selections:[]})),/unavailable/);});
const inphi='.extract-runs/inphi-reviewed-connected-private-20261028-v1/f968922dd8625da134a5ed1d63e3b8473e917777a5b7fa0d272e9c0120f0098b.json';
test('Inphi matrix aligns Qatalyst and J.P. Morgan without appointment rationale',{skip:!fs.existsSync(inphi)},()=>{
  const saved=JSON.parse(fs.readFileSync(inphi));const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerAdvisersView,{selections:saved.viewSelections.advisers,targetName:'Inphi',partyNames:['Inphi','Marvell']})));
  assert.match($('tbody tr').text(),/Qatalyst Partners.*J\.P\. Morgan/);assert.doesNotMatch($.text(),/qualifications|reputation|selected based on/);
});
