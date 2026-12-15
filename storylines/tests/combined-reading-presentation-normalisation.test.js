'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {createHash}=require('node:crypto');
const {inspectLawyerReadingDraft}=require('../lib/storylines/lawyer-reading-draft');
const {normaliseCombinedReadingPresentation}=require('../lib/server/combined-reading-presentation-normalisation');
const directory=path.resolve(__dirname,'../.extract-runs/combined-reading-generation-opening-batch-20260913');
const available=fs.existsSync(path.join(directory,'generation.decoded.json'));
function saved() {
  return {request:JSON.parse(fs.readFileSync(path.join(directory,'request.json'))),
    output:JSON.parse(fs.readFileSync(path.join(directory,'generation.decoded.json'))).output};
}
test('saved opening batch changes only one ordinary display role and retains the raw failure',{skip:!available},()=>{
  const input=saved(),before=structuredClone(input),result=normaliseCombinedReadingPresentation(input);
  assert.deepEqual(input,before);assert.equal(result.receipt.changes.length,1);
  assert.equal(result.output.proposed_claims[0].summary[0].card_role,'EVENT_POINT');
  assert.equal(result.receipt.original_format_failure,'COMBINED_READING_GENERATION_CARD_ROLE_INVALID');
  assert.equal(result.receipt.source_semantics,'NOT_CHECKED');assert.equal(result.receipt.fact_acceptance,false);
  const restored=structuredClone(result.output);restored.proposed_claims[0].summary[0].card_role='BOARD_POINT';
  assert.deepEqual(restored,input.output);
  assert.equal(normaliseCombinedReadingPresentation({request:input.request,output:result.output}).receipt.changes.length,0);
});
test('determinations, terms, stale references and proposal transformations are never normalised',{skip:!available},()=>{
  for(const mutate of [
    input=>{input.output.proposed_claims[0].summary[0].card_role='BOARD_DETERMINATION';},
    input=>{input.output.proposed_claims[0].summary[0].detail_section='decisions';},
    input=>{input.output.proposed_claims[0].summary[0].term_label='CONDITION';},
    input=>{input.output.proposed_claims[0].summary[0].references[0].record_ref.selected_revision_id='stale';},
    input=>{input.output.proposed_claims[0].summary[0].card_role='PROPOSAL_TERM';input.output.proposed_claims[0].summary[0].term_label='CONSIDERATION';},
  ]) {
    const input=saved();mutate(input);assert.throws(()=>normaliseCombinedReadingPresentation(input));
  }
});
test('an owned meeting record prevents a generic-anchor display conversion',{skip:!available},()=>{
  const input=saved();input.request.events[0].members.push({record_ref:{concept_id:'meeting.occurrence'},evidence_span_ids:[]});
  delete input.request.request_id;input.request.request_id=contentId('combined-reading-generation-request',input.request);
  input.output.request_id=input.request.request_id;
  assert.throws(()=>normaliseCombinedReadingPresentation(input));
});
const previewDirectory=path.resolve(__dirname,'../.extract-runs/combined-generated-preview-opening-20260913');
test('saved separate preview retains exact failed output lineage, all sources and the held event',{skip:!fs.existsSync(path.join(previewDirectory,'basis.json'))},()=>{
  const read=file=>JSON.parse(fs.readFileSync(path.join(previewDirectory,file)));
  const basis=read('basis.json'),reading=read('generated-reading.json'),sources=read('source-units.json');
  assert.equal(reading.draft.events.length,16);assert.equal(sources.length,95);
  assert.deepEqual(inspectLawyerReadingDraft(reading.draft,95),[]);
  assert.equal(basis.held_events.length,1);assert.equal(basis.selected_as_product_preview,false);
  const held=basis.held_events[0];
  assert(!reading.draft.events.some(event=>event.id===held.event_id));
  assert.equal(reading.event_account.events.find(event=>event.event_id===held.event_id).claims.length,0);
  assert.deepEqual(read('normalised-generation.json'),normaliseCombinedReadingPresentation(saved()).output);
  assert.deepEqual(read('presentation-receipt.json'),normaliseCombinedReadingPresentation(saved()).receipt);
  for(const input of basis.inputs)assert.equal(createHash('sha256').update(fs.readFileSync(path.resolve(__dirname,'..',input.path))).digest('hex'),input.sha256);
  assert.equal(read('source-audit.json').type,'AGENT_SOURCE_AUDIT_NOT_HUMAN_ACCEPTANCE');
  assert.equal(read('source-audit.json').remaining_checks.full_deal_source_comparison,'NOT_RUN');
});
