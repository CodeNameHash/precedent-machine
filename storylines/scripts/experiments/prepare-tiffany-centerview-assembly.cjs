'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..'),at=n=>path.join(root,'.extract-runs',n),hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'),read=f=>JSON.parse(fs.readFileSync(f));
const execution=at('tiffany-centerview-reading-execution-20261019'),batch=path.join(execution,'batch-00'),request=read(path.join(batch,'request.json')),resultFile=path.join(batch,'generation.result.json');
const review={state:'REVIEWED',acceptance:false,request_id:request.request_id,result_sha256:hash(resultFile),reviewed_event_ids:request.event_ids,reviewer_kind:'AGENT_SOURCE_REVIEW',source_indices:[138],notes:[
 'The full canonical October28 meeting passage supports all statements. Centerview gave an oral opinion, subsequently confirmed by delivery of a written opinion dated October28. No written delivery time during the meeting is asserted.',
 'The complete Centerview conclusion retains the as-of date, assumptions, procedures, matters considered, scope qualifications and excluded-shares exception. Goldman remains context and retains its different Parent-and-affiliates exception.',
 'The management forecast discussion, counsel topics, merger and settlement approvals, execution authority, recommendation, special meeting and Section203 conditions match the complete passage. No undisclosed agreement terms are invented.',
 'All191 other readings remain outside the one-event replacement. Original generation and source checks remain retained. This review is not human acceptance.'
],human_acceptance:false,publication:false};
const reviewFile=path.join(batch,'source-review.json');assert(!fs.existsSync(reviewFile));fs.writeFileSync(reviewFile,JSON.stringify(review,null,2)+'\n',{flag:'wx',mode:0o600});
const oldBasis=at('tiffany-negotiation-generated-reading-20261019/basis.json'),oldReading=at('tiffany-negotiation-clean-reading-20261019/reading.json');
const config={execution_directory:execution,execution_sha256:'ac91ca54f5dee9aed3b04b69d32502ff354bb4f7e2530ad38b494073b48201c2',original_basis_file:oldBasis,original_basis_sha256:hash(oldBasis),original_reading_file:oldReading,original_reading_sha256:hash(oldReading),source_review_file:reviewFile,source_units_file:at('tiffany-negotiation-generated-reading-20261019/source-units.json'),expected_replaced_count:1,destination:at('tiffany-centerview-generated-reading-20261019')};
const configFile=at('tiffany-centerview-reading-assembly-config-20261019.json');fs.writeFileSync(configFile,JSON.stringify(config,null,2)+'\n',{flag:'wx',mode:0o600});console.log(JSON.stringify({config_file:configFile,source_review_file:reviewFile}));
