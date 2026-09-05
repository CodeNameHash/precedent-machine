const test = require('node:test');
const assert = require('node:assert/strict');

const {
  BID_EXTRACTION_PROFILE,
  createPhase1AAnalysis
} = require('../lib/storylines/phase1a-analysis');
const { createModelProvider, createRecordedReplayProvider } = require('../lib/storylines/phase1a-model-provider');
const { createReleasedSharedSourceCore } = require('../lib/storylines/released-shared-source-core');
const { charRangeToByteRange, sha256 } = require('../lib/storylines/utf8-coordinates');

const METSERA_PROXY_URL = 'https://www.sec.gov/Archives/edgar/data/2040807/000119312525242494/d53787ddefm14a.htm';
const BID_QUOTATION = 'Representatives of Pfizer conveyed that Pfizer would increase its proposal to acquire Metsera so that it would pay up to $70.00 per share of Metsera common stock, consisting of (i) $47.50 in cash, plus (ii) one non-tradeable CVR representing the right to receive up to $22.50 in cash; which had a risk-adjusted net present value of $54.66 per share, as calculated by Goldman Sachs, and $54.76, as calculated by Guggenheim Securities, each representing approximately a 64% premium to the closing price of shares of Metsera common stock on September 19, 2025 (the “September 21 Pfizer Proposal”), in both cases based on the Forecasts.';
const BOARD_QUOTATION = 'At the meeting, members of Metsera management and the Board described the September 21 Pfizer Proposal and the statements made by the representative of Pfizer when providing that proposal.';

function paragraphContaining(text, quotation, minimumIndex) {
  const index = text.indexOf(quotation);
  assert.ok(index > minimumIndex, 'must use the Background body, not the table of contents');
  const start = text.lastIndexOf('\n', index) + 1;
  const endMarker = text.indexOf('\n', index);
  return text.slice(start, endMarker < 0 ? text.length : endMarker);
}

function metseraProvider() {
  return createModelProvider({
    provider: 'injected-recorded-response',
    model: 'metsera-phase1a-bid-profile',
    parameters: { temperature: 0 },
    complete: async (request) => {
      if (request.purpose === 'cross-unit-linkage') {
        return {
          links: [{
            candidate_id: request.candidates.find((row) => row.concept_id === 'bid.proposal').candidate_id,
            related_candidate_id: request.candidates.find((row) => row.concept_id === 'bid.board_discussion').candidate_id,
            relationship: 'CONTEXT_FOR'
          }]
        };
      }
      if (request.source_unit.text.includes(BID_QUOTATION)) {
        return {
          candidates: [{
            concept_id: 'bid.proposal',
            value: {
              bidder: 'Pfizer',
              target: 'Metsera',
              proposal_date: '2025-09-21',
              consideration: '$47.50 cash plus one non-tradeable CVR worth up to $22.50 per share'
            },
            quotation: BID_QUOTATION
          }],
          proposed_coverage: { state: 'COMPLETE', concept_ids: ['bid.proposal'] }
        };
      }
      return {
        candidates: [{
          concept_id: 'bid.board_discussion',
          value: { proposal_label: 'September 21 Pfizer Proposal' },
          quotation: BOARD_QUOTATION
        }],
        proposed_coverage: { state: 'COMPLETE', concept_ids: ['bid.board_discussion'] }
      };
    },
    usageFor: (request) => ({
      input_tokens: Math.ceil(Buffer.byteLength(JSON.stringify(request), 'utf8') / 4),
      output_tokens: request.purpose === 'cross-unit-linkage' ? 35 : 90,
      cost_usd: 0
    })
  });
}

async function run(sourceCore, transactionId, admissionSetId, provider, store, idempotencyKey) {
  const analysis = createPhase1AAnalysis({ sourceCore, provider, store });
  const started = await analysis.startStorylineAnalysis({
    transaction_id: transactionId,
    admission_set_id: admissionSetId,
    extraction_profile_id: BID_EXTRACTION_PROFILE.profile_id,
    idempotency_key: idempotencyKey
  });
  const result = await analysis.resumeStorylineAnalysis(started.analysis_run_id);
  return { analysis, result, runId: started.analysis_run_id };
}

test('real Metsera bid reaches an immutable proposed snapshot and recorded replay through Shared Source Core', async () => {
  const sourceCore = createReleasedSharedSourceCore({
    userAgent: process.env.SEC_USER_AGENT || 'Deal Storylines internal research bengoodchild@gmail.com'
  });
  const transactionId = await sourceCore.registerTransaction({
    target_identity: '0002040807',
    transaction_anchor: {
      issuer_cik: '0002040807',
      accession_number: '0001193125-25-210030',
      document_role: 'MERGER_AGREEMENT'
    },
    announced_transaction_ordinal: 0
  });
  const admissionSetId = await sourceCore.admitDealSources({
    transaction_id: transactionId,
    sources: [{ sec_url: METSERA_PROXY_URL, source_role: 'MERGER_PROXY_DEFINITIVE' }]
  });
  const admission = await sourceCore.getAdmissionSet(admissionSetId);
  const document = admission.documents[0];
  const canonicalText = (await sourceCore.readCanonicalBytes(document.admitted_source_id)).toString('utf8');
  const backgroundHeading = canonicalText.indexOf('Background of the Merger\nMembers of Metsera management');
  assert.ok(backgroundHeading > 100000, 'must select the Background body heading');
  const passages = [
    paragraphContaining(canonicalText, BID_QUOTATION, backgroundHeading),
    paragraphContaining(canonicalText, BOARD_QUOTATION, backgroundHeading)
  ];
  const units = passages.map((text) => {
    const start = canonicalText.indexOf(text);
    const range = charRangeToByteRange(canonicalText, start, start + text.length);
    return {
      source_unit_id: `source-unit:${sha256(Buffer.from(`${document.document_id}:${range.startByte}:${range.endByte}`))}`,
      document_id: document.document_id,
      start_byte: range.startByte,
      end_byte: range.endByte,
      text_sha256: sha256(Buffer.from(text)),
      text
    };
  });
  sourceCore.attachSourceUnits(admissionSetId, units);

  const provider = metseraProvider();
  const original = await run(sourceCore, transactionId, admissionSetId, provider, undefined, 'live-metsera-phase1a');
  const snapshot = original.analysis.store.getSnapshot(original.result.analysis_snapshot_id);
  const metrics = original.analysis.store.getRun(original.runId).metrics;
  assert.equal(original.result.status, 'ready');
  assert.equal(document.raw_sha256, '55c9aff7d3dcedd17f8e2871409d4ef9bc9d9d1da669fe899d2c7c6e370af5a8');
  assert.equal(document.canonical_sha256, '4bddd84985d9c946a72d1b0f15327a13b9b349c5813652650d2fab2241da81f5');
  assert.equal(document.source_map.digest, 'feb2c721b772dded60c25d58227838896a78f2f29fe7f470d1cde5199c0ee294');
  assert.equal(snapshot.candidates.find((row) => row.concept_id === 'bid.proposal').disposition, 'resolved');
  assert.equal(snapshot.candidates.every((row) => row.review_state === 'PROPOSED'), true);
  assert.equal(snapshot.trust_envelope.legal_meaning_state, 'PROPOSED');
  assert.equal(snapshot.links.length, 1);
  assert.equal(snapshot.coverage_records.length, 2);
  assert.deepEqual(snapshot.factual_output, []);
  assert.equal(metrics.model_cost_usd, 0);
  assert.equal(metrics.evidence_failure_rate, 0);
  assert.equal(metrics.linkage_error_rate, 0);
  assert.ok(metrics.processing_throughput_units_per_second > 0);

  const records = original.analysis.store.listModelRuns(original.runId);
  const replayProvider = createRecordedReplayProvider(records);
  const replay = await run(sourceCore, transactionId, admissionSetId, replayProvider, undefined, 'live-metsera-phase1a');
  assert.equal(replayProvider.liveCallCount, 0);
  assert.equal(replay.result.analysis_snapshot_id, original.result.analysis_snapshot_id);
  assert.deepEqual(replay.analysis.store.getSnapshot(replay.result.analysis_snapshot_id), snapshot);
});
