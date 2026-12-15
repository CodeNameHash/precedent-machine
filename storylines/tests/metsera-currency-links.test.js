'use strict';
const { skipWithoutLocalRun } = require('./helpers/local-artefacts');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {replay}=require('../scripts/experiments/replay-metsera-currency-links.cjs');
test('sequential saved-output replay refuses isolated raw-paragraph reference instead of inventing a prior candidate',async(t)=>{
  if (skipWithoutLocalRun(t, '.extract-runs/metsera-currency-development-execution-20261018')) return;
  const file='.extract-runs/metsera-currency-development-execution-20261018/party2/response.json';
  const before=fs.readFileSync(file),output=JSON.parse(before).output;
  const replayed=await replay();
  assert.equal(replayed.live_model_calls,0);
  assert.equal(replayed.result.status,'partial');
  assert.equal(replayed.run.failure.message,'CONTEXT_FIELD_SUPPORT_INVALID');
  const partyRequest=replayed.requests.at(-1);
  const pfizer=Object.values(replayed.run.unit_results).flatMap(unit=>unit.candidates)
    .find(candidate=>candidate.concept_id==='bid.proposal'&&candidate.value.bidder==='Pfizer');
  assert(pfizer);
  assert(partyRequest.section_context.candidates.some(candidate=>candidate.candidate_id===pfizer.candidate_id));
  const collective=output.candidates.find(candidate=>candidate.concept_id==='bid.collective_offer_label');
  const historicalSpan=collective.value.member_bid_references.find(reference=>reference.evidence_span_id).evidence_span_id;
  assert.notEqual(historicalSpan,pfizer.evidence.evidence_span_id);
  assert(!JSON.stringify(partyRequest.section_context).includes(historicalSpan));
  assert.equal(replayed.run.unit_results[partyRequest.source_unit.source_unit_id],undefined);
  assert.deepEqual(fs.readFileSync(file),before);
});
