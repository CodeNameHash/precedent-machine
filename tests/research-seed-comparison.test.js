'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { compareRows, premiumLabels, advisorLabels } = require('../lib/research/compare-seed');

test('premium cohorts preserve bids, zeroes, benchmark, advisor side and missing denominators', () => {
  const [unaffected, oneDay] = premiumLabels;
  const [target, buyer] = advisorLabels;
  const field = (value, status = 'reported') => ({ value, status });
  const sample = [
    { id: 'a', target: 'Same', buyer: 'Buyer A', announced: '2020-03-01', status: 'Closed',
      fields: { [unaffected]: field('0%'), [oneDay]: field('-3%'), [target]: field('Advisor Z', 'supplemented') } },
    { id: 'b', target: 'Same', buyer: 'Buyer B', announced: '2020-04-01', status: 'Withdrawn',
      fields: { [unaffected]: field('12%'), [oneDay]: field('11%', 'conflict'), [buyer]: field('Advisor Z') } },
    { id: 'c', target: 'C', buyer: 'Buyer C', announced: '2021-01-01', status: 'Closed',
      fields: { [unaffected]: field('unknown') } },
  ];
  const all = compareRows(sample);
  assert.deepEqual([all.selected.length, all.median, all.numericCount], [3, 6, 2]);
  assert.equal(compareRows(sample, { basis: oneDay }).median, -3);
  assert.deepEqual(compareRows(sample, { role: target, advisor: 'advisor z' }).selected.map(d => d.id), ['a']);
  assert.deepEqual(compareRows(sample, { role: buyer, advisor: 'Z' }).selected.map(d => d.id), ['b']);
  assert.equal(compareRows(sample, { query:'same', year:'2020', status:'Closed' }).median, 0);
  assert.equal(compareRows(sample, { year:'2019' }).median, null);
});

test('fee units, direction, partial cover, review and ranked ties stay distinct', () => {
  const { feeLabels } = require('../lib/research/compare-seed');
  const [dollars, equity, reverse] = feeLabels;
  const field = (value,status='reported') => ({ value,status });
  const sample = [
    { id:'a', target:'A', buyer:'P', fields:{[dollars]:field('0'), [equity]:field('2.1%'), [reverse]:field('9.1','corroborated')} },
    { id:'b', target:'B', buyer:'Q', fields:{[dollars]:field('47.25','supplemented'), [equity]:field('8%','conflict'), [reverse]:field('3%')} },
    { id:'c', target:'C', buyer:'R', fields:{[dollars]:field('3%'), [equity]:field('0.5')} },
    { id:'d', target:'D', buyer:'R', fields:{} },
  ];
  const ranked = compareRows(sample,{basis:dollars,order:'high'});
  assert.deepEqual(ranked.selected.map(r=>r.id),['b','a','c','d']);
  assert.deepEqual([ranked.numericCount,ranked.median,ranked.missing,ranked.evidenced],[2,23.625,2,1]);
  const pct = compareRows(sample,{basis:equity});
  assert.deepEqual([pct.numericCount,pct.conflicts,pct.missing,pct.median],[1,1,2,2.1]);
  assert.equal(compareRows(sample,{basis:reverse}).median,9.1);
  assert.equal(compareRows(sample,{basis:equity,review:'conflict'}).median,null);
  assert.deepEqual(compareRows(sample,{basis:dollars,order:'low'}).selected.map(r=>r.id),['a','b','c','d']);
  assert.deepEqual(sample.map(r=>r.id),['a','b','c','d']);
});

test('process medians use whole nonnegative observations and source-specific units', () => {
  const {processLabels,medianLabel} = require('../lib/research/compare-seed');
  const [days,bids,parties,exclusivity] = processLabels;
  const values = [0,'1','-356','unknown','3%','2.5',null,'9'];
  const rows = values.map((value,id) => ({id,target:'Target',buyer:'Buyer',
    fields:{[days]:{value,status:id===7?'conflict':'reported'}}}));
  const stats = compareRows(rows,{basis:days,order:'high'});
  assert.deepEqual([stats.numericCount,stats.median,stats.missing,stats.conflicts],[2,0.5,5,1]);
  assert.deepEqual(stats.selected.slice(0,2).map(row=>row.id),[1,0]);
  assert.deepEqual([medianLabel(0.5,days),medianLabel(1,bids),medianLabel(1,parties),medianLabel(0,exclusivity)],
    ['0.5 days','1 bid','1 party','0 days']);
  assert.equal(medianLabel(null,bids),'—');
});

test('process loader links source records, limits backup fields and keeps private dossiers out of financial cohorts', t => {
  const {DatabaseSync} = require('node:sqlite');
  const fs = require('node:fs'),os = require('node:os'),path = require('node:path');
  const load = require('../lib/research/load-seed-comparison');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'process-comparison-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file = path.join(dir,'deals.db');
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE deals(id TEXT,target TEXT,buyer TEXT,announced TEXT,status TEXT);
    CREATE TABLE source_records(collection TEXT,record_key TEXT,record TEXT);
    CREATE TABLE facts(id INTEGER,deal_id TEXT,label TEXT,value TEXT,status TEXT,source_id TEXT);
    CREATE TABLE evidence(id INTEGER,fact_id INTEGER);
    INSERT INTO deals VALUES ('p','Public target','Buyer','2023-01-02','Closed'),('u','Outside selection','Buyer','2023-01-02','Closed');
    INSERT INTO source_records VALUES ('deals','p','{"target":"Public target","acquirer":"Buyer","ann":"2023-01-02"}');
    INSERT INTO facts VALUES (5,'p','Parties contacted before signing','0','reported','backup'),
      (6,'p','Buyer bank','Supplemental data','reported','backup'),
      (7,'p','Signing to closing (days)','10','corroborated','workbook'),
      (8,'p','Signing to closing (days)','10','reported','backup'),
      (9,'u','Parties contacted before signing','25','reported','backup');`);
  db.close();
  for (const view of ['fees','premiums','advisers']) {
    const rows = load(file,view);
    assert.deepEqual(rows.map(r=>r.id),['p']);
    assert.deepEqual(rows[0].fields,{});
  }
  const rows = load(file,'process');
  assert.deepEqual(rows.map(r=>r.id),['bms-orbital','p']);
  assert.deepEqual(rows[1].fields,{'Signing to closing (days)':{id:7,value:'10',status:'corroborated'},
    'Parties contacted before signing':{id:5,value:'0',status:'reported'}});
});
