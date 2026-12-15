'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const ROOT=path.resolve(__dirname,'../..');
const INPUT='.extract-runs/combined-final-private-view-successor-20260914';
const OUTPUT='.extract-runs/registered-metsera-private-server-package-20260914';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const fail=code=>{throw Error('PRIVATE_SERVER_PACKAGE_'+code);};
function safePath(file){
  if(typeof file!=='string'||!file||path.isAbsolute(file)||file.includes('\\')
    ||file.split('/').some(p=>!p||p==='.'||p==='..'||p==='public'||/^\.env(?:\.|$)/.test(p))
    ||/(?:^|\/)(?:credentials|secrets?)(?:\.|\/|$)/i.test(file))fail('PATH_REFUSED');
  return file;
}
function read(root,file){
  safePath(file);let current=path.resolve(root);
  for(const part of file.split('/')){current=path.join(current,part);if(fs.lstatSync(current).isSymbolicLink())fail('SYMLINK_REFUSED');}
  const before=fs.statSync(current);if(!before.isFile())fail('NOT_FILE');
  const bytes=fs.readFileSync(current),after=fs.statSync(current);
  if(before.ino!==after.ino||before.size!==after.size||before.mtimeMs!==after.mtimeMs||bytes.length!==before.size)fail('FILE_CHANGED');
  return bytes;
}
function fileRow(root,file){const bytes=read(root,file);return {path:file,bytes:bytes.length,sha256:sha(bytes)};}
function verifyFiles(root,rows){
  const seen=new Set();for(const row of rows){if(seen.has(row.path))fail('DUPLICATE_PATH');seen.add(row.path);
    assert.deepEqual(fileRow(root,row.path),row,'PRIVATE_SERVER_PACKAGE_FILE_MISMATCH');}
}
function scanKnownSecrets(root,rows){
  const patterns=[/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,/\b(?:sk-proj-|sk-svcacct-)[A-Za-z0-9_-]{30,}/,
    /\b(?:ghp_|github_pat_)[A-Za-z0-9_]{30,}/,/\bAKIA[A-Z0-9]{16}\b/,/\bBearer\s+[A-Za-z0-9_.-]{40,}/];
  for(const row of rows){const text=read(root,row.path).toString('utf8');if(patterns.some(pattern=>pattern.test(text)))fail('KNOWN_SECRET_PATTERN');}
  return {checked_files:rows.length,known_secret_patterns_found:0,environment_files_included:false,
    scope:'Known credential literal patterns only; no environment values were read.'};
}
async function prepare({directory=ROOT}={}){
  const rr=require('../../lib/server/registered-combined-reading-runtime');
  const sr=require('../../lib/server/registered-combined-reading-search');
  const registration=JSON.parse(read(directory,INPUT+'/registration.json'));
  const search_binding=JSON.parse(read(directory,INPUT+'/search-binding.json'));
  assert.deepEqual(registration,rr.METSERA_COMBINED_READING_PRIVATE_20260914);
  assert.deepEqual(search_binding,sr.DEFAULT_SEARCH_BINDINGS.find(row=>row.registration_id===registration.registration_id));
  const checked=require('./prepare-current-metsera-meaning-answer.cjs').loadCheckedInputs({directory});
  const source=rr.SOURCE_DIRECTORY,revision=registration.reading_revision,preparation=search_binding.preparation_id.split(':')[1];
  const dataPaths=[source+'/local-source-bundle.json',source+'/lawyer-reading-previews/'+revision+'.json',
    source+'/lawyer-reading-previews/'+revision+'.basis.json',
    ...['preparation.json','search-index.json','semantic-review.json'].map(name=>source+'/combined-search-versions/'+preparation+'/'+name),
    ...Object.keys(checked.input_files_sha256)].sort();
  const files=dataPaths.map(file=>fileRow(directory,file));
  for(const [file,hash]of Object.entries(checked.input_files_sha256))assert.equal(files.find(row=>row.path===file).sha256,hash);
  const entries=['lib/server/registered-combined-reading-runtime.js','lib/server/registered-combined-reading-search.js',
    'lib/server/registered-combined-meaning-answer.js'];
  const trace=await require('next/dist/compiled/@vercel/nft').nodeFileTrace(entries,{base:directory,processCwd:directory,
    analysis:{emitGlobs:false,computeFileReferences:false,evaluatePureExpressions:true}});
  const all=[...trace.fileList].sort();
  const local=all.filter(file=>/^(?:lib|scripts|tests\/fixtures)\/.+\.(?:js|cjs|json)$/.test(file));
  const code_files=[...new Set([...local,'scripts/experiments/prepare-registered-metsera-private-package.cjs','package.json','pnpm-lock.yaml'])].sort().map(file=>fileRow(directory,file));
  const external=all.filter(file=>file.startsWith('node_modules/'));
  const excluded=all.filter(file=>!external.includes(file)&&!local.includes(file)&&file!=='package.json');
  const warnings=[...trace.warnings].map(error=>error.message);
  if(warnings.length)fail('TRACE_WARNINGS');
  const permittedExcluded=new Set(['.extract-runs/codex-cli/node_modules/.bin/codex','.extract-runs/codex-cli/node_modules/@openai/codex/bin/codex.js']);
  if(excluded.some(file=>!permittedExcluded.has(file)))fail('UNCLASSIFIED_TRACE_FILE');
  verifyFiles(directory,files);verifyFiles(directory,code_files);
  const secret_check=scanKnownSecrets(directory,[...files,...code_files]);
  const body={schema:'storylines-private-preview-hosting-files/2.0.0',registration,search_binding,
    files,total_bytes:files.reduce((sum,row)=>sum+row.bytes,0),code_files,
    trace:{entrypoints:entries,local_code_files:code_files.length,external_files:external,
      excluded_files:excluded,exclusion_reason:'The saved-answer path parses preserved native output only. It never dispatches the CLI.',warnings},
    secret_check,public_assets:false,model_calls:0,database_writes:0,preview_selected:false,
    delivery:{mode:'READ_ONLY_PREPARATION',auth:'EXISTING_REVIEWER_BASIC_AUTH',environment:'PRIVATE_PREVIEW_ONLY',
      notes:'BLOCKED: filesystem-backed note writes are not durable hosting storage; do not enable writable comments from this package.'}};
  return {...body,package_sha256:sha(JSON.stringify(body))};
}
function copyPackage({manifest,directory=ROOT,destination}){
  const {package_sha256,...body}=manifest;assert.equal(sha(JSON.stringify(body)),package_sha256);
  const rows=[...manifest.files,...manifest.code_files];verifyFiles(directory,rows);
  if(!path.isAbsolute(destination)||fs.existsSync(destination))fail('DESTINATION_NOT_NEW');
  fs.mkdirSync(destination,{recursive:false,mode:0o700});
  for(const row of rows){const target=path.join(destination,safePath(row.path));fs.mkdirSync(path.dirname(target),{recursive:true,mode:0o700});
    fs.copyFileSync(path.join(directory,row.path),target,fs.constants.COPYFILE_EXCL);fs.chmodSync(target,0o600);}
  verifyFiles(directory,rows);verifyFiles(destination,rows);
  return {files:rows.length,data_files:manifest.files.length,data_bytes:manifest.total_bytes,package_sha256};
}
function tracingFragment(manifest){
  const paths=[...manifest.files,...manifest.code_files].map(row=>'./'+safePath(row.path));
  return {experimental:{outputFileTracingIncludes:{'/storylines/deals/*':paths,'/api/storylines/registered-*':paths}}};
}
async function verifyRuntime({manifest,directory}){
  verifyFiles(directory,[...manifest.files,...manifest.code_files]);
  const rr=require('../../lib/server/registered-combined-reading-runtime');
  const sr=require('../../lib/server/registered-combined-reading-search');
  const {loadSavedPreparation}=require('./prepare-metsera-combined-search.cjs');
  const {loadLawyerReadingPreview}=require('../../lib/server/lawyer-reading-preview');
  const registration=manifest.registration,selection=rr.selectionOf(registration);
  const runtime=rr.createRegisteredCombinedReadingRuntime({directory,registrations:[registration]});
  const page=await runtime.readPage(selection),query={revision:registration.reading_revision,preview_id:registration.preview_id};
  for(const view of ['process','documents','advisers'])await runtime.demand(selection,{...query,mode:'view',view});
  await runtime.demand(selection,{...query,mode:'events',event_id:page.binding.event_ids[0]});
  for(const mode of ['background','sources'])await runtime.demand(selection,{...query,mode,index:'94'});
  const loadSearch=preparation_id=>loadSavedPreparation({directory:path.join(directory,rr.SOURCE_DIRECTORY,'combined-search-versions'),preparation_id});
  const search=sr.createRegisteredCombinedReadingSearchRuntime({readingRuntime:runtime,searchBindings:[manifest.search_binding],loadSearch});
  const metadata=await search.metadata(selection),hits=await search.search(selection,{index:metadata.indexId,q:'fairness'});
  const answerRuntime=require('../../lib/server/registered-combined-meaning-answer').createRegisteredMeaningAnswerRuntime({
    loadSelection:async()=>({binding:page.binding,prepared:sr.validatePrepared(loadSearch(manifest.search_binding.preparation_id),page.binding,manifest.search_binding),
      preview:await loadLawyerReadingPreview({directory,source:'shared',revision:registration.reading_revision})}),
    loadInputs:()=>require('./prepare-current-metsera-meaning-answer.cjs').loadCheckedInputs({directory})});
  const answer=await answerRuntime.answer(selection,{index:metadata.indexId,example:'board-proposal-reasons'});
  assert.equal(page.binding.event_ids.length,119);assert.equal(answer.findings.length,7);assert.equal(answer.withheld_findings.length,1);
  assert.equal(answer.delivery.provider_calls,0);
  return {reading_revision:registration.reading_revision,events:119,passages:metadata.passageCount,
    literal_hits:hits.results.length,answer_id:answer.answer_id,findings:7,withheld:1,model_calls:0,
    copied_files_verified:true,normal_route_links:true};
}
function verifyCopiedRuntime({manifest,directory}){
  const program=`const fs=require('node:fs'),path=require('node:path');
    const manifest=JSON.parse(fs.readFileSync(0,'utf8'));
    const child=require('node:child_process');
    for(const name of ['spawn','spawnSync','exec','execSync','execFile','execFileSync','fork'])child[name]=()=>{throw Error('PACKAGE_PROVIDER_PROCESS_REFUSED')};
    require('./scripts/experiments/prepare-registered-metsera-private-package.cjs').verifyRuntime({manifest,directory:process.cwd()}).then(result=>{
      const local=Object.keys(require.cache).filter(file=>!file.includes('/node_modules/'));
      if(local.some(file=>!file.startsWith(process.cwd()+path.sep)))throw Error('PACKAGE_CODE_ESCAPED');
      console.log(JSON.stringify({...result,copied_code_modules_loaded:local.length,provider_processes_blocked:true}));
    }).catch(error=>{console.error(error.stack);process.exitCode=1});`;
  return JSON.parse(require('node:child_process').execFileSync(process.execPath,['-e',program],{
    cwd:directory,env:{...process.env,NODE_PATH:path.join(ROOT,'node_modules')},input:JSON.stringify(manifest),
    encoding:'utf8',timeout:60000,maxBuffer:1000000}));
}
async function main(){
  if(process.argv[2]!=='save'||process.argv.length!==3)fail('USE_SAVE_ONLY');
  const manifest=await prepare(),output=path.join(ROOT,OUTPUT);fs.mkdirSync(output,{recursive:false,mode:0o700});
  const save=(name,value)=>fs.writeFileSync(path.join(output,name),JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});
  save('hosting-package.json',manifest);save('next-tracing-fragment.json',tracingFragment(manifest));
  const copied=copyPackage({manifest,destination:path.join(output,'server-root')});
  const verified=verifyCopiedRuntime({manifest,directory:path.join(output,'server-root')});
  save('copy-verification.json',{...copied,...verified});
  console.log(JSON.stringify({output,package_sha256:manifest.package_sha256,...copied,...verified}));
}
if(require.main===module)main().catch(error=>{console.error(error.stack);process.exitCode=1;});
module.exports={prepare,copyPackage,verifyFiles,safePath,tracingFragment,verifyRuntime,verifyCopiedRuntime};
