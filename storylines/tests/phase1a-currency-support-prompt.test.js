'use strict';
const { skipWithoutLocalRun } = require('./helpers/local-artefacts');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {modelRequestDigest}=require('../lib/storylines/phase1a-model-provider');
const {reviseSectionCurrencySupportRequest:revise}=require('../lib/storylines/phase1a-currency-support-prompt');
const directory=path.resolve(__dirname,'../.extract-runs/metsera-proposal-development-20261018');
const read=id=>JSON.parse(fs.readFileSync(path.join(directory,id+'.request.json')));

test('planner sizing preserves bounded bytes and never changes default oversize refusal',(t)=>{
  if (skipWithoutLocalRun(t, '.extract-runs/metsera-proposal-development-20261018')) return;
  const parent=read('pfizer');
  assert.deepEqual(revise(parent,{measurementOnly:true}),revise(parent));
  const small=structuredClone(parent);small.extraction_profile.limits.max_extraction_request_bytes=1;
  small.request_digest=modelRequestDigest(small);
  assert.throws(()=>revise(small),/REQUEST_LIMIT_EXCEEDED/);
  const measured=revise(small,{measurementOnly:true});
  assert(measured.receipt.request_bytes>measured.receipt.request_limit_bytes);
  assert.equal(measured.request.extraction_profile.limits.max_extraction_request_bytes,1);
  assert.throws(()=>revise(small,{measurementOnly:'true'}),/MEASUREMENT_OPTION_INVALID/);
});

test('currency precision revision preserves frozen 1.2 requests, all sources and non-currency rules',(t)=>{
  if (skipWithoutLocalRun(t, '.extract-runs/metsera-proposal-development-20261018')) return;
  for(const id of ['pfizer','party2']){
    const parent=read(id),before=JSON.stringify(parent),{request,receipt}=revise(parent);
    assert.equal(JSON.stringify(parent),before);
    assert.equal(JSON.stringify(read(id)),before);
    assert.deepEqual({...request,prompt_template:parent.prompt_template,request_digest:parent.request_digest},parent);
    assert.equal(request.prompt_template.version,'1.3.0');
    assert(request.prompt_template.text.startsWith(parent.prompt_template.text+' '));
    assert(request.prompt_template.text.includes("keep '$' as '$'"));
    assert(request.prompt_template.text.includes("Do not infer USD from '$'"));
    assert(request.prompt_template.text.includes('supplied source explicitly identifies U.S. dollars'));
    assert(request.prompt_template.text.includes('missing-support, uncertainty or unresolved-reference rules for any field'));
    assert(!/Metsera|Pfizer|Party 2|August|39|90/.test(request.prompt_template.text));
    const {digest,...prompt}=request.prompt_template;
    assert.equal(digest,contentId('prompt-template',prompt));
    assert.equal(request.request_digest,modelRequestDigest(request));
    assert.notEqual(request.request_digest,parent.request_digest);
    assert.equal(receipt.provider_calls,0);
    assert.equal(receipt.model_repair_proved,false);
    assert.equal(receipt.human_acceptance,false);
    assert.equal(receipt.request_bytes,Buffer.byteLength(JSON.stringify(request)));
    assert(receipt.request_bytes<=receipt.request_limit_bytes);
    assert.deepEqual(revise(parent),{request,receipt});
  }
});

test('currency revision refuses stale requests, changed prompt text, wrong versions and insufficient limits',(t)=>{
  if (skipWithoutLocalRun(t, '.extract-runs/metsera-proposal-development-20261018')) return;
  const parent=read('pfizer');
  const stale=structuredClone(parent);stale.source_unit.text+=' changed';
  assert.throws(()=>revise(stale),/REQUEST_BINDING_INVALID/);
  const badPrompt=structuredClone(parent);badPrompt.prompt_template.text+=' changed';
  badPrompt.request_digest=modelRequestDigest(badPrompt);
  assert.throws(()=>revise(badPrompt),/PROMPT_BINDING_INVALID/);
  const changed=structuredClone(badPrompt);
  const {digest,...prompt}=changed.prompt_template;
  changed.prompt_template.digest=contentId('prompt-template',prompt);
  changed.request_digest=modelRequestDigest(changed);
  assert.throws(()=>revise(changed),/FIELD_SUPPORT_PARENT_REQUIRED/);
  assert.throws(()=>revise(revise(parent).request),/FIELD_SUPPORT_PARENT_REQUIRED/);
  const small=structuredClone(parent);small.extraction_profile.limits.max_extraction_request_bytes=1;
  small.request_digest=modelRequestDigest(small);
  assert.throws(()=>revise(small),/REQUEST_LIMIT_EXCEEDED/);
});
