'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createHash}=require('node:crypto');
const {prepare,copyPackage,verifyFiles,safePath,tracingFragment,verifyCopiedRuntime}=require('../scripts/experiments/prepare-registered-metsera-private-package.cjs');
const sha=b=>createHash('sha256').update(b).digest('hex');
function temporary(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'metsera-private-copy-test-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));return root;}
test('private package refuses unsafe paths and links',t=>{
  for(const name of ['../secret','public/data.json','.env.local','foo/../bar','/tmp/file','foo\\bar','secrets.json'])assert.throws(()=>safePath(name),/PATH_REFUSED/);
  const root=temporary(t);fs.writeFileSync(path.join(root,'source.json'),'{}');fs.symlinkSync('source.json',path.join(root,'link.json'));
  assert.throws(()=>verifyFiles(root,[{path:'link.json',bytes:2,sha256:sha('{}')}]),/SYMLINK_REFUSED/);
});
test('copy checks exact bytes, refuses overwrite and retains source files',t=>{
  const root=temporary(t),source=path.join(root,'source');fs.mkdirSync(source);fs.writeFileSync(path.join(source,'data.json'),'{}');
  const row={path:'data.json',bytes:2,sha256:sha('{}')};
  const body={files:[row],code_files:[],total_bytes:2};const manifest={...body,package_sha256:sha(JSON.stringify(body))};
  const destination=path.join(root,'copy');copyPackage({manifest,directory:source,destination});
  assert.equal(fs.readFileSync(path.join(source,'data.json'),'utf8'),'{}');
  assert.throws(()=>copyPackage({manifest,directory:source,destination}),/DESTINATION_NOT_NEW/);
  fs.writeFileSync(path.join(destination,'data.json'),'[]');assert.throws(()=>verifyFiles(destination,[row]),/FILE_MISMATCH/);
  assert.throws(()=>copyPackage({manifest:{...manifest,total_bytes:3},directory:source,destination:path.join(root,'other')}));
  assert.throws(()=>verifyFiles(source,[row,row]),/DUPLICATE_PATH/);
});
test('tracing fragment is restricted to ordinary registered routes, never a public directory',()=>{
  const fragment=tracingFragment({files:[{path:'.extract-runs/exact.json'}],code_files:[{path:'lib/server/exact.js'}]});
  const patterns=Object.keys(fragment.experimental.outputFileTracingIncludes);
  const match=require('next/dist/compiled/picomatch');
  for(const route of ['/storylines/deals/[dealId]','/api/storylines/registered-combined-meaning-answer'])assert(patterns.some(pattern=>match(pattern,{dot:true,contains:true})(route)));
  assert(!patterns.some(pattern=>match(pattern,{dot:true,contains:true})('/storylines/admin/prototype/lawyer-timeline-e739')));
  assert(!patterns.includes('/**'));
});
test('exact86279 private package reopens reader, search and seven source-checked findings from only33 copied data files',async t=>{
  if(!fs.existsSync('.extract-runs/combined-final-private-view-successor-20260914/registration.json'))return t.skip('Private saved package absent');
  const manifest=await prepare();assert.equal(manifest.files.length,33);assert.equal(manifest.total_bytes,42840490);
  assert.equal(manifest.public_assets,false);assert.match(manifest.delivery.notes,/BLOCKED/);
  assert.deepEqual(manifest.trace.warnings,[]);assert(manifest.code_files.some(row=>row.path==='lib/server/combined-semantic-review.js'));
  assert(!manifest.files.some(row=>/latest|lawyer-reading-notes|\.env/.test(row.path)));
  const root=temporary(t),destination=path.join(root,'server-root');copyPackage({manifest,destination});
  const result=verifyCopiedRuntime({manifest,directory:destination});
  assert(result.copied_code_modules_loaded>0);assert.equal(result.provider_processes_blocked,true);
  assert.equal(result.events,119);assert.equal(result.passages,95);assert.equal(result.findings,7);assert.equal(result.withheld,1);assert.equal(result.model_calls,0);
  assert.equal(result.reading_revision,'86279ff10eaccaa57d9062510a41d48878052768814b66eb5d6d67850a8e582a');
});
