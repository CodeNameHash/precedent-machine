'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
async function prepare(){
 const root=path.resolve(__dirname,'../..'),at=n=>path.join(root,'.extract-runs',n),pins={},read=f=>{const bytes=fs.readFileSync(f);pins[f]=crypto.createHash('sha256').update(bytes).digest('hex');return JSON.parse(bytes);};
 const saved=read(at('tiffany-drafting-document-preview-20261019/basis.json')),reading=read(at('tiffany-drafting-document-preview-20261019/reading.json')),checked=await require('./load-reviewed-correction-context.cjs').loadReviewedCorrectionContext(saved);
 const expected_review_ids=['combined-document-activity-review:056df01071049709a2ef4f78c22401782bd3bc4f25f92751841462062130df9b'];
 const result=require('../../lib/server/combined-document-activity-review').applyReviewedActivityPeriods({basis:checked.basis,reading,expected_review_ids});assert.deepEqual(result.basis.fact_account,saved.fact_account);assert.deepEqual(result.basis.event_account,saved.event_account);assert.deepEqual(result.reading.draft,reading.draft);
 const verify=()=>{checked.verify();for(const[f,h]of Object.entries(pins))assert.equal(crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'),h);};verify();const destination=at('tiffany-activity-periods-reading-20261019');assert(!fs.existsSync(destination));fs.mkdirSync(destination,{mode:0o700});delete result.basis.draft_correction_input;
 for(const[name,value]of Object.entries({...result,receipt:{schema:'checked-activity-period-display/1',input_hashes:{...pins,...checked.input_hashes},expected_review_ids,parent_revision:reading.revision,revision:result.reading.revision,unchanged_events:192,periods:2,counts_changed:false,party_assignment:false,provider_calls:0,human_acceptance:false,publication:false}}))require('./run-metsera-output-pilot.cjs').saveExclusive(path.join(destination,name+'.json'),value);verify();return {destination,revision:result.reading.revision,events:192,periods:2,provider_calls:0};
}
module.exports={prepare};if(require.main===module)prepare().then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.stack);process.exitCode=1;});
