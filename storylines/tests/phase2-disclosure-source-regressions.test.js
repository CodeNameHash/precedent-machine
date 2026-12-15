const test = require('node:test');
const assert = require('node:assert/strict');
const { DISCLOSURE_PROCESS_PROFILE, validateDisclosureProcessValue,
  isDisclosureProcessValueComplete } = require('../lib/storylines/phase2-disclosure-profile');
const { resolveProcessValuesForProfile } = require('../lib/storylines/process-profile-runtime');
const { verifyQuotation } = require('../lib/storylines/phase1a-analysis');
const { sha256 } = require('../lib/storylines/utf8-coordinates');
const { SAME_UNIT_SOURCE_ANCHOR_VERSION, normaliseSameUnitSourceAnchors }
  = require('../lib/storylines/process-same-unit-source-anchor');
const audit = require('../lib/storylines/phase1c-candidate-source-audit');
const probe = require('./fixtures/phase2-concept-fit-live-probe.json');
const families = require('./fixtures/phase2-recorded-fact-families.json');

// Semantic judgements below are injected expectations, so passing these tests cannot prove detector accuracy.
const fixtureBefore = structuredClone({ probe, families });
const sourceMapping = [
  { units: probe.batch.source_units, id: 'source-unit:9fb0a8db49f3fd927f1eee949ff9551dc3ade306050ef338e695e7703d3ad870',
    start: 140709, end: 140927, hash: 'd5eb602658449459488b52519579e95fe1b10eec9138ef228b7b42cf7232027b' },
  { units: probe.batch.source_units, id: 'source-unit:335410633e4e373bda6f11a12f2f405fcc284904735f7dd6c254185f361fece1',
    start: 140949, end: 141187, hash: 'be37a301683eea4945cc65b7c68bb0d7c883ce6d680fa935b2c4fd530f52f717' },
  { units: families.source_units, id: 'source-unit:2e699e7b186684893e80ea213536f8968c660319c71d15e220e7cf64fd582822',
    start: 142719, end: 143632, hash: 'be2828a8dd63cd7d7c175528252696df29ccc0ff42ef76a6c9cc418a92aff260' }
];
const [bidUnit, boardUnit, adviceUnit] = sourceMapping.map(({ units, id }) => {
  const unit = units.find(row => row.source_unit_id === id);
  assert.ok(unit, `Committed source missing: ${id}`);
  return unit;
});
const adviceQuotation = 'Goldman Sachs & Co LLC (“Goldman Sachs”) and Guggenheim Securities, LLC (“Guggenheim Securities”) both acted as underwriters in Metsera’s initial public offering and thereafter acted as financial advisors to Metsera and provided advice and analyses to Metsera in respect of the various proposals received and engaged in discussions with potential counterparties.';
const copyQuotation = 'Following receipt of the January 23 Party 1 Proposal, the Board was provided a copy of the proposal';
const updatesQuotation = 'thereafter was regularly updated with respect to the developments regarding potential transactions with Party 1 and all other parties.';
const anchorProfile = { ...DISCLOSURE_PROCESS_PROFILE,
  same_unit_source_anchor_version: SAME_UNIT_SOURCE_ANCHOR_VERSION };

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
}

function candidate(id, conceptId, value, unit, quotation = unit.text) {
  const evidence = verifyQuotation(unit, quotation);
  assert.equal(evidence.verification_state, 'EXACT_UNIQUE_MATCH');
  return { candidate_id: `candidate:disclosure-regression:${id}`, concept_id: conceptId,
    value, source_unit_id: unit.source_unit_id, evidence };
}

function injectedSupport(row, overrides = {}) {
  return audit.candidateSourceAuditValuePointers(row.value).map(jsonPointer => ({
    json_pointer: jsonPointer, origin: 'CANDIDATE_QUOTATION',
    citations: [{ source_unit_id: row.source_unit_id, quotation: row.evidence.quotation }],
    ...overrides[jsonPointer]
  }));
}

function validateInjectedReview(candidates, sourceUnits, findings, proposals = []) {
  const profile = DISCLOSURE_PROCESS_PROFILE;
  const binding = { profile_id: profile.profile_id, version: profile.version,
    process_contract_version: profile.process_contract_version,
    occurrence_identity_version: profile.occurrence_identity_version,
    concepts_digest: sha256(JSON.stringify(stable(profile.concepts))) };
  const batch = { audit_batch_id: 'audit-batch:disclosure-regression',
    contract_version: audit.PHASE2_SOURCE_AUDIT_CONTRACT_VERSION,
    target_process_profile_binding: binding, source_units: sourceUnits, candidates,
    target_candidate_ids: candidates.map(row => row.candidate_id) };
  const output = { audit_batch_id: batch.audit_batch_id,
    target_process_profile_binding: binding, findings, audit_proposals: proposals };
  const before = structuredClone({ batch, output });
  const result = audit.validateCandidateSourceAuditOutput({ batch, output });
  assert.deepEqual({ batch, output }, before);
  assert.deepEqual(result.missing_candidate_ids, []);
  return result;
}

function finding(row, overrides) {
  return { candidate_id: row.candidate_id, field_support: injectedSupport(row, overrides),
    source_findings: [] };
}

function correction(row, value) {
  return { proposal_kind: 'NORMALISED_CANDIDATE_VALUE', candidate_id: row.candidate_id,
    proposed_value: value, field_support: injectedSupport({ ...row, value }),
    consideration_components: [] };
}

function historicalAdvice(adviser) {
  return { advice_date: null, relative_time: 'After Metsera’s initial public offering', adviser,
    recipient: 'Metsera', subject: 'Various proposals received by Metsera',
    disclosed_substance: 'Provided advice and analyses in respect of the various proposals received; the substance of that advice is not specified.',
    meeting_reference: null };
}

function reportedAdvice(adviser) {
  return { ...historicalAdvice(adviser), substance_disclosure: 'ADVICE_REPORTED_ONLY',
    disclosed_substance: null };
}

function historicalBid() {
  return { bidder: 'Party 1', target: 'Metsera', proposal_date: 'January 23, 2025',
    consideration: '$2.0 billion in cash, representing a price of $21.13 per share of Metsera common stock',
    proposal_label: 'January 23 Party 1 Proposal' };
}

function boardProposals(ownerQuotation = updatesQuotation) {
  return [
    { concept_id: 'process.material_event', quotation: copyQuotation, value: {
      event_date: null, relative_time: 'Following receipt of the January 23 Party 1 Proposal',
      actors: ['the Board'], subject: 'Provision of the January 23 Party 1 Proposal to the Board',
      description: 'The Board was provided a copy of the January 23 Party 1 Proposal following its receipt.',
      conditions: [], related_event_references: [] } },
    { concept_id: 'process.material_event', quotation: ownerQuotation, value: {
      event_date: null,
      relative_time: 'Regularly after the Board was provided a copy of the January 23 Party 1 Proposal',
      actors: ['the Board'], subject: 'Updates on potential transactions with Party 1 and all other parties',
      description: 'The Board was regularly updated on developments regarding potential transactions with Party 1 and all other parties.',
      conditions: [], related_event_references: [{ kind: 'SOURCE_ANCHOR',
        concept_id: 'process.material_event', quotation: copyQuotation }] } }
  ];
}

test('exact committed Metsera sources retain original byte coordinates and hashes', () => {
  for (const mapping of sourceMapping) {
    const unit = mapping.units.find(row => row.source_unit_id === mapping.id);
    assert.equal(unit.start_byte, mapping.start);
    assert.equal(unit.end_byte, mapping.end);
    assert.equal(Buffer.byteLength(unit.text), mapping.end - mapping.start);
    assert.equal(sha256(unit.text), mapping.hash);
    assert.equal(unit.text_sha256, mapping.hash);
    assert.equal(verifyQuotation(unit, unit.text).verification_state, 'EXACT_UNIQUE_MATCH');
  }
  const evidence = verifyQuotation(adviceUnit, adviceQuotation);
  assert.equal(evidence.start_byte, 143100);
  assert.equal(evidence.end_byte, 143472);
  assert.equal(evidence.evidence_span_id,
    'evidence-span:3224e91a7d59de3215c9ef66f9d12ad9f04bc139a287a2a69056daa60dcee635');
});

for (const adviser of ['Goldman Sachs', 'Guggenheim Securities']) {
  test(`${adviser}: reported advice has an explicit state, null substance and remains incomplete`, () => {
    const original = historicalAdvice(adviser);
    const revised = reportedAdvice(adviser);
    const before = structuredClone({ original, revised });
    assert.deepEqual(validateDisclosureProcessValue('adviser.advice', revised), revised);
    assert.equal(isDisclosureProcessValueComplete('adviser.advice', revised), false);
    const { substance_disclosure: state, disclosed_substance: substance, ...retained } = revised;
    const { disclosed_substance: ignored, ...originalRetained } = original;
    assert.equal(state, 'ADVICE_REPORTED_ONLY');
    assert.equal(substance, null);
    assert.deepEqual(retained, originalRetained);
    assert.throws(() => validateDisclosureProcessValue('adviser.advice', {
      ...original, substance_disclosure: 'ADVICE_REPORTED_ONLY'
    }), /DISCLOSURE_PROCESS_VALUE_INVALID/);
    assert.deepEqual({ original, revised }, before);
  });
}

test('counterexample: false SUBSTANCE_STATED labels on both generic advice values still pass structure and completeness', () => {
  for (const adviser of ['Goldman Sachs', 'Guggenheim Securities']) {
    const mislabelled = { ...historicalAdvice(adviser), substance_disclosure: 'SUBSTANCE_STATED' };
    assert.deepEqual(validateDisclosureProcessValue('adviser.advice', mislabelled), mislabelled);
    assert.equal(isDisclosureProcessValueComplete('adviser.advice', mislabelled), true);
  }
});

test('injected semantic review flags both advice fields, but current audit proposals reject truthful incomplete corrections', () => {
  const rows = ['Goldman Sachs', 'Guggenheim Securities'].map((adviser, index) => candidate(
    `mislabelled-advice-${index}`, 'adviser.advice',
    { ...historicalAdvice(adviser), substance_disclosure: 'SUBSTANCE_STATED' }, adviceUnit, adviceQuotation));
  const unsupported = { origin: 'UNSUPPORTED', citations: [] };
  const result = validateInjectedReview(rows, [adviceUnit], rows.map(row => finding(row, {
    '/substance_disclosure': unsupported, '/disclosed_substance': unsupported
  })), rows.map(row => correction(row, reportedAdvice(row.value.adviser))));
  for (const row of result.findings) {
    assert.equal(row.evidence_state, 'PARTIAL');
    assert.deepEqual(row.validation_errors, []);
    assert.deepEqual(row.field_support.filter(field => field.origin === 'UNSUPPORTED')
      .map(field => field.json_pointer).sort(), ['/disclosed_substance', '/substance_disclosure']);
  }
  for (const proposal of result.audit_proposals) {
    assert.deepEqual(proposal.proposed_value, reportedAdvice(proposal.proposed_value.adviser));
    assert.deepEqual(proposal.validation_errors, ['SOURCE_AUDIT_PROPOSAL_VALUE_INVALID']);
    assert.equal(isDisclosureProcessValueComplete('adviser.advice', proposal.proposed_value), false);
  }
  const correctedRows = rows.map((row, index) => candidate(`corrected-advice-${index}`, row.concept_id,
    reportedAdvice(row.value.adviser), adviceUnit, adviceQuotation));
  const correctedReview = validateInjectedReview(correctedRows, [adviceUnit], correctedRows.map(row => finding(row)));
  for (const row of correctedReview.findings) {
    assert.equal(row.evidence_state, 'SUPPORTED');
    assert.deepEqual(row.validation_errors, []);
  }
});

test('synthetic positive control: an express recommendation is substance despite undisclosed supporting analyses', () => {
  const text = 'On February 4, 2025, Goldman Sachs advised Metsera not to accept the proposal. Its supporting analyses were not disclosed.';
  const unit = { document_id: 'document:synthetic-disclosure-control',
    source_unit_id: 'source-unit:synthetic-disclosure-control', sequence_index: 0,
    start_byte: 0, end_byte: Buffer.byteLength(text), text, text_sha256: sha256(text) };
  const value = { advice_date: 'February 4, 2025', relative_time: null, adviser: 'Goldman Sachs',
    recipient: 'Metsera', subject: 'The proposal', disclosed_substance: 'Not to accept the proposal',
    meeting_reference: null, substance_disclosure: 'SUBSTANCE_STATED' };
  assert.deepEqual(validateDisclosureProcessValue('adviser.advice', value), value);
  assert.equal(isDisclosureProcessValueComplete('adviser.advice', value), true);
  const row = candidate('synthetic-disclosed-recommendation', 'adviser.advice', value, unit);
  const result = validateInjectedReview([row], [unit], [finding(row)]);
  assert.equal(result.findings[0].evidence_state, 'SUPPORTED');
  assert.deepEqual(result.findings[0].validation_errors, []);
});

test('exact non-binding proposal retains its label and economics when an injected review supplies the omitted wording', () => {
  const omitted = { ...historicalBid(), source_binding_characterisation: null };
  const revised = { ...historicalBid(), source_binding_characterisation: 'non-binding' };
  assert.deepEqual(validateDisclosureProcessValue('bid.proposal', revised), revised);
  assert.equal(isDisclosureProcessValueComplete('bid.proposal', revised), true);
  const row = candidate('omitted-binding-characterisation', 'bid.proposal', omitted, bidUnit);
  assert.ok(!audit.candidateSourceAuditValuePointers(omitted).includes('/source_binding_characterisation'));
  const result = validateInjectedReview([row], [bidUnit], [finding(row)], [correction(row, revised)]);
  assert.equal(result.findings[0].evidence_state, 'SUPPORTED');
  assert.deepEqual(result.findings[0].validation_errors, []);
  assert.deepEqual(result.audit_proposals[0].validation_errors, []);
  assert.deepEqual(result.audit_proposals[0].proposed_value, revised);
  const { source_binding_characterisation: characterisation, ...retained } = revised;
  assert.equal(characterisation, 'non-binding');
  assert.deepEqual(retained, historicalBid());
});

test('counterexample: null binding wording is structurally valid despite the express source qualifier', () => {
  const omitted = { ...historicalBid(), source_binding_characterisation: null };
  assert.match(bidUnit.text, /a non-binding proposal/);
  assert.deepEqual(validateDisclosureProcessValue('bid.proposal', omitted), omitted);
  assert.equal(isDisclosureProcessValueComplete('bid.proposal', omitted), true);
  assert.throws(() => validateDisclosureProcessValue('bid.proposal', historicalBid()),
    /DISCLOSURE_PROCESS_VALUE_INVALID/);
  for (const invalid of [false, '', ['non-binding']]) {
    assert.throws(() => validateDisclosureProcessValue('bid.proposal', {
      ...historicalBid(), source_binding_characterisation: invalid
    }), /DISCLOSURE_PROCESS_VALUE_INVALID/);
  }
});

test('Board copy quotation alone remains ambiguous when the updates candidate uses the full sentence', () => {
  const proposals = boardProposals(boardUnit.text);
  const before = structuredClone(proposals);
  const result = normaliseSameUnitSourceAnchors({ profile: anchorProfile,
    proposals, unit: boardUnit, verifyQuotation });
  assert.deepEqual(result.derivations, []);
  assert.equal(result.issues.length, 1);
  assert.equal(result.issues[0].reason, 'AMBIGUOUS_REFERENCE');
  assert.equal(result.issues[0].owner_index, 1);
  assert.deepEqual(result.proposals[1].value.related_event_references, []);
  assert.deepEqual(proposals, before);
});

test('distinct Board clauses resolve through the opt-in adapter, with full-sentence support retained by injected source audit', () => {
  const proposals = boardProposals();
  const before = structuredClone(proposals);
  const normalised = normaliseSameUnitSourceAnchors({ profile: anchorProfile,
    proposals, unit: boardUnit, verifyQuotation });
  assert.deepEqual(normalised.issues, []);
  assert.equal(normalised.derivations.length, 1);
  assert.equal(normalised.derivations[0].owner_index, 1);
  const resolved = resolveProcessValuesForProfile({ profile: anchorProfile,
    proposals: normalised.proposals, unit: boardUnit, contextPacket: { candidates: [] }, verifyQuotation });
  assert.deepEqual(resolved.generated_unresolved_references, []);
  assert.deepEqual(resolved.unresolved_owner_indexes, []);
  const targetEvidence = verifyQuotation(boardUnit, copyQuotation);
  assert.deepEqual(resolved.values[1].related_event_references, [{ kind: 'SOURCE_ANCHOR',
    concept_id: 'process.material_event', document_id: boardUnit.document_id,
    source_unit_id: boardUnit.source_unit_id, evidence_span_id: targetEvidence.evidence_span_id }]);
  assert.deepEqual(resolved.values[0], before[0].value);
  assert.deepEqual({ ...resolved.values[1], related_event_references: before[1].value.related_event_references },
    before[1].value);
  const rows = normalised.proposals.map((row, index) => candidate(`board-${index}`, row.concept_id,
    resolved.values[index], boardUnit, row.quotation));
  assert.notEqual(rows[0].evidence.evidence_span_id, rows[1].evidence.evidence_span_id);
  assert.ok(rows[0].evidence.end_byte < rows[1].evidence.start_byte);
  // Main extraction has no SOURCE_QUOTATIONS field origin; the full sentence belongs to source audit here.
  const contextualPointers = ['/actors/0', '/relative_time', '/description', '/related_event_references/0'];
  const overrides = Object.fromEntries(contextualPointers.map(pointer => [pointer, {
    origin: 'SAME_UNIT_CONTEXT', citations: [{ source_unit_id: boardUnit.source_unit_id, quotation: boardUnit.text }]
  }]));
  const findings = [finding(rows[0]), finding(rows[1], overrides)];
  const result = validateInjectedReview(rows, [boardUnit], findings);
  assert.ok(result.findings.every(row => row.evidence_state === 'SUPPORTED' && row.validation_errors.length === 0));
  for (const pointer of contextualPointers) {
    const support = result.findings[1].field_support.find(row => row.json_pointer === pointer);
    assert.equal(support.origin, 'SAME_UNIT_CONTEXT');
    assert.equal(support.evidence_span_ids.length, 1);
    const evidence = result.evidence_spans.find(row => row.evidence_span_id === support.evidence_span_ids[0]);
    assert.equal(evidence.quotation, boardUnit.text);
    assert.equal(evidence.start_byte, boardUnit.start_byte);
    assert.equal(evidence.end_byte, boardUnit.end_byte);
  }
  const wrongOrigin = structuredClone(findings);
  wrongOrigin[1].field_support.find(row => row.json_pointer === '/actors/0').origin = 'CANDIDATE_QUOTATION';
  const rejected = validateInjectedReview(rows, [boardUnit], wrongOrigin);
  assert.ok(rejected.findings[1].validation_errors.includes('FIELD_SUPPORT_ORIGIN_INVALID'));
  assert.equal(rejected.findings[1].evidence_state, 'PARTIAL');
  assert.deepEqual(proposals, before);
});

test.after(() => assert.deepEqual({ probe, families }, fixtureBefore));
