'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {loadReviewedCorrectionContext}=require('./load-reviewed-correction-context.cjs');
const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const {parseCodexJsonLines}=require('../../lib/storylines/codex-cli-model-provider');
const {validateSourceEventSkeleton}=require('./source-event-skeleton.cjs');
const root=path.resolve(__dirname,'../..'),sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
async function loadReviewedSummaryInput({baseline_directory,source_directory,outline_directory,concision_plan_file}){
 const safe=p=>{const absolute=path.resolve(root,p),base=path.join(root,'.extract-runs')+path.sep;
  assert(absolute.startsWith(base),'SUMMARY_INPUT_PATH');assert.equal(fs.realpathSync(absolute),absolute,'SUMMARY_INPUT_SYMLINK');return absolute;};
 const baseline=safe(baseline_directory),source=safe(source_directory),outline=safe(outline_directory),input_files={};
 const bytes=p=>{const file=safe(p),value=fs.readFileSync(file),key=path.relative(root,file),hash=sha(value);
  if(input_files[key])assert.equal(input_files[key],hash);input_files[key]=hash;return value;};
 const read=p=>JSON.parse(bytes(p));
 const concision_plan=concision_plan_file?read(safe(concision_plan_file)):undefined;
 const receipt=read(path.join(baseline,'receipt.json'));
 const readingBytes=bytes(path.join(baseline,'reading.json')),basisBytes=bytes(path.join(baseline,'basis.json'));
 assert.equal(sha(readingBytes),receipt.reading_sha256);assert.equal(sha(basisBytes),receipt.basis_sha256);
 assert.equal(receipt.human_acceptance,false);assert.equal(receipt.publication,false);
 for(const [file,hash]of Object.entries(receipt.input_hashes))assert.equal(sha(bytes(file)),hash);
 const reading=JSON.parse(readingBytes),savedBasis=JSON.parse(basisBytes);
 bytes(path.join(source,'local-source-bundle.json'));
 const bundle=loadLocalSourceBundle({directory:source}),canonical_bytes=bundle.readCanonicalBytes();
 assert.equal(sha(canonical_bytes),savedBasis.fact_account.source_binding.canonical_sha256);
 const source_units=bundle.bundle.source_units.map((unit,index)=>({...unit,index}));
 const prefix=path.join(outline,'source-outline'),request=read(prefix+'.request.json'),reservation=read(prefix+'.reservation.json');
 const transport=read(prefix+'.transport.json'),native=bytes(prefix+'.final.txt').toString('utf8'),parsed=read(prefix+'.parsed.json'),result=read(prefix+'.result.json');
 const original=read(path.join(outline,'inputs.json'));
 assert.equal(reservation.request_sha256,sha(Buffer.from(JSON.stringify(request))));
 assert.equal(reservation.source_inputs_sha256,sha(Buffer.from(JSON.stringify(original))));
 assert.equal(reservation.fact_acceptance,false);assert.equal(transport.exitCode,0);
 assert.deepEqual(request.source_units,source_units.map(({index,text})=>({index,text})));
 assert.deepEqual(original.source_units.map(({index,source_unit_id,text})=>({index,source_unit_id,text})),source_units.map(({index,source_unit_id,text})=>({index,source_unit_id,text})));
 const replay=parseCodexJsonLines(transport.stdout,{nativeFinalState:'PRESENT',nativeFinalRequired:true,nativeFinalResponse:native});
 assert.deepEqual(parsed,replay);assert.deepEqual(result.output,parsed.output);assert.deepEqual(result.usage,parsed.usage);
 validateSourceEventSkeleton(parsed.output,source_units.length);
 const source_outline={output:parsed.output,request_sha256:input_files[path.relative(root,prefix+'.request.json')],
  native_final_sha256:sha(Buffer.from(native)),parsed_sha256:input_files[path.relative(root,prefix+'.parsed.json')],result_sha256:input_files[path.relative(root,prefix+'.result.json')]};
 const checked=await loadReviewedCorrectionContext(savedBasis);
 for(const [file,hash]of Object.entries(checked.input_hashes))assert.equal(sha(bytes(file)),hash);
 input_files[path.relative(root,__filename)]=sha(fs.readFileSync(__filename));
 checked.verify();for(const [file,hash]of Object.entries(input_files))assert.equal(sha(fs.readFileSync(path.join(root,file))),hash);
 const basis={...checked.basis,canonical_bytes},core={...basis};delete core.canonical_bytes;
 const current_detail_witness={reading_revision:reading.revision,basis_sha256:sha(Buffer.from(JSON.stringify(core))),
  events:basis.layout.events.map(event=>({event_id:event.event_id,claims:structuredClone(basis.event_account.events.find(row=>row.event_id===event.event_id).claims),placements:structuredClone(event.claims)}))};
 return {reading,basis,source_units,source_outline,current_detail_witness,input_files,...(concision_plan?{concision_plan}:{})};
}
module.exports={loadReviewedSummaryInput};
