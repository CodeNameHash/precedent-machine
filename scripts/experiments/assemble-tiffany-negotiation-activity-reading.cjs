'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
async function assemble(){
 const root=path.resolve(__dirname,'../..'),at=n=>path.join(root,'.extract-runs',n),pins={},read=f=>{const bytes=fs.readFileSync(f);pins[f]=crypto.createHash('sha256').update(bytes).digest('hex');return JSON.parse(bytes);};
 const oldDir=at('tiffany-nov21-generated-reading-20261019'),extensionDir=at('tiffany-negotiation-activity-extension-20261019'),old=read(path.join(oldDir,'basis.json')),prior=read(path.join(oldDir,'reading.json')),basis=read(path.join(extensionDir,'basis.json')),extension=read(path.join(extensionDir,'extension.json'));
 assert.deepEqual(extension.changed_event_ids,[]);assert.deepEqual(extension.new_event_ids,[]);
 const checked=await require('./load-reviewed-correction-context.cjs').loadReviewedCorrectionContext(basis),generations=old.selected_generations||old.original_generations,source_units=read(path.join(oldDir,'source-units.json'));
 const bundle=require('../../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory:at('tiffany-selected-audit-source-package-20261019')});
 const reference_limitations=require('../../lib/server/combined-reference-limitations').buildCombinedReferenceLimitations({snapshot:basis.source_origin_snapshot,fact_account:basis.fact_account,source_units:bundle.bundle.source_units.map((s,index)=>({...s,index})),canonical_bytes:bundle.readCanonicalBytes(),draft_correction_input:checked.basis.draft_correction_input});
 assert(!old.meeting_kind_review);
 const reading=require('../../lib/server/combined-generated-reading-adapter').createCombinedGeneratedReading({...checked.basis,reference_limitations,generations,source_units,source_origin_snapshot:basis.source_origin_snapshot,selected_bid_reference_policy:basis.event_account.selected_bid_reference_policy});
 const normalise=v=>typeof v==='string'&&v.startsWith('combined-event-claim:')?'ACCOUNT_BOUND_CLAIM_ID':Array.isArray(v)?v.map(normalise):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,normalise(x)])):v;
 assert.equal(reading.draft.events.length,192);assert.deepEqual(normalise(reading.draft.events),normalise(prior.draft.events));
 for(const event of old.event_account.events){const next=reading.event_account.events.find(e=>e.event_id===event.event_id);assert(next);for(const key of ['anchor','members','context','membership_checks'])assert.deepEqual(next[key],event[key]);assert.equal(next.claims.length,event.claims.length);for(const[i,claim]of event.claims.entries())for(const key of ['text','references','checks'])assert.deepEqual(next.claims[i][key],claim[key]);}
 const verify=()=>{checked.verify();for(const[f,h]of Object.entries(pins))assert.equal(crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'),h);};verify();
 const destination=at('tiffany-negotiation-activity-generated-reading-20261019');assert(!fs.existsSync(destination));fs.mkdirSync(destination,{mode:0o700});
 const saved={...basis,reference_limitations,event_account:reading.event_account,source_index:reading.source_index,layout:reading.layout,selected_generations:generations,original_generations:generations,presentation_corrections:old.presentation_corrections||[]};delete saved.draft_correction_input;
 const receipt={schema:'unchanged-reading-source-activity-rebind/1',input_hashes:{...pins,...checked.input_hashes},revision:reading.revision,events:192,reused_event_count:192,changed_event_ids:[],new_event_ids:[],source_activity_unassigned:true,provider_calls:0,human_acceptance:false,publication:false};
 for(const[name,value]of Object.entries({basis:saved,reading,'source-units':source_units,receipt}))require('./run-metsera-output-pilot.cjs').saveExclusive(path.join(destination,name+'.json'),value);verify();return {destination,revision:reading.revision,events:192,reused_event_count:192};
}
module.exports={assemble};if(require.main===module)assemble().then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.stack);process.exitCode=1;});
