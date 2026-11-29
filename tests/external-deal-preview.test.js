'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { catalogue, columns, main, match } = require('../scripts/registry/preview-external-deals');

const deal = {key:'acquisition-1', target:'RayzeBio', acquirer:'Bristol Myers Squibb', announced_on:'2023-12-26', transaction_id:'reading-a'};
const config = columns();
const source = {target:'RayzeBio, Inc.', acquirer:'BMS', announced_on:'2023-12-25'};

test('requires both identified parties and a valid date within the resolver window', () => {
  const references = catalogue([deal, {...deal,key:'sale-2',transaction_id:'reading-b',announced_on:'2020-01-02'},
    {...deal,key:'bid-3',transaction_id:'reading-c',acquirer:'Rival Holdings'}]);
  assert.deepEqual(match(source, config, references).candidates.map(c => c.key), ['acquisition-1']);
  for (const changes of [{acquirer:'Rival Holdings Inc.', announced_on:'2024-08-08'}, {acquirer:'Rival Inc.'}]) {
    assert.equal(match({...source,...changes}, config, references).status, 'UNMATCHED');
  }
  for (const changes of [{announced_on:'2023-02-30'}, {target:'Parent'}, {acquirer:''}]) {
    assert.equal(match({...source,...changes}, config, references).status, 'INSUFFICIENT_IDENTITY');
  }
});

test('a licence from a mixed vendor feed stays separate even if both parties and dates match', () => {
  const mapped = columns({deal_type:'category',eligible_types:['Merger']});
  const refs = catalogue([deal]);
  assert.equal(match({...source, category:'License'}, mapped, refs).status, 'TYPE_OUT_OF_SCOPE');
  assert.equal(match(source, mapped, refs).status, 'TYPE_OUT_OF_SCOPE');
  assert.equal(match({...source, category:'Merger'}, mapped, refs).status, 'POSSIBLE_MATCH');
  assert.throws(() => columns({deal_type:'category'}), /eligible_types/);
});

test('multiple deals in the window stay ambiguous unless a supplied reading ID agrees', () => {
  const other = {...deal,key:'second',transaction_id:'reading-b',announced_on:'2023-12-20'};
  const refs = catalogue([deal,other]), mapped = columns({transaction_id:'reading'});
  assert.equal(match(source, mapped, refs).status, 'AMBIGUOUS');
  assert.equal(match({...source,reading:'reading-b'}, mapped, refs).candidates[0].key, 'second');
  assert.equal(match({...source,reading:'unknown'}, mapped, refs).status, 'ID_CONFLICT');
  assert.throws(() => catalogue([deal,{...other,key:deal.key}]), /Duplicate/);
  assert.throws(() => catalogue([deal,{...other,transaction_id:deal.transaction_id}]), /Duplicate/);
});

test('preview preserves source values, reports conflicts and duplicate IDs, reads real catalogue', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'external-deals-'));
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  const input = path.join(dir,'vendor.csv'), configPath = path.join(dir,'columns.json');
  fs.writeFileSync(configPath, JSON.stringify({target:'Target',acquirer:'Buyer',announced_on:'Date',external_id:'ID',
    facts:{premium:'Premium',counsel:'Counsel'}}));
  const output=[];
  const run = () => main(['--input',input,'--columns',configPath], row => output.push(row));
  fs.writeFileSync(input,'\uFEFFTarget,Buyer,Date,ID,Premium,Counsel\r\n"RayzeBio, Inc.",BMS,2023-12-26,0002,15.00%,"Smith, ""X""\nand Associates"\r\nRayzeBio,BMS,2023-12-26,0002,16%,\r\n');
  await run();
  const [,first,second,summary] = output;
  assert.equal(summary.sha256,require('node:crypto').createHash('sha256').update(fs.readFileSync(input)).digest('hex'));
  assert.equal(first.candidates[0].key,'rayzebio');
  assert.equal(first.facts.premium.value,'15.00%');
  assert.equal(first.facts.counsel.value,'Smith, "X"\nand Associates');
  assert.equal(second.source_row.ID,'0002');
  assert.deepEqual(second.conflicts,[{field:'premium',first_record:1}]);
  assert.equal(second.duplicate_id_of,1);
  assert.equal(summary.duplicate_ids,1);
  assert.equal(summary.fact_conflicts,1);
  fs.writeFileSync(input,'Target,Target\nA,B\n');
  output.length = 0;
  await assert.rejects(run, /CSV decoding failed/);
  assert.ok(output.every(row => row.type !== 'summary'));
});

test('JSON export preserves precise numeric tokens and structured adviser data', async t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'external-json-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const input=path.join(dir,'vendor.json');
  fs.writeFileSync(input,'\uFEFF[{"target":"Other","acquirer":"BMS","announced_on":"2024-01-01","id":9007199254740999,"premium":0.1234500,"advisers":["Firm A"]}]');
  const output=[];
  await main(['--input',input], row => output.push(JSON.stringify(row)));
  assert.match(output[1],/"id":9007199254740999,"premium":0\.1234500,"advisers":\["Firm A"\]/);
});
