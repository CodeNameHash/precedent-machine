'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createHash}=require('node:crypto');
const {insertClosingBraces,repairedTransport,prepareRecovery,recover,verifyRecovery}=require('../scripts/experiments/recover-extraction-closing-braces.cjs');
const {readRecordedCall}=require('../scripts/experiments/read-existing-deal-extraction.cjs');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
function example() {
  const valid=JSON.stringify({group_outputs:[{structural_group_id:'a',output:{text:'£2 "quoted"'}},
    {structural_group_id:'b',output:{}}]});
  const original=Buffer.from(valid.replace('}},{"structural_group_id"','},{"structural_group_id"').replace(/\}\}\]\}$/,'}]}'));
  const offsets=[original.indexOf(',{"structural_group_id":"b"'),original.length-2];
  const parts=[];let start=0;for(const at of offsets){parts.push(original.subarray(start,at),Buffer.from('}'));start=at;}parts.push(original.subarray(start));
  const repaired=Buffer.concat(parts);
  return {original,offsets,expectedOriginalSha256:hash(original),expectedRepairedSha256:hash(repaired),repaired};
}
test('brace-only repair uses original UTF-8 offsets and preserves every existing byte',()=>{
  const x=example(),repaired=insertClosingBraces(x);assert(repaired.equals(x.repaired));
  assert.equal(JSON.parse(repaired).group_outputs.length,2);
  let restored=Buffer.from(repaired);for(let i=x.offsets.length-1;i>=0;i--){const at=x.offsets[i]+i;restored=Buffer.concat([restored.subarray(0,at),restored.subarray(at+1)]);}
  assert(restored.equals(x.original));
});
test('wrong hashes, unordered offsets, in-string insertions and non-boundaries are refused',()=>{
  const x=example();
  assert.throws(()=>insertClosingBraces({...x,expectedOriginalSha256:'0'.repeat(64)}),/ORIGINAL_HASH/);
  assert.throws(()=>insertClosingBraces({...x,expectedRepairedSha256:'0'.repeat(64)}),/REPAIRED_HASH/);
  for(const offsets of [[],[x.offsets[0],x.offsets[0]],[x.offsets[1],x.offsets[0]],[-1],[1.5]])
    assert.throws(()=>insertClosingBraces({...x,offsets}),/OFFSETS/);
  assert.throws(()=>insertClosingBraces({...x,offsets:[x.original.indexOf('£')]}),/INSIDE_STRING/);
  assert.throws(()=>insertClosingBraces({...x,offsets:[0]}),/GROUP_BOUNDARY/);
  assert.throws(()=>insertClosingBraces({...x,original:x.repaired,expectedOriginalSha256:hash(x.repaired)}),/ALREADY_VALID/);
  const invalid=Buffer.from([0xff]);assert.throws(()=>insertClosingBraces({...x,original:invalid,expectedOriginalSha256:hash(invalid)}));
});
test('one final brace can move only to the last group boundary with exact hashes',()=>{
  const valid=JSON.stringify({group_outputs:[{structural_group_id:'a',output:{text:'£2, not } text'}}]});
  const original=Buffer.from(valid.replace(/\}\}\]\}$/,'}]}')+'}');
  const offset=original.lastIndexOf(']'),options={original,offsets:[offset],
    expectedOriginalSha256:hash(original),expectedRepairedSha256:hash(valid),relocateTrailingBrace:true};
  assert.equal(insertClosingBraces(options).toString(),valid);
  assert.throws(()=>insertClosingBraces({...options,relocateTrailingBrace:false}),/GROUP_BOUNDARY/);
  assert.throws(()=>insertClosingBraces({...options,expectedRepairedSha256:'0'.repeat(64)}),/REPAIRED_HASH/);
  assert.throws(()=>insertClosingBraces({...options,offsets:[original.indexOf('£')]}),/RELOCATION_REQUIRED/);
  assert.throws(()=>insertClosingBraces({...example(),relocateTrailingBrace:true}),/RELOCATION_REQUIRED/);
});
function transportFor(text) {
  return {exitCode:0,elapsed_ms:1,stdout:[{type:'thread.started',thread_id:'test'},{type:'turn.started'},
    {type:'item.completed',item:{id:'final',type:'agent_message',text}},
    {type:'turn.completed',usage:{input_tokens:1,cached_input_tokens:0,cache_write_input_tokens:0,output_tokens:1,reasoning_output_tokens:0}}]
    .map(event=>JSON.stringify(event)).join('\n')+'\n'};
}
test('transport recovery replaces only the one exact final message and preserves the original',()=>{
  const x=example(),transport=transportFor(x.original.toString()),before=JSON.stringify(transport);
  const fixed=repairedTransport(transport,x.original.toString(),x.repaired.toString());
  assert.equal(JSON.stringify(transport),before);
  assert.equal(fixed.stdout.split('\n')[0],transport.stdout.split('\n')[0]);
  assert.equal(JSON.parse(fixed.stdout.split('\n')[2]).item.text,x.repaired.toString());
  assert.throws(()=>repairedTransport({...transport,exitCode:1},x.original.toString(),x.repaired.toString()),/TRANSPORT_FAILED/);
  assert.throws(()=>repairedTransport(transport,'different',x.repaired.toString()),/FAILURE_CLASS/);
  const events=transport.stdout.trim().split('\n');events.splice(3,0,events[2]);
  assert.throws(()=>repairedTransport({...transport,stdout:events.join('\n')},x.original.toString(),x.repaired.toString()),/FAILURE_CLASS/);
});

const source=path.resolve('.extract-runs/jnj-ambrx-extraction-sol-20261101'),role='source-64-79';
const options={role,expectedOriginalSha256:'d4557edae2c927adf0f2559cee531425f51d157ddfdba3a69c1196eb8282b71a',
  expectedRepairedSha256:'e9777982e82669043ee4b7789fb2b9728bf9cccee61eddcebf14d0d49f188420',
  offsets:[2774,5067,6290,12117,17343,21004,27823,34105,36607,44312,47680,55860,57699,59469,60660,66002]};
const available=fs.existsSync(path.join(source,role+'.final.txt'))&&hash(fs.readFileSync(path.join(source,role+'.final.txt')))===options.expectedOriginalSha256;
function fixture(t) {
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'brace-recovery-test-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  for(const name of ['inputs.json',...['.request.json','.reservation.json','.transport.json','.final.txt','.failure.json'].map(s=>role+s)])
    fs.copyFileSync(path.join(source,name),path.join(directory,name));
  return directory;
}
test('recorded recovery passes the unchanged validator, is immutable and replays downstream',{skip:!available},t=>{
  const directory=fixture(t),prepared=prepareRecovery({...options,directory});
  assert.equal(prepared.checked.normalized.flatMap(g=>Object.values(g.member_results).flatMap(m=>m.candidates)).length,42);
  const originals=Object.fromEntries(fs.readdirSync(directory).map(name=>[name,hash(fs.readFileSync(path.join(directory,name)))]));
  const receipt=recover({...options,directory});assert.equal(receipt.semantic_bytes_changed,0);assert.equal(receipt.fact_acceptance,false);
  assert.deepEqual(verifyRecovery({directory,role}).receipt,receipt);
  const input=JSON.parse(fs.readFileSync(path.join(directory,'inputs.json'))),read=readRecordedCall({directory,role,input});
  assert.deepEqual(read.normalized,prepared.checked.normalized);assert.deepEqual(read.syntax_recovery,receipt);
  for(const [name,value]of Object.entries(originals))assert.equal(hash(fs.readFileSync(path.join(directory,name))),value);
  assert.throws(()=>recover({...options,directory}),/OUTPUT_EXISTS/);
});
test('any original or recovered artefact tamper is rejected before reuse',{skip:!available},t=>{
  const directory=fixture(t);recover({...options,directory});
  const names=['inputs.json',...['.request.json','.reservation.json','.transport.json','.final.txt','.failure.json',
    '.recovered-final.txt','.recovered-transport.json','.recovered-parsed.json','.result.json','.recovery.json'].map(s=>role+s)];
  for(const name of names){
    const file=path.join(directory,name),bytes=fs.readFileSync(file),mode=fs.statSync(file).mode&0o777;
    fs.chmodSync(file,0o600);fs.writeFileSync(file,Buffer.concat([bytes,Buffer.from(' ')]));fs.chmodSync(file,mode);
    assert.throws(()=>verifyRecovery({directory,role}),undefined,name);
    fs.chmodSync(file,0o600);fs.writeFileSync(file,bytes);fs.chmodSync(file,mode);
  }
  const receiptFile=path.join(directory,role+'.recovery.json');fs.chmodSync(receiptFile,0o600);
  assert.throws(()=>verifyRecovery({directory,role}),/NOT_IMMUTABLE/);
});
test('recovery cannot alter a source request or accept unrelated failure classes',{skip:!available},t=>{
  const directory=fixture(t),file=path.join(directory,role+'.failure.json');
  fs.writeFileSync(file,JSON.stringify({error:'STRUCTURAL_GROUP_PRIMARY_EVIDENCE_INVALID'}));
  assert.throws(()=>recover({...options,directory}),/FAILURE_CLASS/);
  assert(!fs.existsSync(path.join(directory,role+'.result.json')));
});
test('syntax recovery cannot bypass the unchanged typed extraction validator',{skip:!available},t=>{
  const directory=fixture(t),finalFile=path.join(directory,role+'.final.txt'),transportFile=path.join(directory,role+'.transport.json');
  const original=fs.readFileSync(finalFile,'utf8'),invalid=original.replace('"concept_id":"contact.event"','"concept_id":"contact.XXXXX"');
  assert.notEqual(invalid,original);assert.equal(Buffer.byteLength(invalid),Buffer.byteLength(original));
  const transport=JSON.parse(fs.readFileSync(transportFile));
  transport.stdout=transport.stdout.split('\n').map(line=>{
    if(!line)return line;const event=JSON.parse(line);
    if(event.type==='item.completed'&&event.item?.text===original)event.item.text=invalid;
    return JSON.stringify(event);
  }).join('\n');
  fs.writeFileSync(finalFile,invalid);fs.writeFileSync(transportFile,JSON.stringify(transport));
  let repaired=Buffer.from(invalid);for(const at of [...options.offsets].reverse())
    repaired=Buffer.concat([repaired.subarray(0,at),Buffer.from('}'),repaired.subarray(at)]);
  assert.throws(()=>recover({...options,directory,expectedOriginalSha256:hash(invalid),expectedRepairedSha256:hash(repaired)}),/STRUCTURAL_GROUP_COVERAGE_INVALID/);
  assert(!fs.existsSync(path.join(directory,role+'.result.json')));
});

const chainedConfig=path.resolve('.extract-runs/bms-mirati-recovery-72-79-20261110.json');
test('brace and quotation recovery stages are pinned separately and replay without changing facts',
  {skip:!fs.existsSync(chainedConfig)},t=>{
    const config=JSON.parse(fs.readFileSync(chainedConfig)),originalDirectory=path.resolve(config.directory);
    const directory=fs.mkdtempSync(path.join(os.tmpdir(),'chained-recovery-test-'));
    t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
    for(const name of ['inputs.json',...['.request.json','.reservation.json','.transport.json','.final.txt','.failure.json'].map(s=>config.role+s)])
      fs.copyFileSync(path.join(originalDirectory,name),path.join(directory,name));
    const options={...config,directory};
    assert.throws(()=>prepareRecovery({...options,quotationRecovery:undefined}),/PRIMARY_EVIDENCE_INVALID/);
    assert.throws(()=>prepareRecovery({...options,quotationRecovery:{...options.quotationRecovery,expected_output_sha256:'0'.repeat(64)}}),/QUOTATION_HASH_MISMATCH/);
    const receipt=recover(options),verified=verifyRecovery(options);
    assert.deepEqual(verified.receipt,receipt);
    const syntaxOnly=JSON.parse(fs.readFileSync(path.join(directory,config.role+'.recovered-final.txt')));
    assert.deepEqual(verified.parsed.output.group_outputs.flatMap(g=>g.output.candidates.map(c=>c.value)),
      syntaxOnly.group_outputs.flatMap(g=>g.output.candidates.map(c=>c.value)));
    const input=JSON.parse(fs.readFileSync(path.join(directory,'inputs.json')));
    assert.deepEqual(readRecordedCall({directory,role:config.role,input}).normalized,verified.checked.normalized);
  });

const relocationDirectory=path.resolve('.extract-runs/bms-mirati-extraction-sol-20261110');
test('recorded final-brace relocation replays through the unchanged extraction reader',
  {skip:!fs.existsSync(path.join(relocationDirectory,'source-80-87.recovery.json'))},t=>{
    const role='source-80-87',receipt=JSON.parse(fs.readFileSync(path.join(relocationDirectory,role+'.recovery.json')));
    const directory=fs.mkdtempSync(path.join(os.tmpdir(),'relocation-recovery-test-'));
    t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
    const names=['inputs.json',...['.request.json','.reservation.json','.transport.json','.final.txt','.failure.json'].map(s=>role+s)];
    for(const name of names)fs.copyFileSync(path.join(relocationDirectory,name),path.join(directory,name));
    const originals=names.map(name=>fs.readFileSync(path.join(directory,name),'utf8'));
    const options={directory,role,expectedOriginalSha256:receipt.original_sha256,
      expectedRepairedSha256:receipt.repaired_sha256,offsets:receipt.original_utf8_byte_offsets,relocateTrailingBrace:true};
    assert.throws(()=>prepareRecovery({...options,relocateTrailingBrace:false}),/GROUP_BOUNDARY/);
    const saved=recover(options),verified=verifyRecovery({directory,role});
    assert.deepEqual(saved,receipt);assert.deepEqual(verified.receipt,saved);
    const input=JSON.parse(fs.readFileSync(path.join(directory,'inputs.json')));
    assert.deepEqual(readRecordedCall({directory,role,input}).normalized,verified.checked.normalized);
    assert.deepEqual(names.map(name=>fs.readFileSync(path.join(directory,name),'utf8')),originals);
  });
