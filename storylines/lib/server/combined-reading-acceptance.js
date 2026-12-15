'use strict';

const {createHash}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const {validateCombinedReadingGeneration}=require('./combined-reading-generation');

const SCHEMA='storylines-combined-reading-acceptance-inspection/1.0.0';
const EXPECTATIONS_SCHEMA='combined-reading-generation-manual-source-expectations/1';
const LAYERS=['TITLE','SUMMARY','DETAIL','FULL_EVENT'];
const TERM_LABELS=['STATUS','CONSIDERATION','CONDITION','EXCLUSIVITY','OTHER_TERM'];
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const text=value=>typeof value==='string'&&value.trim().length>0;
const clone=value=>structuredClone(value);
const sha=value=>createHash('sha256').update(value).digest('hex');
const digest=value=>sha(JSON.stringify(value));
const normalise=value=>value.toLowerCase().replace(/\s+/gu,' ').trim();
const unique=value=>new Set(value).size===value.length;
const exact=(value,keys)=>object(value)&&isDeepStrictEqual(Object.keys(value).sort(),[...keys].sort());
function fail(code){throw Error(`COMBINED_READING_ACCEPTANCE_${code}`);}
function verifyRequest(request) {
  if(!object(request)||!text(request.request_id))fail('REQUEST_INVALID');
  const {request_id,...body}=request;
  if(contentId('combined-reading-generation-request',body)!==request_id||!Array.isArray(request.source_units)
    ||!Array.isArray(request.events)||!Array.isArray(request.event_ids))fail('REQUEST_INVALID');
  const seen=new Set();
  for(const unit of request.source_units) {
    if(!Number.isSafeInteger(unit?.index)||unit.index<0||seen.has(unit.index)||!text(unit.text)
      ||sha(Buffer.from(unit.text,'utf8'))!==unit.text_sha256)fail('SOURCE_INVALID');
    seen.add(unit.index);
  }
}
function claimRows(event,layer) {
  const title=[{path:['title'],claim:event.title}];
  const summary=event.summary.map((claim,index)=>({path:['summary',index],claim}));
  const additional=Object.entries(event.detail).flatMap(([section,rows])=>rows.map((claim,index)=>({
    path:['detail',section,index],claim})));
  if(layer==='TITLE')return title;
  if(layer==='SUMMARY')return summary;
  // Summary claims are also retained in their named detail section by the reader.
  if(layer==='DETAIL')return [...summary,...additional];
  return [...title,...summary,...additional];
}

function inspectCombinedReadingAcceptance({request,output,expectations,baseline_request=request,wording_checks=[]}={}) {
  verifyRequest(request);verifyRequest(baseline_request);
  if(expectations?.schema!==EXPECTATIONS_SCHEMA||expectations.request_id!==baseline_request.request_id
    ||expectations.fact_acceptance!==false||expectations.human_review_state!=='NOT_REVIEWED'
    ||!Array.isArray(expectations.events)||!expectations.events.length)fail('EXPECTATIONS_INVALID');
  const originalSource=baseline_request.binding?.source_binding,currentSource=request.binding?.source_binding;
  if(!originalSource||!currentSource||originalSource.document_id!==currentSource.document_id
    ||originalSource.canonical_sha256!==currentSource.canonical_sha256
    ||!isDeepStrictEqual(originalSource.background_range,currentSource.background_range)
    ||!isDeepStrictEqual(originalSource.source_collection,currentSource.source_collection))fail('SOURCE_BINDING_CHANGED');
  const baselineUnits=new Map(baseline_request.source_units.map(unit=>[unit.index,unit]));
  const currentUnits=new Map(request.source_units.map(unit=>[unit.index,unit]));
  for(const [index,unit] of currentUnits)if(baselineUnits.has(index)&&!isDeepStrictEqual(unit,baselineUnits.get(index)))fail('SOURCE_CHANGED');
  const cases=new Map();
  for(const row of expectations.events) {
    if(!text(row?.event_id)||cases.has(row.event_id)||!baseline_request.event_ids.includes(row.event_id)
      ||!Array.isArray(row.source_indices)||!row.source_indices.length||!unique(row.source_indices)
      ||row.source_indices.some(index=>!Number.isSafeInteger(index)||!baselineUnits.has(index))
      ||!Array.isArray(row.expected)||!row.expected.length||row.expected.some(value=>!text(value)))fail('EXPECTATION_CASE_INVALID');
    cases.set(row.event_id,row);
  }
  if(!Array.isArray(wording_checks)||wording_checks.length>200)fail('WORDING_CHECK_INVALID');
  const checkIds=new Set();
  for(const check of wording_checks) {
    const selected=cases.get(check?.event_id);
    if(!exact(check,['id','event_id','expectation_indices','source_indices','layer','term_label','reference_concepts','all_of'])
      ||!text(check.id)||checkIds.has(check.id)||!selected||!LAYERS.includes(check.layer)
      ||(check.term_label!==null&&(!TERM_LABELS.includes(check.term_label)||check.layer!=='SUMMARY'))
      ||!Array.isArray(check.expectation_indices)||!check.expectation_indices.length||!unique(check.expectation_indices)
      ||check.expectation_indices.some(index=>!Number.isSafeInteger(index)||index<0||index>=selected.expected.length)
      ||!Array.isArray(check.source_indices)||!check.source_indices.length||!unique(check.source_indices)
      ||check.source_indices.some(index=>!selected.source_indices.includes(index))
      ||!Array.isArray(check.reference_concepts)||!check.reference_concepts.length
      ||!unique(check.reference_concepts)||check.reference_concepts.some(value=>!text(value))
      ||!Array.isArray(check.all_of)||!check.all_of.length||check.all_of.length>30)fail('WORDING_CHECK_INVALID');
    const sourceText=normalise(check.source_indices.map(index=>baselineUnits.get(index).text).join(' '));
    for(const alternatives of check.all_of) {
      if(!Array.isArray(alternatives)||!alternatives.length||!unique(alternatives)
        ||alternatives.some(value=>!text(value)||value.length>500||!sourceText.includes(normalise(value))))fail('WORDING_NOT_IN_FIXED_SOURCE');
    }
    checkIds.add(check.id);
  }
  let format={state:'PASS',error:null};
  try {validateCombinedReadingGeneration(output,request);}
  catch(error){format={state:'FAIL',error:error.message};}
  const requested=new Map(request.events.map(event=>[event.event_id,event]));
  const proposed=new Map(format.state==='PASS'?output.proposed_claims.map(event=>[event.event_id,event]):[]);
  const sourceIndices=new Map(request.source_units.map(unit=>[unit.source_unit_id,unit.index]));
  const evidenceUnits=new Map((request.evidence_bank||[]).map(span=>[span.evidence_span_id,sourceIndices.get(span.source_unit_id)]));
  const checks=wording_checks.map(check=>{
    const input=requested.get(check.event_id),event=proposed.get(check.event_id);
    const base={id:check.id,event_id:check.event_id,method:'SOURCE_LINKED_LITERAL_PRESENCE',layer:check.layer,
      expectation_indices:clone(check.expectation_indices),source_indices:clone(check.source_indices),
      establishes:'Only the required row, source-linked record and listed literal wording are present in this layer.'};
    const reason=format.state==='FAIL'?'FORMAT_VALIDATION_FAILED':!input?'EVENT_NOT_REQUESTED':
      check.source_indices.some(index=>!currentUnits.has(index))?'SOURCE_NOT_IN_CURRENT_REQUEST':null;
    if(reason)return {...base,state:'NOT_RUN',reason,matches:[],missing:[]};
    const owned=new Set(input.members.map(reference=>reference.record_ref.record_id));
    const rows=claimRows(event,check.layer).filter(({claim})=>{
      if(check.term_label!==null&&claim.term_label!==check.term_label)return false;
      const references=claim.references.filter(reference=>owned.has(reference.record_ref.record_id)
        &&check.reference_concepts.includes(reference.record_ref.concept_id));
      const cited=new Set(references.flatMap(reference=>reference.evidence_span_ids.map(id=>evidenceUnits.get(id))));
      return references.length>0&&check.source_indices.every(index=>cited.has(index));
    });
    const matches=rows.map(({claim,path})=>({path,text:claim.text,
      matched_groups:check.all_of.flatMap((alternatives,index)=>alternatives.some(value=>normalise(claim.text).includes(normalise(value)))?[index]:[])}));
    // Require one clause to carry the whole presence pattern. Other rows cannot supply a lost qualifier.
    const match=matches.find(row=>row.matched_groups.length===check.all_of.length);
    const closest=matches.reduce((best,row)=>!best||row.matched_groups.length>best.matched_groups.length?row:best,null);
    return {...base,state:match?'PASS':'FAIL',reason:match?null:rows.length?'REQUIRED_WORDING_NOT_PRESENT_TOGETHER':'REQUIRED_SOURCE_LINKED_ROW_MISSING',
      matches:match?[match]:matches,missing:match?[]:check.all_of.flatMap((alternatives,index)=>closest?.matched_groups.includes(index)?[]:
        [{group:index,alternatives:clone(alternatives)}])};
  });
  const sourceChecks=expectations.events.flatMap(row=>row.expected.map((expected,index)=>({
    event_id:row.event_id,expectation_index:index,expected,source_indices:clone(row.source_indices),state:'NOT_RUN',
    reason:!requested.has(row.event_id)?'EVENT_NOT_REQUESTED':'REQUIRES_SOURCE_MEANING_COMPARISON',
    required_review:'Compare complete claims with source for attribution, conditions, chronology, carried-forward terms, omissions and contradictions. Literal presence is not this review.'})));
  for(const id of request.event_ids)if(!cases.has(id))sourceChecks.push({event_id:id,expectation_index:null,expected:null,
    source_indices:[],state:'NOT_RUN',reason:'NO_FIXED_SOURCE_EXPECTATIONS',required_review:'Create source-grounded expectations and perform source comparison.'});
  const presentationState=checks.some(row=>row.state==='FAIL')?'FAIL':!checks.some(row=>row.state==='PASS')?'NOT_RUN':
    checks.some(row=>row.state==='NOT_RUN')?'PARTIAL':'PASS';
  const body={schema:SCHEMA,request_id:request.request_id,baseline_request_id:baseline_request.request_id,
    output_sha256:digest(output??null),expectations_sha256:digest(expectations),wording_checks_sha256:digest(wording_checks),
    format_validation:format,presentation:{state:presentationState,checks},
    source_comparison:{state:'NOT_RUN',checks:sourceChecks},human:{state:'NOT_REVIEWED'},fact_acceptance:false,
    acceptance:{state:'NOT_ESTABLISHED',next_action:format.state==='FAIL'?'CORRECT_FORMAT':presentationState==='FAIL'?'CORRECT_PRESENTATION':'COMPARE_SOURCE_MEANING'}};
  return {inspection_id:contentId('combined-reading-acceptance-inspection',body),...body};
}

module.exports={inspectCombinedReadingAcceptance};
