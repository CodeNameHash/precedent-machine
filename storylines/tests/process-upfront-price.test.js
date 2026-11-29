'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {upfrontPrice,upfrontComparable}=require('../lib/storylines/process-upfront-price');
const price=text=>upfrontPrice({text,source_units:[1]});

test('Mirati source consideration retains upfront amounts separately from contingent rights',()=>{
  const text=[
    '$64.00 per share in cash for all outstanding shares of Mirati',
    '$66.00 per share in cash as upfront payment plus two $5.00 per share CVRs, for a cumulative total of $10.00 per share, with respective milestone payments of $5.00 triggered by NDA acceptance of MRTX 1719 (PRMT5) in 2L+ NSCLC and by NDA acceptance of MRTX 1133 (G12D) in 2L+ PDAC',
    '$68.00 per share upfront with no CVRs',
    '$56.00 per share upfront with one CVR for $10.00 per share related to MRTX 1719 (PRMT5), payable upon NDA filing acceptance by the FDA for MRTX 1719 in second-line+ NSCLC',
    '$58.00 per share in upfront payment and one $12.00 per share CVR based on NDA acceptance for MRTX1719 (PRMT5) in second line+ NSCLC'
  ];
  const values=text.map(price);assert.deepEqual(values.map(row=>row.value),[64,66,68,56,58]);
  assert(values.every(row=>row.metric==='UPFRONT'&&row.qualifier==='STATED'));
  assert(values.slice(1).every((row,index)=>upfrontComparable(row,values[index])));
  assert.equal(price('$320.00 per share in cash plus an unvalued contingent value right').value,320);
  assert.equal(price('$40.00 cash per Share for all RayzeBio capital stock.').value,40);
});

test('upfront extraction refuses missing support, bounds, alternatives and a total with embedded components',()=>{
  for(const text of ['$58.00 per share','Below $58.00 per share','Up to $58.00 cash per share',
    'Approximately $58.00 per share upfront','$30 to $34 cash per share','$30–34 cash per share',
    '$30 cash per share or $34 cash per share','$30 per share upfront instead of $25 per share',
    '$163.00 per Inphi share: $66.00 cash plus stock valued at $97.00.',
    '$58.00 per share in stock','$58.00 per share in cash or stock','$58.00 per share in cash and stock',
    '$58.00 cash per share plus Buyer shares','$58.00 cash per share in aggregate',
    '$0 cash per share','64.00 per share in cash'])assert.equal(price(text),null,text);
  assert.equal(upfrontPrice({text:'$58 cash per share',source_units:[]}),null);
  assert.equal(upfrontPrice({text:'$58 cash per share',source_units:[-1]}),null);
});

test('upfront comparisons keep currency and exact share basis distinct',()=>{
  assert(upfrontComparable(price('$58 cash per share'),price('$56 in cash per Share')));
  assert(upfrontComparable(price('$58 per Target share upfront'),price('$56 cash per target Share')));
  for(const other of [price('€56 cash per share'),price('$56 cash per Buyer share'),price('$56 cash per common share'),
    {...price('$56 cash per share'),metric:'MAXIMUM',qualifier:'UP_TO'},null]){
    assert.equal(upfrontComparable(price('$58 cash per share'),other),false);
  }
  assert.equal(upfrontComparable(price('$58 per Class A share upfront'),price('$56 per Class B share upfront')),false);
});
test('Karuna exact cash forms preserve the share basis without accepting adjacent bound or stock language',()=>{
  assert.equal(price('per share consideration consisting of $320.00 in cash plus a contingent value right instrument').value,320);
  assert.equal(price('All-cash consideration of $330.00 per share, with no contingent value rights or other contingent consideration.').value,330);
  assert.equal(price('per Target share consideration consisting of $320 in cash plus a CVR').share_basis,'target');
  for(const text of ['per share consideration consisting of less than $330 in cash',
    'per share consideration consisting of $320 to $330 in cash','per share consideration consisting of $320 in stock',
    'per share consideration consisting of $320 in cash plus Buyer shares',
    'All-cash consideration of below $330 per share','All-cash consideration of $320 to $330 per share',
    'All-cash consideration that was meaningfully in excess of the Initial Party A Proposal, with a per-share all-cash purchase price of less than $330.00.',
    'All-cash consideration of $330 per share or stock','All-cash consideration of $330 per share, with no contingent value rights or other contingent consideration unless agreed'])assert.equal(price(text),null,text);
});
