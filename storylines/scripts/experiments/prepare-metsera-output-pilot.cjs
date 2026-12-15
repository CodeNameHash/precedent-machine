'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { createFilePhase1AStore } = require('../../lib/storylines/phase1a-store');
const { classifyOrdinaryBackgroundRecordScope } = require('../../lib/storylines/ordinary-background-record-scope');
const { contentId } = require('../../lib/storylines/phase0-analysis');

const ROOT = path.resolve(__dirname, '../..');
const SOURCE_DIRECTORY = path.join(ROOT, '.extract-runs/ordinary-service-development/execution-registry/intake/be73a737d144d20f8db57d071dd9e161a94ad98caea3070847787dd59acd8521/source');
const FIXED_FILE = path.join(ROOT, '.extract-runs/metsera-phase1c-process/local-source-bundle.json');
const OUTPUT_DIRECTORY = path.join(ROOT, '.extract-runs/output-method-pilot-20260913');
const SNAPSHOT_ID = 'analysis-snapshot:dc52063ee8a9a5d491a2faab6c62dd5e6d7e2a098439e6ae9786bc120e54a348';
const AUDIT_ID = 'candidate-source-audit:d8cd064d1f070c9705b9db4e359d7bcad7da3e2e3fa4d612ec4c781ab278f73a';

function hash(bytes) { return crypto.createHash('sha256').update(bytes).digest('hex'); }
function packed(value) { return Buffer.from(JSON.stringify(value), 'utf8'); }
function stats(value) { const bytes = packed(value); return { bytes: bytes.length, sha256: hash(bytes) }; }
function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
function tally(rows, field) {
  return rows.reduce((counts, row) => {
    const value = field(row) ?? 'NOT_RECORDED';
    counts[value] = (counts[value] || 0) + 1;
    return counts;
  }, {});
}

function prepare() {
  const targets = ['inputs.json', 'raw-background-candidates.json'].map(name => path.join(OUTPUT_DIRECTORY, name));
  targets.forEach(file => assert(!fs.existsSync(file), `OUTPUT_ALREADY_EXISTS:${file}`));
  const fixedBytes = fs.readFileSync(FIXED_FILE);
  const fixed = JSON.parse(fixedBytes);
  const product = readJson(path.join(SOURCE_DIRECTORY, 'local-source-bundle.json'));
  const store = createFilePhase1AStore({ directory: path.join(SOURCE_DIRECTORY, 'analysis'), readOnly: true });
  const snapshot = store.getSnapshot(SNAPSHOT_ID);
  assert(snapshot, 'PINNED_SNAPSHOT_MISSING');
  const { analysis_snapshot_id: ignoredSnapshotId, ...snapshotBody } = snapshot;
  assert.equal(contentId('analysis-snapshot', snapshotBody), SNAPSHOT_ID);
  assert.equal(snapshot.status, 'completed');
  assert.equal(snapshot.transaction_id, fixed.transaction_id);
  const scope = classifyOrdinaryBackgroundRecordScope({ analysis_snapshot: snapshot });
  assert.deepEqual(scope.candidate_counts, { all: 533, background: 359, outside_background: 174, unknown_scope: 0 });
  assert.equal(fixed.source_units.length, 95);
  assert.equal(scope.background_range.source_unit_ids.length, 95);
  const range = scope.background_range;
  assert.equal(range.start_byte, fixed.ordered_section.start_byte);
  assert.equal(range.end_byte, fixed.ordered_section.end_byte);
  const canonical = Buffer.from(fixed.package_document.canonical_utf8_base64, 'base64');
  const productCanonical = Buffer.from(product.package_document.canonical_utf8_base64, 'base64');
  assert.equal(hash(canonical), fixed.package_document.canonical_sha256);
  assert.equal(hash(productCanonical), snapshot.documents[0].canonical_sha256);
  assert.equal(hash(canonical.subarray(range.start_byte, range.end_byte)), range.text_sha256);
  assert.deepEqual(canonical.subarray(range.start_byte, range.end_byte), productCanonical.subarray(range.start_byte, range.end_byte));
  const unitIndex = new Map();
  const sourceUnits = fixed.source_units.map((unit, index) => {
    const originalId = range.source_unit_ids[index];
    const original = snapshot.source_units.find(row => row.source_unit_id === originalId);
    assert(original, `PRODUCT_UNIT_MISSING:${index}`);
    for (const key of ['text', 'start_byte', 'end_byte', 'text_sha256']) assert.equal(original[key], unit[key], `SOURCE_MAPPING_MISMATCH:${index}:${key}`);
    assert.equal(canonical.subarray(unit.start_byte, unit.end_byte).toString('utf8'), unit.text);
    assert.equal(hash(canonical.subarray(unit.start_byte, unit.end_byte)), unit.text_sha256);
    assert(unit.start_byte >= range.start_byte && unit.end_byte <= range.end_byte);
    assert(!unitIndex.has(originalId));
    unitIndex.set(originalId, index);
    return { index, source_unit_id: unit.source_unit_id, original_source_unit_id: originalId,
      start_byte: unit.start_byte, end_byte: unit.end_byte, text_sha256: unit.text_sha256, text: unit.text };
  });
  const backgroundIds = new Set(scope.background_candidate_ids);
  const candidates = snapshot.candidates.filter(candidate => backgroundIds.has(candidate.candidate_id));
  const revisions = snapshot.revisions.filter(revision => backgroundIds.has(revision.candidate_id));
  const audit = readJson(path.join(SOURCE_DIRECTORY, 'analysis/candidate-source-audit.json')).audits[AUDIT_ID];
  assert(audit, 'PINNED_AUDIT_MISSING');
  assert.equal(audit.base_analysis_snapshot_id, SNAPSHOT_ID);
  const assessments = audit.field_support_assessments.filter(row => backgroundIds.has(row.candidate_id));
  const auditById = new Map(assessments.map(row => [row.candidate_id, row]));
  assert.equal(auditById.size, 359);
  const evidenceById = new Map();
  function verifyEvidence(evidence) {
    assert.equal(evidence.document_id, scope.document_id, 'EVIDENCE_DOCUMENT_MISMATCH');
    assert(unitIndex.has(evidence.source_unit_id), 'EVIDENCE_OUTSIDE_BACKGROUND_UNIT');
    const unit = sourceUnits[unitIndex.get(evidence.source_unit_id)];
    assert(Number.isSafeInteger(evidence.start_byte) && Number.isSafeInteger(evidence.end_byte));
    assert(evidence.start_byte >= unit.start_byte && evidence.end_byte <= unit.end_byte && evidence.end_byte > evidence.start_byte, 'EVIDENCE_OUTSIDE_BACKGROUND');
    const bytes = productCanonical.subarray(evidence.start_byte, evidence.end_byte);
    assert.equal(bytes.toString('utf8'), evidence.quotation, 'EVIDENCE_QUOTATION_MISMATCH');
    assert.equal(hash(bytes), evidence.quotation_sha256, 'EVIDENCE_HASH_MISMATCH');
    evidenceById.set(evidence.evidence_span_id, evidence);
  }
  candidates.forEach(candidate => [candidate.evidence, ...(candidate.supporting_evidence || [])].forEach(verifyEvidence));
  const facts = candidates.map(candidate => {
    const candidateRevisions = revisions.filter(row => row.candidate_id === candidate.candidate_id);
    const bases = candidateRevisions.filter(row => !Object.hasOwn(row, 'prior_revision_id') && !Object.hasOwn(row, 'prior_revision_ids'));
    assert.equal(bases.length, 1, 'BASE_REVISION_AMBIGUOUS');
    assert.deepEqual(bases[0].proposed_value, candidate.value, 'BASE_REVISION_VALUE_MISMATCH');
    const assessment = auditById.get(candidate.candidate_id);
    const evidence = [candidate.evidence, ...(candidate.supporting_evidence || [])];
    return { candidate_id: candidate.candidate_id, concept_id: candidate.concept_id, value: candidate.value,
      source_unit_indices: [...new Set(evidence.map(row => unitIndex.get(row.source_unit_id)))].sort((a, b) => a - b),
      base_revision_id: bases[0].revision_id, occurrence_id: bases[0].occurrence_id,
      flags: { disposition: candidate.disposition, disposition_reason: candidate.disposition_reason,
        review_state: candidate.review_state, evidence_state: assessment.evidence_state,
        concept_fit: assessment.concept_fit, source_findings: assessment.source_findings,
        concept_fit_validation_errors: assessment.concept_fit_validation_errors,
        validation_errors: assessment.validation_errors } };
  });
  facts.forEach((fact, index) => assert.deepEqual(fact.value, candidates[index].value));
  const raw = { schema: 'metsera-output-pilot-raw/1', analysis_snapshot_id: SNAPSHOT_ID,
    candidate_source_audit_id: AUDIT_ID, candidates, revisions,
    field_support_assessments: assessments,
    audit_proposals: audit.audit_proposals.filter(row => backgroundIds.has(row.candidate_id)),
    audit_evidence_spans: audit.evidence_spans,
    context: { source_scope: snapshot.source_scope, trust_envelope: snapshot.trust_envelope,
      unresolved_references: snapshot.unresolved_references, clarification_queue: snapshot.clarification_queue,
      reconciliation_issues: snapshot.reconciliation_issues } };
  const metadata = {
    source_directory: SOURCE_DIRECTORY, fixed_source_file: FIXED_FILE,
    analysis_run_id: snapshot.analysis_run_id, analysis_snapshot_id: SNAPSHOT_ID,
    candidate_source_audit_id: AUDIT_ID, original_document_id: scope.document_id,
    fixed_document_id: fixed.package_document.document_id,
    background_range: { start_byte: range.start_byte, end_byte: range.end_byte, sha256: range.text_sha256 },
    fixed_source_file_hash: { bytes: fixedBytes.length, sha256: hash(fixedBytes) },
    raw_candidate_array: stats(candidates), compact_facts: stats(facts), raw_companion: stats(raw),
    counts: { ...scope.candidate_counts, source_units: sourceUnits.length, revisions: revisions.length,
      evidence_spans: evidenceById.size, disposition: tally(candidates, row => row.disposition),
      disposition_reason: tally(candidates, row => row.disposition_reason),
      audit_evidence: tally(assessments, row => row.evidence_state),
      audit_concept_fit: tally(assessments, row => row.concept_fit?.state) },
    projection: 'Original 359 Background candidate values in saved order, with base revision and occurrence IDs. The 174 records outside Background are excluded. All 95 units are mapped by exact text, byte coordinates and SHA-256 despite different document and unit IDs. Primary and supporting candidate evidence is verified inside those units. No values are repaired, dates inferred, references resolved, occurrences merged, later revisions applied or audit repairs applied. Full candidate evidence and original provenance are retained in the raw companion. Audit flags remain machine-proposed assessments, not new accepted facts. Fixed source text is supplied once per source unit rather than repeated per candidate.',
    raw_companion_file: targets[1]
  };
  const inputs = { schema: 'metsera-output-pilot-inputs/1', metadata, source_units: sourceUnits, facts };
  const inputBytes = packed(inputs);
  const rawBytes = packed(raw);
  fs.mkdirSync(OUTPUT_DIRECTORY, { recursive: true, mode: 0o700 });
  fs.writeFileSync(targets[1], rawBytes, { flag: 'wx', mode: 0o600 });
  fs.writeFileSync(targets[0], inputBytes, { flag: 'wx', mode: 0o600 });
  assert.deepEqual(readJson(targets[0]), inputs);
  assert.equal(hash(fs.readFileSync(targets[1])), metadata.raw_companion.sha256);
  console.log(JSON.stringify({ inputs: { file: targets[0], bytes: inputBytes.length, sha256: hash(inputBytes) },
    facts: metadata.compact_facts, raw: { file: targets[1], ...metadata.raw_companion }, counts: metadata.counts }, null, 2));
}

if (require.main === module) prepare();
module.exports = { prepare };
