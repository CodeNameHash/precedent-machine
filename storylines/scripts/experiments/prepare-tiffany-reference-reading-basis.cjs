'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {loadReviewedCorrectionContext}=require('./load-reviewed-correction-context.cjs');
async function prepare(){
 const root=path.resolve(__dirname,'../..'),at=n=>path.join(root,'.extract-runs',n),pins={},hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
 const read=f=>{pins[f]=hash(f);return JSON.parse(fs.readFileSync(f));};
 const old=read(at('tiffany-oct28-detail-generated-reading-20261019/basis.json')),derived=read(at('tiffany-reference-reading-rebind-20261019/derivation.json')),basis=read(at('tiffany-negotiation-two-meeting-preparation-20261019/preparation.json'));
 const context=await loadReviewedCorrectionContext(basis),rebuilt=require('../../lib/server/reference-only-reading-rebind').rebindReferenceOnlyReading({original_request:derived.original_request,original_output:derived.original_output,request:derived.request,fact_account:basis.fact_account,draft_correction_input:context.basis.draft_correction_input});assert.deepEqual(rebuilt,derived);
 const id=derived.request.event_ids[0],original=old.selected_generations.find(g=>(g.event_ids||g.request.event_ids).includes(id));assert(original);assert.deepEqual(original.request,derived.original_request);assert.deepEqual(original.output,derived.original_output);
 const generations=old.selected_generations.map(g=>({...g,event_ids:(g.event_ids||g.request.event_ids).filter(e=>e!==id)})).filter(g=>g.event_ids.length);generations.push({request:derived.request,output:derived.output});
 assert.equal(generations.reduce((sum,g)=>sum+(g.event_ids||g.request.event_ids).length,0),192);
 const next={...old,selected_generations:generations,reference_only_reading_derivation:{file:at('tiffany-reference-reading-rebind-20261019/derivation.json'),sha256:pins[at('tiffany-reference-reading-rebind-20261019/derivation.json')],derivation_id:derived.derivation_id,original_generations_preserved:true}};
 const verify=()=>{context.verify();for(const [file,sha]of Object.entries(pins))assert.equal(hash(file),sha);};verify();
 const dir=at('tiffany-reference-rebound-reading-basis-20261019');assert(!fs.existsSync(dir));fs.mkdirSync(dir,{mode:0o700});for(const [name,value]of Object.entries({basis:next,'input-hashes':{...pins,...context.input_hashes}}))fs.writeFileSync(path.join(dir,name+'.json'),JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});verify();
 return {event_count:192,derived_event_count:1,provider_calls:0};
}
module.exports={prepare};if(require.main===module)prepare().then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.stack);process.exitCode=1;});
