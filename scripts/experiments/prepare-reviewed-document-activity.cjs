'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
async function prepare(config){
 const root=path.resolve(__dirname,'../..'),pins={},read=f=>{f=path.resolve(f);assert(fs.realpathSync(f).startsWith(path.join(root,'.extract-runs')+path.sep));const bytes=fs.readFileSync(f);pins[f]=crypto.createHash('sha256').update(bytes).digest('hex');return JSON.parse(bytes);};
 const saved=read(config.basis_file),reading=read(config.reading_file),proposal=read(config.proposal_file),checked=await require('./load-reviewed-correction-context.cjs').loadReviewedCorrectionContext(saved);
 const bundle=require('../../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory:path.resolve(config.source_directory)}),m=require('../../lib/server/combined-document-activity-review');
 const review=m.createReviewedDocumentActivity({basis:checked.basis,proposal,expected_proposal_id:config.expected_proposal_id,canonical_bytes:bundle.readCanonicalBytes()}),result=m.applyReviewedDocumentActivity({basis:checked.basis,reading,review});
 assert.deepEqual(result.basis.fact_account,saved.fact_account);assert.deepEqual(result.basis.event_account,saved.event_account);assert.deepEqual(result.reading.draft,reading.draft);
 const verify=()=>{checked.verify();for(const[f,h]of Object.entries(pins))assert.equal(crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'),h);};verify();
 const destination=path.resolve(config.destination);assert(destination.startsWith(path.join(root,'.extract-runs')+path.sep)&&!fs.existsSync(destination));fs.mkdirSync(destination,{mode:0o700});delete result.basis.draft_correction_input;
 const receipt={schema:'reviewed-document-activity-application/1',input_hashes:{...pins,...checked.input_hashes},review_id:review.review_id,parent_revision:reading.revision,revision:result.reading.revision,unchanged_event_count:reading.draft.events.length,discussion_contexts:proposal.rows.length,provider_calls:0,human_acceptance:false,publication:false};
 for(const[name,value]of Object.entries({...result,config,receipt}))require('./run-metsera-output-pilot.cjs').saveExclusive(path.join(destination,name+'.json'),value);verify();return receipt;
}
module.exports={prepare};if(require.main===module)prepare(JSON.parse(fs.readFileSync(process.argv[2]))).then(r=>console.log(JSON.stringify({revision:r.revision,review_id:r.review_id,events:r.unchanged_event_count,contexts:r.discussion_contexts,provider_calls:0}))).catch(e=>{console.error(e.stack);process.exitCode=1;});
