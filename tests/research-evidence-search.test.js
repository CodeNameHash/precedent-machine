'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { DatabaseSync } = require('node:sqlite');
const { search } = require('../lib/research/seed-store');

test('field, deal, cell and evidence searches keep exact attribution in both snapshot schemas', t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(),'research-evidence-'));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  const file = path.join(temp,'fixture.db'), db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE deals (id TEXT PRIMARY KEY,target TEXT,buyer TEXT,announced TEXT,status TEXT,links TEXT);
    CREATE TABLE source_records (collection TEXT,record_key TEXT,record TEXT);
    CREATE TABLE facts (id INTEGER PRIMARY KEY,deal_id TEXT,label TEXT,value TEXT,source_id TEXT,
      origin TEXT,location TEXT,definition TEXT,status TEXT,category TEXT);
    CREATE TABLE evidence (id INTEGER PRIMARY KEY,fact_id INTEGER,label TEXT,value TEXT,url TEXT,location TEXT,kind TEXT);
    CREATE TABLE files (id TEXT,name TEXT);
    INSERT INTO deals VALUES ('a','First Bio','Acquirer', '2025-01-01','Closed','[]'),('b','Excluded target','Acquirer','2025-01-01','Closed','[]');
    INSERT INTO source_records VALUES ('deals','a','{"target":"First Bio","acquirer":"Acquirer","ann":"2025-01-01"}');
    INSERT INTO files VALUES ('workbook','Workbook');
    INSERT INTO facts VALUES (42,'a','Fee','5%','workbook','footnote','Sheet!F7','Equity test','conflict','Economics'),
      (43,'a','Fee','4%','workbook','','Sheet!F8','','reported','Economics'),
      (44,'b','Fee','5%','workbook','','Sheet!F8','','reported','Economics');
    INSERT INTO evidence VALUES (1,42,'Agreement','Public reading','https://example.org/exhibit','Section 4.7','independent'),
      (2,42,'Workbook','Internal reading','','Sheet!B2','supplied'), (3,44,'Agreement','Excluded quote','','','independent');
  `);
  const hits = query => search(file,query).rows.map(row=>row.id);
  assert.deepEqual(hits({q:'First Bio'}),[42,43]);
  assert.deepEqual(hits({q:'Acquirer'}),[42,43]);
  assert.deepEqual(hits({q:'Section 4.7'}),[42]);
  assert.deepEqual(hits({q:'example.org'}),[42]);
  assert.deepEqual(hits({q:'Equity test'}),[42]);
  assert.deepEqual(hits({q:'Sheet!F8'}),[43]);
  assert.deepEqual(hits({q:'%'}),[42,43]);
  assert.deepEqual(hits({q:'_'}),[]);
  assert.deepEqual(hits({fact:'42',field:'Fee',deal:'a'}),[42]);
  assert.deepEqual(hits({evidence:'independent',source:'workbook',status:'conflict'}),[42]);
  assert.deepEqual(hits({q:'Excluded quote'}),[]);
  assert.equal(search(file,{q:'Public reading'}).rows[0].evidence.length,2);
  assert.equal(search(file,{evidence:'quoted'}).total,0);
  db.exec("ALTER TABLE evidence ADD COLUMN quote TEXT DEFAULT ''; ALTER TABLE evidence ADD COLUMN note TEXT DEFAULT ''; UPDATE evidence SET quote='quoted statute',note='analyst interpretation' WHERE id=1");
  const body = Buffer.from('quoted statute');
  const digest = require('node:crypto').createHash('sha256').update(body).digest('hex');
  const compressed = require('node:zlib').gzipSync(body);
  db.exec(`CREATE TABLE research_agreements(deal_id TEXT PRIMARY KEY,sec_url TEXT,byte_length INTEGER,canonical_sha256 TEXT,body_gz BLOB);
    UPDATE evidence SET location='§3 · UTF-8 bytes 0–14' WHERE id=1;
    UPDATE evidence SET location='§3 · UTF-8 bytes 0–14', quote='quoted statute',url='https://example.org/other-exhibit' WHERE id=2;`);
  db.prepare('INSERT INTO research_agreements VALUES(?,?,?,?,?)').run('a','https://example.org/exhibit',body.length,digest,compressed);
  const refs = search(file,{fact:'42'}).rows[0].evidence;
  assert.equal(refs[0].agreementAt,0);
  assert.equal(refs[1].agreementAt,undefined);
  for (const [location, quote] of [
    ['UTF-8 bytes 20–120', 'quoted statute'],
    ['UTF-8 bytes 0–14', 'quoted statutz'],
    ['UTF-8 bytes 0–14, 0–14', 'quoted statute'],
  ]) {
    db.prepare('UPDATE evidence SET location=?,quote=? WHERE id=1').run(location,quote);
    assert.equal(search(file,{fact:'42'}).rows[0].evidence[0].agreementAt,undefined);
  }
  db.prepare('UPDATE evidence SET quote=? WHERE id=1').run('quoted statute');
  db.close();
  assert.deepEqual(hits({q:'quoted statute'}),[42]);
  assert.deepEqual(hits({evidence:'quoted'}),[42]);
  assert.deepEqual(hits({q:'analyst interpretation'}),[42]);
  assert.equal(search(file,{fact:'42'}).rows[0].evidence[0].quote,'quoted statute');
  // The same pathname may be switched to a corrected private snapshot.
  const replacement = path.join(temp,'replacement.db');
  fs.copyFileSync(file,replacement);
  const next = new DatabaseSync(replacement);
  next.exec("UPDATE evidence SET note='replacement attribution' WHERE id=1");
  const insert = next.prepare("INSERT INTO facts VALUES(?, 'a', 'Batch', 'literal_100%', 'workbook','','','','reported','Economics')");
  for (let id=100; id<=131; id++) insert.run(id);
  next.exec("UPDATE facts SET status='conflict' WHERE id=131");
  next.close();
  fs.renameSync(replacement,file);
  assert.deepEqual(hits({q:'analyst interpretation'}),[]);
  assert.deepEqual(hits({q:'replacement attribution'}),[42]);
  const first = search(file,{q:'literal_100%'});
  assert.equal(first.total,32);
  assert.deepEqual(first.rows.map(r=>r.id),[131,...Array.from({length:29},(_,i)=>100+i)]);
  const last = search(file,{q:'literal_100%',page:999});
  assert.equal(last.page,2);
  assert.deepEqual(last.rows.map(r=>r.id),[129,130]);
  assert.deepEqual(hits({q:'literalX100%'}),[]);

});
