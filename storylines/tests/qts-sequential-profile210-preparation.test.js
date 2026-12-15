'use strict';
const { skipWithoutLocalRun } = require('./helpers/local-artefacts');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{createHash}=require('node:crypto');
const {execute}=require('../scripts/experiments/run-qts-sequential-profile210.cjs');
const root=path.resolve(__dirname,'..'),sha=x=>createHash('sha256').update(x).digest('hex');
async function fakeCli(){
 const fs=require('node:fs'),path=require('node:path');let input='';for await(const b of process.stdin)input+=b;
 const r=JSON.parse(input.slice(input.lastIndexOf('REQUEST_JSON:')+13));fs.appendFileSync(path.join(__dirname,'seen.jsonl'),JSON.stringify(r)+'\n');
 const value={bidder:'Blackstone',target:'the Company',proposal_date:'May 12, 2021',consideration:'$75.75 per share',source_binding_characterisation:null};
 const output=fs.existsSync(path.join(__dirname,'invalid'))?{candidates:'invalid'}:{candidates:r.sequence_index===40?[{concept_id:'bid.proposal',value,quotation:r.source_unit.text,field_evidence:Object.fromEntries(Object.keys(value).map(k=>[k,{origin:'CURRENT_EVIDENCE',evidence_span_ids:[]}]))}]:[],unresolved_references:[],proposed_coverage:{state:'COMPLETE',concept_ids:r.sequence_index===40?['bid.proposal']:[]}};
 fs.writeFileSync(process.argv[process.argv.indexOf('--output-last-message')+1],JSON.stringify(output));
 for(const row of [{type:'thread.started',thread_id:'offline'},{type:'turn.started'},{type:'item.completed',item:{type:'agent_message',text:JSON.stringify(output)}},{type:'turn.completed',usage:{input_tokens:1,cached_input_tokens:0,cache_write_input_tokens:0,output_tokens:1,reasoning_output_tokens:0}}])process.stdout.write(JSON.stringify(row)+'\n');
}
for(const invalid of [false,true])test('sequential native journal control, invalid first='+invalid,async t=>{
 if (skipWithoutLocalRun(t, '.extract-runs/qts-sequential-profile210-prompt14-preparation-20261019')) return;
 const source=path.join(root,'.extract-runs/qts-sequential-profile210-prompt14-preparation-20261019');
 const d=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'qts-sequential-control-')));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));
 const frozen=JSON.parse(fs.readFileSync(path.join(source,'frozen.json')));
 for(const name of Object.keys(frozen.files))fs.copyFileSync(path.join(source,name),path.join(d,name));
 const binary=path.join(d,'offline-cli');fs.writeFileSync(binary,`#!${process.execPath}\n(${fakeCli.toString()})();\n`,{mode:0o700});if(invalid)fs.writeFileSync(path.join(d,'invalid'),'1');
 frozen.binary=binary;frozen.binary_sha256=sha(fs.readFileSync(binary));frozen.dependencies={};frozen.external_dependencies={};frozen.runtime=root;
 fs.writeFileSync(path.join(d,'frozen.json'),JSON.stringify(frozen));const hash=sha(fs.readFileSync(path.join(d,'frozen.json')));
 const result=await execute(d,hash),seen=fs.readFileSync(path.join(d,'seen.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
 assert.equal(result.calls,invalid?1:2);assert.equal(seen.length,invalid?1:2);
 assert(fs.readdirSync(path.join(d,'journal')).length>0);
 if(invalid){assert.equal(result.state,'RETAINED_FAILURE');assert(!fs.existsSync(path.join(d,'41-request.json')));}
 else {assert.equal(result.state,'TWO_STEPS_VALIDATED_DIAGNOSTIC_PAUSED');const first=JSON.parse(fs.readFileSync(path.join(d,'40-validated-result.json'))).candidates[0];assert(seen[1].section_context.candidates.some(c=>c.candidate_id===first.candidate_id));assert(seen[1].section_context.candidates.every(c=>c.source_unit_id===seen[0].source_unit.source_unit_id));assert.equal(result.failure.message,'LOCAL_RUN_PAUSED_BEFORE_NEXT_CALL');assert(!fs.existsSync(path.join(d,'42-reservation.json')));}
 await assert.rejects(execute(d,hash),/EEXIST/);assert.equal(fs.readFileSync(path.join(d,'seen.jsonl'),'utf8').trim().split('\n').length,seen.length);
});
