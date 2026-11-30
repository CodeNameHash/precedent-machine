'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {displayValue,financialView} = require('../lib/research/seed-deal-financials');
const {legalRows,clauseAndReportedRows} = require('../lib/research/legal-terms');
const {roleRows} = require('../lib/research/adviser-supplement');
const {processRecords,signedPriceMatches} = require('../lib/research/process-source-checks');
const fact = (id,label,value,category='Deal and timing') => ({id,label,value,category});

test('profile, transaction economics and contractual terms have separate owners', () => {
  const attitude=fact(1,'Attitude','Friendly'),price=fact(2,'Price per share ($)','15.912');
  const consideration=fact(3,'Consideration','$8.30 cash, stock and one CVR'),premium=fact(4,'Premium to unaffected price','5%','Economics');
  const fee=fact(5,'Reverse fee ($M)','12','Economics'),structure=fact(6,'Structure','Merger');
  const facts=[attitude,price,consideration,premium,fee,structure];
  const overview=financialView(facts,'overview');
  assert.deepEqual(overview.groups.flatMap(group=>group.rows),[attitude]);
  assert.deepEqual(overview.metrics,[]);
  const economics=financialView(facts,'economics');
  const displayed=[economics.consideration,...economics.metrics.map(item=>item.row),...economics.groups.flatMap(item=>item.rows)].filter(Boolean);
  assert.deepEqual(displayed,[consideration,price,premium]);
  assert.deepEqual(legalRows('legal-summary',facts),[fee,structure]);
  assert.deepEqual(legalRows('agreement',facts),[structure]);
  assert.equal(displayValue(price),'$15.912');
});

test('preserves zero, dates, deal value scale and terms with multiple independent sources', () => {
  assert.equal(displayValue(fact(1,'Enterprise value ($M)','2345.678')),'$2,345.678 million');
  assert.equal(displayValue(fact(2,'Price per share ($)','0')),'Recorded as $0');
  assert.equal(displayValue(fact(3,'Signed','2024-04-15')),'Apr 15, 2024');
  const one=fact(4,'Agreement wording · Reverse fee','Buyer pays $12m.'),two=fact(5,'Reverse fee ($M)','10','Economics');
  two.status='conflict';
  const pct=fact(6,'Reverse fee (% of equity value)','2%','Economics');
  const {remaining,paired}=clauseAndReportedRows([one,two,pct]);
  assert.deepEqual(paired.get(one.id),[two,pct]);
  assert.deepEqual(remaining,[]);
  assert.deepEqual(clauseAndReportedRows([one,{...one,id:7},two]).remaining,[two]);
});

test('adviser roles match by client, adviser type and name, with conflicts retained', () => {
  const matrix={parties:['TargetCo','BuyerCo'],rows:[
    {type:'Financial adviser',values:new Map([['TargetCo',['Goldman Sachs']],['BuyerCo',['Citi Bank, N.A.']]])},
    {type:'Legal adviser',values:new Map([['TargetCo',['Paul, Weiss']]])},
  ]};
  const one=fact(1,'Target bank','Goldman, Sachs & Co.; Allen & Company LLC');
  const two=fact(2,'Buyer bank','Citigroup Global Markets Inc.');
  const three=fact(3,'Target counsel','Paul, Weiss, Rifkind, Wharton & Garrison LLP');
  const four={...fact(4,'Target bank','Goldman Sachs'),status:'conflict'};
  assert.deepEqual(roleRows([one,two,three,four],matrix),{additions:[
    {row:one,firms:['Allen & Company LLC']},{row:two,firms:['Citigroup Global Markets Inc.']},{row:four,firms:['Goldman Sachs']}],covered:[three]});
});

test('workbook bid duplicates retain a source path and distinct ranges and differing sources survive', () => {
  const p=fact(1,'Price per share ($)','58');
  const same=fact(2,'Signed price','Lowest bid ($) · 58\nHighest bid ($) · 58','Bid history');
  const range={...same,id:3,value:'Lowest bid ($) · 58\nHighest bid ($) · 70'};
  assert(signedPriceMatches(same,p));assert(!signedPriceMatches(range,p));
  const first={...fact(4,'Initial bid','125','Sale process'),sourceId:'workbook',origin:'one'};
  const another={...first,id:5,label:'First bid'};
  const independent={...another,id:6,sourceId:'independent'};
  const {records,paired}=processRecords([same,range,first,another,independent],[p]);
  assert.deepEqual(records,[range,first,independent]);assert.equal(paired.get(4),another);
});
