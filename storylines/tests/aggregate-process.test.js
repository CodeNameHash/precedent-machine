'use strict';
const { skipWithoutLocalRun } = require('./helpers/local-artefacts');
const test = require('node:test'), assert = require('node:assert/strict');
const { prepare } = require('../scripts/experiments/run-qts-aggregate-development.cjs');
const { AGGREGATE_PROCESS_PROFILE: profile, CONCEPT, validateAggregateProcessValue }
  = require('../lib/storylines/phase2-aggregate-process-profile');
const { PROPOSAL_RESPONSE_PROCESS_PROFILE: old } = require('../lib/storylines/phase2-proposal-response-profile');
const { getProcessProfileDefinition, isKnownProcessConceptForProfile, validateProcessValueForProfile, processOccurrenceProjectionForProfile }
  = require('../lib/storylines/process-profile-runtime');
const { modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');
const { createAggregateProcessReading, searchAggregateProcessReading } = require('../lib/server/aggregate-process-reading');
const { createCodexCliModelProvider } = require('../lib/storylines/codex-cli-model-provider');
const React = require('react'), { renderToStaticMarkup } = require('react-dom/server');
require.extensions['.css'] = module => { module.exports = {}; };
const { LawyerProcessView } = require('../components/storylines/LawyerProcessView');

function fixture() {
  const request=structuredClone(prepare().parent);request.extraction_profile=structuredClone(profile);
  request.request_digest=modelRequestDigest(request);
  const values=[{activity_kind:'NDA',activity_description:'Non-disclosure agreements with three parties including Blackstone',
    reported_count:3,count_unit:'PARTIES',count_qualifier:'EXACT',period:'between late 2019 and early 2021',
    known_participants:['Blackstone'],conditions:['These non-disclosure agreements contained customary standstill restrictions.',
      'None of these non-disclosure agreements contained a “don’t-ask don’t-waive provision.”']},
  {activity_kind:'INFORMATION_AND_DISCUSSIONS',activity_description:'Shared information and engaged in additional discussions with two others',
    reported_count:2,count_unit:'PARTIES',count_qualifier:'EXACT',period:'between late 2019 and early 2021',known_participants:[],conditions:[]}];
  const candidates=values.map(value=>({concept_id:CONCEPT,value,quotation:request.source_unit.text,
    field_evidence:Object.fromEntries(Object.keys(value).map(key=>[key,{origin:'CURRENT_EVIDENCE',evidence_span_ids:[]}]))}));
  return {request,output:{candidates,unresolved_references:[],proposed_coverage:{state:'PARTIAL',concept_ids:[CONCEPT]}}};
}
test('new opt-in profile preserves every older concept and never treats aggregate periods as dates',(t)=>{
  if (skipWithoutLocalRun(t, '.extract-runs/qts-blackstone-2021-evaluation-first-pass-source-v1')) return;
  for(const [key,value]of Object.entries(old.concepts))assert.deepEqual(profile.concepts[key],value);
  assert.equal(old.concepts[CONCEPT],undefined);
  assert.equal(getProcessProfileDefinition(profile),profile);
  const f=fixture(),candidate=f.output.candidates[0];
  assert.deepEqual(validateProcessValueForProfile(profile,CONCEPT,candidate.value),candidate.value);
  assert.equal(isKnownProcessConceptForProfile(old,CONCEPT),false);
  assert.equal(processOccurrenceProjectionForProfile(profile,candidate).event_anchor,null);
  let calls=0;const provider=createCodexCliModelProvider({transport:async()=>{calls++;throw Error('forbidden');}});
  assert(provider.describeRequestIdentity(f.request).request_digest);assert.equal(calls,0);
});
test('count qualifiers and participant subsets cannot become invented precise totals',(t)=>{
  if (skipWithoutLocalRun(t, '.extract-runs/qts-blackstone-2021-evaluation-first-pass-source-v1')) return;
  const original=fixture().output.candidates[0].value;
  for(const value of [{...original,reported_count:null},{...original,reported_count:1},
    {...original,count_qualifier:'UNKNOWN'},{...original,reported_count:-1},
    {...original,reported_count:2.5},{...original,known_participants:['Blackstone','A','B','C']}]) {
    if(value.reported_count===1) value.known_participants=['Blackstone','A'];
    assert.throws(()=>validateAggregateProcessValue(CONCEPT,value));
  }
  const unknown={...original,reported_count:null,count_qualifier:'UNKNOWN'};
  assert.deepEqual(validateAggregateProcessValue(CONCEPT,unknown),unknown);
  for(const count_qualifier of ['APPROXIMATE','AT_LEAST','AT_MOST'])assert.equal(validateAggregateProcessValue(CONCEPT,{...original,count_qualifier}).count_qualifier,count_qualifier);
  const sparse={...original,conditions:new Array(1)};sparse.conditions.extra='x';assert.throws(()=>validateAggregateProcessValue(CONCEPT,sparse));
});
test('source-bound aggregate reading is summary-only and searchable without a five-party total',(t)=>{
  if (skipWithoutLocalRun(t, '.extract-runs/qts-blackstone-2021-evaluation-first-pass-source-v1')) return;
  const f=fixture(),reading=createAggregateProcessReading(f);
  assert.deepEqual(reading.events,[]);assert.equal(reading.process_summaries.length,2);
  assert.equal(reading.total_unique_parties,null);
  assert.equal(reading.process_summaries[0].known_participants_scope,'NAMED_SUBSET_NOT_COMPLETE_ROSTER');
  assert.equal(searchAggregateProcessReading(reading,'standstill').length,1);
  assert.equal(searchAggregateProcessReading(reading,'2 PARTIES').length,1);
  const render=(processSummaryReading,readingRevision=reading.reading_id)=>renderToStaticMarkup(React.createElement(LawyerProcessView,{draft:{events:[]},selections:[],processSummaryReading,readingRevision}));
  const html=render(reading);
  assert.equal(render(reading,'another-reading'),'');
  const badQualifier=structuredClone(reading);badQualifier.process_summaries[0].value.count_qualifier='INVALID';
  assert.equal(render(badQualifier),'');
  const badSource=structuredClone(reading);badSource.source_units[0].source_unit_id='other-source';
  assert.equal(render(badSource),'');
  for(const patch of [{reported_count:-1},{reported_count:'999'},{count_unit:null},{conditions:null}]){
    const invalid=structuredClone(reading);Object.assign(invalid.process_summaries[0].value,patch);assert.equal(render(invalid),'');
  }
  assert(html.includes('<blockquote>'));assert(!html.includes('<button'));
  for(const text of ['Source-reported totals','3 parties','2 parties','late 2019','Blackstone','standstill','don’t-ask','Groups can overlap'])assert(html.includes(text),text);
  assert(!html.includes('5 parties'));assert(!html.includes('NDA entries'));
  const wrong=structuredClone(f);wrong.request.source_unit.text+=' changed';wrong.request.request_digest=modelRequestDigest(wrong.request);
  assert.throws(()=>createAggregateProcessReading(wrong),/SOURCE_INVALID/);
  const stale=structuredClone(reading);stale.process_summaries[0].value.reported_count=5;
  assert.throws(()=>searchAggregateProcessReading(stale,'parties'),/READING_INVALID/);
  const borrowed=structuredClone(f);borrowed.output.candidates[0].field_evidence.reported_count.origin='PRIOR_CONTEXT';
  assert.throws(()=>createAggregateProcessReading(borrowed),/FIELD_SUPPORT_INVALID/);
});
module.exports={fixture};
