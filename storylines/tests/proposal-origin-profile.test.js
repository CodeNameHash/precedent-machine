'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {REPORTED_CALCULATION_PROCESS_PROFILE:parent}=require('../lib/storylines/phase2-reported-calculation-profile');
const {PROPOSAL_ORIGIN_PROCESS_PROFILE:profile}=require('../lib/storylines/phase2-proposal-origin-profile');
test('prospective origin contract distinguishes a target counterposition from a buyer offer without changing value shapes',()=>{
 assert.equal(profile.version,'2.9.0');assert.equal(profile.process_contract_version,'storylines-process-extraction/2.9.0');
 assert.match(profile.concepts['bid.proposal'].semantics,/only for terms expressly offered or indicated by the prospective buyer/);
 assert.match(profile.concepts['bid.proposal'].semantics,/Unknown authorship does not qualify/);
 assert.match(profile.concepts['negotiation.event'].semantics,/target or its representative as position_owner/);
 assert.match(profile.concepts['negotiation.event'].semantics,/recipient in actors/);
 assert.match(profile.concepts['negotiation.event'].semantics,/not an agreed term, a revised buyer offer or an acquisition decision/);
 for(const [id,concept]of Object.entries(parent.concepts)){
  const expected=structuredClone(concept),actual=structuredClone(profile.concepts[id]);
  if(['bid.proposal','negotiation.event'].includes(id)){assert(actual.semantics.startsWith(expected.semantics));delete actual.semantics;delete expected.semantics;}
  assert.deepEqual(actual,expected);
 }
 assert.equal(parent.version,'2.8.0');assert(!Object.hasOwn(parent,'proposal_origin_version'));assert(Object.isFrozen(profile.concepts['bid.proposal']));
});
test('shared extraction supplies origin and withdrawal rules alongside mixed and ambiguous source positions without rewriting evidence',async()=>{
 const provider=require('../lib/storylines/codex-cli-model-provider').createCodexCliModelProvider({transport:async({stdin})=>{captured=stdin;throw Error('OFFLINE_CAPTURE');}});let captured;
 for(const text of ['Marvell offered $152 per share. Tamer stated that Inphi sought $168 per share.','A participant requested $168 per share; the source does not identify that participant.','Marvell said it might withdraw unless terms improved.']){
  const request={purpose:'source-unit-extraction',extraction_profile:profile,source_unit:{text}},before=structuredClone(request);
  await assert.rejects(provider.complete(request),/OFFLINE_CAPTURE/);
  assert(captured.includes(text));assert.match(captured,/Unknown authorship does not qualify/);assert.match(captured,/not a completed withdrawal/);assert.match(captured,/Keep an actual buyer offer separate from the target response/);assert.deepEqual(request,before);
 }
 assert.equal(require('../lib/storylines/process-profile-runtime').getProcessProfileDefinition(profile),profile);
});
test('diagnostic replay selects the exact source package rather than a nested analysis file',()=>{
 const {sourcePackageDirectory:resolve}=require('../scripts/experiments/execute-inphi-proposal-origin-development.cjs');
 assert.equal(resolve({original_files:{'/source/analysis/candidate-source-audit.json':'a','/source/local-source-bundle.json':'b'}}),'/source');
 assert.throws(()=>resolve({original_files:{'/source/analysis/phase1a-analysis.json':'a'}}),/EXACT_SOURCE_PACKAGE_REQUIRED/);
 assert.throws(()=>resolve({original_files:{'/a/local-source-bundle.json':'a','/b/local-source-bundle.json':'b'}}),/EXACT_SOURCE_PACKAGE_REQUIRED/);
});
test('missing canonical package refuses before reservation or transport',async t=>{
 const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{createHash}=require('node:crypto'),sha=b=>createHash('sha256').update(b).digest('hex');
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'origin-preflight-test-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 const binary=fs.realpathSync(process.execPath),frozen={dependencies:{},original_files:{},files:{},binary,binary_sha256:sha(fs.readFileSync(binary))};
 for(const[n,v]of Object.entries({'frozen.json':frozen,'request.json':{},'source-review-input.json':{}}))fs.writeFileSync(path.join(directory,n),JSON.stringify(v));
 const {execute,preflightSource}=require('../scripts/experiments/execute-inphi-proposal-origin-development.cjs');
 assert.throws(()=>preflightSource({original_files:{[path.join(directory,'missing/local-source-bundle.json')]:'a'}}),/ENOENT/);
 await assert.rejects(execute(directory,sha(fs.readFileSync(path.join(directory,'frozen.json')))),/EXACT_SOURCE_PACKAGE_REQUIRED/);
 assert(!fs.existsSync(path.join(directory,'reservation.json')));assert(!fs.existsSync(path.join(directory,'invocation.json')));assert(!fs.existsSync(path.join(directory,'journal')));
});
const savedDirectory=require('node:path').resolve(__dirname,'../.extract-runs/inphi-proposal-origin-development-20261019');
test('retained origin diagnostic separates buyer152 and target168 without dating earlier Board direction',{skip:!require('node:fs').existsSync(savedDirectory+'/offline-checked.json')},()=>{
 const fs=require('node:fs'),crypto=require('node:crypto'),read=n=>JSON.parse(fs.readFileSync(savedDirectory+'/'+n)),receipt=read('offline-replay-receipt.json');
 for(const[n,h]of Object.entries(receipt.inputs))assert.equal(crypto.createHash('sha256').update(fs.readFileSync(savedDirectory+'/'+n)).digest('hex'),h);
 const raw=read('response.json').output,bids=raw.candidates.filter(c=>c.concept_id==='bid.proposal');assert.equal(bids.length,1);assert.match(bids[0].value.consideration,/152\.00/);assert(!bids[0].value.consideration.includes('168'));
 const position=raw.candidates.find(c=>c.concept_id==='negotiation.event');assert.equal(position.value.position_owner,'Dr. Tamer');assert.match(position.value.disclosed_position,/168\.00/);assert.match(position.value.disclosed_position,/40%.*60%/);
 const premium=raw.candidates.find(c=>c.concept_id==='process.consideration_calculation');assert.equal(premium.value.result_amount,'33');assert.match(premium.value.reported_result_text,/approximately 33%/);assert.equal(premium.value.related_event_references[0].quotation,bids[0].quotation);
 assert(raw.unresolved_references.some(r=>r.reference_text==='prior direction from the Inphi Board'));assert(!raw.candidates.some(c=>c.concept_id==='governance.decision'));
 assert.equal(receipt.provider_calls,0);assert.equal(receipt.selected_candidates,0);assert.equal(read('comparison-limit.json').additional_calls,0);
});
const auditDirectory=require('node:path').resolve(__dirname,'../.extract-runs/inphi-proposal-origin-source-audit-20261019');
test('prepared audit binds only four new records and full role and current passages',{skip:!require('node:fs').existsSync(auditDirectory+'/prepared.json')},()=>{
 const fs=require('node:fs'),crypto=require('node:crypto'),read=(d,n)=>JSON.parse(fs.readFileSync(d+'/'+n)),prepared=read(auditDirectory,'prepared.json'),request=read(auditDirectory,'request.json'),source=read(savedDirectory,'source-review-input.json'),checked=read(savedDirectory,'offline-checked.json');
 for(const[n,h]of Object.entries(prepared.files))assert.equal(crypto.createHash('sha256').update(fs.readFileSync(auditDirectory+'/'+n)).digest('hex'),h);
 assert.deepEqual(new Set(request.target_candidate_ids),new Set(checked.candidates.map(c=>c.candidate_id)));assert.equal(request.candidates.length,4);assert.equal(request.target_process_profile_binding.version,'2.9.0');
 for(const unit of [source.current,source.role_context])assert.equal(request.source_units.find(u=>u.source_unit_id===unit.source_unit_id).text,unit.text);
 for(const c of request.candidates)assert.deepEqual(c.value,checked.candidates.find(x=>x.candidate_id===c.candidate_id).value);
 assert.equal(read(auditDirectory,'snapshot.json').status,'DIAGNOSTIC_ONLY');assert.equal(prepared.provider_calls,0);
});
test('saved audit uses current context for the short-quotation contact subject and does not rewrite facts',{skip:!require('node:fs').existsSync(auditDirectory+'/source-review.json')},()=>{
 const fs=require('node:fs'),crypto=require('node:crypto'),read=n=>JSON.parse(fs.readFileSync(auditDirectory+'/'+n)),review=read('source-review.json'),request=read('request.json'),response=read('response.json');
 for(const[n,h]of Object.entries(review.input_hashes))assert.equal(crypto.createHash('sha256').update(fs.readFileSync(auditDirectory+'/'+n)).digest('hex'),h);
 assert.equal(response.output.audit_proposals.length,0);assert.equal(response.output.findings.length,4);
 const contact=request.candidates.find(c=>c.concept_id==='contact.event'),finding=response.output.findings.find(f=>f.candidate_id===contact.candidate_id),subject=finding.field_support.find(f=>f.json_pointer==='/subject');
 assert.equal(subject.origin,'SAME_UNIT_CONTEXT');assert.equal(subject.citations.length,2);assert(subject.citations.some(c=>c.quotation.includes('$152.00')));assert(subject.citations.some(c=>c.quotation.includes('$168.00')));
 assert.equal(review.selected_candidates,0);assert.equal(review.acceptance,false);
});
const negativeDirectory=require('node:path').resolve(__dirname,'../.extract-runs/inphi-proposal-origin-negative-audit-20261019');
test('retained adversarial audit rejects buyer authorship while preserving supported target economics',{skip:!require('node:fs').existsSync(negativeDirectory+'/source-review.json')},()=>{
 const fs=require('node:fs'),crypto=require('node:crypto'),read=n=>JSON.parse(fs.readFileSync(negativeDirectory+'/'+n)),review=read('source-review.json'),checked=read('checked.json');
 for(const[n,h]of Object.entries(review.input_hashes))assert.equal(crypto.createHash('sha256').update(fs.readFileSync(negativeDirectory+'/'+n)).digest('hex'),h);
 assert.equal(checked.findings.length,1);assert.equal(checked.audit_proposals.length,0);
 const finding=checked.findings[0];assert.equal(finding.concept_fit.state,'UNSUPPORTED');assert.equal(finding.evidence_state,'SUPPORTED');
 assert(finding.source_findings.some(row=>row.kind==='DOCUMENT_ORIGIN'&&row.value==='TARGET_SIDE'));
 assert(finding.source_findings.some(row=>row.kind==='COMMUNICATION_FORM'&&row.value==='NEGOTIATING_POSITION'));
 assert.match(finding.concept_fit.reason,/not a buyer offer/);assert.equal(review.synthetic_test_input,true);
});
test('adversarial input is a separate synthetic candidate and never includes the expected answer',{skip:!require('node:fs').existsSync(negativeDirectory+'/prepared.json')},()=>{
 const fs=require('node:fs'),crypto=require('node:crypto'),read=n=>JSON.parse(fs.readFileSync(negativeDirectory+'/'+n)),p=read('prepared.json'),r=read('request.json');
 for(const[f,h]of Object.entries(p.input_hashes))assert.equal(crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'),h);
 const original=JSON.parse(fs.readFileSync(Object.keys(p.input_hashes).find(f=>f.endsWith('/stage-1-response.json')))).output.candidates.find(c=>c.concept_id==='bid.proposal'&&c.value.consideration.includes('$168.00'));
 assert.equal(r.candidates.length,1);assert.deepEqual(r.candidates[0].value,original.value);assert.match(r.candidates[0].producer_model_run_id,/^synthetic-test-producer:/);assert.equal(r.target_process_profile_binding.version,'2.9.0');assert.equal(r.diagnostic_input_kind,'SYNTHETIC_TEST_INPUT_NOT_A_REAL_RUN');assert(!JSON.stringify(r).includes(read('expected-result.json').reason));assert.equal(read('snapshot.json').status,'SYNTHETIC_DIAGNOSTIC_ONLY');
});
