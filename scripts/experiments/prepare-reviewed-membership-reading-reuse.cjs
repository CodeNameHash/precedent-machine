'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
async function prepare(config){
 const root=path.resolve(__dirname,'../..'),local=path.join(root,'.extract-runs'),hashes={},sha=b=>crypto.createHash('sha256').update(b).digest('hex');
 const read=f=>{f=path.resolve(f);assert(fs.realpathSync(f).startsWith(local+path.sep));const b=fs.readFileSync(f);hashes[f]=sha(b);return JSON.parse(b);};
 const old=read(config.original_basis_file),basis=read(config.basis_file);
 const checked=await require('./load-reviewed-correction-context.cjs').loadReviewedCorrectionContext(basis);
 const sourceConfig=read(path.join(basis.correction_selection_directory,'config.json'));
 const bundle=require('../../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory:sourceConfig.product_directory});
 const source_units=bundle.bundle.source_units.map((s,index)=>({...s,index})),canonical_bytes=bundle.readCanonicalBytes(),derivations=[];
 assert(new Set(config.events.map(e=>e.event_id)).size===config.events.length);
 for(const item of config.events){
  const rows=old.original_generations.filter(g=>(g.event_ids||g.request.event_ids).includes(item.event_id));assert.equal(rows.length,1);const prior=rows[0];
  const request=require('../../lib/server/combined-reading-generation').buildCombinedReadingGenerationRequest({...checked.basis,source_units,canonical_bytes,event_ids:[item.event_id]});
  const before=prior.request.events.find(e=>e.event_id===item.event_id),after=request.events[0],known=new Set([...before.members,...before.context].map(r=>r.record_ref.record_id));
  const added_record_ids=[...after.members,...after.context].map(r=>r.record_ref.record_id).filter(id=>!known.has(id));
  const body={schema:'reviewed-reading-membership-rebind/1',original_request_id:prior.request.request_id,original_output_id:contentId('reviewed-reading-original-output',prior.output),request_id:request.request_id,
   event_ids:[item.event_id],added_record_ids,rationale:item.rationale,reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false,fact_acceptance:false};
  const review={review_id:contentId('reviewed-reading-membership-rebind',body),...body};
  derivations.push(require('../../lib/server/reviewed-reading-membership-rebind').rebindReviewedReadingMembership({original_request:prior.request,original_output:prior.output,request,review,expected_review_id:review.review_id}));
 }
 const verify=()=>{checked.verify();for(const[f,h]of Object.entries(hashes))assert.equal(sha(fs.readFileSync(f)),h);};verify();
 const destination=path.resolve(config.destination);assert(destination.startsWith(local+path.sep));assert.equal(fs.realpathSync(path.dirname(destination)),path.dirname(destination));assert(!fs.existsSync(destination));fs.mkdirSync(destination,{mode:0o700});
 for(const [name,value]of Object.entries({config,derivations,'input-hashes':{...hashes,...checked.input_hashes}}))fs.writeFileSync(path.join(destination,name+'.json'),JSON.stringify(value)+'\n',{flag:'wx',mode:0o600});verify();
 return {destination,events:config.events.map(e=>e.event_id),provider_calls:0};
}
module.exports={prepare};
if(require.main===module)prepare(JSON.parse(fs.readFileSync(process.argv[2]))).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.stack);process.exitCode=1;});
