'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {legalAdviserSelections}=require('../lib/server/inphi-reader-presentation');

const revision='f968922dd8625da134a5ed1d63e3b8473e917777a5b7fa0d272e9c0120f0098b';
const saved=JSON.parse(fs.readFileSync(path.join(__dirname,'..','server-data',
  'inphi-reviewed-connected-private-20261028-v1',`${revision}.json`),'utf8'));

test('Inphi legal advisers are linked to exact saved evidence claims',()=>{
  const rows=legalAdviserSelections(saved.draft);
  assert.deepEqual(rows.map(row=>[row.client,row.adviser,row.role]),[
    ['Marvell','Hogan Lovells','Legal adviser'],['Inphi','Pillsbury','Legal adviser']]);
  for(const row of rows){
    assert.equal(row.record_ids.length,1);
    assert.ok(saved.draft.events.some(event=>event.card.points?.some(point=>
      point.record_ids?.includes(row.record_ids[0]))));
  }
});
