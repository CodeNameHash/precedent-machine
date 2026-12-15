'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{spawnSync}=require('node:child_process');
const basis='.extract-runs/secureworks-prior-bid-reading-20261018/basis.json';
const source='.extract-runs/combined-product-secureworks-20261017';
const snapshot='.extract-runs/secureworks-prior-bid-corrections-20261018-v2/proposed-snapshot.json';
const script='scripts/experiments/prepare-existing-deal-search.cjs';
test('Search CLI rebuilds a corrected snapshot exactly without another model call',{skip:!fs.existsSync(basis)},t=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'corrected-search-cli-'));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  const output=path.join(temp,'search');
  const run=extra=>spawnSync(process.execPath,[script,basis,source,output,...extra],{encoding:'utf8'});
  const result=run(['--snapshot',snapshot]);
  assert.equal(result.status,0,result.stderr);
  const value=JSON.parse(result.stdout),expected=require('../server-data/secureworks-prior-bid-search-binding.json');
  assert.equal(value.index_id,expected.index_id);assert.equal(value.saved.preparation_id,expected.preparation_id);
  assert.equal(value.events,124);assert.equal(value.records,296);assert.equal(value.passages,121);assert.equal(value.provider_calls,0);
  const replay=run(['--snapshot',snapshot]);assert.equal(replay.status,0,replay.stderr);
  assert.equal(JSON.parse(replay.stdout).saved.created,false);
  const changed=JSON.parse(fs.readFileSync(snapshot));changed.source_units=[];
  const invalid=path.join(temp,'invalid-snapshot.json');fs.writeFileSync(invalid,JSON.stringify(changed));
  const rejected=run(['--snapshot',invalid]);assert.notEqual(rejected.status,0);
  assert.match(rejected.stderr,/COMBINED_REFERENCE_LIMITATIONS_ACCOUNT_BINDING_INVALID/);
  const unpaired=run(['--snapshot']);assert.notEqual(unpaired.status,0);
  assert.match(unpaired.stderr,/EXPECTED_PAIRED_SEARCH_OPTIONS/);
  for(const args of [['--snapshot',snapshot,'--snapshot',snapshot],['--other',snapshot]]){
    const bad=run(args);assert.notEqual(bad.status,0);assert.match(bad.stderr,/INVALID_SEARCH_OPTION/);
  }
  const missing=run(['--snapshot',path.join(temp,'missing.json')]);assert.notEqual(missing.status,0);assert.match(missing.stderr,/ENOENT/);
  assert.deepEqual(fs.readdirSync(output),[expected.preparation_id.split(':')[1]]);
});
