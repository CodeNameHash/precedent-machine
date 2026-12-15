'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { loadOrdinarySourcePurposeDetails, projectOrdinarySourcePresentation }
  = require('../lib/client/ordinary-source-presentation');
const { loadOrdinarySourceMetadata }
  = require('../lib/client/ordinary-inspection-issue-detail-client');

const id = (kind, character) => `${kind}:${character.repeat(64)}`;
const candidateId = id('candidate', '1');
const occurrenceId = id('occurrence', '2');
const revisionId = id('revision', '3');
const primaryId = id('evidence-span', 'f');
const otherId = id('evidence-span', '1');
const documentId = '4'.repeat(64);
const sourceUnitId = id('source-unit', '5');
const jobId = id('ordinary-analysis-job', '8');
const runId = id('analysis-run', '9');

function hash(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

function attachment(evidenceSpanId, quotation, startByte, overrides = {}) {
  return { state: 'ready', evidence: { evidence_span_id: evidenceSpanId,
    document_id: documentId, source_unit_id: sourceUnitId, start_byte: startByte,
    end_byte: startByte + Buffer.byteLength(quotation), quotation,
    context_start_byte: startByte, context_end_byte: startByte + Buffer.byteLength(quotation),
    context_text: quotation, ...overrides } };
}

function auditEvidence(character, quotation, startByte, overrides = {}) {
  return { evidence_span_id: id('candidate-source-audit-evidence', character),
    document_id: documentId, source_unit_id: sourceUnitId, start_byte: startByte,
    end_byte: startByte + Buffer.byteLength(quotation), quotation,
    quotation_sha256: hash(quotation), verification_state: 'EXACT_UNIQUE_MATCH', ...overrides };
}

function record(overrides = {}) {
  return { record_id: candidateId, record_kind: 'DRAFT_PROPOSAL', concept_id: 'contact.event',
    occurrence_id: occurrenceId, selected_revision_id: revisionId,
    evidence_span_ids: [otherId, primaryId], ...overrides };
}

function detail(records = [record()]) {
  return { occurrence_id: occurrenceId, records };
}

function sourceDetail(fieldSupport, overrides = {}) {
  return { schema: 'storylines-ordinary-source-metadata/1.0.0',
    analysis_snapshot_id: id('analysis-snapshot', '6'),
    candidate_source_audit_id: id('candidate-source-audit', '7'),
    candidate_id: candidateId, revision_id: revisionId, occurrence_id: occurrenceId,
    primary_evidence_span_id: primaryId, selected_value_scope: 'ORIGINAL_AUDITED',
    field_support: fieldSupport,
    ...overrides };
}

test('the original quotation renders first and exact contained audit spans identify field use', () => {
  const primary = 'Metsera contacted Pfizer to move quickly.';
  const other = 'Party 2 intended to make a proposal.';
  const evidence = { [primaryId]: attachment(primaryId, primary, 100),
    [otherId]: attachment(otherId, other, 20) };
  const audit = auditEvidence('a', 'contacted Pfizer', 108);
  const fieldSupport = ['/subject', '/contact_date', '/actors', '/disclosed_position',
    '/related_event_reference'].map(json_pointer => ({ json_pointer,
    origin: 'CANDIDATE_QUOTATION', evidence_items: [audit] }));
  const presentation = projectOrdinarySourcePresentation({ detail: detail(), evidence,
    sourceDetails: new Map([[candidateId, sourceDetail(fieldSupport)]]) });
  assert.deepEqual(presentation.map(row => [row.evidence_span_id, row.label, row.field_purposes]), [
    [primaryId, 'Original quotation', ['Date', 'Disclosed negotiation', 'Parties', 'Related event',
      'Subject']],
    [otherId, 'Other attached quotation', []]
  ]);
  assert.notEqual(audit.evidence_span_id, primaryId);
});

test('shared quotations combine purposes and become original when any original record selects them', () => {
  const secondCandidateId = id('candidate', 'a');
  const secondRevisionId = id('revision', 'b');
  const shared = 'Shared quotation identifies the parties and date.';
  const first = record({ evidence_span_ids: [otherId, primaryId] });
  const second = record({ record_id: secondCandidateId, selected_revision_id: secondRevisionId,
    evidence_span_ids: [primaryId] });
  const firstMetadata = sourceDetail([
    { json_pointer: '/contact_date', origin: 'CANDIDATE_QUOTATION',
      evidence_items: [auditEvidence('8', 'date', 144)] }
  ], { primary_evidence_span_id: otherId });
  const secondMetadata = sourceDetail([
    { json_pointer: '/actors', origin: 'CANDIDATE_QUOTATION',
      evidence_items: [auditEvidence('9', 'parties', 132)] }
  ], { candidate_id: secondCandidateId, revision_id: secondRevisionId });
  const presentation = projectOrdinarySourcePresentation({ detail: detail([first, second]),
    evidence: { [otherId]: attachment(otherId, 'First record primary.', 20),
      [primaryId]: attachment(primaryId, shared, 100) },
    sourceDetails: new Map([[candidateId, firstMetadata], [secondCandidateId, secondMetadata]]) });
  assert.deepEqual(presentation.map(row => [row.evidence_span_id, row.label, row.field_purposes]), [
    [otherId, 'Original quotation', []],
    [primaryId, 'Original quotation', ['Date', 'Parties']]
  ]);
});

test('field-use labels require one containing attachment in the same document and source unit', () => {
  const primary = 'Primary attachment covers this text.';
  const other = 'Other attachment.';
  const baseEvidence = { [primaryId]: attachment(primaryId, primary, 100),
    [otherId]: attachment(otherId, other, 200) };
  const cases = [
    auditEvidence('b', 'covers', 119, { document_id: '9'.repeat(64) }),
    auditEvidence('c', 'outside', 400),
    auditEvidence('d', 'overlap', 112)
  ];
  const overlappingId = id('evidence-span', '2');
  const evidence = { ...baseEvidence,
    [overlappingId]: attachment(overlappingId, 'attachment covers this text', 108) };
  const row = record({ evidence_span_ids: [primaryId, overlappingId, otherId] });
  const presentation = projectOrdinarySourcePresentation({ detail: detail([row]), evidence,
    sourceDetails: new Map([[candidateId, sourceDetail(cases.map((item, index) => ({
      json_pointer: `/field_${index + 1}`, origin: 'CANDIDATE_QUOTATION', evidence_items: [item]
    })))]]),
  });
  assert.deepEqual(presentation.map(item => item.field_purposes), [[], [], []]);
});

test('byte containment accepts UTF-8 boundaries and rejects a range inside a character', () => {
  const quotation = 'Price £50 and café.';
  const start = 40;
  const contained = auditEvidence('e', '£50', start + Buffer.byteLength('Price '));
  const split = auditEvidence('6', '£', start + Buffer.byteLength('Price ') + 1, {
    end_byte: start + Buffer.byteLength('Price ') + 3 });
  const forged = auditEvidence('7', '£51', start + Buffer.byteLength('Price '));
  const input = {
    detail: detail([record({ evidence_span_ids: [primaryId] })]),
    evidence: { [primaryId]: attachment(primaryId, quotation, start) },
    sourceDetails: new Map([[candidateId, sourceDetail([
      { json_pointer: '/price', origin: 'CANDIDATE_QUOTATION', evidence_items: [contained] }
    ])]]) };
  const presentation = projectOrdinarySourcePresentation(input);
  assert.deepEqual(presentation[0].field_purposes, ['Price']);
  input.sourceDetails = new Map([[candidateId, sourceDetail([
    { json_pointer: '/broken', origin: 'CANDIDATE_QUOTATION', evidence_items: [split] }
  ])]]);
  assert.deepEqual(projectOrdinarySourcePresentation(input)[0], {
    evidence_span_id: primaryId, label: 'Original quotation', field_purposes: [] });
  input.sourceDetails = new Map([[candidateId, sourceDetail([
    { json_pointer: '/forged', origin: 'CANDIDATE_QUOTATION', evidence_items: [forged] }
  ])]]);
  assert.deepEqual(projectOrdinarySourcePresentation(input)[0].field_purposes, []);
});

test('the lazy detail loader reads each original candidate once and refuses later or lawyer records', async () => {
  const later = record({ selected_revision_id: id('revision', '9') });
  const lawyer = record({ record_id: id('lawyer-fact', 'a'), record_kind: 'LAWYER_AUTHORED_FACT',
    selected_revision_id: id('lawyer-authored-fact-revision', 'b') });
  const calls = [];
  const cache = new Map();
  const issueDetailLoader = async input => { calls.push(input); return sourceDetail([]); };
  const first = await loadOrdinarySourcePurposeDetails({ detail: detail([record(), lawyer]),
    issueDetailLoader, cache });
  const second = await loadOrdinarySourcePurposeDetails({ detail: detail([record(), lawyer]),
    issueDetailLoader, cache });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { candidateId, revisionId, occurrenceId });
  assert.equal(first.get(candidateId).primary_evidence_span_id, primaryId);
  assert.equal(second.get(candidateId), first.get(candidateId));
  assert.equal(first.has(lawyer.record_id), false);

  const refused = projectOrdinarySourcePresentation({ detail: detail([later, lawyer]),
    evidence: { [primaryId]: attachment(primaryId, 'Primary.', 0),
      [otherId]: attachment(otherId, 'Other.', 20) },
    sourceDetails: new Map([[candidateId, sourceDetail([])]]) });
  assert.ok(refused.every(row => /^Attached quotation/.test(row.label)));
  assert.ok(refused.every(row => row.field_purposes.length === 0));
});

test('the source metadata client opts into the exact bounded read and rejects changed proof metadata', async () => {
  const metadata = sourceDetail([{ json_pointer: '/contact_date',
    origin: 'CANDIDATE_QUOTATION', evidence_items: [auditEvidence('a', 'August 4', 10)] }]);
  let requested;
  const result = await loadOrdinarySourceMetadata({ jobId, analysisRunId: runId,
    analysisSnapshotId: metadata.analysis_snapshot_id, candidateId, revisionId, occurrenceId,
    fetcher: async (url, options) => { requested = { url, options }; return { ok: true,
      status: 200, json: async () => ({ status: 'ready', ordinary_analysis_job_id: jobId,
        analysis_run_id: runId, analysis_snapshot_id: metadata.analysis_snapshot_id,
        result: metadata }) }; } });
  assert.equal(result.primary_evidence_span_id, primaryId);
  assert.deepEqual(Object.fromEntries(new URL(`https://local.test${requested.url}`).searchParams), {
    job_id: jobId, source_metadata: '1', analysis_snapshot_id: metadata.analysis_snapshot_id,
    candidate_id: candidateId, revision_id: revisionId, occurrence_id: occurrenceId
  });
  assert.deepEqual(requested.options, { credentials: 'same-origin' });

  const changed = structuredClone(metadata);
  changed.field_support[0].evidence_items[0].quotation_sha256 = '0'.repeat(64);
  await assert.rejects(loadOrdinarySourceMetadata({ jobId, analysisRunId: runId,
    analysisSnapshotId: metadata.analysis_snapshot_id, candidateId, revisionId, occurrenceId,
    fetcher: async () => ({ ok: true, status: 200, json: async () => ({ status: 'ready',
      ordinary_analysis_job_id: jobId, analysis_run_id: runId,
      analysis_snapshot_id: metadata.analysis_snapshot_id, result: changed }) }) }),
  /ORDINARY_SOURCE_METADATA_UNAVAILABLE/);
});
