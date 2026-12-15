const test = require('node:test');
const assert = require('node:assert/strict');

const { createStorylineAnalysis } = require('../lib/storylines/phase0-analysis');
const { createReleasedSharedSourceCore } = require('../lib/storylines/released-shared-source-core');
const { charRangeToByteRange, sha256 } = require('../lib/storylines/utf8-coordinates');

const METSERA_PROXY_URL = 'https://www.sec.gov/Archives/edgar/data/2040807/000119312525242494/d53787ddefm14a.htm';
const BACKGROUND_UNIT = 'Between 2024 and September 2025, Metsera engaged in discussions regarding strategic transactions with several potential strategic partners and acquirers, including Pfizer and six other major biopharmaceuticals companies referred to as Party 1, Party 2, Party 3, Party 4, Party 5 and Party 6. In connection with these discussions, Metsera first entered into confidentiality agreements with Pfizer on April 22, 2024, Party 1 on January 15, 2025, Party 2 on October 10, 2024, Party 3 on April 16, 2025, Party 4 on September 15, 2025, Party 5 on April 23, 2025 and Party 6 on December 12, 2024, and following the execution of each, the counterparties were provided access to certain due diligence materials. None of these confidentiality agreements contained standstill provisions.';

test('live Metsera Background enters the Phase 0 snapshot through Shared Source Core', async () => {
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
  const canonicalBytes = await sourceCore.readCanonicalBytes(document.admitted_source_id);
  const canonicalText = canonicalBytes.toString('utf8');
  const backgroundHeading = canonicalText.indexOf('Background of the Merger\nMembers of Metsera management');
  const startChar = canonicalText.indexOf(BACKGROUND_UNIT, backgroundHeading);
  assert.ok(backgroundHeading > 100000, 'must select the Background body, not the table of contents');
  assert.ok(startChar > backgroundHeading);
  const range = charRangeToByteRange(canonicalText, startChar, startChar + BACKGROUND_UNIT.length);
  const sourceUnitId = `source-unit:${sha256(Buffer.from(`${document.document_id}:${range.startByte}:${range.endByte}`))}`;
  sourceCore.attachSourceUnits(admissionSetId, [{
    source_unit_id: sourceUnitId,
    document_id: document.document_id,
    start_byte: range.startByte,
    end_byte: range.endByte,
    text_sha256: sha256(Buffer.from(BACKGROUND_UNIT)),
    text: BACKGROUND_UNIT
  }]);

  const analysis = createStorylineAnalysis({ sourceCore });
  const started = await analysis.startStorylineAnalysis({
    transaction_id: transactionId,
    admission_set_id: admissionSetId,
    extraction_profile_id: 'phase0-no-extraction',
    idempotency_key: 'live-metsera-background-shared-source-core-1.0.3'
  });
  const completed = await analysis.resumeStorylineAnalysis(started.analysis_run_id);
  const snapshot = analysis.store.getSnapshot(completed.analysis_snapshot_id);

  assert.equal(transactionId, '1cf52f329e480f8186f696e36c3f569ac4716c725bb3d45d830f03a9089d6d7a');
  assert.match(document.document_id, /^[0-9a-f]{64}$/);
  assert.equal(document.raw_sha256, '55c9aff7d3dcedd17f8e2871409d4ef9bc9d9d1da669fe899d2c7c6e370af5a8');
  assert.equal(document.canonical_sha256, '4bddd84985d9c946a72d1b0f15327a13b9b349c5813652650d2fab2241da81f5');
  assert.equal(document.source_map.digest, 'feb2c721b772dded60c25d58227838896a78f2f29fe7f470d1cde5199c0ee294');
  assert.equal(snapshot.status, 'completed');
  assert.equal(snapshot.source_units[0].text, BACKGROUND_UNIT);
  assert.equal(snapshot.coverage.status, 'NOT_RUN');
  assert.equal(snapshot.trust_envelope.source_examination_state, 'NOT_EXAMINED');
  assert.deepEqual(snapshot.factual_output, []);
  assert.deepEqual(snapshot.candidates, []);
  assert.deepEqual(snapshot.model_runs, []);
});
