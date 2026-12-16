'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { DatabaseSync } = require('node:sqlite');
const { openCohortDatabase } = require('../lib/research/cohort-database');
const { siteRouteAction } = require('../lib/research/site-routes');

test('cohort readers require the source-selected target, buyer, bid ID and date for rows and evidence', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bio-scope-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'source.sqlite');
  const fixture = new DatabaseSync(file);
  fixture.exec(`
    CREATE TABLE deals (id TEXT PRIMARY KEY,target TEXT,buyer TEXT,announced TEXT);
    CREATE TABLE facts (id INTEGER PRIMARY KEY,deal_id TEXT,value TEXT);
    CREATE TABLE evidence (id INTEGER PRIMARY KEY,fact_id INTEGER);
    CREATE TABLE research_agreements (deal_id TEXT PRIMARY KEY);
    CREATE TABLE research_agreement_sections (deal_id TEXT,start INTEGER);
    CREATE TABLE source_records (collection TEXT, record_key TEXT, record TEXT, PRIMARY KEY(collection,record_key));
  `);
  const first = ['A', 'Included target', 'Strategic buyer', '2023-03-01'];
  const rival = ['B', 'Included target', 'Financial buyer', '2023-03-10'];
  const variations = [first, rival, ['C', 'Other target', first[2], first[3]], ['D', ...first.slice(1)],
    ['E', ...first.slice(1)], ['F', ...first.slice(1)]];
  variations.forEach(([id,target,buyer,ann], index) => {
    fixture.prepare('INSERT INTO deals VALUES(?,?,?,?)').run(id,target,buyer,ann);
    fixture.prepare('INSERT INTO facts VALUES(?,?,?)').run(index,id,id);
    fixture.prepare('INSERT INTO evidence VALUES(?,?)').run(index,index);
    fixture.prepare('INSERT INTO research_agreements VALUES(?)').run(id);
    fixture.prepare('INSERT INTO research_agreement_sections VALUES(?,0)').run(id);
    if (id === 'C') return;
    const source = { target, acquirer:buyer, ann };
    if (id === 'D') source.target = 'Different target at a shared buyer';
    if (id === 'E') source.acquirer = rival[2];
    if (id === 'F') source.ann = rival[3];
    fixture.prepare('INSERT INTO source_records VALUES(?,?,?)').run('deals',id,JSON.stringify(source));
  });
  fixture.close();

  const scoped = openCohortDatabase(file);
  assert.deepEqual(scoped.prepare('SELECT id FROM deals ORDER BY id').all().map(r => r.id), ['A','B']);
  assert.deepEqual(scoped.prepare('SELECT deal_id FROM facts ORDER BY id').all().map(r => r.deal_id), ['A','B']);
  assert.deepEqual(scoped.prepare('SELECT fact_id FROM evidence ORDER BY id').all().map(r => r.fact_id), [0,1]);
  for (const name of ['research_agreements', 'research_agreement_sections']) {
    assert.deepEqual(scoped.prepare('SELECT deal_id FROM ' + name + ' ORDER BY deal_id').all().map(r => r.deal_id), ['A','B']);
  }
  assert.throws(() => scoped.exec("UPDATE main.deals SET target='replaced'"), /read.?only/i);
  scoped.close();
  const archived = new DatabaseSync(file,{readOnly:true});
  assert.equal(archived.prepare('SELECT count(*) n FROM deals').get().n,6);
  assert.equal(archived.prepare('SELECT count(*) n FROM evidence').get().n,6);
  archived.close();
});

test('historic bookmarks return to the directory and retired data interfaces cannot serve corpus rows', () => {
  for (const p of ['/deals/example', '/review-v2/example', '/library', '/storylines/deals/previous-reading',
    '/admin/candidates','/query/whats-market/adhoc','/provisions/example','/demo/four-deal']) {
    assert.equal(siteRouteAction(p),'redirect',p);
  }
  for (const p of ['/.DS_Store','/generated/home-search-index-v1.json','/archive/public/generated/old.json',
    '/api/search','/api/market-stats','/api/canonical-v2/query','/api/admin/store-agreement','/api/research/unknown']) {
    assert.equal(siteRouteAction(p),'gone',p);
  }
  for (const p of ['/','/login','/research/seed','/research/compare','/research/agreement','/research/bms',
    '/api/research/seed','/api/research/agreement','/api/auth/session','/api/cron/edgar-watch']) {
    assert.equal(siteRouteAction(p),'continue',p);
  }
});

test('the product intake and run review surface is reachable, and nothing wider', () => {
  const run = '0b9d3a52-6f1e-4c3a-9a2e-1f2d3c4b5a69';
  for (const p of ['/review', `/review/product/${run}`, `/review/product/${run}/provisions`,
    '/api/product/intake', '/api/product/runs', '/api/product/feedback', '/api/product/reviewers', '/api/product/compare/market',
    `/api/product/analysis/${run}`, `/api/product/analysis/${run}/run`, `/api/product/analysis/${run}/identity`,
    `/api/product/analysis/${run}/preview`, `/api/product/review/${run}`, `/api/product/review/${run}/source`,
    `/api/product/review/${run}/status`]) {
    assert.equal(siteRouteAction(p), 'continue', p);
  }
  for (const p of ['/review/some-deal', '/review/product/not-a-run', `/review/product/${run}/sections`]) {
    assert.equal(siteRouteAction(p), 'redirect', p);
  }
  for (const p of ['/api/product/ablation', '/api/product/compare/runs', '/api/product/published-facts',
    '/api/product/analysis/not-a-run/run', `/api/product/review/${run}/other`]) {
    assert.equal(siteRouteAction(p), 'gone', p);
  }
});
