'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {loadReviewedSummaryInput}=require('./load-reviewed-summary-input.cjs');
const runner=require('./run-combined-account-summary.cjs');
const api=require('../../lib/server/combined-reading-account-summary');
const {deriveAccountModeOutput}=require('../../lib/server/combined-summary-account-mode-derivation');
const {parseCodexJsonLines}=require('../../lib/storylines/codex-cli-model-provider');
const {encodeCombinedModelReferences,decodeCombinedModelReferences}=require('../../lib/server/combined-model-reference-codec');
const root=path.resolve(__dirname,'../..'),sha=b=>createHash('sha256').update(b).digest('hex');
async function prepare(){
 const directory=path.join(root,'.extract-runs/qts-card-summary-scopes-20261019/scope-00');
 const destination=path.join(root,'.extract-runs/qts-account-summary-mode-derivation-20261019');
 assert(!fs.existsSync(destination),'Destination already exists');
 const pins={},bytes=name=>{const file=path.join(directory,name);assert.equal(fs.realpathSync(file),file);const b=fs.readFileSync(file);pins[file]=sha(b);return b;},read=name=>JSON.parse(bytes(name));
 const original_request=read('request.json'),model=read('model-input.json'),frozen=read('frozen.json'),reservation=read('generation.reservation.json');
 assert.equal(frozen.request_sha256,pins[path.join(directory,'request.json')]);
 assert.equal(reservation.frozen_sha256,pins[path.join(directory,'frozen.json')]);
 assert.equal(reservation.request_id,original_request.request_id);assert.equal(reservation.authorised_calls,1);
 assert.deepEqual(model,runner.projectModelInput(original_request,model.scope));
 const encoded=encodeCombinedModelReferences(model);
 assert.deepEqual(read('model-request.json'),encoded.model_request);assert.deepEqual(read('model-reference-binding.json'),encoded.reference_binding);
 const prompt=bytes('generation.prompt.txt').toString('utf8');assert.equal(prompt,runner.promptFor(encoded.model_request));
 assert.equal(sha(prompt),frozen.prompt_sha256);assert.equal(reservation.prompt_sha256,frozen.prompt_sha256);
 const transport=read('generation.transport.json');assert.equal(transport.exitCode,0);
 const parsed=parseCodexJsonLines(transport.stdout,{nativeFinalState:'PRESENT',nativeFinalRequired:true,nativeFinalResponse:bytes('generation.final.txt').toString('utf8')});
 assert.deepEqual(parsed,read('generation.parsed.json'));
 const original_output=decodeCombinedModelReferences(parsed.output,{request:model,...encoded}),decoded=read('generation.decoded.json');
 assert.deepEqual(decoded,{output:original_output,request_sha256:frozen.request_sha256,reference_binding_sha256:frozen.reference_binding_sha256,
  model_input_sha256:frozen.model_input_sha256,raw_output_sha256:sha(JSON.stringify(parsed.output))});
 const original_failure=read('generation.failure.json');
 const options={baseline_directory:'.extract-runs/qts-qualified-detail-generated-reading-20261019',source_directory:'.extract-runs/qts-selected-audit-source-package-20261019',
  outline_directory:'.extract-runs/qts-source-outline-20261019',output_mode:'EDIT_ONLY',instruction_version:'ACCOUNT_CLARITY_V1'};
 const input=await loadReviewedSummaryInput(options),request=api.buildCombinedReadingAccountSummaryRequest({...input,...options});
 const scope=api.createCombinedReadingAccountSummaryScope(request,model.scope.event_ids);
 const derived=deriveAccountModeOutput({original_request,original_scope:model.scope,original_output,original_failure,request,scope});
 for(const [file,hash]of Object.entries(pins))assert.equal(sha(fs.readFileSync(file)),hash);
 for(const [file,hash]of Object.entries(input.input_files))assert.equal(sha(fs.readFileSync(path.join(root,file))),hash);
 fs.mkdirSync(destination,{mode:0o700});
 const save=(name,value)=>fs.writeFileSync(path.join(destination,name),JSON.stringify(value),{flag:'wx',mode:0o600});
 save('request.json',request);save('scope.json',scope);save('derived-output.json',derived.output);save('validation.json',derived.validation);
 save('receipt.json',{...derived.receipt,original_directory:directory,input_hashes:{...pins,...Object.fromEntries(Object.entries(input.input_files).map(([p,h])=>[path.join(root,p),h]))},
  original_usage:parsed.usage,usage_accounting:'ORIGINAL_CALL_ONLY_NOT_COUNTED_AGAIN',options,source_review_state:'PENDING'});
 return {destination,request_id:request.request_id,scope_id:scope.scope_id,derivation_id:derived.receipt.derivation_id,provider_calls:0};
}
if(require.main===module)prepare().then(value=>console.log(JSON.stringify(value))).catch(error=>{console.error(error.stack);process.exitCode=1;});
module.exports={prepare};
