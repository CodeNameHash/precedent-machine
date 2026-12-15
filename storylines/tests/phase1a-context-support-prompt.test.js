'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {modelRequestDigest}=require('../lib/storylines/phase1a-model-provider');
const {reviseSectionContextSupportRequest}=require('../lib/storylines/phase1a-context-support-prompt');

function fixture() {
  const prompt={template_id:'storylines-ordered-section-source-unit',version:'1.0.0',
    text:'Read only the current source unit and supplied preceding context. Propose atomic meanings with a verbatim quotation from the current unit. For every value field, state CURRENT_EVIDENCE or map PRIOR_CONTEXT to exact earlier evidence span IDs. Record unresolved references. Do not use future text or accept legal meaning.'};
  const request={purpose:'source-unit-extraction',source_unit:{text:'An event.'},section_context:{candidates:[],unresolved_references:[]},
    extraction_profile:{profile_id:'unchanged',version:'2.1.0'},
    prompt_template:{...prompt,digest:contentId('prompt-template',prompt)}};
  return {...request,request_digest:modelRequestDigest(request)};
}
test('context support revision changes only explicit prompt and request identities',()=>{
  const parent=fixture(),before=structuredClone(parent),{request,receipt}=reviseSectionContextSupportRequest(parent);
  assert.deepEqual(parent,before);
  assert.deepEqual({...request,prompt_template:parent.prompt_template,request_digest:parent.request_digest},parent);
  assert.equal(request.prompt_template.version,'1.1.0');
  assert.equal(request.request_digest,modelRequestDigest(request));
  assert.notEqual(request.request_digest,parent.request_digest);
  assert.match(request.prompt_template.text,/CONTEXT_ONLY evidence cannot support field_evidence/);
  assert.match(request.prompt_template.text,/Do not relabel unsupported prior facts as CURRENT_EVIDENCE/);
  assert.equal(receipt.parent_request_digest,parent.request_digest);
  assert.equal(receipt.provider_calls,0);assert.equal(receipt.human_acceptance,false);
});
test('stale request, prompt, unsupported prompt and repeated revision are refused',()=>{
  const parent=fixture();
  assert.throws(()=>reviseSectionContextSupportRequest({...parent,source_unit:{text:'Changed'}}),/REQUEST_BINDING/);
  const stale=structuredClone(parent);stale.prompt_template.text+=' changed';stale.request_digest=modelRequestDigest(stale);
  assert.throws(()=>reviseSectionContextSupportRequest(stale),/PROMPT_BINDING/);
  const other=fixture();other.prompt_template.template_id='other';const {digest,...p}=other.prompt_template;
  other.prompt_template.digest=contentId('prompt-template',p);other.request_digest=modelRequestDigest(other);
  assert.throws(()=>reviseSectionContextSupportRequest(other),/LEGACY_SECTION_PROMPT/);
  assert.throws(()=>reviseSectionContextSupportRequest(reviseSectionContextSupportRequest(parent).request),/LEGACY_SECTION_PROMPT/);
});
test('frozen KCS and QTS packet replays exact inputs without calls or historical changes',()=>{
  const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
  const hash=b=>createHash('sha256').update(b).digest('hex'),root=path.resolve(__dirname,'..');
  const directory=path.join(root,'.extract-runs/kcs-qts-context-support-development-20261018-v2');
  const frozen=JSON.parse(fs.readFileSync(path.join(directory,'frozen.json')));
  require('./helpers/historical-extraction-packet').verifyHistoricalPacket('context');
  assert.equal(frozen.authority_granted,false);assert.equal(frozen.authorised_calls,0);
  assert.equal(frozen.provider_calls,0);
  assert.equal(frozen.settings.max_calls,2);assert.equal(frozen.settings.calls_per_case,1);
  assert.equal(frozen.settings.request_retries,0);assert.equal(frozen.settings.stream_retries,0);
  for(const [name,sha] of Object.entries(frozen.files))assert.equal(hash(fs.readFileSync(path.join(directory,name))),sha);
  for(const savedCase of frozen.cases){
    const original=JSON.parse(fs.readFileSync(path.join(root,savedCase.original.request_path)));
    const revised=reviseSectionContextSupportRequest(original);
    const item={...savedCase,...revised,
      expected:JSON.parse(fs.readFileSync(path.join(directory,savedCase.id+'.expected.json')))};
    assert.deepEqual(item.request,JSON.parse(fs.readFileSync(path.join(directory,item.id+'.request.json'))));
    assert.deepEqual(item.receipt,JSON.parse(fs.readFileSync(path.join(directory,item.id+'.revision.json'))));
    assert(Buffer.byteLength(JSON.stringify(item.request))<=original.extraction_profile.limits.max_extraction_request_bytes);
    assert.deepEqual({...item.request,prompt_template:original.prompt_template,request_digest:original.request_digest},original);
    assert.equal(hash(fs.readFileSync(path.join(root,item.original.request_path))),item.original.request_sha256);
    assert.equal(hash(fs.readFileSync(path.join(root,item.original.response_path))),item.original.response_sha256);
    assert.deepEqual(item.execution,frozen.cases.find(c=>c.id===item.id).execution);
    assert(!Object.hasOwn(item.request,'expected'));
    assert(item.expected.historical_refused_candidate_indices.length>0);
    for(const text of item.expected.material_checks)assert(!JSON.stringify(item.request).includes(text));
  }
});
