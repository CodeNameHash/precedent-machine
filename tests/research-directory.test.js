'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { readDirectory } = require('../lib/research/biotech-directory');
const { bmsCollectionSize, privateBmsTargets } = require('../lib/research/bms-acquisitions');

test('directory covers eligible source deals, separates raw documents from readings, and preserves disputed equity', t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'research-directory-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const filename = path.join(folder, 'example.sqlite');
  const fixture = new DatabaseSync(filename);
  fixture.exec(`
    CREATE TABLE source_records(collection TEXT, record_key TEXT, record TEXT);
    CREATE TABLE deals(id TEXT, target TEXT, buyer TEXT, announced TEXT, status TEXT);
    CREATE TABLE facts(id INTEGER PRIMARY KEY, deal_id TEXT, label TEXT, value TEXT, category TEXT, source_id TEXT, status TEXT);
    CREATE TABLE evidence(id INTEGER PRIMARY KEY, fact_id INTEGER);
    INSERT INTO deals VALUES('a','Example-Alpha Research Inc.','Buyer','2024-01-04','Completed'),('b','Example B','Buyer','2023-01-01','Pending'),
      ('x','Unselected target','Buyer','2024-01-02','Completed');
    INSERT INTO source_records SELECT 'deals',id,json_object('target',target,'acquirer',buyer,'ann',announced) FROM deals WHERE id IN ('a','b');
    INSERT INTO facts VALUES(1,'a','Agreement wording · Test','Text','Independent research','independent','supplemented'),
      (2,'b','Equity value ($M)','100','Economics','workbook','conflict'),
      (3,'b','Event','Text','Process chronology','independent','supplemented'),
      (4,'x','Agreement wording · Other','Text','Independent research','independent','supplemented');
  `);
  fixture.close();

  const before = readDirectory(filename);
  assert.equal(before.count, 2);
  const privateTarget = privateBmsTargets()[0];
  const privateSearch = readDirectory(filename, { q: privateTarget.target });
  assert.equal(privateSearch.count, 0);
  assert.equal(privateSearch.stats.deals, before.stats.deals);
  assert.deepEqual(privateSearch.supplemental.targets, [privateTarget]);
  const buyerSearch = readDirectory(filename, { q: 'BMS' });
  assert.equal(buyerSearch.count, 0);
  assert.equal(buyerSearch.supplemental.size, bmsCollectionSize);
  assert.equal(before.stats.fields, 3);
  assert.equal(before.stats.documents, 0);
  assert.equal(before.stats.agreements, 1);
  assert.equal(before.featured.id, 'a');
  assert.equal(before.rows.find(row => row.id === 'b').equity, null);
  assert.equal(before.rows.find(row => row.id === 'b').equityConflict, 1);
  assert.deepEqual(readDirectory(filename, { review: 'chronology', buyer: 'Buyer' }).rows.map(row => row.id), ['b']);
  assert.equal(readDirectory(filename, { q: '%' }).count, 0);
  assert.equal(readDirectory(filename, { q: 'example alpha' }).rows[0].id, 'a');
  assert.equal(readDirectory(filename, { q: 'EAR' }).rows[0].id, 'a');
  assert.equal(readDirectory(filename, { year: '2023', page: '9999' }).page, 1);

  const newer = new DatabaseSync(filename);
  newer.exec("CREATE TABLE research_agreements(deal_id TEXT); INSERT INTO research_agreements VALUES('b'),('x')");
  newer.close();
  const documents = readDirectory(filename, { review: 'document' });
  assert.equal(documents.stats.documents, 1);
  assert.deepEqual(documents.rows.map(row => row.id), ['b']);
});

test('local directory filters combine coverage, company aliases, sorting and pagination without loading dossiers', () => {
  const { browseDirectory } = require('../lib/research/directory-filter');
  const { enrichmentLabels, dealEnrichments } = require('../lib/research/enrichment-labels');
  const base = {buyer:'Bristol-Myers Squibb Company',announced:'2024-06-01',status:'Completed'};
  const deals = Array.from({length:25}, (_,i) => ({...base,id:'d'+i,target:'Target '+i, earliest:25-i, targetRank:25-i}));
  Object.assign(deals[0],{story:1,readings:3});
  Object.assign(deals[1],{events:2,precedent:1});
  const index = {deals,privateTargets:[],bmsCollectionSize:0};
  assert.deepEqual(browseDirectory(index,{q:' BMS ',review:'storyline'}).rows.map(row=>row.id), ['d0']);
  assert.deepEqual(browseDirectory(index,{review:'precedent'}).rows.map(row=>row.id), ['d1']);
  assert.deepEqual(browseDirectory(index,{q:'bms',sort:'target',page:'9'}).rows.map(row=>row.id), ['d0']);
  assert.equal(browseDirectory(index,{q:'BMS',year:'2020'}).count,0);
  assert.deepEqual(enrichmentLabels(deals[0]).map(x=>x.label),['Deal Storylines','Agreement readings']);
  assert.deepEqual(enrichmentLabels(deals[1]).map(x=>x.section),['process','legal-summary']);
  assert.deepEqual(dealEnrichments([{label:'Merger agreement', category:'Sources and checks'}],null),[]);
});
