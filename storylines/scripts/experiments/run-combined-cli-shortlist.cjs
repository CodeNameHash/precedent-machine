'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {prepareQuestionShortlist,validateQuestionShortlist:validate}=require('../../lib/server/combined-question-shortlist');
const {prepareRun}=require('./run-combined-semantic-evaluation.cjs');
const {buildArgs,saveExclusive}=require('./run-metsera-output-pilot.cjs');
const {createCodexCliTransport,parseCodexJsonLines}=require('../../lib/storylines/codex-cli-model-provider');
const root=path.resolve(__dirname,'../..'),hash=b=>createHash('sha256').update(b).digest('hex');
const read=f=>JSON.parse(fs.readFileSync(f));
const dependencies=[__filename,require.resolve('./run-metsera-output-pilot.cjs'),require.resolve('../../lib/storylines/codex-cli-model-provider'),require.resolve('../../lib/server/combined-semantic-retrieval'),require.resolve('../../lib/server/combined-question-shortlist'),require.resolve('./run-combined-semantic-evaluation.cjs')];
const codeHashes=()=>Object.fromEntries(dependencies.map(file=>[path.relative(root,file),hash(fs.readFileSync(file))]));
function prepare(index,cases) {
  prepareRun({index,cases});
  return prepareQuestionShortlist({index,questions:cases.cases});
}
function evaluate(output,request,cases) {
  validate(output,request);const byId=new Map(request.entries.map(e=>[e.id,e]));
  return [5,10,20].map(limit=>({limit,cases:cases.cases.map(expected=>{
    const row=output.results.find(r=>r.question_id===expected.id);
    const passages=new Set(row.passage_ids.slice(0,limit).flatMap(id=>byId.get(id).source_indices));
    const facts=new Set(row.fact_ids.slice(0,limit).flatMap(id=>byId.get(id).source_indices));
    const measure=required=>({required,found:required.filter(i=>passages.has(i)),missing:required.filter(i=>!passages.has(i)),
      fact_hits:required.filter(i=>facts.has(i)),passage_recall:required.length?required.filter(i=>passages.has(i)).length/required.length:null});
    return {case_id:expected.id,required_evidence:measure(expected.required_source_indices),
      related_evidence:measure(expected.required_related_source_indices||[]),optional_context:measure(expected.context_source_indices||[]),
      answer_correctness:'NOT_EVALUATED',absence_established:false};
  })}));
}
function freeze({indexFile,casesFile,directory}) {
  directory=path.resolve(directory);assert(directory.startsWith(path.join(root,'.extract-runs')+path.sep));
  assert(!fs.existsSync(directory));const index=read(indexFile),cases=read(casesFile),request=prepare(index,cases);
  assert(Buffer.byteLength(JSON.stringify(request))<=500000);
  fs.mkdirSync(directory,{mode:0o700});
  saveExclusive(path.join(directory,'request.json'),request);saveExclusive(path.join(directory,'expected.json'),cases);
  saveExclusive(path.join(directory,'frozen.json'),{request_sha256:hash(fs.readFileSync(path.join(directory,'request.json'))),
    expected_sha256:hash(fs.readFileSync(path.join(directory,'expected.json'))),runner_sha256:hash(fs.readFileSync(__filename)),dependency_hashes:codeHashes(),
    authorised_calls:1,authority:'Approved PLAN Step5 bounded meaning-retrieval evaluation on an existing authorised deal, bound to the frozen source and case set.',
    index_id:index.index_id,model:'gpt-6-astra',timeout_ms:600000,max_output_bytes:524288,expected_sent_to_model:false});
  return {directory,entries:request.entries.length,questions:request.questions.length,provider_calls:0};
}
async function run(directory) {
  directory=path.resolve(directory);assert(directory.startsWith(path.join(root,'.extract-runs')+path.sep));
  const save=(name,value)=>saveExclusive(path.join(directory,name),value),f=read(path.join(directory,'frozen.json'));
  const bytes=fs.readFileSync(path.join(directory,'request.json')),request=JSON.parse(bytes),cases=read(path.join(directory,'expected.json'));
  assert.equal(hash(bytes),f.request_sha256);assert.equal(hash(fs.readFileSync(path.join(directory,'expected.json'))),f.expected_sha256);
  assert.equal(hash(fs.readFileSync(__filename)),f.runner_sha256);assert.equal(f.authorised_calls,1);
  assert.deepEqual(f.dependency_hashes,codeHashes(),'Shortlist dependencies changed');
  const work=fs.mkdtempSync(path.join(os.tmpdir(),'combined-shortlist-')),finalFile=path.join(work,'final.json');
  const command=path.join(root,'.extract-runs/codex-cli/node_modules/.bin/codex'),args=buildArgs(work,finalFile);
  const env=Object.fromEntries(['HOME','CODEX_HOME','PATH','TMPDIR','TMP','TEMP','LANG','LC_ALL','USER','LOGNAME','SHELL',
    'SSL_CERT_FILE','SSL_CERT_DIR','XDG_CONFIG_HOME','XDG_DATA_HOME','XDG_STATE_HOME','XDG_CACHE_HOME'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
  save('reservation.json',{started_at:new Date().toISOString(),request_sha256:f.request_sha256,authorised_calls:1,retries:0});
  save('invocation.json',{command,args});const start=Date.now();
  try{
    const transport=await createCodexCliTransport()({command,args,cwd:work,env,stdin:bytes.toString(),timeoutMs:600000,maxStdoutBytes:524288,maxStderrBytes:131072});
    save('transport.json',{...transport,elapsed_ms:Date.now()-start});
    const final=fs.existsSync(finalFile)?fs.readFileSync(finalFile,'utf8'):null;if(final!==null)save('final.txt',final);
    assert.equal(transport.exitCode,0,'Shortlist provider failed');
    assert(!transport.stdout.split(/\r?\n/).filter(Boolean).some(line=>JSON.parse(line).type==='error'),'Reconnect refused');
    const parsed=parseCodexJsonLines(transport.stdout,{nativeFinalState:final===null?'MISSING':'PRESENT',nativeFinalResponse:final,nativeFinalRequired:true});
    save('parsed.json',parsed);validate(parsed.output,request);
    const result={method:'CODEX_MODEL_RANKED_SHORTLIST_NOT_EMBEDDINGS',index_id:request.index_id,
      evaluation:evaluate(parsed.output,request,cases),usage:parsed.usage,elapsed_ms:Date.now()-start,provider_calls:1,
      fact_acceptance:false,answer_correctness:'NOT_EVALUATED',absence_established:false};
    save('result.json',result);return result;
  }catch(error){if(error.transportResult)save('failed-transport.json',error.transportResult);if(fs.existsSync(finalFile)&&!fs.existsSync(path.join(directory,'final.txt')))save('final.txt',fs.readFileSync(finalFile,'utf8'));save('failure.json',{error:error.message,elapsed_ms:Date.now()-start});throw error;}
}
module.exports={prepare,validate,evaluate,freeze,run};
if(require.main===module){const [mode,...args]=process.argv.slice(2);assert(['freeze','run'].includes(mode));
  Promise.resolve().then(()=>mode==='freeze'?freeze({indexFile:args[0],casesFile:args[1],directory:args[2]}):run(args[0]))
    .then(result=>console.log(JSON.stringify(result))).catch(e=>{console.error(e.stack);process.exitCode=1;});}
