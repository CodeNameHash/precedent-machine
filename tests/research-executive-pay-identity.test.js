'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveExecutivePayIdentity } = require('../lib/research/executive-pay-identity');

test('Mirati identity requires the source row and the payout matched in its definitive proxy', () => {
  const deal = {id:'d108',target:'Mirati Therapeutics, Inc.',announced:'2023-10-08'};
  const row = {category:'Executive pay',label:'Ph.D.',sourceId:'workbook',value:'Total ($) · 12283589',
    location:'Executive pay · row 236', origin:'Golden parachute table, DEFM14A 20231102', evidence:[]};
  const item = resolveExecutivePayIdentity(deal,row);
  assert.equal(item.label,'Charles M. Baum, M.D., Ph.D.');
  assert.match(item.evidence[0].quote,/12,283,589$/);
  assert.match(item.evidence[0].url,/000114036123051002/);
  assert.equal(row.label,'Ph.D.');
  for (const label of ['Ph.D.', 'M.D., Ph.D.', '']) {
    const other = resolveExecutivePayIdentity(deal,{...row,label,location:'another row'});
    assert.equal(other.label,'Executive name unavailable');
    assert.deepEqual(other.evidence,[]);
  }
  for (const label of ['James Christensen, Ph.D.','CEO','Executive 2','General Counsel']) {
    assert.equal(resolveExecutivePayIdentity(deal,{...row,label}).label,label);
  }
});
