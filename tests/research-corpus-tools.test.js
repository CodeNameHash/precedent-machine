'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { gunzipSync } = require('node:zlib');
const { DatabaseSync } = require('node:sqlite');
const { createSessionToken } = require('../lib/auth/session');
const { loadPage,redirectBookmark } = require('../lib/research/storyline-global');
const registrations = require('../lib/research/story-readings/manifest.json');

test('Corpus companies, process results, agreement claims and legacy bookmarks lead to scoped dossiers', async t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(),'corpus-global-'));
  t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
  const database=path.join(folder,'cohort.sqlite');
  const db=new DatabaseSync(database);
  db.exec(`
    CREATE TABLE source_records(collection TEXT,record_key TEXT,record TEXT);
    CREATE TABLE deals(id TEXT,target TEXT,buyer TEXT,announced TEXT,links TEXT,status TEXT);
    CREATE TABLE facts(id INTEGER,deal_id TEXT,label TEXT,category TEXT,value TEXT,location TEXT,source_id TEXT,status TEXT);
    CREATE TABLE evidence(fact_id INTEGER,quote TEXT);
    CREATE TABLE research_agreements(deal_id TEXT,sec_url TEXT,raw_sha256 TEXT,canonical_sha256 TEXT);
  `);
  const registration=Object.values(registrations).find(row=>row.key==='mirati');
  const selection=new URLSearchParams(Object.fromEntries(['selection_kind','registration_key','reading_revision']
    .map(key=>[key,registration[key]])));
  const insert=db.prepare("INSERT INTO deals VALUES(?,?,?,?,?,'Completed')");
  insert.run('d108','Mirati Therapeutics, Inc.','Bristol-Myers Squibb Company','2023-10-08',
    JSON.stringify([{url:'/storylines/deals/'+registration.transaction_id+'?'+selection}]));
  insert.run('d13','Apogee Therapeutics, Inc.','AbbVie Inc.','2026-06-22','[]');
  insert.run('d888','Example Therapeutics','AbbVie Inc.','2023-01-02','[]');
  insert.run('d999','Out of scope','AbbVie Inc.','2023-01-02','[]');
  db.exec("INSERT INTO source_records SELECT 'deals',id,json_object('target',target,'acquirer',buyer,'ann',announced) FROM deals WHERE id!='d999'");
  const archive=JSON.parse(gunzipSync(fs.readFileSync(path.join(__dirname,'../lib/research/private/apogee-release.json.gz'))));
  db.prepare('INSERT INTO research_agreements VALUES(?,?,?,?)').run('d13',archive.url,archive.cohortRawSha,archive.canonicalSha);
  db.prepare('INSERT INTO facts(id,deal_id,label) VALUES(?,?,?)').run(101,'d999','Agreement wording · Termination fee');
  const insertProcess=db.prepare("INSERT INTO facts VALUES(?,?,?,?,?,?,?,'reported')");
  for(const [id,deal] of [[102,'d888'],[103,'d999'],[104,'d108']]) insertProcess.run(id,deal,'NDA date','Sale process','2023-01-01','Deals!A1','workbook');
  db.close();
  const env={SEED_RESEARCH_DATABASE:database,SEED_RESEARCH_OWNER_SUB:'research-owner',SESSION_SECRET:'local-corpus-tools-fixture'};
  for(const [k,v] of Object.entries(env)) {
    const prior=process.env[k];process.env[k]=v;
    t.after(()=>{if(prior===undefined)delete process.env[k];else process.env[k]=prior;});
  }
  const cookie='pm_session='+await createSessionToken({sub:env.SEED_RESEARCH_OWNER_SUB,secret:env.SESSION_SECRET});
  const owner={req:{headers:{cookie}},res:{setHeader(){}}};
  assert.equal((await redirectBookmark({...owner,req:{headers:{}}},'deals')).notFound,true);
  assert.equal((await redirectBookmark(owner,'deals')).redirect.destination,'/research/seed?review=storyline');
  assert.equal((await redirectBookmark(owner,'compare')).redirect.destination,'/research/compare');
  const history=await loadPage({...owner,params:{companyId:'abbvie'}},'companies/[companyId]');
  assert.deepEqual(history.props.company.deals.map(row=>row.deal.recordHref).sort(),['/research/seed?deal=d13','/research/seed?deal=d888']);
  assert.deepEqual(history.props.insights.deals.map(row=>[row.id,row.href,row.agreement]),
    [['d13','/research/seed?deal=d13',true],['d888','/research/seed?deal=d888',false]]);
  assert.equal(history.props.insights.market.deals,1);
  assert.equal((await loadPage({...owner,params:{companyId:'out-of-scope'}},'companies/[companyId]')).notFound,true);
  const bms=await loadPage({...owner,params:{companyId:'bristol-myers-squibb'}},'companies/[companyId]');
  const privateDeals=bms.props.company.deals.map(row=>row.deal).filter(deal=>deal.supplemental);
  assert.equal(privateDeals.length,7);
  for (const deal of privateDeals) assert.equal(deal.recordHref,'/research/seed?deal=bms-'+deal.key);
  const processSearch=await loadPage({...owner,query:{q:'proposal',deal:'mirati'}},'explore');
  const deal=processSearch.props.result.deals[0];
  assert.match(deal.href,/^\/research\/seed\?deal=d108&section=process&view=search/);
  assert.ok(deal.wordingGroups.some(group=>group.events.some(event=>event.href?.startsWith('/research/seed?deal=d108&section=process&view=timeline&event='))));
  const processFacts=await loadPage({...owner,query:{q:'NDA date',from:'2023-01-01',to:'2023-01-02'}},'explore');
  assert.deepEqual(processFacts.props.seedProcess.rows.map(row=>row.href),['/research/seed?deal=d108&section=process&fact=104','/research/seed?deal=d888&section=process&fact=102']);
  assert.equal(processFacts.props.seedProcess.rows[0].category,'Process date');
  const scoped=await loadPage({...owner,query:{q:'NDA date',deal:'d888'}},'explore');
  assert.equal(scoped.props.seedProcess.total,1);
  const mixed=await loadPage({...owner,query:{q:'NDA date',deal:'mirati',collection:'both'}},'explore');
  assert.equal(mixed.props.agreementHref,'/research/terms?q=NDA+date');
  assert.equal(mixed.props.seedProcess.rows[0].href,'/research/seed?deal=d108&section=process&fact=104');
  const privateDate=await loadPage({...owner,query:{q:'Announced',deal:'bms-orbital'}},'explore');
  assert.equal(privateDate.props.seedProcess.rows[0].href,'/research/seed?deal=bms-orbital&section=process&fact=bms-orbital-announced');
  const oldAgreement=await loadPage({...owner,query:{collection:'agreements',q:'termination',agreementPage:'2'}},'explore');
  assert.equal(oldAgreement.redirect.destination,'/research/terms?q=termination&page=2');
  const result=await loadPage({...owner,query:{q:'termination'}},'terms/index');
  assert.deepEqual(result.props.findings.coverage,{draft:0,historical:0});
  assert.equal(result.props.findings.total,0);
  const hit=result.props.results.rows[0];
  const target=new URL(hit.href,'https://research.invalid');
  assert.equal(target.pathname,'/research/seed');
  assert.equal(target.searchParams.get('deal'),'d13');
  assert.equal(target.searchParams.get('section'),'agreement');
  const fact=target.searchParams.get('claim');
  assert.ok(archive.summary.families.some(group=>group.facts.some(item=>item.review_item_id===fact)));
  assert.equal((await redirectBookmark({...owner,params:{transactionId:hit.transactionId},
    query:{claim:hit.claims[0].claim_occurrence_id}},'term')).redirect.destination,hit.href);
});
