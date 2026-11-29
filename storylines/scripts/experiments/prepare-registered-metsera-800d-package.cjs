'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const ROOT=path.resolve(__dirname,'../..'),INPUT='.extract-runs/combined-context-product-successor-20260914';
const OUTPUT='.extract-runs/registered-metsera-800d-server-package-20260914';
const SELF='scripts/experiments/prepare-registered-metsera-800d-package.cjs';
const old=require('./prepare-registered-metsera-private-package.cjs');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const read=(root,file)=>fs.readFileSync(path.join(root,old.safePath(file)));
function row(root,file){const bytes=read(root,file);return {path:file,bytes:bytes.length,sha256:sha(bytes)};}
function dependency(root,file){
  old.safePath(file);assert(file.startsWith('node_modules/'));
  const stat=fs.lstatSync(path.join(root,file));
  assert(fs.realpathSync(path.join(root,file)).startsWith(path.join(root,'node_modules')+path.sep),'DEPENDENCY_REALPATH_ESCAPE');
  if(!stat.isSymbolicLink())return {...row(root,file),kind:'FILE'};
  const target=fs.readlinkSync(path.join(root,file)),resolved=path.posix.normalize(path.posix.join(path.posix.dirname(file),target));
  assert(!path.isAbsolute(target)&&resolved.startsWith('node_modules/'),'DEPENDENCY_LINK_ESCAPE');
  return {path:file,kind:'SYMLINK',target,sha256:sha(target)};
}
function verifyDependencies(root,rows){for(const item of rows)assert.deepEqual(dependency(root,item.path),item);}
async function prepare({directory=ROOT}={}){
  const rr=require('../../lib/server/registered-combined-reading-runtime'),sr=require('../../lib/server/registered-combined-reading-search');
  const registration=JSON.parse(read(directory,INPUT+'/registration.json')),search_binding=JSON.parse(read(directory,INPUT+'/search-binding.json'));
  assert.deepEqual(registration,rr.METSERA_COMBINED_READING_CONTEXT_PRODUCT_20260914);
  assert.deepEqual(search_binding,sr.DEFAULT_SEARCH_BINDINGS.find(item=>item.registration_id===registration.registration_id));
  const checked=require('./prepare-current-metsera-meaning-answer.cjs').loadCheckedInputs({directory});
  const source=rr.SOURCE_DIRECTORY,revision=registration.reading_revision,pin=search_binding.preparation_id.split(':')[1];
  const paths=[source+'/local-source-bundle.json',source+'/lawyer-reading-previews/'+revision+'.json',source+'/lawyer-reading-previews/'+revision+'.basis.json',
    ...['preparation.json','search-index.json','semantic-review.json'].map(name=>source+'/combined-search-versions/'+pin+'/'+name),
    ...Object.keys(checked.input_files_sha256),...['registration.json','search-binding.json','composition-receipt.json','verification.json'].map(name=>INPUT+'/'+name)];
  const files=[...new Set(paths)].sort().map(file=>row(directory,file));
  for(const [file,hash]of Object.entries(checked.input_files_sha256))assert.equal(files.find(item=>item.path===file).sha256,hash);
  const entries=['lib/server/registered-combined-reading-runtime.js','lib/server/registered-combined-reading-search.js',
    'lib/server/registered-combined-meaning-answer.js','lib/server/registered-combined-reading-api.js',
    ...['registered-combined-reading-demand','registered-combined-reading-notes','registered-combined-reading-search','registered-combined-meaning-answer']
      .map(name=>'../pages/api/storylines/'+name+'.js')];
  const trace=await require('next/dist/compiled/@vercel/nft').nodeFileTrace(entries,{base:directory,processCwd:directory,
    analysis:{emitGlobs:false,computeFileReferences:false,evaluatePureExpressions:true}});
  assert.equal(trace.warnings.size,0,'TRACE_WARNINGS');
  const all=[...trace.fileList].sort(),local=all.filter(file=>/^(?:lib|scripts|tests\/fixtures|pages\/api\/storylines)\/.+\.(?:js|cjs|json)$/.test(file));
  const external=all.filter(file=>file.startsWith('node_modules/'));
  const excluded=all.filter(file=>!external.includes(file)&&!local.includes(file)&&file!=='package.json');
  const permitted=new Set(['.extract-runs/codex-cli/node_modules/.bin/codex','.extract-runs/codex-cli/node_modules/@openai/codex/bin/codex.js']);
  assert(excluded.every(file=>permitted.has(file)),'UNCLASSIFIED_TRACE_FILE');
  const code_files=[...new Set([...local,SELF,'scripts/experiments/prepare-registered-metsera-private-package.cjs','package.json','pnpm-lock.yaml'])].sort().map(file=>row(directory,file));
  const dependencies=external.map(file=>dependency(directory,file));
  old.verifyFiles(directory,[...files,...code_files]);verifyDependencies(directory,dependencies);
  const secretPatterns=[/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,/\b(?:sk-proj-|sk-svcacct-)[A-Za-z0-9_-]{30,}/,
    /\b(?:ghp_|github_pat_)[A-Za-z0-9_]{30,}/,/\bAKIA[A-Z0-9]{16}\b/,/\bBearer\s+[A-Za-z0-9_.-]{40,}/];
  for(const item of [...files,...code_files,...dependencies.filter(item=>item.kind==='FILE')]){
    assert(!secretPatterns.some(pattern=>pattern.test(read(directory,item.path).toString('utf8'))),'KNOWN_SECRET_PATTERN');
  }
  const body={schema:'storylines-private-preview-hosting-files/3.0.0',registration,search_binding,files,code_files,dependencies,
    total_bytes:files.reduce((n,item)=>n+item.bytes,0),total_code_bytes:code_files.reduce((n,item)=>n+item.bytes,0),
    total_dependency_bytes:dependencies.reduce((n,item)=>n+(item.bytes||0),0),
    trace:{entrypoints:entries,warnings:[],excluded_files:excluded,exclusion_reason:'Recorded native output is parsed only. No provider executable is included.'},
    secret_check:{known_patterns_found:0,environment_files_included:false,environment_values_read:false},
    public_assets:false,model_calls:0,database_writes:0,preview_selected:false,
    delivery:{mode:'SERVER_AND_DATA_PREPARATION',auth:'EXISTING_REVIEWER_BASIC_AUTH',environment:'PRIVATE_PREVIEW_ONLY',
      notes:'SERVER_CODE_INCLUDED_NOT_ACTIVATED',notes_configuration:'NO_CREDENTIALS_NO_DATABASE_NO_ENVIRONMENT_CHANGES',
      saved_meaning_answer:'REFUSE_CHANGED_DEPENDENCIES',literal_and_field_search:'ENABLED',client_bundle:'NOT_INCLUDED',
      deployment_copy_arrays:['files','code_files'],dependencies:'ISOLATED_VERIFICATION_ONLY_INSTALL_FROM_LOCKFILE_FOR_DEPLOYMENT'}};
  return {...body,package_sha256:sha(JSON.stringify(body))};
}
function copyPackage({manifest,directory=ROOT,destination}){
  verifyDependencies(directory,manifest.dependencies);
  const copied=old.copyPackage({manifest,directory,destination});
  for(const item of manifest.dependencies.filter(item=>item.kind==='FILE')){
    const target=path.join(destination,item.path);fs.mkdirSync(path.dirname(target),{recursive:true,mode:0o700});
    fs.copyFileSync(path.join(directory,item.path),target,fs.constants.COPYFILE_EXCL);fs.chmodSync(target,0o600);
  }
  for(const item of manifest.dependencies.filter(item=>item.kind==='SYMLINK')){
    const target=path.join(destination,item.path);fs.mkdirSync(path.dirname(target),{recursive:true,mode:0o700});fs.symlinkSync(item.target,target);
  }
  verifyDependencies(destination,manifest.dependencies);verifyDependencies(directory,manifest.dependencies);
  return {...copied,dependency_entries:manifest.dependencies.length,dependency_bytes:manifest.total_dependency_bytes};
}
async function verifyRuntime({manifest,directory}){
  old.verifyFiles(directory,[...manifest.files,...manifest.code_files]);verifyDependencies(directory,manifest.dependencies);
  const rr=require('../../lib/server/registered-combined-reading-runtime'),sr=require('../../lib/server/registered-combined-reading-search');
  const registration=manifest.registration,selection=rr.selectionOf(registration),runtime=rr.createRegisteredCombinedReadingRuntime({directory});
  const page=await runtime.readPage(selection),query={revision:registration.reading_revision,preview_id:registration.preview_id};
  assert.equal(page.binding.event_ids.length,119);
  for(const view of ['process','documents','advisers'])await runtime.demand(selection,{...query,mode:'view',view});
  await runtime.demand(selection,{...query,mode:'events',event_id:page.binding.event_ids[0]});
  for(const mode of ['background','sources'])await runtime.demand(selection,{...query,mode,index:'94'});
  const search=sr.createRegisteredCombinedReadingSearchRuntime({readingRuntime:runtime});
  const metadata=await search.metadata(selection),hits=await search.search(selection,{index:metadata.indexId,q:'fairness'});
  assert.equal(metadata.passageCount,95);assert(hits.results.length>0);
  await assert.rejects(()=>require('../../lib/server/registered-combined-meaning-answer').createRegisteredMeaningAnswerRuntime().answer(selection,
    {index:metadata.indexId,example:'board-proposal-reasons'}),/COMBINED_SEARCH_ANSWER_DEPENDENCIES_CHANGED/);
  const notes=require('../../lib/server/registered-reading-note-store');let factoryCalls=0;
  assert.throws(()=>notes.createHostedRegisteredReadingNoteStore({},()=>{factoryCalls++;throw Error('NO_DATABASE');}),/NOTE_STORE_NOT_ENABLED/);
  assert.equal(factoryCalls,0);
  const api=require('../../lib/server/registered-combined-reading-api');assert.equal(typeof api.createRegisteredCombinedReadingNotesHandler,'function');
  return {reading_revision:registration.reading_revision,events:119,passages:95,literal_hits:hits.results.length,
    saved_meaning_answer:'REFUSED_CHANGED_DEPENDENCIES',notes_server_code_loaded:true,notes_activated:false,
    notes_factory_calls:0,database_writes:0,model_calls:0,copied_files_verified:true,default_registered_loaders:true};
}
function verifyCopiedRuntime({manifest,directory}){
  const program=`const fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
    const manifest=JSON.parse(fs.readFileSync(0,'utf8')),root=process.cwd(),originalResolve=Module._resolveFilename;
    Module._resolveFilename=function(...args){const resolved=originalResolve.apply(this,args);if(path.isAbsolute(resolved)&&!resolved.startsWith(root+path.sep))throw Error('PACKAGE_MODULE_ESCAPED '+resolved);return resolved;};
    const deny=()=>{throw Error('PACKAGE_EXTERNAL_ACTION_REFUSED')};
    for(const name of ['spawn','spawnSync','exec','execSync','execFile','execFileSync','fork'])require('node:child_process')[name]=deny;
    for(const name of ['request','get']){require('node:http')[name]=deny;require('node:https')[name]=deny;}
    require('node:net').connect=deny;require('node:net').createConnection=deny;require('node:net').Socket.prototype.connect=deny;global.fetch=deny;
    require('./${SELF}').verifyRuntime({manifest,directory:root}).then(result=>{
      console.log(JSON.stringify({...result,copied_code_modules_loaded:Object.keys(require.cache).length,external_module_resolution_blocked:true,
        provider_processes_blocked:true,network_blocked:true,environment_credentials_present:false}));
    }).catch(error=>{console.error(error.stack);process.exitCode=1});`;
  return JSON.parse(require('node:child_process').execFileSync(process.execPath,['-e',program],{cwd:directory,
    env:{PATH:path.dirname(process.execPath),NODE_ENV:'test'},input:JSON.stringify(manifest),encoding:'utf8',timeout:120000,maxBuffer:1000000}));
}
async function main(){
  assert.equal(process.argv[2],'save');assert.equal(process.argv.length,3);
  const manifest=await prepare(),output=path.join(ROOT,OUTPUT);fs.mkdirSync(output,{recursive:false,mode:0o700});
  const save=(name,value)=>fs.writeFileSync(path.join(output,name),JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});
  save('hosting-package.json',manifest);save('next-tracing-fragment.json',old.tracingFragment(manifest));
  const copied=copyPackage({manifest,destination:path.join(output,'server-root')});
  const verified=verifyCopiedRuntime({manifest,directory:path.join(output,'server-root')});
  save('copy-verification.json',{...copied,...verified});
  console.log(JSON.stringify({output,package_sha256:manifest.package_sha256,...copied,...verified}));
}
module.exports={prepare,copyPackage,verifyRuntime,verifyCopiedRuntime,verifyDependencies};
if(require.main===module)main().catch(error=>{console.error(error.stack);process.exitCode=1});
