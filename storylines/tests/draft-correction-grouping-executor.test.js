'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const runner=require('../scripts/experiments/run-draft-correction-grouping.cjs');
test('corrected reading assembly rejects an input symlink escaping private runs before verification',async()=>{
 const privateRoot=path.resolve(__dirname,'../.extract-runs');fs.mkdirSync(privateRoot,{recursive:true});
 const directory=fs.mkdtempSync(path.join(privateRoot,'corrected-reading-path-test-'));
 const outside=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'corrected-reading-outside-'));
 try{
  const target=path.join(outside,'preparation.json');fs.writeFileSync(target,'{}');
  const link=path.join(directory,'preparation.json');fs.symlinkSync(target,link);
  await assert.rejects(()=>require('../scripts/experiments/assemble-corrected-grouping-reading.cjs').assemble({
   execution_directory:directory,execution_hash:'0'.repeat(64),preparation_file:link,destination:path.join(directory,'output')}),/CORRECTED_READING_PATH_ESCAPE/);
  assert.equal(fs.existsSync(path.join(directory,'output')),false);
  const safe=path.join(directory,'safe.json');fs.writeFileSync(safe,'{}');
  const escapedParent=path.join(directory,'outside');fs.symlinkSync(outside,escapedParent);
  await assert.rejects(()=>require('../scripts/experiments/assemble-corrected-grouping-reading.cjs').assemble({
   execution_directory:directory,execution_hash:'0'.repeat(64),preparation_file:safe,destination:path.join(escapedParent,'output')}),/CORRECTED_READING_PATH_ESCAPE/);
  assert.equal(fs.existsSync(path.join(outside,'output')),false);
 }finally{fs.rmSync(directory,{recursive:true,force:true});fs.rmSync(outside,{recursive:true,force:true});}
});
test('corrected reading preparation preserves exact final grouping and all prepared event IDs',t=>{
 const directory=path.resolve(__dirname,'../.extract-runs/qts-corrected-reading-preparation-20261019');
 if(!fs.existsSync(path.join(directory,'preparation.json'))){t.skip('Private QTS reading preparation unavailable');return;}
 const read=file=>JSON.parse(fs.readFileSync(file)),sha=file=>require('node:crypto').createHash('sha256').update(fs.readFileSync(file)).digest('hex');
 const prep=read(path.join(directory,'preparation.json')),receipt=read(path.join(directory,'receipt.json'));
 assert.equal(sha(path.join(directory,'preparation.json')),receipt.preparation_sha256);
 for(const [file,digest]of Object.entries(read(path.join(directory,'input-hashes.json'))))assert.equal(sha(file),digest);
 const prior=read(path.resolve(directory,'../qts-corrected-grouping-preparation-20261019-v3-execution/packet-10/reviewed-preparation.json'));
 assert.deepEqual(prep.event_account,prior.event_account);
 const ids=prep.batches.requests.flatMap(row=>row.event_ids);
 assert.equal(ids.length,106);assert.equal(new Set(ids).size,106);
 assert.deepEqual([...ids].sort(),prep.event_account.events.map(row=>row.event_id).sort());
 assert.equal(prep.batches.requests.length,11);assert.equal(prep.batches.blocked.length,0);
 assert.equal(prep.provider_calls,0);assert.equal(prep.fact_acceptance,false);
});
test('corrected reading assembly refuses an existing destination before any inputs or calls',async()=>{
 await assert.rejects(()=>require('../scripts/experiments/assemble-corrected-grouping-reading.cjs').assemble({
  execution_directory:path.resolve(__dirname,'../.extract-runs/missing'),execution_hash:'0'.repeat(64),
  preparation_file:path.resolve(__dirname,'../.extract-runs/missing.json'),destination:path.resolve(__dirname,'../.extract-runs')}));
});
test('complete QTS grouping keeps all required holds outside ownership and context',async t=>{
 const directory=path.resolve(__dirname,'../.extract-runs/qts-corrected-grouping-preparation-20261019-v3-execution');
 const final=path.join(directory,'packet-10/reviewed-preparation.json');
 if(!fs.existsSync(final)){t.skip('Private completed QTS grouping unavailable');return;}
 const read=file=>JSON.parse(fs.readFileSync(file)),saved=read(final),targets=[],held=new Set();
 for(let index=0;index<11;index++){
  const request=read(path.join(directory,`packet-${index}/request.json`));targets.push(...request.owned_record_ids);
  for(const row of request.records)if(request.owned_record_ids.includes(row.record_ref.record_id)&&row.required_unresolved)held.add(row.record_ref.record_id);
 }
 assert.equal(targets.length,265);assert.equal(new Set(targets).size,265);assert.equal(held.size,35);
 const used=new Set(saved.event_account.events.flatMap(event=>[...event.members,...event.context].map(row=>row.record_ref.record_id)));
 const unassigned=new Set(saved.event_account.unassigned_fact_refs.map(row=>row.record_id));
 for(const id of held){assert(!used.has(id));assert(unassigned.has(id));}
 const rebuilt=await require('../scripts/experiments/assemble-draft-correction-grouping.cjs').assemble(path.dirname(final),{save:false});
 assert.deepEqual(rebuilt.preparation,saved);assert.equal(saved.event_account.events.length,106);
 assert.equal(saved.fact_acceptance,false);assert.equal(saved.human_review,'NOT_REVIEWED');
});
test('saved QTS sibling conversion rederives exactly without changing meanings or original failure',t=>{
 const directory=path.resolve(__dirname,'../.extract-runs/qts-corrected-grouping-preparation-20261019-v3-execution/packet-8');
 if(!fs.existsSync(path.join(directory,'converted-output.json'))){t.skip('Private QTS sibling conversion unavailable');return;}
 const read=name=>JSON.parse(fs.readFileSync(path.join(directory,name))),raw=read('response.json').output;
 const failure=fs.readFileSync(path.join(directory,'failure.json'));
 const result=require('../lib/server/combined-grouping-sibling-evidence-conversion').convertSiblingEvidence(raw,
  {request:read('request.json'),model_request:read('model-request.json'),reference_binding:read('reference-binding.json')});
 assert.deepEqual(result.output,read('converted-output.json'));assert.deepEqual(result.receipt,read('format-conversion.json'));
 assert.equal(result.receipt.changes.length,1);assert.equal(result.receipt.subsequent_conversion.changes.length,3);
 const meaning=value=>({...value,decisions:value.decisions.map(({evidence,...row})=>row),context_edges:value.context_edges.map(({evidence,...row})=>row)});
 assert.deepEqual(meaning(result.output),meaning(read('decoded-output.json')));
 assert.deepEqual(read('response.json').output,raw);assert.deepEqual(fs.readFileSync(path.join(directory,'failure.json')),failure);
});
test('grouping executor rejects a wrong frozen hash without transport',async t=>{
 const directory=path.resolve(__dirname,'../.extract-runs/qts-corrected-grouping-preparation-20261019-v3-execution/packet-0');
 if(!fs.existsSync(path.join(directory,'frozen.json'))){t.skip('Private frozen QTS packet unavailable');return;}
 const reservation=fs.existsSync(path.join(directory,'reservation.json'))?fs.readFileSync(path.join(directory,'reservation.json')):null;
 await assert.rejects(()=>runner.verify(directory,'0'.repeat(64)));
 if(reservation)assert.deepEqual(fs.readFileSync(path.join(directory,'reservation.json')),reservation);
 else assert.equal(fs.existsSync(path.join(directory,'reservation.json')),false);
});
test('an existing destination is never overwritten by grouping preparation',async()=>{
 await assert.rejects(()=>runner.prepare({grouping_directory:__dirname,packet_index:0,destination:__dirname,binary:'/not-used'}));
});
test('reviewed QTS collection rederives exactly without saving or repeating provider calls',async t=>{
 const directory=path.resolve(__dirname,'../.extract-runs/qts-corrected-grouping-preparation-20261019-v3-execution');
 const file=path.join(directory,'reviewed-collection-through-1.json');
 if(!fs.existsSync(file)){t.skip('Private reviewed QTS collection unavailable');return;}
 const before=fs.readFileSync(file),saved=JSON.parse(before);
 const result=await require('../scripts/experiments/combine-draft-correction-grouping.cjs').combine({
  directories:[0,1].map(index=>path.join(directory,'packet-'+index)),save:false});
 assert.deepEqual(result,saved);assert.equal(result.provider_calls,0);
 assert.equal(result.original_event_objects_unchanged,true);assert.equal(result.event_account.events.length,30);
 assert.deepEqual(fs.readFileSync(file),before);
});
test('derived QTS packet retains exact owned records and values while binding checked prior meetings',t=>{
 const base=path.resolve(__dirname,'../.extract-runs/qts-corrected-grouping-preparation-20261019-v3');
 const directory=base+'-execution/packet-3';
 if(!fs.existsSync(path.join(directory,'frozen.json'))){t.skip('Private derived QTS packet unavailable');return;}
 const read=file=>JSON.parse(fs.readFileSync(file));
 const original=read(path.join(base,'packets.json'))[3],request=read(path.join(directory,'request.json'));
 const input=read(path.join(directory,'input.json')),prior=read(input.prior_file);
 assert.notEqual(request.request_id,original.request.request_id);
 assert.deepEqual(request.owned_record_ids,original.request.owned_record_ids);
 assert.deepEqual(request.records,original.request.records);
 assert.deepEqual(request.source_units,original.request.source_units);
 assert.deepEqual(input.packet_input.prior_grouping_preparation,prior);
 assert.equal(request.prior_event_ids.length,44);assert(request.existing_context_anchors.length>0);
 const frozen=read(path.join(directory,'frozen.json'));
 assert.equal(frozen.original_files[input.prior_file],require('node:crypto').createHash('sha256').update(fs.readFileSync(input.prior_file)).digest('hex'));
 assert.equal(frozen.maximum_calls,1);assert.equal(frozen.retries,0);
});
