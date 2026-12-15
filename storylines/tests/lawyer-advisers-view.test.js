'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),cheerio=require('cheerio');
require.extensions['.css']=module=>{module.exports=new Proxy({},{get:(_target,key)=>key});};
const {LawyerAdvisersView,adviserGroups,adviserMatrix,adviserType}=require('../components/storylines/LawyerAdvisersView');
const rows=[{adviser:'Bank A',client:'Target',role:'financial advisor'},{adviser:'Firm A',client:'Target',role:'legal counsel'},
  {adviser:'Bank B',client:'Buyer',role:'Financial adviser'}];
test('adviser role labels collapse to stable matrix rows',()=>{assert.equal(adviserType('financial advisor to the board'),'Financial adviser');assert.equal(adviserType('legal counsel'),'Legal adviser');});
test('legal adviser and advisor roles share one row without inferring a client or engagement',()=>{
  for(const role of ['Legal adviser','legal advisor to Target','Legal counsel','law firm'])assert.equal(adviserType(role),'Legal adviser');
  const matrix=adviserMatrix([{adviser:'Firm A',client:'Target',role:'legal adviser'},
    {adviser:'Firm B',client:'Buyer',role:'legal advisor'},
    {adviser:'Firm C',client:'Target',role:'legal adviser',kind:'ATTENDANCE_ONLY'}],'Target',['Buyer']);
  assert.equal(matrix.rows.length,1);assert.equal(matrix.rows[0].type,'Legal adviser');
  assert.deepEqual(matrix.rows[0].values.get('Target'),['Firm A']);assert.deepEqual(matrix.rows[0].values.get('Buyer'),['Firm B']);
});
test('legacy grouping helper preserves exact client and adviser identities',()=>{assert.deepEqual(adviserGroups(rows,'Target').map(row=>row.client),['Target','Buyer']);});
test('named adviser matrix excludes generic adviser descriptions without changing source selections',()=>{
  const selections=[...rows,{adviser:'ITI’s legal advisors',client:'ITI',role:'participating in strategic discussions'},
    {adviser:"ITI's financial advisers",client:'ITI',role:'participating in strategic discussions'},
    {adviser:'the Board of Directors’ financial advisor',client:'Board',role:'provided valuation analysis'},
    {adviser:'Legal & General',client:'Buyer',role:'financial adviser'},
    {adviser:'Example Financial Advisors LLC',client:'Target',role:'financial adviser'}];
  const before=structuredClone(selections),matrix=adviserMatrix(selections,'Target',['Buyer']);
  assert.deepEqual(matrix.parties,['Target','Buyer']);
  assert.deepEqual(matrix.rows.map(row=>row.type),['Financial adviser','Legal adviser']);
  assert.deepEqual(matrix.rows[0].values.get('Buyer'),['Bank B','Legal & General']);
  assert.deepEqual(matrix.rows[0].values.get('Target'),['Bank A','Example Financial Advisors LLC']);
  assert.deepEqual(selections,before);
});
test('adviser role headings use types without inferring a financial engagement from its letter',()=>{
  assert.equal(adviserType('strategic advisor'),'Strategic adviser');
  assert.equal(adviserType('services under the Centerview engagement letter'),'Other adviser');
  assert.equal(adviserType('participating in strategic discussions'),'Other adviser');
});
test('advisers render as role rows and party columns with names only',()=>{
  const matrix=adviserMatrix(rows,'Target',['Target','Buyer']);assert.deepEqual(matrix.parties,['Target','Buyer']);
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerAdvisersView,{selections:rows,targetName:'Target',partyNames:['Target','Buyer']})));
  assert.deepEqual($('thead th').map((_index,node)=>$(node).text()).get(),['Adviser type','Target','Buyer']);
  assert.match($('tbody').text(),/Financial adviserBank ABank B.*Legal adviserFirm A/);assert.equal($('details').length,0);
});
test('advisers collapse generic company, board, parent and parent affiliate labels',()=>{
  const matrix=adviserMatrix([
    {adviser:'Latham & Watkins',client:'Company Board',role:'legal adviser'},
    {adviser:'Cravath',client:'Parent',role:'legal adviser'},
    {adviser:'Cravath',client:'Affiliate of Parent',role:'legal adviser'}
  ],'Momenta',['Momenta','Johnson & Johnson'],'Momenta / Johnson & Johnson');
  assert.deepEqual(matrix.parties,['Momenta','Johnson & Johnson']);
  assert.deepEqual(matrix.rows[0].values.get('Momenta'),['Latham & Watkins']);
  assert.deepEqual(matrix.rows[0].values.get('Johnson & Johnson'),['Cravath']);
});
test('BMS and Karuna source aliases use the existing named company columns',()=>{
  const selections=[{adviser:'Goldman Sachs',client:'Karuna',role:'financial adviser'},
    {adviser:'Covington & Burling LLP',client:'Bristol-Myers Squibb',role:'outside legal counsel'},
    {adviser:'Committee Counsel',client:'Karuna special committee',role:'legal adviser'}];
  const before=structuredClone(selections);
  const matrix=adviserMatrix(selections,'Karuna Therapeutics',['Bristol Myers Squibb'],
    'Karuna Therapeutics / Bristol Myers Squibb');
  assert.deepEqual(matrix.parties,['Karuna Therapeutics','Bristol Myers Squibb','Karuna special committee']);
  assert.deepEqual(matrix.rows[0].values.get('Karuna Therapeutics'),['Goldman Sachs']);
  assert.deepEqual(matrix.rows[1].values.get('Bristol Myers Squibb'),['Covington & Burling LLP']);
  assert.deepEqual(selections,before);
});
test('known target abbreviations cannot create extra adviser columns or cross-deal client merges',()=>{
  for(const [target,short] of [['Mirati Therapeutics','Mirati'],['Cougar Biotechnology','Cougar'],['Intra-Cellular Therapies','ITI']]){
    const selections=[{adviser:'Jefferies',client:short,role:'financial adviser'},
      {adviser:'Jefferies LLC',client:target,role:'financial advisor'},
      {adviser:'Committee Counsel',client:`${short} special committee`,role:'legal counsel'}];
    const original=structuredClone(selections),matrix=adviserMatrix(selections,target,['Buyer'],`${target} / Buyer`);
    assert.deepEqual(matrix.parties,[target,'Buyer',`${short} special committee`]);
    assert.deepEqual(matrix.rows[0].values.get(target),['Jefferies LLC']);
    assert.deepEqual(selections,original);
    const other=adviserMatrix([{adviser:'Firm',client:short,role:'legal counsel'}],'Other Target',['Buyer'],'Other Target / Buyer');
    assert.deepEqual(other.parties,['Other Target','Buyer',short]);
  }
});
test('short adviser names reuse only an expressly stated role for the same adviser and client',()=>{
  const selections=[{adviser:'Goodwin Procter LLP',client:'Target',role:'outside legal counsel'},
    {adviser:'Goodwin',client:'Target',role:'finalised open agreement items'},
    {adviser:'Goldman Sachs & Co. LLC',client:'Target',role:'financial advisor'},
    {adviser:'Goldman Sachs',client:'Target',role:'financial adviser'},
    {adviser:'Goodwin',client:'Buyer',role:'participating in discussions'},
    {adviser:'Firm Z',client:'Target',role:'participating in discussions'},
    {adviser:'Goodwin',client:'Target',role:'legal adviser',kind:'ATTENDANCE_ONLY'}];
  const before=structuredClone(selections),matrix=adviserMatrix(selections,'Target',['Buyer']);
  assert.deepEqual(matrix.rows.find(row=>row.type==='Legal adviser').values.get('Target'),['Goodwin Procter LLP']);
  assert.deepEqual(matrix.rows.find(row=>row.type==='Financial adviser').values.get('Target'),['Goldman Sachs & Co. LLC']);
  assert.deepEqual(matrix.rows.find(row=>row.type==='Other adviser').values.get('Target'),['Firm Z']);
  assert.deepEqual(matrix.rows.find(row=>row.type==='Other adviser').values.get('Buyer'),['Goodwin']);
  assert.deepEqual(selections,before);
});
test('unnamed bank groups do not become a second named Centerview adviser',()=>{
  const matrix=adviserMatrix([{adviser:'Centerview',client:'RayzeBio',role:'financial adviser'},
    {adviser:'certain investment banks, including Centerview Partners LLC (“Centerview”)',client:'RayzeBio',role:'provided insights'}],
    'RayzeBio',['Bristol Myers Squibb']);
  assert.deepEqual(matrix.rows.map(row=>row.type),['Financial adviser']);
  assert.deepEqual(matrix.rows[0].values.get('RayzeBio'),['Centerview']);
});
test('missing selections do not infer advisers',()=>{assert.match(renderToStaticMarkup(React.createElement(LawyerAdvisersView,{selections:[]})),/unavailable/);});
const inphi='.extract-runs/inphi-reviewed-connected-private-20261028-v1/f968922dd8625da134a5ed1d63e3b8473e917777a5b7fa0d272e9c0120f0098b.json';
test('Inphi matrix aligns Qatalyst and J.P. Morgan without appointment rationale',{skip:!fs.existsSync(inphi)},()=>{
  const saved=JSON.parse(fs.readFileSync(inphi));const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerAdvisersView,{selections:saved.viewSelections.advisers,targetName:'Inphi',partyNames:['Inphi','Marvell']})));
  assert.match($('tbody tr').text(),/Qatalyst Partners.*J\.P\. Morgan/);assert.doesNotMatch($.text(),/qualifications|reputation|selected based on/);
});
