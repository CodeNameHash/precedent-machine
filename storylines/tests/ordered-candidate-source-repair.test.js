const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {verifyQuotation,createRevisionId}=require('../lib/storylines/phase1a-analysis');
const {AGGREGATE_PROCESS_PROFILE:profile}=require('../lib/storylines/phase2-aggregate-process-profile');
const {prepareOrderedCandidateSourceRepair:prepare,recordOrderedCandidateSourceRepair:record}=require('../lib/storylines/ordered-candidate-source-repair');
const sha=s=>crypto.createHash('sha256').update(s).digest('hex');
function seal(snapshot){delete snapshot.analysis_snapshot_id;snapshot.analysis_snapshot_id=contentId('analysis-snapshot',snapshot);return snapshot;}
function fixture(){
 const text='Alice and Bob updated the board.';const source={document_id:'synthetic',start_byte:0,end_byte:Buffer.byteLength(text),text,text_sha256:sha(text)};
 source.source_unit_id='source-unit:'+sha(`synthetic:0:${source.end_byte}`);const evidence=verifyQuotation(source,text);
 const body={concept_id:'contact.event',value:{contact_date:null,relative_time:null,actors:['Bob','the board'],contact_form:'update',subject:'Update to the board',conditions:[],related_event_references:[]},document_id:'synthetic',source_unit_id:source.source_unit_id,evidence,producer_model_run_id:'model-run:original',extraction_profile_id:profile.profile_id,extraction_profile_version:profile.version};
 const candidate={...body,candidate_id:contentId('candidate',body),disposition:'resolved',disposition_reason:'KNOWN_CONCEPT_EXACT_PROOF',review_state:'PROPOSED',route_provenance:{model_run_id:body.producer_model_run_id}};
 const revision={revision_id:createRevisionId(candidate,'occurrence:original'),candidate_id:candidate.candidate_id,occurrence_id:'occurrence:original',proposed_value:body.value,disposition:'resolved',review_state:'PROPOSED'};
 const snapshot=seal({analysis_run_id:'analysis-run:test',extraction_profile:structuredClone(profile),source_units:[source],candidates:[candidate],revisions:[revision]});
 const targets=[{candidate_id:candidate.candidate_id,revision_id:revision.revision_id,field:'actors',source_unit_ids:[source.source_unit_id],review_issue:'Check whether the speaker set is complete.'}];
 const request=prepare({snapshot,targets}),response={provider:'offline',model:'offline',parameters:{test:true},usage:{input_tokens:0,output_tokens:0,cost_usd:0},output:{request_digest:request.request_digest,operations:[{candidate_id:candidate.candidate_id,field:'actors',status:'CHECKED_CHANGE',expected_value:['Bob','the board'],replacement_value:['Alice','Bob','the board'],citations:[{source_unit_id:source.source_unit_id,quotation:text}],reason:'Both speakers are stated.'}]}};
 return {snapshot,targets,request,response,started_at_ms:1,completed_at_ms:2};
}
test('ordered repair records only proposed changed fields with distinct producer and unchanged originals',()=>{
 const a=fixture(),before=structuredClone(a),result=record(a);assert.deepEqual(a,before);
 assert.equal(result.state,'PROPOSED_REQUIRES_INDEPENDENT_SOURCE_REVIEW');assert.equal(result.application,false);
 assert.notEqual(result.producer_model_run_id,a.snapshot.candidates[0].producer_model_run_id);
 const expected=structuredClone(a.snapshot.candidates[0].value);expected.actors=['Alice','Bob','the board'];assert.deepEqual(result.operations[0].proposed_value,expected);
 assert.equal(result.model_run.response.usage.input_tokens,0);assert(Object.isFrozen(result));
});
test('ordered repair refuses foreign fields, stale parents, held records, changed quote and malformed operations',()=>{
 for(const mutate of [a=>a.response.output.operations[0].field='subject',a=>a.response.output.operations[0].expected_value=['Alice'],
  a=>a.response.output.operations[0].citations[0].source_unit_id='foreign',a=>a.response.output.operations[0].citations[0].quotation='Alice alone',
  a=>a.response.output.operations.push(a.response.output.operations[0]),a=>delete a.response.output.operations[0],
  a=>a.response.output.operations[0].replacement_value=42,a=>a.request.targets[0].field='subject',
  a=>a.snapshot.candidates[0].review_state='ACCEPTED',a=>a.snapshot.revisions[0].revision_id='changed']){
  const a=fixture();a.request=structuredClone(a.request);mutate(a);assert.throws(()=>record(a));
 }
 const a=fixture();a.snapshot.candidates[0].disposition='review_queue';seal(a.snapshot);assert.throws(()=>prepare(a),/PARENT_HELD/);
 const b=fixture();b.targets[0].revision_id='foreign';assert.throws(()=>prepare(b),/STALE_REVISION/);
 const c=fixture();c.targets.push({...c.targets[0],field:'subject'});assert.throws(()=>prepare(c),/DUPLICATE_CANDIDATE/);
});
test('unchanged and unresolved results remain proposals without fabricated changed values',()=>{
 for(const status of ['NO_CHANGE','UNRESOLVED']){
  const a=fixture(),op=a.response.output.operations[0];op.status=status;op.replacement_value=status==='NO_CHANGE'?structuredClone(op.expected_value):null;
  const result=record(a);assert.deepEqual(result.operations[0].proposed_value,a.snapshot.candidates[0].value);
  assert.equal(result.operations[0].operation.status,status);assert.equal(result.application,false);
 }
 const a=fixture();a.request=structuredClone(a.request);Object.defineProperty(a.request,'targets',{get(){throw Error('getter must not run');},enumerable:true});
 assert.throws(()=>record(a),/REPAIR_PLAIN_DATA/);
});
test('actual QTS two-target preparation retains complete page continuations and original values',t=>{
 const file=path.resolve(__dirname,'../.extract-runs/qts-background-topic-review-20261019/snapshot.json');if(!fs.existsSync(file))return t.skip('Private snapshot unavailable');
 const snapshot=JSON.parse(fs.readFileSync(file));const targets=[['30dfc913','actors',['6b830ab','13b806e']],['ff62cdcb','description',['2ecb7a']]].map(([prefix,field,sources])=>{
  const c=snapshot.candidates.find(c=>c.candidate_id.startsWith('candidate:'+prefix));
  if(prefix==='ff62cdcb'){const units=snapshot.source_units;const next=units.find(u=>u.text.startsWith('entity.'));sources.push(next.source_unit_id.slice(12));}
  return {candidate_id:c.candidate_id,revision_id:snapshot.revisions.find(r=>r.candidate_id===c.candidate_id).revision_id,field,source_unit_ids:sources.map(p=>snapshot.source_units.find(s=>s.source_unit_id.startsWith('source-unit:'+p)).source_unit_id),review_issue:'Check this field against the complete cross-page sentence.'};
 });
 const request=prepare({snapshot,targets});assert.equal(request.targets.length,2);assert(request.targets.every(t=>t.source_units.length===2));
 assert(request.targets[0].source_units[0].text.endsWith('Mr. Williams and Philip P.'));
 assert(request.targets[1].candidate.value.description.includes('truncated'));assert(Buffer.byteLength(JSON.stringify(request))<262144);
});
test('saved QTS correction replays with zero calls and preserves both original records',t=>{
 const dir=path.resolve(__dirname,'../.extract-runs/qts-ordered-source-repair-20261019');if(!fs.existsSync(path.join(dir,'correction.json')))return t.skip('Private correction unavailable');
 const read=n=>JSON.parse(fs.readFileSync(path.join(dir,n))),input=read('input.json'),request=read('request.json'),saved=read('correction.json'),before=structuredClone(input.snapshot);
 const actual=record({snapshot:input.snapshot,request,response:saved.model_run.response,started_at_ms:saved.model_run.started_at_ms,completed_at_ms:saved.model_run.completed_at_ms});
 assert.deepEqual(actual,saved);assert.deepEqual(input.snapshot,before);
 assert.deepEqual(actual.operations.map(r=>r.operation.field),['actors','description']);
 assert.deepEqual(actual.operations[0].operation.replacement_value,['Mr. Williams','Philip P. Trahanas, the Company’s lead independent director','the Company’s board of directors']);
 assert(actual.operations[1].operation.replacement_value.includes('50% interest in the unconsolidated entity'));
 assert(actual.operations.every(r=>r.evidence.length===2));assert.equal(actual.application,false);
});
