'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {loadReviewedCorrectionContext}=require('./load-reviewed-correction-context.cjs');
async function prepare(){
 const root=path.resolve(__dirname,'../..'),at=n=>path.join(root,'.extract-runs',n),pins={};
 const hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'),read=f=>{pins[f]=hash(f);return JSON.parse(fs.readFileSync(f));};
 const basis=read(at('tiffany-negotiation-reading-preparation-20261019/preparation.json')),old=read(at('tiffany-oct28-detail-generated-reading-20261019/basis.json'));
 const id='occurrence:796dc83aa3562d08bebb4595fae4393717c7962ccafbf6a777f6123bf6c4f6bb',generation=old.selected_generations.find(g=>(g.event_ids||g.request.event_ids).includes(id));assert(generation);
 const config=read(path.join(basis.correction_selection_directory,'config.json')),bundle=require('../../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory:config.product_directory}),context=await loadReviewedCorrectionContext(basis);
 const request=require('../../lib/server/combined-reading-generation').buildCombinedReadingGenerationRequest({source_account:basis.source_account,fact_account:basis.fact_account,event_account:basis.event_account,source_units:bundle.bundle.source_units.map((r,index)=>({...r,index})),canonical_bytes:bundle.readCanonicalBytes(),event_ids:[id],reference_limitations:basis.reference_limitations});
 const result=require('../../lib/server/reference-only-reading-rebind').rebindReferenceOnlyReading({original_request:generation.request,original_output:generation.output,request,fact_account:basis.fact_account,draft_correction_input:context.basis.draft_correction_input});
 const verify=()=>{context.verify();for(const [file,sha]of Object.entries(pins))assert.equal(hash(file),sha);};verify();
 const dir=at('tiffany-reference-reading-rebind-20261019');assert(!fs.existsSync(dir));fs.mkdirSync(dir,{mode:0o700});
 for(const [name,value]of Object.entries({derivation:result,'input-hashes':{...pins,...context.input_hashes}}))fs.writeFileSync(path.join(dir,name+'.json'),JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});verify();
 return {derivation_id:result.derivation_id,event_id:id,provider_calls:0,claim_text_changed:false};
}
module.exports={prepare};if(require.main===module)prepare().then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.stack);process.exitCode=1;});
