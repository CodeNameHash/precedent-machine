const assert = require('node:assert/strict');
const test = require('node:test');
const { gzipSync } = require('node:zlib');
const { createHash } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { readSeedDeal } = require('../lib/research/seed-deal');
const { dateValue, sectionFor, safeExternal, headlineValue } = require('../lib/research/seed-deal-sections');

test('detail retains individual bids, narrower source text and cases lacking quotes or signed documents', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`CREATE TABLE deals(id TEXT,target TEXT,buyer TEXT,announced TEXT,status TEXT,links TEXT);
      CREATE TABLE files(id TEXT,name TEXT);
      CREATE TABLE facts(id INTEGER,deal_id TEXT, label TEXT,value TEXT,category TEXT,source_id TEXT,
        origin TEXT,location TEXT,definition TEXT,status TEXT);
      CREATE TABLE evidence(id INTEGER,fact_id INTEGER,label TEXT,value TEXT,url TEXT,location TEXT,kind TEXT);
      INSERT INTO deals VALUES('d','Target A','Buyer A','2020-01-01','Closed','[]');
      INSERT INTO files VALUES('workbook','Workbook fixture');
      INSERT INTO facts VALUES(1,'d','2019-12','0','Bid history','workbook','','1','','reported'),
        (2,'d','2019-12','9','Bid history','workbook','','2','','conflict'),
        (3,'other','Private elsewhere','skip','Sale process','workbook','','3','','reported');
      INSERT INTO evidence VALUES(1,2,'Bank memo','Proposal','https://example.org/','Page 3','supplied');
    `);
    const legacy = readSeedDeal(db,'d');
    assert.deepEqual(legacy.rows.map(r=>r.value),['0','9']);
    assert.equal(legacy.rows[0].sourceName,'Workbook fixture');
    assert.equal(legacy.rows[1].evidence[0].quote,'');
    assert.equal(legacy.deal.hasAgreement,false);
    assert.deepEqual(readSeedDeal(db,'no-match'),{deal:null,rows:[]});
    db.exec(`ALTER TABLE evidence ADD quote TEXT;
      ALTER TABLE evidence ADD note TEXT;
      UPDATE evidence SET quote='exact sentence',note='review note';
      CREATE TABLE research_agreements(deal_id TEXT PRIMARY KEY,sec_url TEXT,canonical_sha256 TEXT,byte_length INTEGER,body_gz BLOB);
      UPDATE evidence SET url='https://example.org/file',location='§1 · UTF-8 bytes 6–20';`);
    const body = Buffer.from('Head: exact sentence');
    db.prepare('INSERT INTO research_agreements VALUES(?,?,?,?,?)').run('d','https://example.org/file',
      createHash('sha256').update(body).digest('hex'),body.length,gzipSync(body));
    const current = readSeedDeal(db,'d');
    assert.equal(current.deal.hasAgreement,true);
    assert.deepEqual(current.rows[1].evidence[0],{label:'Bank memo',value:'Proposal',url:'https://example.org/file',
      location:'§1 · UTF-8 bytes 6–20',kind:'supplied',quote:'exact sentence',note:'review note',clauseOffset:6});
    db.exec("UPDATE evidence SET location='UTF-8 bytes 0–1 · UTF-8 bytes 6–20'");
    assert.equal(readSeedDeal(db,'d').rows[1].evidence[0].clauseOffset,undefined);
    db.exec("UPDATE evidence SET quote='wrong sentence',location='UTF-8 bytes 6–20'");
    assert.equal(readSeedDeal(db,'d').rows[1].evidence[0].clauseOffset,undefined);
    db.exec("UPDATE evidence SET quote='exact sentence',url='https://example.org/different-filing'");
    assert.equal(readSeedDeal(db,'d').rows[1].evidence[0].clauseOffset,undefined);
  } finally { db.close(); }
});

test('chronologies and bid dates retain precision, legal readings stay distinct from summaries', () => {
  assert.equal(headlineValue({label:'Equity value ($M)',value:'11234.1'}),'$11.23B');
  assert.equal(headlineValue({label:'Price per share ($)',value:'0.0004'}),'$0.0004');
  assert.equal(dateValue('2020-02-29'),'Feb 29, 2020');
  assert.equal(dateValue('2020-02'),'Feb 2020');
  assert.equal(dateValue('2020'),'2020');
  assert.equal(dateValue('2020-02-30'),null);
  assert.equal(dateValue('Signed price'),null);
  assert.equal(sectionFor({label:'Regulatory terms',category:'Antitrust and MAE terms'}),'regulatory');
  assert.equal(sectionFor({label:'Agreement wording · End date',category:'Independent research'}),'agreement');
  assert.equal(sectionFor({label:'Proposed extension',category:'Process chronology'}),'process');
  assert.equal(safeExternal('https://example.org/sec'),'https://example.org/sec');
  assert.equal(safeExternal('javascript:nothing'),null);
});
