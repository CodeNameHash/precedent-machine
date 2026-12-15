'use strict';
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const {expandGroupingResolutionRecordHandles,assembleReviewedCombinedGrouping}=require('../../lib/server/combined-event-grouping-generation');
const {DIRECTORY}=require('./run-metsera-aug11-grouping.cjs');
const read=name=>JSON.parse(fs.readFileSync(path.join(DIRECTORY,name)));
const save=(name,value)=>saveExclusive(path.join(DIRECTORY,name),value);
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
function review() {
  const request=read('request.json'),parsed=read('parsed.json'),basis=read('basis.json'),frozen=read('frozen.json');
  for(const [file,key] of [['request.json','request_sha256'],['basis.json','basis_sha256'],['expected-cases.json','evaluation_sha256'],
    ['model-request.json','model_request_sha256'],['reference-binding.json','reference_binding_sha256']])
    if(hash(fs.readFileSync(path.join(DIRECTORY,file)))!==frozen[key])throw Error('AUG11_REVIEW_INPUT_CHANGED');
  const conversion=expandGroupingResolutionRecordHandles(parsed.output,{request,model_request:read('model-request.json'),reference_binding:read('reference-binding.json')});
  const validation=conversion.validation.grouping_validation,groupingRequest=conversion.validation.grouping_request;
  const auditRows=[
    ['174a2f03',[14,16],'The source labels Pfizer’s proposal separately and locates the additional-value statements in connected conversations. Proposal terms are not the conversation itself.'],
    ['7f36ddf5',[16],'The proposal also indicated the voting/support agreements were a condition to signing. This is a proposal component, not an executed agreement.'],
    ['663593c3',[14,18],'The source labels Party2’s separate proposal and describes connected conversations separately. Its stated cash/stock mix and contingent maximum remain unchanged.'],
    ['e368651e',[18],'The proposal included a draft exclusivity agreement through the stated time. A proposed term belongs to this offer; it does not establish entered exclusivity.'],
    ['18e55bbf',[18],'The free-standing business unit is expressly a proposed post-closing term of Party2’s proposal, not an accomplished reorganisation.'],
    ['4fd15ebe',[12,13],'The series of Party2 conversations precedes Metsera outreach through the express continuation Following those conversations. Keep the series separate without inventing individual conversations.'],
    ['eb043dcc',[12,13],'Metsera and advisers contacted other parties after Party2’s indicated intention. This separately disclosed outreach remains separate and conditional on those parties intending to propose.'],
    ['d18910d5',[16],'The stated up-to39 total comprises34cash plus up-to5contingent cash with milestones/deadlines. This is the Pfizer offer economics, not a separate calculation action.'],
    ['2554f126',[16],'Pfizer’s additional-value constraint is attributed to conversations in connection with submission. The source does not establish their timing relative to submission or incorporate them into the written terms.'],
    ['1ebe17af',[16,18],'The source expressly defines the collective label using both offers. Naming context may be reused for both proposals. It is not a third offer or chronology event; the selected partial list remains unchanged.'],
    ['36a750ba',[18],'The up-to90 total comprises45 in unspecified cash/stock mix plus up-to45contingent in unspecified mix with clinical milestones and no specific deadlines. This belongs to Party2’s proposal.'],
    ['03269c0a',[18],'The source attributes pre-emptive intent, no expected meaningful improvement and willingness to engage only for short-timeframe execution to conversations. Keep these connected communications separate with their conditions.']
  ];
  const audit=new Map(auditRows.map(([prefix,source_indices,rationale])=>{
    const matches=request.records.filter(r=>r.record_ref.record_id.startsWith('candidate:'+prefix));if(matches.length!==1)throw Error('AUG11_AUDIT_RECORD_CHANGED');
    return [matches[0].record_ref.record_id,{source_indices,rationale}];
  }));
  const sourceReviewBody={schema:'combined-event-grouping-source-review/1',validation_id:validation.validation_id,request_id:groupingRequest.request_id,
    reviewer_kind:'AGENT_SOURCE_REVIEW',provider_run_id:null,decisions:validation.decision_bindings.map(binding=>{
      const decision=validation.output.decisions.find(d=>d.record_id===binding.record_id),checked=audit.get(binding.record_id);if(!checked)throw Error('AUG11_AUDIT_COVERAGE');
      return {decision_id:binding.decision_id,state:'SUPPORTED',rationale:checked.rationale,evidence:decision.evidence,
        context_links:decision.context_anchor_record_ids.map(anchor_record_id=>({anchor_record_id,state:'SUPPORTED',rationale:checked.rationale}))};
    }),human_review:'NOT_REVIEWED',fact_acceptance:false};
  const source_review={...sourceReviewBody,review_id:contentId('combined-event-grouping-source-review',sourceReviewBody)};
  const prepared=assembleReviewedCombinedGrouping({...basis,validation,request:groupingRequest,source_review});
  const resolutionAudits=conversion.validation.reference_resolution_bindings.map(binding=>{
    const row=conversion.output.reference_resolutions.find(r=>r.unresolved_reference_id===binding.unresolved_reference_id);
    const collective=row.target_field==='member_bid_references';
    const expected=collective?['174a2f03','663593c3']:['4fd15ebe'];
    if(row.state!=='PROPOSED_TARGETS'||row.proposed_target_record_refs.length!==expected.length
      ||expected.some(prefix=>!row.proposed_target_record_refs.some(ref=>ref.record_id.startsWith('candidate:'+prefix))))throw Error('AUG11_REFERENCE_AUDIT_TARGET_CHANGED');
    return {...binding,state:'SUPPORTED_PROPOSAL_NOT_SELECTED',source_indices:collective?[16,18]:[12,13],evidence:row.evidence,
      rationale:collective?'Source18 expressly names Party2 and Pfizer as the August11 Proposals, and source16 identifies the Pfizer record. The proposal preserves the original one-member selected value and does not accept completeness.'
        :'Following those at the end of source12 continues as conversations in source13. The target is the earlier Party2 indication. A related-event reference links two separate actions, not ownership.',
      selected_value_unchanged:true,reference_list_complete:false};
  });
  const independent={schema:'metsera-aug11-independent-source-audit/1',request_id:request.request_id,validation_id:conversion.validation.validation_id,
    original_format_state:'FAILED_SCALAR_RECORD_REFS',conversion:conversion.receipt,ownership_source_review_id:source_review.review_id,
    records:validation.output.decisions.map(d=>({record_id:d.record_id,state:'SUPPORTED',...audit.get(d.record_id)})),reference_resolutions:resolutionAudits,
    source_count:request.source_units.length,record_count:request.records.length,source_reading:'ALL_7_COMPLETE_SUPPLIED_PASSAGES',
    outcomes:{event_count:prepared.event_account.events.length,owned_records:prepared.event_account.events.reduce((n,e)=>n+e.members.length,0),
      context_only_records:validation.output.decisions.filter(d=>d.disposition==='CONTEXT').map(d=>d.record_id),
      no_board_meeting_in_scope:true,later_board_membership:'NOT_TESTED',selected_fact_mutations:0,selected_preview_mutations:0},
    model_usage:parsed.usage,elapsed_ms:read('transport.json').elapsed_ms,provider_calls:1,reviewer_kind:'AGENT_SOURCE_REVIEW',provider_run_id:null,human_review:'NOT_REVIEWED',fact_acceptance:false};
  save('expanded-output.json',conversion.output);save('format-conversion-receipt.json',conversion.receipt);save('expanded-validation.json',conversion.validation);
  save('source-review.json',source_review);save('reviewed-preparation.json',prepared);save('independent-source-audit.json',independent);
  save('review-provenance.json',{module:__filename,module_sha256:hash(fs.readFileSync(__filename)),
    grouping_module_sha256:hash(fs.readFileSync(require.resolve('../../lib/server/combined-event-grouping-generation'))),
    original_final_sha256:hash(fs.readFileSync(path.join(DIRECTORY,'final.txt'))),request_sha256:frozen.request_sha256,
    source_review_id:source_review.review_id,validation_id:conversion.validation.validation_id,event_account_id:prepared.event_account.event_account_id,
    changed_original_artifacts:false,provider_calls:0,human_review:false,fact_acceptance:false});
  return {event_account_id:prepared.event_account.event_account_id,...independent.outcomes,reference_resolution_proposals:resolutionAudits.length,
    changed_ref_representation_count:conversion.receipt.changes.length,source_review_id:source_review.review_id};
}
module.exports={review};
if(require.main===module){if(process.argv.length!==2)throw Error('No arguments.');try{console.log(JSON.stringify(review()));}catch(e){console.error(e.stack);process.exitCode=1;}}
