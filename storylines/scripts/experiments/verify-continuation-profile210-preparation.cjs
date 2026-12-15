'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const root=path.resolve(__dirname,'../..'),directory=path.join(root,'.extract-runs/continuation-profile210-prompt14-preparation-20261019');
const sha=x=>createHash('sha256').update(x).digest('hex'),read=f=>JSON.parse(fs.readFileSync(f));
const prepared=read(path.join(directory,'prepared.json')),files={},checks=[];
for(const c of prepared.cases){
 const d=path.join(directory,c.case_key),request=read(path.join(d,'request.json')),bundle=read(path.join(d,'source-bundle.json')),scope=read(path.join(d,'source-only-scope.json')),canonical=fs.readFileSync(path.join(d,'canonical.bin'));
 assert.equal(sha(canonical),c.canonical_sha256);assert.equal(bundle.bundle_id,c.source_bundle_id);
 assert.equal(sha(fs.readFileSync(path.join(d,'request.json'))),c.request_sha256);
 assert.deepEqual(scope.ordered_section,bundle.ordered_section);
 assert.deepEqual(request.section_context.candidates,[]);assert.deepEqual(request.section_context.unresolved_references,[]);
 assert.equal(request.prompt_template.version,'1.4.0');
 const selected=scope.units.map(u=>{assert(bundle.ordered_section.source_unit_ids.includes(u.source_unit_id));assert.equal(canonical.subarray(u.start_byte,u.end_byte).toString('utf8'),u.text);return u;});
 const start=Math.min(...selected.map(u=>u.start_byte)),end=Math.max(...selected.map(u=>u.end_byte));
 const range=canonical.subarray(start,end).toString('utf8');
 const delivered=request.section_context.prior_source_evidence?.sources||[];
 for(const row of delivered){const index=bundle.ordered_section.source_unit_ids.indexOf(row.evidence.source_unit_id);assert(index>=0&&index<c.current_source_index);}
 checks.push({case_key:c.case_key,empty_candidate_history:true,full_canonical_scope_verified:true,scope_start_byte:start,scope_end_byte:end,scope_sha256:sha(Buffer.from(range)),page_furniture_present:/Table of Contents|-50-|\n60\n/i.test(range),antecedent_in_request:selected.filter(u=>u.source_unit_id!==c.current_source_unit_id).map(u=>({source_unit_id:u.source_unit_id,present:JSON.stringify(request.section_context).includes(u.source_unit_id)}))});
 for(const name of fs.readdirSync(d)){const f=path.join(d,name);assert(fs.lstatSync(f).isFile());files[path.relative(directory,f)]={sha256:sha(fs.readFileSync(f)),bytes:fs.statSync(f).size};}
}
files['prepared.json']={sha256:sha(fs.readFileSync(path.join(directory,'prepared.json'))),bytes:fs.statSync(path.join(directory,'prepared.json')).size};
const evaluator=path.join(root,'.extract-runs/continuation-profile210-prompt14-evaluator-only-20261019.json');
const result={schema:'continuation-private-preparation-verification/1',state:'PREPARED_NOT_DISPATCHED',files,evaluator_file:evaluator,evaluator_sha256:sha(fs.readFileSync(evaluator)),evaluator_not_model_input:true,preparation_script_sha256:sha(fs.readFileSync(path.join(__dirname,'prepare-continuation-profile210-requests.cjs'))),checks,provider_calls:0,acceptance:false,publication:false};
saveExclusive(path.join(directory,'verification.json'),result);console.log(JSON.stringify({files:Object.keys(files).length,checks},null,2));
