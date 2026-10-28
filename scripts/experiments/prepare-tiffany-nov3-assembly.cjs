'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../..'),at=n=>path.join(root,'.extract-runs',n),hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'),read=f=>JSON.parse(fs.readFileSync(f));
const execution=at('tiffany-nov3-reading-execution-20261019'),batch=path.join(execution,'batch-00'),request=read(path.join(batch,'request.json')),resultFile=path.join(batch,'generation.result.json');
const review={state:'REVIEWED',acceptance:false,request_id:request.request_id,result_sha256:hash(resultFile),reviewed_event_ids:request.event_ids,reviewer_kind:'AGENT_SOURCE_REVIEW',source_indices:[5,35,36,37,38],notes:[
 'Full source35–38 supports a single November3 meeting across the page break. The Board rejected the $120 proposal and instructed Farah to convey that position, while authorising further discussions for a higher price. No completed communication or termination of negotiations is asserted.',
 'One joint adviser summary references both exact jointly attributed records. It preserves no credible inbound interest since public disclosure and the qualified view that private equity was unlikely to exceed the proposal price. This is not presented as the Board rejection rationale.',
 'Attendance remains for portions. All previous relationship disclosures, engagement decisions, projection purpose and limitations, macroeconomic context, compensation targets and undisclosed adviser analyses remain in detail.',
 'The internal ref0253 classification explanation remains in raw generation. The source itself supports rejection with continued talks, not an inference that all negotiations ended. All191 other readings remain outside this replacement.'
],human_acceptance:false,publication:false};
const reviewFile=path.join(batch,'source-review.json');fs.writeFileSync(reviewFile,JSON.stringify(review,null,2)+'\n',{flag:'wx',mode:0o600});
const oldBasis=at('tiffany-centerview-generated-reading-20261019/basis.json'),oldReading=at('tiffany-centerview-clean-reading-20261019/reading.json');
const config={execution_directory:execution,execution_sha256:'a594a6fc9b4dfbb4df7cd3dffdcd6d3366570d358fea7bbe32bc41927f021e10',original_basis_file:oldBasis,original_basis_sha256:hash(oldBasis),original_reading_file:oldReading,original_reading_sha256:hash(oldReading),source_review_file:reviewFile,source_units_file:at('tiffany-centerview-generated-reading-20261019/source-units.json'),expected_replaced_count:1,destination:at('tiffany-nov3-generated-reading-20261019')};
const configFile=at('tiffany-nov3-reading-assembly-config-20261019.json');fs.writeFileSync(configFile,JSON.stringify(config,null,2)+'\n',{flag:'wx',mode:0o600});console.log(JSON.stringify({config_file:configFile}));
