'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const pilot = require('./run-released-pilot-first-pass.cjs');
const sha = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const read = file => JSON.parse(fs.readFileSync(file));
const save = (file, data) => fs.writeFileSync(file, JSON.stringify(data, null, 2), { flag: 'wx', mode: 0o600 });
function inventory(dir) {
  return Object.fromEntries(fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const file = path.join(dir, e.name); assert(!e.isSymbolicLink());
    return e.isDirectory() ? Object.entries(inventory(file)).map(([k,v]) => [e.name+'/'+k,v]) : [[e.name,sha(file)]];
  }));
}
function verify(directory) {
  const p = pilot.verify(directory), c = read(path.join(directory, 'continuation.json'));
  assert.equal(sha(__filename), p.dependencies['scripts/experiments/run-pilot-reconciliation-only.cjs']);
  for (const name of ['analysis','cli-responses']) assert.deepEqual(inventory(path.join(c.prior,name)), c.hashes[name]);
  return p;
}
async function main() {
  const [action,directory,prior] = process.argv.slice(2); assert(path.isAbsolute(directory));
  if (action === '--prepare') {
    assert(path.isAbsolute(prior));
    const { createFilePhase1AStore } = require('../../lib/storylines/phase1a-store');
    const runs = createFilePhase1AStore({directory:path.join(prior,'analysis'),readOnly:true}).listRuns();
    assert.equal(runs.length,1); assert.equal(runs[0].completed_source_unit_ids.length,runs[0].section_manifest.units.length);
    assert.notEqual(runs[0].status,'running');
    pilot.prepare('taleo',directory);
    const hashes = {};
    for(const name of ['analysis','cli-responses']) {
      hashes[name]=inventory(path.join(prior,name));
      fs.cpSync(path.join(prior,name),path.join(directory,name),{recursive:true,force:false,errorOnExist:true});
      assert.deepEqual(inventory(path.join(directory,name)),hashes[name]);
    }
    for(const name of ['profile.json','local-source-bundle.json']) assert.equal(sha(path.join(prior,name)),sha(path.join(directory,name)));
    save(path.join(directory,'continuation.json'),{prior,hashes,stopBeforeSourceAudit:true,maximum_calls:4,acceptance:false});
  }
  const p=verify(directory); if(action!=='--execute') { assert(['--prepare','--verify'].includes(action)); return; }
  const runtime=path.join(directory,'runtime');
  const { runLocalStorylineAnalysis }=require(path.join(runtime,'lib/storylines/local-analysis-runner'));
  const { createCodexCliModelProvider,createCodexCliTransport }=require(path.join(runtime,'lib/storylines/codex-cli-model-provider'));
  const { createFileCodexCliResponseJournal }=require(path.join(runtime,'lib/storylines/codex-cli-response-journal'));
  const { buildArgs }=require(path.join(runtime,'scripts/experiments/run-metsera-output-pilot.cjs'));
  const batch=fs.mkdtempSync(path.join(directory,'batch-')),transport=createCodexCliTransport(); let calls=0;
  save(path.join(batch,'started.json'),{at:new Date().toISOString(),prepared_sha256:sha(path.join(directory,'prepared.json'))});
  const provider=createCodexCliModelProvider({...p.settings,binaryPath:p.binary,
    journal:createFileCodexCliResponseJournal({directory:path.join(directory,'cli-responses'),maxResponseBytes:p.settings.maxStdoutBytes}),
    transport:async options=>{
      verify(directory); assert(calls<4); assert(options.stdin.includes('section-reconciliation'),'RECONCILIATION_ONLY');
      const n=++calls,final=options.args[options.args.indexOf('--output-last-message')+1],args=buildArgs(options.cwd,final);
      assert(args.some(x=>x.includes('request_max_retries=0,stream_max_retries=0')));
      save(path.join(batch,`${n}-request.json`),{stdin:options.stdin,args});
      try { const result=await transport({...options,args}); save(path.join(batch,`${n}-transport.json`),result);return result; }
      finally { if(fs.existsSync(final)) save(path.join(batch,`${n}-response.json`),read(final)); }
    }});
  const result=await runLocalStorylineAnalysis({directory,extractionProfile:read(path.join(directory,'profile.json')),
    extractionPromptVersion:'1.3.0',provider,maxModelCalls:4,stopBeforeSourceAudit:true,onProgress:x=>console.log(JSON.stringify(x))});
  verify(directory);save(path.join(batch,'result.json'),{...result,calls,acceptance:false});console.log(JSON.stringify(result));
}
main().catch(e=>{console.error(e.stack);process.exitCode=1;});
