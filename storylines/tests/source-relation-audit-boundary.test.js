'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { contentId } = require('../lib/storylines/phase0-analysis');
const audit = require('../lib/storylines/phase1c-candidate-source-audit');
const { DEDICATED_MEETING_OWNER_PROCESS_PROFILE: profile } = require('../lib/storylines/phase2-dedicated-meeting-owner-profile');

// Source 54 is retained verbatim. All candidates and audit responses below are synthetic.
const SOURCE54 = 'On May 25, 2021, Simpson Thacher, on behalf of Blackstone, sent a revised draft merger agreement to Hogan Lovells and Paul Weiss, on behalf of the Company. Among other things, the revised draft merger agreement limited the go-shop solicitation period to 40 days after signing and provided that the termination fee payable by the Company would be 1.75% of the Company’s equity value if the Company terminated the agreement to enter into a superior proposal during the 40-day go-shop period (or during the subsequent 10-day period to enter into a superior proposal with a bidder who made a qualified proposal during the go-shop period), the termination fee payable by the Company would otherwise be 3% of the Company’s equity value and the reverse termination fee payable by Blackstone for failure to close would be 11% of the Company’s equity value. The revised draft merger agreement noted Blackstone’s desire to discuss a potential rollover of partnership units into equity of the Surviving Partnership.';
const SOURCE50_SENTENCE = 'On May 21, 2021, a draft of a merger agreement prepared by the Company’s outside legal counsel, Paul Weiss and Hogan Lovells, was sent to Blackstone’s outside legal counsel, Simpson Thacher & Bartlett LLP, which we refer to as “Simpson Thacher.”';
const UNRELATED_SYNTHETIC = 'On May 25, 2021, an unrelated company sent an office lease draft to its landlord.';
function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  return value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;
}
function fixture() {
  const unit = (text, sequence) => ({ source_unit_id: contentId('source-unit', { text, sequence }),
    document_id: 'synthetic-document', sequence_index: sequence, start_byte: sequence * 10000,
    end_byte: sequence * 10000 + Buffer.byteLength(text), text });
  const current = unit(SOURCE54, 54), prior = unit(SOURCE50_SENTENCE, 50), unrelated = unit(UNRELATED_SYNTHETIC, 55);
  function candidate(concept, value, source, quotation) {
    return { candidate_id: contentId('candidate', { concept, value, quotation }), concept_id: concept,
      source_unit_id: source.source_unit_id, value, evidence: {
        evidence_span_id: contentId('evidence-span', { quotation, source: source.source_unit_id }),
        verification_state: 'EXACT_UNIQUE_MATCH', source_unit_id: source.source_unit_id,
        document_id: source.document_id, start_byte: source.start_byte,
        end_byte: source.start_byte + Buffer.byteLength(quotation), quotation } };
  }
  const contactValue = text => ({ actors: ['source-stated sender', 'source-stated recipient'],
    contact_date: 'May 25, 2021', relative_time: null, contact_form: 'Draft transmission',
    subject: text, conditions: [], related_event_references: [] });
  const contact = candidate('contact.event', contactValue(SOURCE54.split('. Among')[0] + '.'),
    current, SOURCE54.split('. Among')[0] + '.');
  const previous = candidate('contact.event', { ...contactValue(SOURCE50_SENTENCE), contact_date: 'May 21, 2021' },
    prior, prior.text);
  const foreign = candidate('contact.event', contactValue(unrelated.text), unrelated, unrelated.text);
  const terms = candidate('negotiation.event', { actors: ['Blackstone', 'the Company'],
    position_owner: 'Blackstone', subject: 'Revised merger agreement terms',
    disclosed_position: SOURCE54, negotiation_date: 'May 25, 2021', relative_time: null,
    conditions: [], related_event_references: [] }, current, SOURCE54);
  const binding = { profile_id: profile.profile_id, version: profile.version,
    process_contract_version: profile.process_contract_version,
    occurrence_identity_version: profile.occurrence_identity_version,
    concepts_digest: createHash('sha256').update(JSON.stringify(stable(profile.concepts))).digest('hex') };
  const body = { contract_version: audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_CONTRACT_VERSION,
    candidates: [contact, terms], target_candidate_ids: [contact.candidate_id, terms.candidate_id],
    reference_candidates: [previous, foreign], source_units: [prior, current, unrelated],
    target_process_profile_binding: binding };
  const batch = { audit_batch_id: contentId('candidate-source-audit-batch', body), ...body };
  const citations = row => [{ source_unit_id: row.source_unit_id, quotation: row.evidence.quotation }];
  const support = row => audit.candidateSourceAuditValuePointers(row.value).map(json_pointer => ({
    json_pointer, origin: 'CANDIDATE_QUOTATION', citations: citations(row) }));
  const output = { audit_batch_id: batch.audit_batch_id, target_process_profile_binding: binding,
    findings: batch.candidates.map(row => ({ candidate_id: row.candidate_id,
      field_support: support(row), source_findings: [], concept_fit: { state: 'SUPPORTED',
        reason: 'Synthetic validator input, not an independent source judgement.', citations: citations(row) } })),
    audit_proposals: [] };
  const check = value => audit.validateCandidateSourceAuditOutput({ batch, output: value });
  const issues = checked => audit.projectCandidateSourceAuditIssues({ schema: batch.contract_version,
    candidates: batch.candidates, field_support_assessments: checked.findings, audit_proposals: checked.audit_proposals });
  return { batch, output, contact, terms, previous, foreign, support, check, issues };
}

test('empty relation arrays with synthetic supported findings are valid, not relation-completeness proof', () => {
  const f = fixture(), before = structuredClone(f.batch), checked = f.check(f.output);
  for (const row of checked.findings) {
    assert.deepEqual(row.validation_errors, []);
    assert.equal(row.evidence_state, 'SUPPORTED');
    assert.equal(row.field_support.some(field => field.json_pointer.startsWith('/related_event_references')), false);
  }
  assert.deepEqual(f.issues(checked).candidate_issues, []);
  assert.equal(Object.hasOwn(checked, 'relationship_completeness'), false);
  const inventedLeaf = structuredClone(f.output);
  inventedLeaf.findings[0].field_support.push({
    json_pointer: '/related_event_references', origin: 'UNSUPPORTED', citations: []
  });
  assert.ok(f.check(inventedLeaf).findings[0].validation_errors.includes('FIELD_SUPPORT_INVALID'));
  assert.deepEqual(f.batch, before);
});

test('a valid proposed link neither creates nor clears semantic issues, and exact citations cannot prove entailment', () => {
  const f = fixture(), original = structuredClone(f.batch);
  for (const target of [f.contact, f.previous, f.foreign]) {
    const value = structuredClone(f.terms.value);
    value.related_event_references = [{ kind: 'SOURCE_ANCHOR', concept_id: target.concept_id,
      quotation: target.evidence.quotation }];
    const output = structuredClone(f.output);
    const support = f.support({ ...f.terms, value });
    const relation = support.find(row => row.json_pointer === '/related_event_references/0');
    relation.origin = target.source_unit_id === f.terms.source_unit_id ? 'CANDIDATE_QUOTATION' : 'OTHER_UNIT_CONTEXT';
    relation.citations = [{ source_unit_id: target.source_unit_id, quotation: target.evidence.quotation }];
    output.audit_proposals.push({ proposal_kind: 'NORMALISED_CANDIDATE_VALUE',
      candidate_id: f.terms.candidate_id, proposed_value: value, field_support: support, consideration_components: [] });
    const checked = f.check(output);
    assert.deepEqual(checked.audit_proposals[0].validation_errors, []);
    assert.equal(checked.audit_proposals[0].proposal_state, 'MACHINE_PROPOSED');
    assert.deepEqual(f.issues(checked).candidate_issues, []);
    assert.equal(JSON.stringify(checked).includes('"ACCEPTED"'), false);
    output.findings[1].field_support.find(row => row.json_pointer === '/disclosed_position').origin = 'UNSUPPORTED';
    output.findings[1].field_support.find(row => row.json_pointer === '/disclosed_position').citations = [];
    assert.ok(f.issues(f.check(output)).candidate_issues.some(row =>
      row.candidate_id === f.terms.candidate_id && row.issue_codes.includes('FIELD_SUPPORT_INCOMPLETE')));
  }
  // The unrelated office-lease link also passed shape checks. This is not an entailment test.
  assert.deepEqual(f.batch, original);
});
