const test = require('node:test');
const assert = require('node:assert/strict');
const { validateCandidateSourceAuditOutput } = require('../lib/storylines/phase1c-candidate-source-audit');
const { LEGACY_OUTPUT_CONTRACT_DIGEST, LEGACY_OUTPUT_CONTRACT_VERSION,
  HISTORICAL_OUTPUT_CONTRACT_DIGEST, HISTORICAL_OUTPUT_CONTRACT_VERSION,
  SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST, SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
  deriveCandidateSourceAuditOutput } = require('../lib/storylines/phase1c-candidate-source-audit-format');

function fixture() {
  const source = { source_unit_id: 'source:one', document_id: 'document:one', sequence_index: 0,
    start_byte: 0, end_byte: 24, text: 'Board reviewed proposal.' };
  const candidate = { candidate_id: 'candidate:one', concept_id: 'board.proposal_copy_provided',
    source_unit_id: source.source_unit_id, document_id: source.document_id,
    evidence: { evidence_span_id: 'evidence:one', source_unit_id: source.source_unit_id,
      document_id: source.document_id, start_byte: 0, end_byte: 24, quotation: source.text,
      verification_state: 'EXACT_UNIQUE_MATCH' },
    value: { proposal_reference: { kind: 'CANDIDATE', candidate_id: 'candidate:proposal',
      concept_id: 'bid.proposal', evidence_span_id: 'evidence:proposal' } } };
  const batch = { audit_batch_id: 'batch:one', candidates: [candidate],
    target_candidate_ids: [candidate.candidate_id], source_units: [source] };
  const output = { audit_batch_id: batch.audit_batch_id, findings: [{ candidate_id: candidate.candidate_id,
    field_support: Object.keys(candidate.value.proposal_reference).map(key => ({
      json_pointer: `/proposal_reference/${key}`, origin: 'CANDIDATE_QUOTATION',
      citations: [{ source_unit_id: source.source_unit_id, quotation: source.text }] })),
    source_findings: [] }], audit_proposals: [] };
  return { batch, output };
}

test('legacy reference rows derive one atomic row with a lossless receipt', () => {
  const { batch, output } = fixture();
  const derived = deriveCandidateSourceAuditOutput({ batch, raw_output: output,
    output_contract_version: LEGACY_OUTPUT_CONTRACT_VERSION,
    output_contract_digest: LEGACY_OUTPUT_CONTRACT_DIGEST });
  assert.deepEqual(derived.output.findings[0].field_support.map(row => row.json_pointer), ['/proposal_reference']);
  const receipt = derived.receipt.reference_normalisations[0];
  assert.deepEqual(receipt.raw_rows.map(item => item.row), output.findings[0].field_support);
  assert.ok(receipt.raw_rows.every(item => /^candidate-source-audit-raw-field-support-row:/.test(item.raw_row_digest)));
  assert.equal(validateCandidateSourceAuditOutput({ batch, output: derived.output })
    .findings[0].validation_errors.length, 0);
});

test('modern reference child rows remain invalid and unknown provenance fails closed', () => {
  const { batch, output } = fixture();
  const modern = deriveCandidateSourceAuditOutput({ batch, raw_output: output,
    output_contract_version: SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
    output_contract_digest: SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST });
  assert.deepEqual(validateCandidateSourceAuditOutput({ batch, output: modern.output })
    .findings[0].validation_errors, ['FIELD_SUPPORT_INCOMPLETE', 'FIELD_SUPPORT_INVALID']);
  assert.equal(modern.receipt.reference_normalisations.length, 0);
  for (const [version, digest] of [[undefined, undefined],
    [SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION, 'wrong'],
    [HISTORICAL_OUTPUT_CONTRACT_VERSION, 'wrong'],
    [HISTORICAL_OUTPUT_CONTRACT_VERSION, SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST],
    [LEGACY_OUTPUT_CONTRACT_VERSION, SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST]]) {
    assert.throws(() => deriveCandidateSourceAuditOutput({ batch, raw_output: output,
      output_contract_version: version, output_contract_digest: digest }),
    /SOURCE_AUDIT_OUTPUT_CONTRACT_PROVENANCE_INVALID/);
  }
});

test('historical 1.1 output remains an exact pass-through with its fixed provenance', () => {
  const { batch, output } = fixture();
  output.findings[0].field_support = [{ json_pointer: '/proposal_reference',
    origin: 'CANDIDATE_QUOTATION', citations: [{ source_unit_id: batch.source_units[0].source_unit_id,
      quotation: batch.source_units[0].text }] }];
  const before = structuredClone(output);
  const derived = deriveCandidateSourceAuditOutput({ batch, raw_output: output,
    output_contract_version: HISTORICAL_OUTPUT_CONTRACT_VERSION,
    output_contract_digest: HISTORICAL_OUTPUT_CONTRACT_DIGEST });
  assert.equal(HISTORICAL_OUTPUT_CONTRACT_VERSION,
    'storylines-codex-cli-candidate-source-audit-output/1.1.0');
  assert.equal(HISTORICAL_OUTPUT_CONTRACT_DIGEST,
    '30add73707c298322210b283c7c9ae094272e556c588215e4a2822adc78ae65c');
  assert.deepEqual(derived.output, before);
  assert.equal(derived.receipt.mode, 'PASSTHROUGH');
  assert.deepEqual(output, before);
});

test('modern validation retains a malformed proposal value as invalid raw evidence', () => {
  const sourceText = 'Pfizer proposed new terms.';
  const source = { source_unit_id: 'source:bid', document_id: 'document:one', sequence_index: 0,
    start_byte: 0, end_byte: Buffer.byteLength(sourceText), text: sourceText };
  const candidate = { candidate_id: 'candidate:bid', concept_id: 'bid.proposal',
    source_unit_id: source.source_unit_id, document_id: source.document_id,
    evidence: { evidence_span_id: 'evidence:bid', source_unit_id: source.source_unit_id,
      document_id: source.document_id, start_byte: 0, end_byte: source.end_byte,
      quotation: source.text, verification_state: 'EXACT_UNIQUE_MATCH' },
    value: { bidder: 'Pfizer', target: 'Metsera', proposal_date: null, consideration: null } };
  const malformed = { audit_batch_id: 'batch:bid', findings: [], audit_proposals: [{
    proposal_kind: 'NORMALISED_CANDIDATE_VALUE', candidate_id: candidate.candidate_id,
    proposed_value: { bidder: 'Pfizer', target: 'Metsera', proposal_date: null,
      consideration: { cash: '$50' } },
    field_support: ['/bidder', '/target', '/consideration/cash'].map(json_pointer => ({
      json_pointer, origin: 'CANDIDATE_QUOTATION',
      citations: [{ source_unit_id: source.source_unit_id, quotation: source.text }]
    })), consideration_components: []
  }] };
  const before = structuredClone(malformed);
  const derived = deriveCandidateSourceAuditOutput({
    batch: { audit_batch_id: 'batch:bid', candidates: [candidate],
      target_candidate_ids: [candidate.candidate_id], source_units: [source] },
    raw_output: malformed, output_contract_version: SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
    output_contract_digest: SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST
  });
  assert.deepEqual(derived.output, before);
  assert.deepEqual(validateCandidateSourceAuditOutput({
    batch: { audit_batch_id: 'batch:bid', candidates: [candidate],
      target_candidate_ids: [candidate.candidate_id], source_units: [source] }, output: derived.output
  }).audit_proposals[0].validation_errors, ['SOURCE_AUDIT_PROPOSAL_VALUE_INVALID']);
});

test('modern validation retains a mixed same-unit origin row as invalid raw evidence', () => {
  const { batch, output } = fixture();
  batch.source_units[0].text = 'Context. Board reviewed proposal.';
  batch.source_units[0].end_byte = Buffer.byteLength(batch.source_units[0].text);
  batch.candidates[0].evidence.start_byte = Buffer.byteLength('Context. ');
  batch.candidates[0].evidence.end_byte = batch.source_units[0].end_byte;
  batch.candidates[0].evidence.quotation = 'Board reviewed proposal.';
  output.findings[0].field_support = [{ json_pointer: '/proposal_reference',
    origin: 'SAME_UNIT_CONTEXT', citations: [
      { source_unit_id: batch.source_units[0].source_unit_id, quotation: 'Context.' },
      { source_unit_id: batch.source_units[0].source_unit_id, quotation: 'Board reviewed proposal.' }
    ] }];
  const before = structuredClone(output);
  const derived = deriveCandidateSourceAuditOutput({ batch, raw_output: output,
    output_contract_version: SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
    output_contract_digest: SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST });
  assert.deepEqual(derived.output, before);
  assert.deepEqual(validateCandidateSourceAuditOutput({ batch, output: derived.output })
    .findings[0].validation_errors, ['FIELD_SUPPORT_ORIGIN_INVALID']);
  assert.deepEqual(output, before);
});

test('legacy conversion refuses every lossy or invalid reference-row shape without changing input', () => {
  const mutations = [
    output => output.findings[0].field_support.pop(),
    output => output.findings[0].field_support.push(structuredClone(output.findings[0].field_support[0])),
    output => output.findings[0].field_support.push({ ...structuredClone(output.findings[0].field_support[0]),
      json_pointer: '/proposal_reference/extra' }),
    output => output.findings[0].field_support.push({ ...structuredClone(output.findings[0].field_support[0]),
      json_pointer: '/proposal_reference' }),
    output => { output.findings[0].field_support[0].citations[0].quotation = 'not in source'; },
    output => { output.findings[0].field_support[0].origin = 'OTHER_UNIT_CONTEXT'; },
    output => { output.findings[0].field_support[0].origin = 'UNSUPPORTED';
      output.findings[0].field_support[0].citations = []; }
  ];
  for (const mutate of mutations) {
    const { batch, output } = fixture();
    mutate(output);
    const before = structuredClone(output);
    assert.throws(() => deriveCandidateSourceAuditOutput({ batch, raw_output: output,
      output_contract_version: LEGACY_OUTPUT_CONTRACT_VERSION,
      output_contract_digest: LEGACY_OUTPUT_CONTRACT_DIGEST }),
    /SOURCE_AUDIT_LEGACY_REFERENCE_NOT_LOSSLESS/);
    assert.deepEqual(output, before);
  }
});

test('legacy conversion refuses an origin union with no faithful atomic origin', () => {
  const { batch, output } = fixture();
  batch.source_units[0].text = 'Context. Board reviewed proposal.';
  batch.source_units[0].end_byte = Buffer.byteLength(batch.source_units[0].text);
  batch.candidates[0].evidence.start_byte = Buffer.byteLength('Context. ');
  batch.candidates[0].evidence.end_byte = batch.source_units[0].end_byte;
  output.findings[0].field_support[0].origin = 'SAME_UNIT_CONTEXT';
  output.findings[0].field_support[0].citations[0].quotation = 'Context.';
  assert.throws(() => deriveCandidateSourceAuditOutput({ batch, raw_output: output,
    output_contract_version: LEGACY_OUTPUT_CONTRACT_VERSION,
    output_contract_digest: LEGACY_OUTPUT_CONTRACT_DIGEST }),
  /SOURCE_AUDIT_LEGACY_REFERENCE_NOT_LOSSLESS/);
});

test('an already-atomic legacy output passes through without a format claim', () => {
  const { batch, output } = fixture();
  output.findings[0].field_support = [{ json_pointer: '/proposal_reference',
    origin: 'CANDIDATE_QUOTATION', citations: [{ source_unit_id: batch.source_units[0].source_unit_id,
      quotation: batch.source_units[0].text }] }];
  const before = structuredClone(output);
  const derived = deriveCandidateSourceAuditOutput({ batch, raw_output: output,
    output_contract_version: LEGACY_OUTPUT_CONTRACT_VERSION,
    output_contract_digest: LEGACY_OUTPUT_CONTRACT_DIGEST });
  assert.deepEqual(derived.output, before);
  assert.equal(derived.receipt.mode, 'PASSTHROUGH');
  assert.deepEqual(derived.receipt.reference_normalisations, []);
  assert.deepEqual(output, before);
});
