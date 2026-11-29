'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {compile,validate}=require('../lib/server/compiled-company-profiles');
function fixture(){return {catalogue:{deals:[{key:'one',label:'Target / Buyer',state:'ready',revision:'a'.repeat(64),selection:{reading_revision:'a'.repeat(64)}}]},
 intake:{schema:'acquisition-intake/1',deals:[]},hashes:{helper:'b'.repeat(64)},
 profiles:{humanReview:'NOT_REVIEWED',availableDeals:1,unavailableDeals:[{key:'orbital',state:'source_limited'}],
 companies:[{id:'buyer',name:'Buyer',deals:[],counts:{deals:1,available:1,rivalToppings:null}}]}};}
test('saved company profiles exactly preserve the verified calculation and return isolated copies',()=>{
 const f=fixture(),saved=compile(f),read=validate(saved,f);assert.deepEqual(read,f.profiles);
 read.companies[0].name='Changed';assert.equal(validate(saved,f).companies[0].name,'Buyer');
 assert.equal(read.unavailableDeals[0].state,'source_limited');assert.equal(read.companies[0].counts.rivalToppings,null);
});
test('changed catalogue, intake or calculation code cannot reuse the saved summary',()=>{
 const f=fixture(),saved=compile(f);
 for(const mutate of [x=>x.catalogue.deals[0].revision='c'.repeat(64),x=>x.catalogue.deals[0].label='Other / Buyer',
 x=>x.catalogue.deals[0].selection.reading_revision='c'.repeat(64),x=>x.intake.deals.push({key:'new'}),x=>x.hashes.helper='d'.repeat(64)]){
  const changed=structuredClone(f);mutate(changed);assert.equal(validate(saved,changed),null);
 }
});
test('malformed or altered summaries fail closed and unavailable ready deals cannot be compiled',()=>{
 const f=fixture(),saved=compile(f);
 for(const mutate of [x=>x.profiles.companies[0].name='Forged',x=>x.schema='old',x=>x.profiles.availableDeals=-1,
 x=>x.profiles.companies[0].counts.rivalToppings=0,x=>x.profiles.companies[0].counts.deals=null]){
  const changed=structuredClone(saved);mutate(changed);assert.equal(validate(changed,f),null);
 }
 const unavailable=structuredClone(f);unavailable.profiles.availableDeals=0;assert.throws(()=>compile(unavailable),/READY_DEAL_UNAVAILABLE/);
});

test('warm reads notice independent file and input changes and isolate profile edits', t => {
  const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
  const { load, SOURCE_FILES, sourceHashes } = require('../lib/server/compiled-company-profiles');
  const previous = process.cwd(), root = fs.mkdtempSync(path.join(os.tmpdir(), 'company-profiles-'));
  t.after(() => { process.chdir(previous); fs.rmSync(root, { recursive: true, force: true }); });
  process.chdir(root);
  for (const name of SOURCE_FILES) {
    fs.mkdirSync(path.dirname(name), { recursive: true });
    fs.writeFileSync(name, 'source');
  }
  const args = fixture(), file = 'server-data/compiled-company-profiles.json';
  function save() {
    fs.writeFileSync(file, JSON.stringify(compile({ ...args, hashes: sourceHashes(root) })));
  }
  save();
  assert.deepEqual(load(args), args.profiles);
  load(args).companies[0].name = 'Edited';
  assert.equal(load(args).companies[0].name, 'Buyer');

  const changed = structuredClone(args);
  changed.intake.deals.push({ key: 'new' });
  assert.equal(load(changed), null);
  assert.deepEqual(load(args), args.profiles);
  changed.intake = args.intake;
  changed.catalogue.deals[0].revision = 'c'.repeat(64);
  assert.equal(load(changed), null);
  assert.deepEqual(load(args), args.profiles);
  fs.writeFileSync(SOURCE_FILES[0], 'edited');
  assert.equal(load(args), null);

  args.profiles.companies[0].name = 'Other';
  save();
  assert.equal(load(args).companies[0].name, 'Other');
  const forged = fs.readFileSync(file, 'utf8').replace('"Other"', '"Wrong"');
  fs.writeFileSync(file, forged);
  assert.equal(load(args), null);
  fs.unlinkSync(file);
  assert.equal(load(args), null);
});
