'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createQuestionCliGenerator}=require('../lib/server/combined-question-cli');
const index_id='combined-search-index:'+'a'.repeat(64),reading_revision='b'.repeat(64);
const request={schema:'combined-cli-shortlist-request/1',index_id,questions:[{id:'question',question:'Why reject?'}],
 entries:[{id:'f',kind:'SAVED_FACT'},{id:'p',kind:'BACKGROUND_PASSAGE'}],output_contract:{results:[]}};
const output={results:[{question_id:'question',fact_ids:['f'],passage_ids:['p']}]};
// The tests replace the transport, so the command is only hashed, never run.
// A stub stands in for the local Codex CLI binary that only the owner's
// machine has under .extract-runs/.
const stubCommand=path.join(fs.mkdtempSync(path.join(os.tmpdir(),'question-cli-command-')),'codex');
fs.writeFileSync(stubCommand,'stub codex executable\n');
process.on('exit',()=>fs.rmSync(path.dirname(stubCommand),{recursive:true,force:true}));
function directory(t){const d=fs.mkdtempSync(path.join(os.tmpdir(),'question-cli-test-'));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));return d;}
function response(args,value=output){
 const final=JSON.stringify(value);fs.writeFileSync(args[args.indexOf('--output-last-message')+1],final);
 return {exitCode:0,stdout:[{type:'thread.started',thread_id:'test'},{type:'turn.started'},
   {type:'item.completed',item:{type:'agent_message',text:final}},
   {type:'turn.completed',usage:{input_tokens:10,cached_input_tokens:0,cache_write_input_tokens:0,output_tokens:10,reasoning_output_tokens:0}}].map(JSON.stringify).join('\n')};
}
test('received stage reopens with no new transport call and refuses changed input',async t=>{
 const d=directory(t);let calls=0;
 const config={directory:d,index_id,reading_revision,command:stubCommand,transport:async({args})=>{calls++;return response(args);}};
 assert.deepEqual(await createQuestionCliGenerator(config)({stage:'SHORTLIST',request}),output);
 assert.deepEqual(await createQuestionCliGenerator(config)({stage:'SHORTLIST',request}),output);
 assert.equal(calls,1);
 await assert.rejects(createQuestionCliGenerator(config)({stage:'SHORTLIST',request:{...request,questions:[{id:'question',question:'Changed question?'}]}}),/binding changed/);
 assert.equal(calls,1);
 assert.throws(()=>createQuestionCliGenerator({...config,reading_revision:'c'.repeat(64)}),/binding changed/);
});
test('scope and full-source stages use saved CLI transport and validate their own contracts',async t=>{
 const {prepareQuestionScope,prepareAnswerScope}=require('../lib/server/combined-question-scope');
 const scope=prepareQuestionScope({index_id,question:'How many offers?'});
 const answerScope=prepareAnswerScope({index_id,question:'Why reject?',claims:[],limitations:['Unknown.']});
 const scan={schema:'combined-question-complete-scan-request/1',index_id,request_id:'scan',questions:[{id:'question',unit_definition:'Offers'}],passages:[{passage_id:'p',text:'No offer is described.'}],output_contract:{}};
 const audit={schema:'combined-question-complete-audit-request/1',index_id,request_id:'audit',questions:[{id:'question'}],passages:scan.passages,scan:{items:[]},output_contract:{}};
 const cases=[
  ['QUESTION_SCOPE',scope,{request_id:scope.request_id,scope:'COMPLETE_BACKGROUND',unit_definition:'Offers',rationale:'Count question.'}],
  ['ANSWER_SCOPE',answerScope,{request_id:answerScope.request_id,selected_scope_safe:false,reason:'Count not supported.'}],
  ['COMPLETE_SCAN',scan,{request_id:'scan',unit_definition:'Offers',examined:[{passage_id:'p',item_keys:[],reason:'No offer described.'}],items:[],ambiguities:[]}],
  ['COMPLETE_AUDIT',audit,{request_id:'audit',examined_passage_ids:['p'],missing_items:[],unsupported_item_keys:[],duplicate_groups:[],ambiguities:[]}]
 ];
 for(const [stage,request,value] of cases){
  const d=directory(t);let calls=0;
  const generate=createQuestionCliGenerator({directory:d,index_id,reading_revision,command:stubCommand,transport:async({args})=>{calls++;return response(args,value);}});
  assert.deepEqual(await generate({stage,request}),value);
  assert.deepEqual(await generate({stage,request}),value);assert.equal(calls,1);
 }
});
test('concurrent duplicate cannot launch a second stage attempt',async t=>{
 const d=directory(t);let unblock,calls=0;const wait=new Promise(resolve=>{unblock=resolve;});
 const generate=createQuestionCliGenerator({directory:d,index_id,reading_revision,command:stubCommand,transport:async({args})=>{calls++;await wait;return response(args);}});
 const first=generate({stage:'SHORTLIST',request});
 await assert.rejects(generate({stage:'SHORTLIST',request}),/ATTEMPT_PENDING/);
 assert.equal(calls,1);unblock();await first;
});
test('transport failure remains saved and cannot silently retry',async t=>{
 const d=directory(t);let calls=0;
 const generate=createQuestionCliGenerator({directory:d,index_id,reading_revision,command:stubCommand,transport:async()=>{calls++;throw Error('test transport failure');}});
 await assert.rejects(generate({stage:'SHORTLIST',request}),/test transport failure/);
 await assert.rejects(generate({stage:'SHORTLIST',request}),/RETRY_REFUSED/);
 assert.equal(calls,1);
});
test('invalid output is retained and refused again without a second call',async t=>{
 const d=directory(t);let calls=0;
 const generate=createQuestionCliGenerator({directory:d,index_id,reading_revision,command:stubCommand,transport:async({args})=>{calls++;return response(args,{results:[]});}});
 await assert.rejects(generate({stage:'SHORTLIST',request}));
 await assert.rejects(generate({stage:'SHORTLIST',request}));
 assert.equal(calls,1);assert(fs.readdirSync(path.join(d,'responses')).some(f=>f.endsWith('.json')));
});
test('caller mutation cannot authorise an ID absent from the submitted request',async t=>{
 const d=directory(t),mutable=structuredClone(request);
 const generate=createQuestionCliGenerator({directory:d,index_id,reading_revision,command:stubCommand,transport:async({args})=>{
   mutable.entries.push({id:'invented',kind:'SAVED_FACT'});
   return response(args,{results:[{question_id:'question',fact_ids:['invented'],passage_ids:[]}]});
 }});
 await assert.rejects(generate({stage:'SHORTLIST',request:mutable}));
});
test('saved attempt refuses a changed executable',t=>{
 const d=directory(t),one=path.join(d,'one'),two=path.join(d,'two');
 fs.writeFileSync(one,'one');fs.writeFileSync(two,'two');
 createQuestionCliGenerator({directory:d,index_id,reading_revision,command:one});
 assert.throws(()=>createQuestionCliGenerator({directory:d,index_id,reading_revision,command:two}),/binding changed/);
});
test('changed executable bytes are refused before dispatch',async t=>{
 const d=directory(t),command=path.join(d,'native');fs.writeFileSync(command,'before');let calls=0;
 const generate=createQuestionCliGenerator({directory:d,index_id,reading_revision,command,transport:async()=>{calls++;}});
 fs.writeFileSync(command,'after');
 await assert.rejects(generate({stage:'SHORTLIST',request}),/executable changed/);assert.equal(calls,0);
});
for(const kind of ['symlink','oversize'])test('native final refuses '+kind,async t=>{
 const d=directory(t);
 const generate=createQuestionCliGenerator({directory:d,index_id,reading_revision,command:stubCommand,transport:async({args})=>{
   const result=response(args),file=args[args.indexOf('--output-last-message')+1];
   if(kind==='symlink'){fs.unlinkSync(file);fs.symlinkSync(path.join(d,'binding.json'),file);}
   else fs.writeFileSync(file,'x'.repeat(524289));
   return result;
 }});
 await assert.rejects(generate({stage:'SHORTLIST',request}));
 const saved=fs.readdirSync(path.join(d,'responses')).filter(f=>f.endsWith('.json')).map(f=>JSON.parse(fs.readFileSync(path.join(d,'responses',f))));
 assert(saved.some(v=>v.response?.final_response_state===(kind==='symlink'?'INVALID_TYPE':'LIMIT_EXCEEDED')));
});
test('transport failure retains the exit signal',async t=>{
 const d=directory(t);
 const generate=createQuestionCliGenerator({directory:d,index_id,reading_revision,command:stubCommand,transport:async()=>{
   const error=Error('interrupted');error.transportResult={stdout:'partial',exitSignal:'SIGTERM'};throw error;
 }});
 await assert.rejects(generate({stage:'SHORTLIST',request}),/interrupted/);
 const saved=fs.readdirSync(path.join(d,'responses')).filter(f=>f.endsWith('.json')).map(f=>JSON.parse(fs.readFileSync(path.join(d,'responses',f))));
 assert(saved.some(v=>v.transport_failure?.exit_signal==='SIGTERM'));
});
