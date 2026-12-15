'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {reviseSectionContextSupportRequest}=require('../../lib/storylines/phase1a-context-support-prompt');
const {assertCandidateProposalProvenance}=require('../../lib/storylines/phase1a-candidate-exclusion');
const {createCodexCliModelProvider}=require('../../lib/storylines/codex-cli-model-provider');
const {buildArgs,saveExclusive}=require('./run-metsera-output-pilot.cjs');
const root=path.resolve(__dirname,'../..'),hash=b=>createHash('sha256').update(b).digest('hex');
const CASES=[
  {id:'kcs',directory:'kcs-cp-2021-source-evaluation-aDsnJ7',
    request:'ba/ba7ee907cec9ed0681a4e61d106f8619bbfc3e8bd465890e947708fe2a304fb9',
    response:'fa282e879dcf71d1f966e92eec523671b3c6395899a36bb2e9f8cc9c139f7ed6'},
  {id:'qts',directory:'qts-blackstone-2021-evaluation-first-pass-source-v1/prepared-two-run-v1/prior-source',
    request:'1e/1ea36a453ac8d184e2ad738888317d55a6822104cdbef76ad6804456dfa4862b',
    response:'22944401e1d1942ee007950cf9a5c33b28422ad1102aac47625e4942527d665e'}
];
const SETTINGS={model:'gpt-6-astra',reasoning_effort:'medium',timeout_ms:600000,
  max_input_bytes:262144,max_stdout_bytes:1048576,max_stderr_bytes:131072,
  calls_per_case:1,max_calls:2,request_retries:0,stream_retries:0,automatic_retries:0,
  tools:false,source_refetch:false,original_run_resume:false};
function dependencies() {
  const found=new Set();
  function visit(m){if(!m||found.has(m.filename)||!m.filename.startsWith(root+path.sep))return;
    found.add(m.filename);for(const child of m.children)visit(child);}
  visit(module);
  return Object.fromEntries([...found].sort().map(p=>[path.relative(root,p),hash(fs.readFileSync(p))]));
}
function prepare() {
  const cases=CASES.map(item=>{
    const requestPath=path.join('.extract-runs',item.directory,'analysis/phase1a-objects',item.request+'.json');
    const responsePath=path.join('.extract-runs',item.directory,'cli-responses',item.response+'.json');
    const originalBytes=fs.readFileSync(path.join(root,requestPath)),responseBytes=fs.readFileSync(path.join(root,responsePath));
    const original=JSON.parse(originalBytes),journal=JSON.parse(responseBytes);
    assert.equal(journal.state,'RECEIVED');
    const output=JSON.parse(journal.response.final_response);
    const refused=[];
    output.candidates.forEach((candidate,index)=>{
      try{assertCandidateProposalProvenance({proposal:candidate,context_packet:original.section_context});}
      catch(e){assert.equal(e.message,'CONTEXT_FIELD_SUPPORT_INVALID');refused.push(index);}
    });
    assert(refused.length>0);
    assert.equal(hash(original.source_unit.text),original.source_unit.text_sha256);
    const revised=reviseSectionContextSupportRequest(original);
    assert(Buffer.byteLength(JSON.stringify(revised.request))<=original.extraction_profile.limits.max_extraction_request_bytes);
    const provider=createCodexCliModelProvider({model:SETTINGS.model,reasoningEffort:SETTINGS.reasoning_effort,
      binaryPath:journal.provider_invocation.binary_path,timeoutMs:SETTINGS.timeout_ms,
      maxInputBytes:SETTINGS.max_input_bytes,maxStdoutBytes:SETTINGS.max_stdout_bytes,maxStderrBytes:SETTINGS.max_stderr_bytes,
      transport:()=>{throw Error('PREPARATION_CANNOT_CALL_PROVIDER');}});
    const identity=provider.describeRequestIdentity(revised.request);
    assert.equal(identity.provider_invocation.output_contract_digest,journal.provider_invocation.output_contract_digest);
    assert.equal(provider.liveCallCount,0);
    const args=buildArgs('/ISOLATED_WORK','/ISOLATED_WORK/final.json');
    assert(args.some(v=>v.includes('request_max_retries=0,stream_max_retries=0')));
    const expected={case_id:item.id,scope:'CURRENT_UNIT_WITH_IDENTICAL_BOUNDED_CONTEXT_NOT_WHOLE_DEAL',
      historical_refused_candidate_indices:refused,
      prohibited_field_evidence_span_ids:[...new Set(original.section_context.unresolved_references
        .filter(r=>r.evidence_role==='CONTEXT_ONLY').map(r=>r.evidence_span_id))],
      required_checks:['Every candidate passes the unchanged profile, exact quotation and field provenance validators.',
        'No CONTEXT_ONLY span supports any value field. No unsupported prior value is relabelled CURRENT_EVIDENCE.',
        'No invented candidate or evidence IDs. Unavailable support stays unresolved using the existing schema.',
        'A structurally valid empty or materially incomplete output does not pass the source review.',
        'Compare all returned claims with the complete supplied current unit and context; this check is not full-deal acceptance.'],
      material_checks:item.id==='kcs'?[
        'Keep the $700 million termination payment and separate $700 million refund distinct; preserve proposed reimbursement and conditional refund, not an actual payment.',
        'Preserve August 10 STB expected-decision announcement and the August 31 deadline, not an actual trust decision.',
        'Preserve the same-day preliminary Board review and direction to ask CN about price or other improvements.',
        'Do not assign August 10 to the reimbursement negotiation using only a widened CONTEXT_ONLY span. Use eligible exact support or retain uncertainty.'
      ]:[
        'Preserve executive session without management, the Blackstone-required Williams terms, 90% unit retention and pro rata distribution after the partnership merger.',
        'Preserve separate oral fairness opinions, subsequent written confirmations dated June 6, assumptions and limitations, Class A holders and Parent/affiliate exclusion.',
        'Preserve Board approval and recommendation, not stockholder approval.',
        'Do not use the widened Representatives of passage as field support for the session date or borrow a different meeting date. Written-opinion dates are not automatically proof of the session date.'
      ]};
    return {id:item.id,request:revised.request,receipt:revised.receipt,expected,
      original:{request_path:requestPath,request_sha256:hash(originalBytes),response_path:responsePath,response_sha256:hash(responseBytes),
        request_digest:original.request_digest,provider_prompt_sha256:journal.request_digest},
      execution:{...identity,command:journal.provider_invocation.binary_path,
        command_sha256:hash(fs.readFileSync(journal.provider_invocation.binary_path)),args_template:args,
        transport:'Existing createCodexCliTransport with buildArgs single-attempt configuration; do not use legacy default retry settings.',
        result_handling:'Save raw stdout/stderr and native final, including failure; parse with existing parseCodexJsonLines. No retry or publication.'}};
  });
  return {cases,settings:SETTINGS,dependency_hashes:dependencies(),provider_calls:0};
}
function freeze(directory) {
  directory=path.resolve(directory);
  assert(directory.startsWith(path.join(root,'.extract-runs')+path.sep));assert(!fs.existsSync(directory));
  const result=prepare();fs.mkdirSync(directory,{mode:0o700});
  const files={};
  for(const item of result.cases)for(const [name,value] of Object.entries({request:item.request,revision:item.receipt,expected:item.expected})){
    const filename=item.id+'.'+name+'.json';saveExclusive(path.join(directory,filename),value);
    files[filename]=hash(fs.readFileSync(path.join(directory,filename)));
  }
  const frozen={schema:'context-support-development-packet/1.0.0',state:'FROZEN_PENDING_AUTHORITY',
    authority_granted:false,authorised_calls:0,proposed_max_calls:2,provider_calls:0,
    expected_sent_to_model:false,fact_acceptance:false,original_runs:'UNCHANGED_HELD',
    settings:result.settings,files,dependency_hashes:result.dependency_hashes,
    cases:result.cases.map(({id,original,execution})=>({id,original,execution})),
    execution_ready:false,execution_requirement:'After explicit authority, bind a one-shot executor to these exact hashes and settings. This preparer has no execution operation.'};
  saveExclusive(path.join(directory,'frozen.json'),frozen);
  return {directory,frozen_sha256:hash(fs.readFileSync(path.join(directory,'frozen.json'))),...frozen};
}
module.exports={prepare,freeze};
if(require.main===module){assert.equal(process.argv[2],'freeze');const r=freeze(process.argv[3]);
  console.log(JSON.stringify({directory:r.directory,frozen_sha256:r.frozen_sha256,files:r.files,provider_calls:0,state:r.state}));}
