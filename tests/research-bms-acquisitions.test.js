'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { DatabaseSync } = require('node:sqlite');
const { readBmsAcquisitions, privateBmsTargets } = require('../lib/research/bms-acquisitions');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'bms-acquisitions-'));
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  const filename = path.join(dir,'deals.sqlite');
  const db = new DatabaseSync(filename);
  db.exec(`CREATE TABLE deals(id TEXT PRIMARY KEY,target TEXT,buyer TEXT,announced TEXT);
    CREATE TABLE source_records(collection TEXT,record_key TEXT,record TEXT);
    CREATE TABLE facts(id INTEGER PRIMARY KEY,deal_id TEXT);
    CREATE TABLE evidence(id INTEGER PRIMARY KEY,fact_id INTEGER);
    CREATE TABLE research_agreements(deal_id TEXT,sec_url TEXT)`);
  return {filename,db};
}

test('private-target coverage retains the announcement, court, accounting and holder payment bases', t => {
  const {filename,db} = fixture(t);
  db.close();
  const records = readBmsAcquisitions(filename), privateRows = records.filter(r=>r.targetType==='private');
  assert.equal(records.length,14);
  assert.equal(new Set(records.map(r=>r.slug)).size,14);
  assert.deepEqual(privateBmsTargets().map(r=>r.slug),['flexus','cardioxyl','padlock','cormorant','ifm','forbius','orbital']);
  assert.deepEqual(privateRows.map(r=>r.announced.slice(0,4)),['2015','2015','2016','2016','2017','2020','2025']);
  assert.deepEqual(records.filter(r=>r.targetType==='public').map(r=>r.announced.slice(0,4)),['2019','2020','2022','2023','2023','2023','2025']);
  for (const row of privateRows) {
    assert.equal(row.dealId,null);
    assert.equal(row.agreementUrl,null);
    assert(row.announced<=row.closed);
    assert(row.agreementDate===null || row.slug==='orbital');
    assert(row.notes.length>=3);
    const allowed = row.sources.map(s=>s.url);
    assert(row.notes.every(n=>n.sourceUrls.length && n.sourceUrls.every(u=>allowed.includes(u))));
  }
  const textOf = slug => privateRows.find(r=>r.slug===slug).notes.map(n=>n.text).join(' ');
  assert.match(textOf('flexus'),/\$814 million.*\$14 million of acquisition costs/);
  assert.match(textOf('cardioxyl'),/\$300 million.*\$1\.775 billion.*\$200 million upfront.*\$1\.875 billion/);
  assert.match(textOf('padlock'),/\$450 million in milestones.*\$453 million contingent/);
  assert.match(textOf('padlock'),/dismissed the first two counts.+stayed the third/);
  assert.match(textOf('cormorant'),/\$95 million.*\$425 million.*\$35 million upfront.*\$485 million contingent/);
  assert.match(textOf('ifm'),/first product from each of two.*\$1\.01 billion/i);
  assert.match(textOf('ifm'),/\$25 million for separate negotiation rights.*\$2\.02 billion.*\$555 million/);
  assert.match(textOf('forbius'),/\$185 million upfront.*up to \$815 million.*separate private company/);
  assert.match(textOf('orbital'),/\$1\.7 billion in total consideration.*\$1\.5 billion net of acquired cash/);
  assert.match(textOf('orbital'),/17% fully diluted.*\$255\.1 million.*\$26\.3 million.*Beam’s shares/);
});

test('native navigation requires one exact selected public identity and matching signed exhibit', t => {
  const {filename,db} = fixture(t);
  const deal=readBmsAcquisitions(filename).find(r=>r.slug==='celgene');
  const buyer = 'Bristol-Myers Squibb Company';
  function add(id, target, acquirer, ann, exhibit, member) {
    db.prepare('INSERT INTO deals VALUES(?,?,?,?)').run(id,target,acquirer,ann);
    if (member) db.prepare("INSERT INTO source_records VALUES('deals',?,?)").run(id,JSON.stringify({target,acquirer,ann}));
    db.prepare('INSERT INTO research_agreements VALUES(?,?)').run(id,exhibit);
  }
  add('other-deal',deal.target,buyer,deal.announced,deal.agreementUrl,false);
  add('contains-name',deal.target+' Holdings',buyer,deal.announced,deal.agreementUrl,true);
  add('wrong-buyer',deal.target,'Bristol-Myers Squibb Company Other',deal.announced,deal.agreementUrl,true);
  add('wrong-date',deal.target,buyer,'2019-01-02',deal.agreementUrl,true);
  add('wrong-document',deal.target,buyer,deal.announced,'https://www.sec.gov/different',true);
  const link = () => readBmsAcquisitions(filename).find(r=>r.slug==='celgene').dealId;
  assert.equal(link(),null);
  add('correct',deal.target,buyer,deal.announced,deal.agreementUrl,true);
  assert.equal(link(),'correct');
  add('same-identity-duplicate',deal.target,buyer,deal.announced,deal.agreementUrl,true);
  assert.equal(link(),null);
  db.exec('DROP TABLE research_agreements');
  assert.equal(link(),null);
  db.close();
});

test('private dossiers have scoped identities, sourced fields and searchable primary research', () => {
  const {privateDossier} = require('../lib/research/bms-dossier');
  const {fieldHits} = require('../lib/research/deal-record-search');
  assert.equal(privateDossier('bms-celgene'),null);
  assert.equal(privateDossier('orbital'),null);
  for (const {slug} of privateBmsTargets()) {
    const {deal,rows} = privateDossier('bms-'+slug);
    assert.equal(deal.targetType,'private');
    assert.equal(deal.hasAgreement,false);
    assert.equal(new Set(rows.map(row=>row.id)).size,rows.length);
    assert(rows.every(row=>row.sourceId==='bms-inventory' && row.evidence.length));
    assert(rows.find(row=>row.label==='Source coverage'));
  }
  const orbital = privateDossier('bms-orbital');
  assert.equal(fieldHits(orbital.rows,'shareholder-specific proceeds')[0].label,'Shareholder-specific proceeds');
});

test('private signing-to-closing comparisons require two dated primary-source events', () => {
  const {privateDossier} = require('../lib/research/bms-dossier');
  const observations = privateBmsTargets().flatMap(({slug}) =>
    privateDossier('bms-'+slug).rows.filter(row => row.label==='Signing to closing (days)'));
  assert.equal(observations.length,1);
  const [orbital] = observations;
  assert.deepEqual([orbital.value,orbital.calculated,orbital.status],['59',true,'supplemented']);
  assert(orbital.evidence.some(source=>source.url.includes('sec.gov') && /2025-10-10.*2025-12-08/.test(source.note)));
});
