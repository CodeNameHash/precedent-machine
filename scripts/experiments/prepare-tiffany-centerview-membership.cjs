'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
async function prepare(){
 const root=path.resolve(__dirname,'../..'),at=n=>path.join(root,'.extract-runs',n),pins={},hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'),read=f=>{pins[f]=hash(f);return JSON.parse(fs.readFileSync(f));};
 const dir=at('tiffany-centerview-deferred-extension-20261019'),basis=read(path.join(dir,'basis.json')),extension=read(path.join(dir,'extension.json')),context=await require('./load-reviewed-correction-context.cjs').loadReviewedCorrectionContext(basis);
 const owner=basis.event_account.events.find(e=>e.event_id==='occurrence:046abc6120073634b4f8350061d170086ff3f58139019c34011a72c071f95333');assert(owner);assert.equal(extension.deferred_record_ids.length,1);
 const config=read(path.join(basis.correction_selection_directory,'config.json')),bundle=require('../../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory:config.product_directory}),canonical=bundle.readCanonicalBytes();
 const source_units=bundle.bundle.source_units.map((u,index)=>({index,source_unit_id:u.source_unit_id,text:canonical.subarray(u.start_byte,u.end_byte).toString('utf8')}));
 const request=require('../../lib/server/combined-event-grouping-generation').buildCombinedGroupingRequest({fact_account:basis.fact_account,source_account:basis.source_account,source_units,cases:[{case_id:'source-reviewed-oral-opinion-existing-meeting',record_ids:[owner.anchor.record_ref.record_id,...extension.deferred_record_ids],source_indices:[138]}],meeting_reference_policy:'VERIFIED_SELECTED_MEETING_OWNER_V2',draft_correction_input:context.basis.draft_correction_input});
 assert.equal(request.records.length,2);assert(request.records.every(r=>!r.required_unresolved));
 const verify=()=>{context.verify();for(const [f,h]of Object.entries(pins))assert.equal(hash(f),h);};verify();const destination=at('tiffany-centerview-membership-preparation-20261019');assert(!fs.existsSync(destination));fs.mkdirSync(destination,{mode:0o700});
 const receipt={schema:'retained-opinion-membership-preparation/1',request_id:request.request_id,input_hashes:{...pins,...context.input_hashes},existing_event_id:owner.event_id,record_ids:request.records.map(r=>r.record_ref.record_id),provider_calls:0,scope:'Only the oral opinion presentation may belong to the existing meeting. Subsequent written confirmation must remain subsequent, not written delivery during the meeting.',fact_acceptance:false,publication:false};
 for(const [name,value]of Object.entries({request,receipt}))fs.writeFileSync(path.join(destination,name+'.json'),JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});verify();return {request_id:request.request_id,records:2,provider_calls:0};
}
module.exports={prepare};if(require.main===module)prepare().then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.stack);process.exitCode=1;});
