'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const index = require('../lib/research/legacy-v1-data/index.json');
const load = require('../lib/research/legacy-v1-data/load');
const { legacyPrecedent, legacyPrecedentRows, searchLegacyPrecedent } = require('../lib/research/legacy-v1-precedent');

test('historical outcomes require the recorded target, buyer, date and cohort identity', t => {
  assert.equal(legacyPrecedent({id:'d42',...index.d42,buyer:'Rival acquirer'}),null);
  assert.equal(legacyPrecedent({id:'d35',...index.d42}),null);
  assert.equal(legacyPrecedent({id:'d42',...index.d42,announced:'2025-11-01'}),null);
  assert.equal(Object.keys(index).length,7);
  const folder = fs.mkdtempSync(path.join(os.tmpdir(),'legacy-v1-test-'));
  t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
  const filename = path.join(folder,'cohort.sqlite');
  const db = new DatabaseSync(filename);
  db.exec('CREATE TABLE deals(id,target,buyer,announced); CREATE TABLE facts(id,deal_id); CREATE TABLE evidence(fact_id); CREATE TABLE source_records(collection,record_key,record)');
  const {target,buyer,announced}=index.d52;
  db.prepare('INSERT INTO deals VALUES(?,?,?,?)').run('d52',target,buyer,announced);
  assert.equal(searchLegacyPrecedent(filename,{deal:'d52'}),null);
  db.prepare('INSERT INTO source_records VALUES(?,?,?)').run('deals','d52',JSON.stringify({target,acquirer:buyer,ann:announced}));
  db.close();
  const first=searchLegacyPrecedent(filename,{deal:'d52'});
  const last=searchLegacyPrecedent(filename,{deal:'d52',page:'9999'});
  assert.equal(first.facts.length,12);
  assert.ok(last.page>1 && last.facts.length<=12 && last.page===Math.ceil(first.total/first.pageSize));
  const linked=searchLegacyPrecedent(filename,{deal:'d52',q:'c012354391a3f02e'});
  assert.equal(linked.matched,1);
  assert.equal(linked.facts[0].value,'Yes');
  assert.match(linked.facts[0].quote,/provided that, promptly following such termination/);
});

test('every retained extraction has an individual identifier, original provision and quoted evidence', () => {
  let total=0;
  for (const [id,record] of Object.entries(index)) {
    const rows=load(id);
    const deal={id,...record};
    assert.equal(legacyPrecedent(deal).count,rows.length);
    assert.equal(new Set(rows.map(row=>row.id)).size,rows.length);
    for (const row of rows) {
      assert.match(row.provision,/^[a-f0-9-]{36}$/);
      assert.ok(row.quote.length>=32 && row.value && row.label);
    }
    assert.ok(legacyPrecedentRows(deal).length<=4);
    total+=rows.length;
  }
  assert.equal(total,2649);
});
