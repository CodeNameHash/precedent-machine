'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
function prepare(destination){
  assert(!fs.existsSync(destination));
  const file='.extract-runs/tiffany-meeting-discussion-generated-reading-20261019/basis.json',bytes=fs.readFileSync(file),basis=JSON.parse(bytes);
  const bundle=loadLocalSourceBundle({directory:'.extract-runs/tiffany-selected-audit-source-package-20261019'}),canonical=bundle.readCanonicalBytes();
  const units=bundle.bundle.source_units.slice(29,33).map((u,i)=>({...u,index:i+29}));
  for(const u of units)assert.equal(canonical.subarray(u.start_byte,u.end_byte).toString('utf8'),u.text);
  const event_id='occurrence:595c8108dde9be75977f020e75d093de393dafeccb142d7b64592195271070c1';
  const event=basis.event_account.events.find(e=>e.event_id===event_id);assert(event);
  const first_sentence=units[3].text.slice(0,units[3].text.indexOf(' During the remainder'));
  assert(first_sentence.endsWith('concerning the Company.'));
  const current_records=[event.anchor,...event.members,...event.context].map(r=>basis.fact_account.records.find(f=>f.record_ref.record_id===r.record_ref.record_id));assert(current_records.every(Boolean));
  const phrases=['macroeconomic environment','trading multiples','market perceptions'];
  const existing=basis.fact_account.records.filter(r=>phrases.some(p=>JSON.stringify(r.record.value).includes(p))).map(r=>r.record_ref);
  assert.equal(existing.length,0);
  const output={schema:'saved-continuation-repair-case/1',basis_file:file,basis_sha256:crypto.createHash('sha256').update(bytes).digest('hex'),analysis_snapshot_id:basis.source_origin_snapshot.analysis_snapshot_id,
    fact_account_id:basis.fact_account.account_id,event_id,anchor:event.anchor,source_units:units,
    intervening_source_units_retained:true,source_gaps:units.slice(0,-1).map((u,i)=>({start_byte:u.end_byte,end_byte:units[i+1].start_byte,text:canonical.subarray(u.end_byte,units[i+1].start_byte).toString('utf8')})),
    exact_continuation:first_sentence,current_records,current_claims:event.claims.map(c=>({text:c.text,references:c.references})),matching_selected_records:existing,
    missing_topic:'Discussion also covered the current macroeconomic environment, luxury sector, trading multiples and current market perceptions concerning the Company.',
    limits:['This is the October 28 management and adviser meeting, not a Board meeting or decision.','The remainder-of-week work and repeated consultation is separate activity, not part of the single meeting.','All four source units remain supplied; page furniture is not silently removed.','No new extraction, fact acceptance or preview change has occurred.'],provider_calls:0,fact_acceptance:false,publication:false};
  require('./run-metsera-output-pilot.cjs').saveExclusive(destination,output);
  assert.deepEqual(JSON.parse(fs.readFileSync(destination)),output);return {file:destination,event_id,provider_calls:0};
}
module.exports={prepare};
if(require.main===module)console.log(JSON.stringify(prepare(process.argv[2])));
