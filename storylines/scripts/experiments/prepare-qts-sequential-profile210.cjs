'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {capture}=require('./prepare-continuation-profile210-requests.cjs');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
require('./run-qts-sequential-profile210.cjs');
const root=path.resolve(__dirname,'../..'),sha=x=>createHash('sha256').update(x).digest('hex');
async function main(){
 const processing=process.argv[2]==='--proof-processing';assert(process.argv[2]===undefined||processing,'PREPARATION_MODE_INVALID');
 const option=processing?{version:'reported-occurrence-candidate-disposition/1',mode:'DEVELOPMENT'}:undefined;
 const directory=path.join(root,processing?'.extract-runs/qts-sequential-profile210-prompt14-proof-processing-20261019-v1':'.extract-runs/qts-sequential-profile210-prompt14-preparation-20261019-v2');assert(!fs.existsSync(directory));
 const baselineFile=path.join(root,'.extract-runs/inphi-automatic-role-delivery-diagnostic-20261019/frozen.json'),settings=JSON.parse(fs.readFileSync(baselineFile));
 const c={key:'qts-sequential-may12-13',deal:'qts',target:'source-unit:013ae3c8f2ba93e9c74719e8bd1cca48ccac7a2cbe520a51d115626d52bb708b',scope:['source-unit:013ae3c8f2ba93e9c74719e8bd1cca48ccac7a2cbe520a51d115626d52bb708b','source-unit:e10f21440e8085fcb203686991799f782050b7a6121f4a0a1cc088aba8e76f61']};
 if(processing)c.key+='-proof-processing-v1';
 const a=await capture(c,settings,{candidateProofProcessing:option}),b=await capture(c,settings,{candidateProofProcessing:option});assert.deepEqual(a.request,b.request);assert.deepEqual(a.input,b.input);assert.equal(a.encoded,b.encoded);assert.equal(a.index,40);
 fs.mkdirSync(directory,{mode:0o700});
 for(const [n,v]of Object.entries({'first-request.json':a.request,'input.json':a.input,'role-selection.json':a.selection,'source-only-scope.json':{bundle_id:a.bundle.bundle_id,ordered_section:a.bundle.ordered_section,units:a.scope},'source-bundle.json':a.bundle,'first-request-encoding.json':{bytes:Buffer.byteLength(a.encoded),sha256:sha(a.encoded),identity:a.identity},'prepared.json':{schema:'qts-two-step-source-diagnostic-preparation/1',state:'PREPARED_NOT_EXECUTED',maximum_calls:2,retries:0,source_sequence:[40,41],first_request_independently_reconstructed:true,second_request:'NOT_YET_EXISTS_MUST_BE_BUILT_BY_ORDINARY_ENGINE_FROM_NEW_VALIDATED_FIRST_OUTPUT',empty_prefix_units:40,old_outputs_read:false,evaluator_answers_read:false,manual_context:false,provider_calls:0,reconciliation:false,full_deal_complete:false,selection:false,acceptance:false,publication:false,limitation:'Only the two-step window uses actual new outputs. Earlier history is synthetic empty. No populated full-deal history or qualification is established.'}}))saveExclusive(path.join(directory,n),v);
 if(processing)saveExclusive(path.join(directory,'processing-config.json'),{schema:'qts-two-step-source-diagnostic-config/2',candidate_proof_processing:option,maximum_calls:2,retries:0,sequence_indices:[40,41],stop_before:42,reconciliation:false,reuse_previous_response:false,execution_authorised:false});
 fs.writeFileSync(path.join(directory,'canonical.bin'),a.canonical,{flag:'wx',mode:0o600});
 const runtime=fs.mkdtempSync(path.join(os.tmpdir(),'qts-sequential210-runtime-'));fs.chmodSync(runtime,0o700);
 for(const folder of ['lib','scripts'])fs.cpSync(path.join(root,folder),path.join(runtime,folder),{recursive:true});
 fs.symlinkSync(path.join(root,'node_modules'),path.join(runtime,'node_modules'),'dir');
 const dependencies={};for(const folder of ['lib','scripts']){const visit=d=>{for(const name of fs.readdirSync(d)){const p=path.join(d,name);if(fs.lstatSync(p).isDirectory())visit(p);else if(fs.lstatSync(p).isFile()){const relative=path.relative(runtime,p);dependencies[relative]=sha(fs.readFileSync(p));assert.equal(dependencies[relative],sha(fs.readFileSync(path.join(root,relative))));}}};visit(path.join(runtime,folder));}
 const files=Object.fromEntries(fs.readdirSync(directory).map(name=>[name,sha(fs.readFileSync(path.join(directory,name)))]));
 const source_directory=path.join(directory,'source');fs.mkdirSync(source_directory,{mode:0o700});
 fs.copyFileSync(path.join(root,'.extract-runs/qts-selected-audit-source-package-20261019/local-source-bundle.json'),path.join(source_directory,'local-source-bundle.json'),fs.constants.COPYFILE_EXCL);
 fs.chmodSync(path.join(source_directory,'local-source-bundle.json'),0o600);
 files['source/local-source-bundle.json']=sha(fs.readFileSync(path.join(source_directory,'local-source-bundle.json')));
 const copied=require('../../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory:source_directory});assert.equal(copied.bundle.bundle_id,a.bundle.bundle_id);assert.equal(sha(copied.readCanonicalBytes()),sha(a.canonical));
 const external_dependencies=Object.fromEntries(Object.keys(require.cache).filter(p=>!p.startsWith(path.join(root,'lib')+path.sep)&&!p.startsWith(path.join(root,'scripts')+path.sep)).map(p=>[p,sha(fs.readFileSync(p))]));
 const frozen={schema:processing?'qts-sequential-source-diagnostic-freeze/2':'qts-sequential-source-diagnostic-freeze/1',...(processing?{candidate_proof_processing:option}:{}),maximum_calls:2,retries:0,sequence_indices:[40,41],source_unit_ids:c.scope,source_directory,canonical_sha256:sha(a.canonical),settings:settings.settings,binary:settings.binary,binary_sha256:sha(fs.readFileSync(settings.binary)),baseline_file:baselineFile,baseline_sha256:sha(fs.readFileSync(baselineFile)),runtime,dependencies,external_dependencies,files};
 saveExclusive(path.join(directory,'frozen.json'),frozen);
 saveExclusive(path.join(directory,'isolation-receipt.json'),{schema:'qts-sequential-source-isolation/1',frozen_sha256:sha(fs.readFileSync(path.join(directory,'frozen.json'))),runtime,verified_copied_files:Object.keys(dependencies).length,first_request_sha256:files['first-request.json'],first_encoded_bytes:Buffer.byteLength(a.encoded),canonical_sha256:sha(a.canonical),full_background_bundle:a.bundle.bundle_id,role_selection_id:a.selection.binding.selection_id,empty_prefix_units:40,second_request_frozen:false,second_request_must_be_saved_before_reservation:true,expected_file_separate:path.join(root,'.extract-runs/continuation-profile210-prompt14-evaluator-only-20261019.json'),provider_calls:0,execution_authorised:false});
 console.log(JSON.stringify({directory,runtime,first_bytes:Buffer.byteLength(a.encoded),files:Object.keys(dependencies).length,frozen_sha256:sha(fs.readFileSync(path.join(directory,'frozen.json')))}));
}
if(require.main===module)main().catch(e=>{console.error(e.stack);process.exitCode=1;});
