'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {prepareQuestionEvidenceCheck,validateQuestionEvidenceCheck}=require('../../lib/server/combined-question-evidence-check');
const {validate}=require('./run-combined-cli-shortlist.cjs');
const {buildArgs,saveExclusive}=require('./run-metsera-output-pilot.cjs');
const {createCodexCliTransport,parseCodexJsonLines}=require('../../lib/storylines/codex-cli-model-provider');
const root=path.resolve(__dirname,'../..'),hash=b=>createHash('sha256').update(b).digest('hex'),read=f=>JSON.parse(fs.readFileSync(f));
const deps=[__filename,require.resolve('../../lib/server/combined-question-evidence-check'),require.resolve('../../lib/server/combined-retrieved-evidence'),require.resolve('./run-combined-cli-shortlist.cjs'),require.resolve('./run-metsera-output-pilot.cjs'),require.resolve('../../lib/storylines/codex-cli-model-provider')];
const hashes=()=>Object.fromEntries(deps.map(f=>[path.relative(root,f),hash(fs.readFileSync(f))]));
function freeze({indexFile,shortlistDirectory,directory}) {
 directory=path.resolve(directory);assert(directory.startsWith(path.join(root,'.extract-runs')+path.sep)&&!fs.existsSync(directory));
 const index=read(indexFile),old=read(path.join(shortlistDirectory,'request.json')),frozen=read(path.join(shortlistDirectory,'frozen.json'));
 assert.equal(hash(fs.readFileSync(path.join(shortlistDirectory,'request.json'))),frozen.request_sha256);
 assert.equal(old.index_id,index.index_id);
 const transport=read(path.join(shortlistDirectory,'transport.json')),final=fs.readFileSync(path.join(shortlistDirectory,'final.txt'),'utf8');
 assert.equal(transport.exitCode,0);
 const parsed=parseCodexJsonLines(transport.stdout,{nativeFinalState:'PRESENT',nativeFinalResponse:final,nativeFinalRequired:true});
 assert.deepEqual(parsed,read(path.join(shortlistDirectory,'parsed.json')));validate(parsed.output,old);
 const questions=old.questions.map(q=>{const r=parsed.output.results.find(r=>r.question_id===q.id);return {...q,fact_ids:r.fact_ids.slice(0,5),passage_ids:r.passage_ids.slice(0,5)};});
 const request=prepareQuestionEvidenceCheck({index,questions});assert(Buffer.byteLength(JSON.stringify(request))<=500000);
 fs.mkdirSync(directory,{mode:0o700});saveExclusive(path.join(directory,'request.json'),request);
 saveExclusive(path.join(directory,'frozen.json'),{request_sha256:hash(fs.readFileSync(path.join(directory,'request.json'))),dependency_hashes:hashes(),
  authorised_calls:1,authority:'Approved PLAN Step5 evidence-based answer check on the frozen questions for an existing authorised deal.',
  shortlist_request_sha256:frozen.request_sha256,shortlist_output_sha256:hash(JSON.stringify(parsed.output)),limit_per_kind:5,expected_answers_sent:false});
 return {directory,provider_calls:0,questions:questions.length,records:request.records.length,passages:request.passages.length,input_bytes:Buffer.byteLength(JSON.stringify(request))};
}
async function run(directory){
 directory=path.resolve(directory);assert(directory.startsWith(path.join(root,'.extract-runs')+path.sep));
 const f=read(path.join(directory,'frozen.json')),bytes=fs.readFileSync(path.join(directory,'request.json')),request=JSON.parse(bytes);
 assert.equal(hash(bytes),f.request_sha256);assert.deepEqual(f.dependency_hashes,hashes());assert.equal(f.authorised_calls,1);
 const save=(name,value)=>saveExclusive(path.join(directory,name),value);
 const work=fs.mkdtempSync(path.join(os.tmpdir(),'combined-question-check-')),finalFile=path.join(work,'final.json');
 const command=path.join(root,'.extract-runs/codex-cli/node_modules/.bin/codex'),args=buildArgs(work,finalFile);
 const env=Object.fromEntries(['HOME','CODEX_HOME','PATH','TMPDIR','TMP','TEMP','LANG','LC_ALL','USER','LOGNAME','SHELL','SSL_CERT_FILE','SSL_CERT_DIR','XDG_CONFIG_HOME','XDG_DATA_HOME','XDG_STATE_HOME','XDG_CACHE_HOME'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
 save('reservation.json',{started_at:new Date().toISOString(),request_sha256:f.request_sha256,authorised_calls:1,retries:0});save('invocation.json',{command,args});const start=Date.now();
 try{
  const transport=await createCodexCliTransport()({command,args,cwd:work,env,stdin:bytes.toString(),timeoutMs:600000,maxStdoutBytes:524288,maxStderrBytes:131072});save('transport.json',{...transport,elapsed_ms:Date.now()-start});
  const final=fs.existsSync(finalFile)?fs.readFileSync(finalFile,'utf8'):null;if(final!==null)save('final.txt',final);
  assert.equal(transport.exitCode,0);assert(!transport.stdout.split(/\r?\n/).filter(Boolean).some(line=>JSON.parse(line).type==='error'));
  const parsed=parseCodexJsonLines(transport.stdout,{nativeFinalState:final===null?'MISSING':'PRESENT',nativeFinalResponse:final,nativeFinalRequired:true});save('parsed.json',parsed);
  const checked=validateQuestionEvidenceCheck(parsed.output,request),result={...checked,usage:parsed.usage,elapsed_ms:Date.now()-start,provider_calls:1};save('result.json',result);
  return {answers:result.output.answers.length,format_and_citations:result.format_and_citations,meaning_acceptance:result.meaning_acceptance,elapsed_ms:result.elapsed_ms};
 }catch(error){if(error.transportResult)save('failed-transport.json',error.transportResult);if(fs.existsSync(finalFile)&&!fs.existsSync(path.join(directory,'final.txt')))save('final.txt',fs.readFileSync(finalFile,'utf8'));save('failure.json',{error:error.message,elapsed_ms:Date.now()-start});throw error;}
}
module.exports={freeze,run};
if(require.main===module){const [mode,...args]=process.argv.slice(2);assert(['freeze','run'].includes(mode));Promise.resolve().then(()=>mode==='freeze'?freeze({indexFile:args[0],shortlistDirectory:args[1],directory:args[2]}):run(args[0])).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.stack);process.exitCode=1;});}
