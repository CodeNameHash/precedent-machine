'use strict';

const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {prepareBroaderBatch}=require('./prepare-metsera-broader-batch.cjs');
const {windowManifest}=require('./prepare-metsera-extraction-diagnostic.cjs');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');

const REVISION='combined-origin-and-context/1';
const RULES=`PROPOSAL ORIGIN AND DISTINCT POSITIONS
Emit bid.proposal only for terms expressly offered or indicated by the prospective buyer. A target-authored counterproposal or requested improvement is negotiation.event with the target as position_owner. Preserve the recipient in actors and the disclosed position, the complete economics and applicable separate consideration-calculation records. Do not also emit target terms as a buyer proposal. Unknown authorship does not qualify for the buyer-offer series. Bidder identity is not proof of sender identity. These instructions make this distinction explicit; older saved outputs are not automatically reclassified.
Keep distinct disclosed positions independently searchable: an economic/reverse-fee position and a clinical-data exclusivity request require separate negotiation records when they express distinct requests. Preserve links to the same proposal without inventing agreement. Preserve literal currency notation; a bare amount without currency notation is not USD by inference. Requested, agreed, directed and completed actions remain distinct. Preserve attribution and conditions, including unless, even if, expected, and subject to. This same origin/attribution distinction must be checked in later source review.`;

const range=(first,last)=>Array.from({length:last-first+1},(_,i)=>first+i);
const DEFINITIONS=[
  {id:'counterproposal-origin',indices:range(65,68),owned_indices:range(65,68)},
  {id:'september-first-meeting',indices:range(83,87),owned_indices:range(83,87)},
  {id:'september-offer-second-meeting',indices:range(84,90),owned_indices:range(88,90)},
  {id:'september-opinions-signing',indices:range(84,94),owned_indices:range(91,94)}
];

function prepareCombinedBatch({root=path.resolve(__dirname,'../..')}={}) {
  const base=prepareBroaderBatch({root});
  const sourceUnits=[],groupMap=new Map();
  for(const window of base.windows) {
    for(const unit of window.source_units)sourceUnits[unit.sequence_index]=unit;
    for(const group of window.section_manifest.structural_groups)groupMap.set(group.structural_group_id,group);
  }
  const projection={sourceUnits,structuralGroups:[...groupMap.values()]};
  const windows=DEFINITIONS.map(definition=>({...definition,...windowManifest(projection,definition.indices)}));
  return {...base,schema:'metsera-combined-batch-inputs/1',execution_authority:'BEN_COMBINED_PLAN_20260913',
    request_revision:REVISION,origin_rules:RULES,windows,planned_calls:{batch_extraction:4},
    first_pass_input:'SOURCE_ONLY_NO_OLD_FACTS_OR_DRAFT',fact_acceptance:false};
}

function combinedRequest(experiment,windowId,makeBatchRequest) {
  if(experiment.request_revision!==REVISION||experiment.origin_rules!==RULES)throw Error('COMBINED_REVISION_INVALID');
  const window=experiment.windows.find(row=>row.id===windowId);
  if(!window)throw Error('COMBINED_WINDOW_UNKNOWN');
  const owned=new Set(window.owned_indices);
  const request=makeBatchRequest(experiment,windowId);
  request.request_revision=REVISION;
  request.instructions+=`\n${RULES}\nSOURCE OWNERSHIP\nEach group has extraction_role OWNED or CONTEXT_ONLY. CONTEXT_ONLY groups supply exact evidence and chronology only. Return those groups in order with no candidates or unresolved references, and member_coverage entries with state PARTIAL and empty concept_ids. This means no independent extraction was attempted there, not that their facts are absent. Do not re-emit their meetings or proposals. OWNED groups must capture all applicable disclosed facts, using preceding source context as needed. Preserve unresolved references to candidates outside the same group; never fabricate their IDs. Later comparison links actual outputs. If a continuation in an OWNED group completes a statement begun in context, capture the completed fact in the owned group with both supporting passages.`;
  request.groups=request.groups.map(group=>{
    const ownership=group.source_units.map(unit=>owned.has(unit.sequence_index));
    if(ownership.some(Boolean)&&!ownership.every(Boolean))throw Error('COMBINED_PARTIAL_GROUP_OWNERSHIP');
    return {...group,extraction_role:ownership.every(Boolean)?'OWNED':'CONTEXT_ONLY'};
  });
  return request;
}

function validateCombinedOutput(experiment,windowId,output,makeBatchRequest,validateBatchOutput) {
  const request=combinedRequest(experiment,windowId,makeBatchRequest);
  const normalized=validateBatchOutput(experiment,windowId,output);
  request.groups.forEach((group,index)=>{
    if(group.extraction_role!=='CONTEXT_ONLY')return;
    const row=output.group_outputs[index].output;
    if(row.candidates.length||row.unresolved_references.length
      ||row.member_coverage.some(member=>member.state!=='PARTIAL'||member.concept_ids.length)) {
      throw Error('COMBINED_CONTEXT_EMITTED_FACTS');
    }
  });
  return normalized;
}

if(require.main===module) {
  const inputs=prepareCombinedBatch();
  const directory=path.resolve(__dirname,'../../.extract-runs/extraction-combined-20260913');
  if(process.argv[2]==='--save') {
    fs.mkdirSync(directory,{recursive:true,mode:0o700});
    saveExclusive(path.join(directory,'inputs.json'),inputs);
  } else if(process.argv.length>2)throw Error('COMBINED_ARGUMENT_INVALID');
  console.log(JSON.stringify({revision:REVISION,sha256:createHash('sha256').update(JSON.stringify(inputs)).digest('hex'),
    windows:inputs.windows.map(({id,indices,owned_indices})=>({id,indices,owned_indices})),provider_calls:0}));
}

module.exports={REVISION,RULES,DEFINITIONS,prepareCombinedBatch,combinedRequest,validateCombinedOutput};
