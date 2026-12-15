'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createRegisteredMeaningAnswerRuntime}=require('../lib/server/registered-combined-meaning-answer');
const {createRegisteredCombinedReadingSearchRuntime}=require('../lib/server/registered-combined-reading-search');
const {selectionOf,METSERA_COMBINED_READING_DOCUMENTS_20261017:registration}=require('../lib/server/registered-combined-reading-runtime');
test('current reader serves the seven checked findings without changing prose or promoting withheld finding',async()=>{
  const selection=selectionOf(registration),metadata=await createRegisteredCombinedReadingSearchRuntime().metadata(selection);
  const input=require('../scripts/experiments/prepare-current-metsera-meaning-answer.cjs').loadCheckedInputs({directory:process.cwd()});
  const answer=await createRegisteredMeaningAnswerRuntime().answer(selection,{index:metadata.indexId,example:'board-proposal-reasons'});
  assert.equal(answer.findings.length,7);assert.equal(answer.withheld_findings.length,1);assert.equal(answer.withheld_findings[0].id,'m003');
  for(const finding of answer.findings){
    const original=input.checked_result.output.findings.find(row=>row.id===finding.id);
    assert.equal(finding.decision.text,original.decision.text);
    assert.equal(finding.proposal.text,original.proposal.label);
    for(const field of ['reasons','conditions'])assert.deepEqual(finding[field].map(row=>row.text),original[field].map(row=>row.text));
    assert(finding.owning_event.href.includes('reading_revision='+registration.reading_revision));
    assert(finding.source_passages.length);
  }
  assert.equal(answer.delivery.provider_calls,0);assert.equal(answer.fact_acceptance,false);
  assert.equal(answer.lineage.dependencies.cited_context_additions.length,1);
  assert.equal(answer.lineage.dependencies.cited_context_additions[0].event_id,'occurrence:763d6ea701a701ed1ed7ceb1c46d2503259c3f6cc5ccbca3540f196eeeb8ac3e');
  const supplement=answer.supplemental_findings[0];
  assert.equal(answer.supplemental_findings.length,1);assert.equal(supplement.kind,'RELATED_ASSESSMENT');
  assert.equal(supplement.origin,'AGENT_SOURCE_REVIEW');assert.match(supplement.qualification,/not an express rejection/);
  assert.deepEqual(supplement.source_passages.map(row=>row.source_index),[89,90]);
  assert(supplement.claim.owning_events[0].href.includes('reading_revision='+registration.reading_revision));
  assert.equal(supplement.claim.record_refs[0].record_id,'candidate:bdc02a0de7481e80f0bbea14179e4d3ac7d7f6967a5bead7ae8530528edea321');
  const {SavedMeaningAnswerResult,validateSavedAnswer}=require('../components/storylines/SavedMeaningAnswer');
  assert.equal(validateSavedAnswer(answer,{...metadata,readingRevision:registration.reading_revision,requestContext:selection}),answer);
  const html=require('react-dom/server').renderToStaticMarkup(require('react').createElement(SavedMeaningAnswerResult,{answer,styles:{}}));
  assert.match(html,/Related Board assessment, not an express rejection/);
  assert.match(html,/no realistic prospect/);
  for(const passage of supplement.source_passages)assert(html.includes(require('react-dom/server').renderToStaticMarkup(require('react').createElement('blockquote',null,passage.text))));
  assert(Buffer.byteLength(JSON.stringify(answer))<250000);
});
