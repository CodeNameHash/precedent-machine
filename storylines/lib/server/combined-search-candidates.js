'use strict';

const {contentId}=require('../storylines/phase0-analysis');
const {mentionsExactPartyName}=require('../storylines/ordinary-analysis-search');
const {QUESTION,buildCombinedSearchMeaningRequest}=require('./combined-search-meaning');

const PROFILE='BOARD_PROPOSAL_ASSESSMENT';
const CORE_CONCEPTS=['governance.decision','adviser.advice'];
const COMMUNICATION_CONCEPTS=['contact.event','negotiation.event'];
const COMMUNICATION_TERMS=['reject','insufficient','inadequate','board'];
const ACTOR_FIELDS={
  'governance.decision':['decision_body'], 'adviser.advice':['adviser'],
  'process.material_event':['actors'], 'contact.event':['actors'],
  'negotiation.event':['position_owner'], 'bid.proposal':['bidder']
};
const fail=code=>{throw Error(`COMBINED_SEARCH_CANDIDATES_${code}`);};
const text=value=>typeof value==='string'&&value.trim().length>0;
const normal=value=>value.trim().toLocaleLowerCase('en-US');
const strings=value=>typeof value==='string'?[value]:Array.isArray(value)?value.flatMap(strings)
  :value&&typeof value==='object'?Object.entries(value).filter(([key])=>!key.endsWith('_reference')&&!key.endsWith('_references')).flatMap(([,v])=>strings(v)):[];

function matchesCandidateParty(record,filter=null) {
  if(filter===null)return true;
  if(!filter||Object.keys(filter).sort().join(',')!=='mode,value'||!text(filter.value)||filter.value.length>300
    ||!['EXACT_ACTOR','SUBJECT_OR_PARTICIPANT'].includes(filter.mode))fail('PARTY_FILTER_INVALID');
  if(filter.mode==='EXACT_ACTOR')return (ACTOR_FIELDS[record.record_ref.concept_id]||[])
    .flatMap(field=>strings(record.value[field])).some(value=>normal(value)===normal(filter.value));
  return strings(record.value).some(value=>mentionsExactPartyName(value,filter.value));
}

function prepareCombinedSearchCandidates({index,profile=PROFILE,question=QUESTION,party_filter=null,neighbour_radius=1}={}) {
  if(profile!==PROFILE||!Number.isInteger(neighbour_radius)||neighbour_radius<0||neighbour_radius>2)fail('PROFILE_INVALID');
  matchesCandidateParty({record_ref:{concept_id:''},value:{}},party_filter);
  const full=buildCombinedSearchMeaningRequest({index,question});
  const events=new Map(full.events.map(e=>[e.event_id,e]));
  const owners=new Map();
  for(const event of full.events)for(const id of event.member_record_ids)owners.set(id,event.event_id);
  const isCore=record=>CORE_CONCEPTS.includes(record.record_ref.concept_id)
    ||record.record_ref.concept_id==='process.material_event'
      &&strings(record.value.actors).some(value=>/\bboard\b/i.test(value));
  const core=full.records.filter(isCore),coreSources=new Set(core.flatMap(r=>r.source_indices));
  const reasons=new Map();
  for(const record of full.records) {
    const id=record.record_ref.record_id,why=[];
    if(isCore(record))why.push('CODED_DECISION_OR_ADVICE_OR_BOARD_ASSESSMENT');
    if(COMMUNICATION_CONCEPTS.includes(record.record_ref.concept_id)) {
      if(record.source_indices.some(i=>coreSources.has(i)))why.push('COMMUNICATION_SHARES_SOURCE_WITH_CORE_RECORD');
      const valueText=strings(record.value).join(' ').toLocaleLowerCase('en-US');
      const terms=COMMUNICATION_TERMS.filter(term=>valueText.includes(term));
      if(terms.length)why.push(`LITERAL_COMMUNICATION_TERMS:${terms.join(',')}`);
    }
    if(why.length&&matchesCandidateParty(record,party_filter))reasons.set(id,why);
  }
  const selectedEvents=new Set(),included=new Set(reasons.keys());
  for(const id of reasons.keys()) {
    const owner=owners.get(id);
    if(!owner||selectedEvents.has(owner))continue;
    selectedEvents.add(owner);
    const event=events.get(owner);
    for(const ref of [...event.member_record_ids,...event.context_record_ids])included.add(ref);
  }
  const selectedRecords=full.records.filter(r=>included.has(r.record_ref.record_id));
  const cited=new Set(selectedRecords.flatMap(r=>r.source_indices));
  const sourceIndices=new Set(cited);
  for(const i of cited)for(let delta=-neighbour_radius;delta<=neighbour_radius;delta++) {
    if(i+delta>=0&&i+delta<full.source_units.length)sourceIndices.add(i+delta);
  }
  const evidenceIds=new Set(selectedRecords.flatMap(r=>r.evidence_span_ids));
  const selection={profile,question,party_filter,party_filter_scope:'SEED_RECORDS_ONLY_OWNER_AND_CONTEXT_ARE_NOT_PARTY_MATCHES',
    actor_semantics:'Exact stored actor or position-owner value, case-insensitive; no alias or representative expansion.',
    subject_or_participant_semantics:'Literal complete-name mention in stored non-reference values; not proof of actor status.',
    rules:{core_concepts:CORE_CONCEPTS,board_assessment_basis:'BOARD_WORD_IN_TYPED_ACTORS',
      communication_concepts:COMMUNICATION_CONCEPTS,communication_terms:COMMUNICATION_TERMS,
      communication_source_join:'SHARED_SOURCE_UNIT_WITH_ANY_CORE_RECORD',context_owner_expansion:'SEED_OWNERS_ONLY_EXPLICIT_CONTEXT_RETAINED',neighbour_radius},
    seed_matches:[...reasons].map(([record_id,basis])=>({record_id,basis})),
    unowned_seed_record_ids:[...reasons.keys()].filter(id=>!owners.has(id)),
    cited_source_indices:[...cited].sort((a,b)=>a-b),neighbour_source_indices:[...sourceIndices].filter(i=>!cited.has(i)).sort((a,b)=>a-b),
    omitted_record_count:full.records.length-selectedRecords.length,omitted_event_count:full.events.length-selectedEvents.size,
    omitted_source_indices:full.source_units.filter(s=>!sourceIndices.has(s.index)).map(s=>s.index),
    semantic_check:'NOT_RUN',embeddings_run:false,model_calls:0,completeness:'NOT_ESTABLISHED'};
  const primary={schema:'combined-search-candidate-context/1',question,bindings:full.bindings,
    instruction:'Candidate preparation only. No semantic search has run. Original source controls; coded records and membership are proposed. Preserve conditions, negation, attribution and dates. A party filter selects seed records, not every record in the complete owner/context. If this scope cannot answer the question, use the separately available raw Background fallback; do not turn no candidate into not disclosed.',
    selection,events:full.events.filter(e=>selectedEvents.has(e.event_id)),records:selectedRecords,
    evidence:full.evidence.filter(e=>evidenceIds.has(e.evidence_span_id)),source_units:full.source_units.filter(s=>sourceIndices.has(s.index)),
    source_examination:'NOT_RUN',fact_acceptance:false,human_review:'NOT_REVIEWED'};
  const fallback={schema:'combined-search-raw-background-fallback/1',question,bindings:full.bindings,
    instruction:'Original Background only. Not a coded event match or confirmed answer. No actor, owner, date or rejection classification is inferred. Examine before concluding that the answer is absent.',
    source_units:full.source_units,semantic_check:'NOT_RUN',source_examination:'NOT_RUN',fact_acceptance:false,human_review:'NOT_REVIEWED'};
  const body={schema:'combined-search-candidate-preparation/1',full_request_id:full.request_id,
    primary,fallback,provider_calls:0,semantic_check:'NOT_RUN',fact_acceptance:false};
  return {...body,preparation_id:contentId('combined-search-candidate-preparation',body)};
}

module.exports={PROFILE,CORE_CONCEPTS,COMMUNICATION_TERMS,matchesCandidateParty,prepareCombinedSearchCandidates};
