'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {availableSections, canonicalQuery, recordOwner} = require('../lib/research/deal-record');

test('partial records offer sections supported by their data', () => {
  const rows = [
    {label:'Price per share ($)',value:'58',category:'Economics'},
    {label:'Announcement',category:'Sources and checks',value:'Filing',evidence:[{}]},
    {label:'Target banker',category:'Advisers',value:''},
  ];
  assert.deepEqual(availableSections({hasAgreement:true},rows).map(([key])=>key),
    ['overview','economics','agreement','sources']);
  assert.deepEqual(availableSections({},[]).map(([key])=>key),['overview']);
});

test('source rows have one owning section, and legal bookmarks keep their evidence selection', () => {
  for (const [row,expected] of [
    [{label:'Signed',value:'2023-10-08',category:'Deal and timing'},'process'],
    [{label:'Price per share ($)',value:'58',category:'Economics'},'economics'],
    [{label:'Agreement wording · Price per share',sourceId:'precedent',category:'Economics'},'agreement'],
    [{label:'MAE carve-outs',value:'specified',category:'Antitrust and MAE'},'agreement'],
    [{label:'Target counsel',value:'Firm',category:'Advisers'},'advisers'],
  ]) assert.equal(recordOwner(row),expected,row.label);
  assert.deepEqual(canonicalQuery({deal:'d42',section:'closing',fact:'175'}),
    {deal:'d42',section:'agreement',family:'closing',fact:'175'});
  assert.deepEqual(canonicalQuery({deal:'d42',section:'process',view:'advisers',event:'A'}),
    {deal:'d42',section:'advisers',event:'A'});
});
