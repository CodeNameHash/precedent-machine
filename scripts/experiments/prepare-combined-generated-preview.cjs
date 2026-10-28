'use strict';

const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const {prepareMetseraEventAccount}=require('./prepare-metsera-event-account.cjs');
const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const {normaliseCombinedReadingPresentation}=require('../../lib/server/combined-reading-presentation-normalisation');
const {createCombinedGeneratedReading}=require('../../lib/server/combined-generated-reading-adapter');
const ROOT=path.resolve(__dirname,'../..'),RUNS=path.join(ROOT,'.extract-runs');
const DIRECTORY=path.join(RUNS,'combined-generated-preview-opening-20260913');
const hash=value=>createHash('sha256').update(value).digest('hex');

async function prepare({save=false}={}) {
  const inputs=[];
  function read(directory,file) {
    const filename=path.join(RUNS,directory,file),bytes=fs.readFileSync(filename);
    inputs.push({path:path.relative(ROOT,filename),sha256:hash(bytes),bytes:bytes.length});return JSON.parse(bytes);
  }
  const account=await prepareMetseraEventAccount();
  const opening='combined-reading-generation-opening-batch-20260913';
  const request=read(opening,'request.json'),raw=read(opening,'generation.decoded.json').output;
  const expectations=read(opening,'source-expectations.json');
  if(expectations.request_id!==request.request_id||!expectations.frozen_before_call||expectations.provided_to_model)throw Error('EXPECTATION_BINDING_INVALID');
  const canonical=loadLocalSourceBundle({directory:path.join(RUNS,'combined-product-metsera-20260913')}).readCanonicalBytes();
  if(hash(canonical)!==account.fact_account.source_binding.canonical_sha256)throw Error('CANONICAL_SOURCE_CHANGED');
  for(const unit of account.source_units)if(!Buffer.from(unit.text).equals(canonical.subarray(unit.start_byte,unit.end_byte)))throw Error('SOURCE_TEXT_CHANGED');
  for(const unit of request.source_units) {
    const exact=account.source_units[unit.index];
    if(!exact||['source_unit_id','text','start_byte','end_byte'].some(key=>unit[key]!==exact[key]))throw Error('REQUEST_SOURCE_CHANGED');
  }
  const corrected=normaliseCombinedReadingPresentation({request,output:raw});
  const first='combined-reading-generation-20260913',aug='combined-reading-generation-aug17-20260913';
  const boards='combined-reading-generation-boards-repair-20260913',firstBoard='combined-reading-generation-first-board-corrected-20260913';
  const firstRequest=read(first,'request.json'),boardRequest=read(boards,'request.json');
  const generations=[{request:firstRequest,output:read(first,'generation.result.json').output,event_ids:firstRequest.event_ids.slice(0,3)},
    {request:read(aug,'request.json'),output:read(aug,'generation.result.json').output},
    {request:boardRequest,output:read(boards,'generation.result.json').output,event_ids:[boardRequest.event_ids[0],boardRequest.event_ids[2]]},
    {request:read(firstBoard,'request.json'),output:read('combined-reading-first-board-summary-repair-20260913','generation.successor.json')},
    {request,output:corrected.output}];
  const held=[];
  const displayable=generations.map(generation=>({...generation,event_ids:(generation.event_ids||generation.request.event_ids).filter(eventId=>{
    const prior=generation.request.events.find(event=>event.event_id===eventId),current=account.event_account.events.find(event=>event.event_id===eventId);
    const differences=['anchor','members','context'].filter(field=>!isDeepStrictEqual(prior[field],current?.[field]));
    if(!differences.length)return true;
    held.push({event_id:eventId,request_id:generation.request.request_id,reason:'SELECTED_MEMBERSHIP_CHANGED',
      output_sha256:hash(JSON.stringify(generation.output)),differences:differences.map(field=>({field,prior:prior[field],current:current?.[field]}))});
    return false;
  })})).filter(generation=>generation.event_ids.length);
  const reading=createCombinedGeneratedReading({...account,generations:displayable});
  if(reading.draft.events.length+held.length!==17||!isDeepStrictEqual(reading.event_account.unassigned_fact_refs,account.event_account.unassigned_fact_refs))throw Error('GENERATED_COVERAGE_INVALID');
  const audit={schema:'combined-generated-opening-source-audit/1',type:'AGENT_SOURCE_AUDIT_NOT_HUMAN_ACCEPTANCE',
    request_id:request.request_id,output_sha256:hash(JSON.stringify(corrected.output)),expectations_sha256:hash(JSON.stringify(expectations)),
    source_indices:[0,1,2,3],source_units:request.source_units,format:corrected.validation,
    event_checks:corrected.output.proposed_claims.map((event,index)=>({event_id:event.event_id,source_indices:index<2?[0]:index<9?[1]:[2,3],
      state:'NO_MATERIAL_ERROR_IDENTIFIED_IN_AGENT_SOURCE_COMPARISON',
      finding:index===0?'Recurring strategic reviews remain potential transactions. No discrete meeting, start date or completed sale is asserted.':
        index===1?'Periodic conversations remain undated and do not invent counterparties or individual participants.':
        index===2?'The 2024 to September 2025 period and Pfizer plus Parties 1 to 6 are preserved without asserting continuous activity.':
        index<9?'The named signing and exact date match source 1. Express standstill absence and subsequent access to certain diligence materials are retained, without assigning access to the signing date.':
        'The Board receives a proposal copy and later regular updates, not a new meeting or approval. The earlier proposal retains non-binding status, cash form, aggregate amount and per-share value.'})),
    remaining_checks:{full_deal_source_comparison:'NOT_RUN',human_acceptance:'NOT_REVIEWED'},
    limitations:['This audit covers these ten generated events against sources 0–3, not all 95 units or all retained records.',
      'The role conversion changes presentation only. It does not establish meaning accuracy.',
      `The separate preview remains a partial generated sample with ${reading.draft.events.length} displayed events and ${held.length} held event.`],fact_acceptance:false};
  const files=[__filename,require.resolve('../../lib/server/combined-reading-presentation-normalisation'),
    require.resolve('../../lib/server/combined-generated-reading-adapter'),require.resolve('../../lib/server/combined-lawyer-reading-draft'),
    require.resolve('../../lib/server/combined-event-account'),require.resolve('../../lib/server/combined-reading-generation')];
  const basis={schema:'combined-generated-preview-basis/1',inputs,dependencies:files.map(file=>({path:path.relative(ROOT,file),sha256:hash(fs.readFileSync(file))})),
    fact_account_id:account.fact_account.account_id,input_event_account_id:account.event_account.event_account_id,
    generated_event_account_id:reading.event_account.event_account_id,preview_revision:reading.revision,
    requested_generated_events:17,displayed_events:reading.draft.events.length,held_events:held,
    retained_events:reading.event_account.events.length,source_units:account.source_units.length,
    generation_lineage:reading.generation_lineage,source_semantics:'NOT_CHECKED',human_review_state:'NOT_REVIEWED',fact_acceptance:false,
    selected_as_product_preview:false,authored_reading_claims_used:false};
  if(save) {
    fs.mkdirSync(DIRECTORY);
    for(const [filename,value]of Object.entries({'normalised-generation.json':corrected.output,'presentation-receipt.json':corrected.receipt,
      'source-audit.json':audit,'generated-reading.json':reading,'source-units.json':account.source_units,'basis.json':basis}))saveExclusive(path.join(DIRECTORY,filename),value);
  }
  return {directory:DIRECTORY,...basis,role_changes:corrected.receipt.changes.length,agent_source_audit_events:audit.event_checks.length};
}
if(require.main===module)prepare({save:process.argv.includes('--save')}).then(value=>console.log(JSON.stringify(value))).catch(error=>{console.error(error);process.exitCode=1;});
module.exports={prepare,DIRECTORY};
