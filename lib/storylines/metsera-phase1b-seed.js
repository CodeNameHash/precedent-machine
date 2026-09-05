const {
  BID_EXTRACTION_PROFILE,
  createMemoryPhase1AStore,
  createPhase1AAnalysis
} = require('./phase1a-analysis');
const { contentId } = require('./phase0-analysis');
const { createModelProvider } = require('./phase1a-model-provider');
const { createReleasedSharedSourceCore } = require('./released-shared-source-core');
const { charRangeToByteRange, sha256 } = require('./utf8-coordinates');

const METSERA_PROXY_URL = 'https://www.sec.gov/Archives/edgar/data/2040807/000119312525242494/d53787ddefm14a.htm';
const BID_QUOTATION = 'Representatives of Pfizer conveyed that Pfizer would increase its proposal to acquire Metsera so that it would pay up to $70.00 per share of Metsera common stock, consisting of (i) $47.50 in cash, plus (ii) one non-tradeable CVR representing the right to receive up to $22.50 in cash; which had a risk-adjusted net present value of $54.66 per share, as calculated by Goldman Sachs, and $54.76, as calculated by Guggenheim Securities, each representing approximately a 64% premium to the closing price of shares of Metsera common stock on September 19, 2025 (the “September 21 Pfizer Proposal”), in both cases based on the Forecasts.';
const BOARD_QUOTATION = 'At the meeting, members of Metsera management and the Board described the September 21 Pfizer Proposal and the statements made by the representative of Pfizer when providing that proposal.';

function paragraphContaining(text, quotation, minimumIndex) {
  const index = text.indexOf(quotation);
  if (index <= minimumIndex) throw new Error('METSERA_BACKGROUND_PASSAGE_NOT_FOUND');
  const start = text.lastIndexOf('\n', index) + 1;
  const endMarker = text.indexOf('\n', index);
  return text.slice(start, endMarker < 0 ? text.length : endMarker);
}

function createMetseraRecordedProvider() {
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

async function loadMetseraPhase1BSource({ sourceCore } = {}) {
  const core = sourceCore || createReleasedSharedSourceCore({
    userAgent: process.env.SEC_USER_AGENT || 'Deal Storylines internal research bengoodchild@gmail.com'
  });
  const transactionId = await core.registerTransaction({
    target_identity: '0002040807',
    transaction_anchor: {
      issuer_cik: '0002040807',
      accession_number: '0001193125-25-210030',
      document_role: 'MERGER_AGREEMENT'
    },
    announced_transaction_ordinal: 0
  });
  const admissionSetId = await core.admitDealSources({
    transaction_id: transactionId,
    sources: [{ sec_url: METSERA_PROXY_URL, source_role: 'MERGER_PROXY_DEFINITIVE' }]
  });
  const admission = await core.getAdmissionSet(admissionSetId);
  const document = admission.documents[0];
  const canonicalBytes = await core.readCanonicalBytes(document.admitted_source_id);
  return { core, transactionId, admissionSetId, document, canonicalBytes };
}

async function createMetseraPhase1BSnapshot(options = {}) {
  const { core, transactionId, admissionSetId, document, canonicalBytes } = await loadMetseraPhase1BSource(options);
  const canonicalText = canonicalBytes.toString('utf8');
  const backgroundHeading = canonicalText.indexOf('Background of the Merger\nMembers of Metsera management');
  if (backgroundHeading <= 100000) throw new Error('METSERA_BACKGROUND_HEADING_NOT_FOUND');
  const passages = [
    paragraphContaining(canonicalText, BID_QUOTATION, backgroundHeading),
    paragraphContaining(canonicalText, BOARD_QUOTATION, backgroundHeading)
  ];
  core.attachSourceUnits(admissionSetId, passages.map((text) => {
    const start = canonicalText.indexOf(text, backgroundHeading);
    const range = charRangeToByteRange(canonicalText, start, start + text.length);
    return {
      source_unit_id: `source-unit:${sha256(Buffer.from(`${document.document_id}:${range.startByte}:${range.endByte}`))}`,
      document_id: document.document_id,
      start_byte: range.startByte,
      end_byte: range.endByte,
      text_sha256: sha256(Buffer.from(text)),
      text
    };
  }));
  const store = createMemoryPhase1AStore();
  const analysis = createPhase1AAnalysis({ sourceCore: core, provider: createMetseraRecordedProvider(), store });
  const started = await analysis.startStorylineAnalysis({
    transaction_id: transactionId,
    admission_set_id: admissionSetId,
    extraction_profile_id: BID_EXTRACTION_PROFILE.profile_id,
    idempotency_key: 'metsera-phase1b-review-seed-v1'
  });
  const completed = await analysis.resumeStorylineAnalysis(started.analysis_run_id);
  if (completed.status !== 'ready') throw new Error('METSERA_PHASE1B_ANALYSIS_NOT_READY');
  const snapshot = store.getSnapshot(completed.analysis_snapshot_id);
  const { analysis_snapshot_id: ignored, ...snapshotBody } = snapshot;
  const body = {
    ...snapshotBody,
    admission_scope: {
      source_roles: ['MERGER_PROXY_DEFINITIVE'],
      sec_cutoff: document.retrieved_at,
      governed_source_unit_ids: snapshot.source_units.map((unit) => unit.source_unit_id)
    }
  };
  return { analysis_snapshot_id: contentId('analysis-snapshot', body), ...body };
}

module.exports = {
  BID_QUOTATION,
  BOARD_QUOTATION,
  METSERA_PROXY_URL,
  createMetseraPhase1BSnapshot,
  loadMetseraPhase1BSource,
  createMetseraRecordedProvider
};
