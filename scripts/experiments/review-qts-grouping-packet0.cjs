'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const directory=path.resolve(__dirname,'../../.extract-runs/qts-corrected-grouping-preparation-20261019-v3-execution/packet-0');
const read=name=>JSON.parse(fs.readFileSync(path.join(directory,name))),sha=name=>crypto.createHash('sha256').update(fs.readFileSync(path.join(directory,name))).digest('hex');
const request=read('request.json'),converted=require('../../lib/server/combined-event-grouping-packet').convertRecordedGroupingPacket(read('response.json').output,
 {request,model_request:read('model-request.json'),reference_binding:read('reference-binding.json')});
assert.equal(converted.receipt.changes.length,1);assert.equal(converted.receipt.changes[0].operation,'REMOVE_DUPLICATE_EDGE_CITATION');
const reasons={
 '262911':'The source expressly dates initiation of the capital-funding exploration process to2018. It does not date each subsequent contact to initiation.',
 '8763cc':'The2018 outreach describes approximately30parties. Keep it aggregate, separate from the later population and from individual contacts.',
 '63283c':'The source expressly distinguishes discussions with approximately18of the contacted parties. No single meeting or invented participant list.',
 'c8f6ed':'Alinda alone expressed interest on acceptable terms. This is a disclosed position, not an agreed acquisition price or signing.',
 '8803d6':'The exact alias identifies Alinda Capital Partners. Identity context goes to its expressed-interest record, not a new event.',
 '7de5b3':'The cross-page sentence ends unconsolidated entity. February2019 dates the announcement, not a separate contribution execution.',
 '169455':'December11,2018 is the expressly stated Blackstone/Company meeting date. Later call and re-engagement stay separate.',
 '633691':'Expansion to broader capital opportunities is express during Alinda negotiations. Relative timing is retained without a specific date.',
 '130ec3':'The late2018–early2021 contact cohort partly differs from2018. No addition of the two approximately30counts.',
 '3b213c':'Periodic discussions describe an ongoing course, not one session or ownership of all subsequent NDAs.',
 '40a35a':'The source expressly places Blackstone representatives at the December11meeting. Exact typed owner retained.',
 'd28766':'The source expressly places Company representatives at the same December11meeting. Exact typed owner retained.',
 '164fc0':'Initial Blackstone discussions concerned relationships and did not progress until re-engagement. No continuous discussion throughout the gap.',
 '54a608':'February2019 follow-up call is expressly separate from December2018meeting. Day remains unknown.',
 'dc28d7':'September2020 re-engagement is stated. Date within month and communication form remain unknown.',
 'f9d0a7':'Most other discussions did not progress for disclosed general reasons. No individual party receives an inferred reason or rejection event.',
 '05d7bc':'Two others received information and additional discussions. Keep the broad period and unknown identities; no sum with NDA count.',
 '6de1d4':'Three parties signed NDAs with customary standstills. Blackstone is only a named subset; no common signing date or combined instrument.'
};
const decisions=converted.output.decisions.map(row=>{
 const record=request.records.find(item=>item.record_ref.record_id===row.record_id);
 const prefix=row.record_id.split(':')[1].slice(0,6),held=record.required_unresolved;
 assert(held||reasons[prefix]);if(held)assert.equal(row.disposition,'UNRESOLVED');
 return {decision_id:converted.validation.decision_bindings.find(item=>item.record_id===row.record_id).decision_id,
  record_id:row.record_id,state:held?'UNRESOLVED':'SUPPORTED',rationale:held?'Existing negative source-audit hold is retained. Grouping review does not clear it.':reasons[prefix]};
});
for(const [name,value]of Object.entries({'converted-output.json':converted.output,'converted-validation.json':converted.validation,'format-conversion.json':converted.receipt,
 'converted-result.json':{state:'REQUIRES_SEPARATE_SOURCE_REVIEW',request_id:request.request_id,validation_id:converted.validation.validation_id,
  conversion_id:converted.receipt.conversion_id,calls:1,additional_calls:0,original_failure_retained:true,fact_acceptance:false,publication:false}}))saveExclusive(path.join(directory,name),value);
const body={schema:'draft-grouping-source-review/1',state:'SOURCE_REVIEWED_NOT_ACCEPTED',request_id:request.request_id,
 validation_id:converted.validation.validation_id,selection:'FORMAT_CONVERSION',result_file:'converted-result.json',
 result_sha256:sha('converted-result.json'),decoded_output_sha256:sha('decoded-output.json'),selected_output_sha256:sha('converted-output.json'),
 conversion_sha256:sha('format-conversion.json'),original_failure_sha256:sha('failure.json'),reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',
 decisions,context_edges:converted.validation.context_edge_bindings.map(row=>({edge_id:row.edge_id,state:'SUPPORTED',rationale:'Exact Alinda alias supplies identity context to its expression of interest, with both endpoint quotations retained.'})),
 qualifications:['Aggregate activity groups are not individual timeline occurrences or event counts.','No NDA/discussion or outreach cohort counts are added.','All nine packet-specific negative holds remain unresolved.'],
 human_acceptance:false,fact_acceptance:false,publication:false};
saveExclusive(path.join(directory,'source-review.json'),{...body,review_id:contentId('draft-grouping-source-review',body)});
console.log(JSON.stringify({reviewed:decisions.length,held:decisions.filter(row=>row.state==='UNRESOLVED').length,conversion:converted.receipt.conversion_id,calls:0}));
