'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {createCodexCliModelProvider,createCodexCliTransport}=require('../../lib/storylines/codex-cli-model-provider');
const {createFileCodexCliResponseJournal}=require('../../lib/storylines/codex-cli-response-journal');
const {validateRecordedExtractionOutput}=require('../../lib/storylines/phase1a-analysis');
const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const {buildArgs,saveExclusive}=require('./run-metsera-output-pilot.cjs');
const root=path.resolve(__dirname,'../..'),sha=b=>createHash('sha256').update(b).digest('hex');
function sourcePackageDirectory(frozen){const files=Object.keys(frozen.original_files).filter(p=>path.basename(p)==='local-source-bundle.json');assert.equal(files.length,1,'EXACT_SOURCE_PACKAGE_REQUIRED');return path.dirname(files[0]);}
function preflightSource(frozen){return loadLocalSourceBundle({directory:sourcePackageDirectory(frozen)});}
async function execute(directory,frozenHash){
 directory=fs.realpathSync(directory);const read=n=>JSON.parse(fs.readFileSync(path.join(directory,n))),save=(n,v)=>saveExclusive(path.join(directory,n),v),f=read('frozen.json');
 const verify=()=>{assert.equal(sha(fs.readFileSync(path.join(directory,'frozen.json'))),frozenHash);for(const[p,h]of Object.entries(f.dependencies))assert.equal(sha(fs.readFileSync(path.join(root,p))),h,p);for(const[p,h]of Object.entries(f.original_files))assert.equal(sha(fs.readFileSync(p)),h,p);for(const[p,h]of Object.entries(f.files))assert.equal(sha(fs.readFileSync(path.join(directory,p))),h,p);assert.equal(fs.realpathSync(f.binary),f.binary);assert.equal(sha(fs.readFileSync(f.binary)),f.binary_sha256);};
 verify();const request=read('request.json'),source=read('source-review-input.json'),loaded=preflightSource(f);
 const transport=createCodexCliTransport();let calls=0;
 const provider=createCodexCliModelProvider({...f.settings,binaryPath:f.binary,journal:createFileCodexCliResponseJournal({directory:path.join(directory,'journal'),maxResponseBytes:f.settings.maxStdoutBytes}),transport:async options=>{
  verify();assert.equal(calls++,0);const final=options.args[options.args.indexOf('--output-last-message')+1],args=buildArgs(options.cwd,final);assert(args.some(x=>x.includes('request_max_retries=0,stream_max_retries=0')));
  assert.equal(sha(options.stdin),read('encoded-request-check.json').stdin_sha256);
  save('invocation.json',{command:options.command,args,stdin_sha256:sha(options.stdin),stdin_bytes:Buffer.byteLength(options.stdin)});
  try{const result=await transport({...options,args});save('transport.json',result);return result;}finally{if(fs.existsSync(final))save('native-final.txt',fs.readFileSync(final,'utf8'));}
 }});
 assert.deepEqual(provider.describeRequestIdentity(request),f.request_identity);
 save('reservation.json',{executor_version:'2',frozen_sha256:frozenHash,maximum_calls:1,retries:0,started_at:new Date().toISOString(),executor_sha256:sha(fs.readFileSync(__filename))});
 try{
  const response=await provider.complete(request);save('response.json',response);verify();
  const unit=source.current,document=loaded.bundle.package_document;
  const checked=validateRecordedExtractionOutput({request,response,model_run_id:'proposal-origin-development:'+sha(JSON.stringify(response)),original_candidates:[],source_units:loaded.bundle.source_units,reported_calculation_source:{canonical_bytes:Buffer.from(document.canonical_utf8_base64,'base64'),expected_source:{document_id:unit.document_id,source_unit_id:unit.source_unit_id,canonical_sha256:document.canonical_sha256,selected_background:{start_byte:unit.start_byte,end_byte:unit.end_byte,units:[{source_unit_id:unit.source_unit_id,start_byte:unit.start_byte,end_byte:unit.end_byte,text_sha256:unit.text_sha256}]}}}});
  save('checked.json',checked);const result={calls,usage:response.usage,source_review_required:true,selected_candidates:0,acceptance:false,publication:false};save('result.json',result);return result;
 }catch(error){save('failure.json',{error:error.message,calls});throw error;}
}
module.exports={execute,sourcePackageDirectory,preflightSource};
if(require.main===module)execute(process.argv[2],process.argv[3]).then(v=>console.log(JSON.stringify(v))).catch(e=>{console.error(e.stack);process.exitCode=1;});
