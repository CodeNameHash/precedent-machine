'use strict';

const { contentId } = require('./phase0-analysis');
const { verifyQuotation } = require('./phase1a-analysis');
const { VERSION, verifiedPersistentSourceUnits } = require('./persistent-source-evidence');
const SCHEMA = 'storylines-role-source-retrieval/1.0.0';
const RULES = Object.freeze({
  specific_officer_title: '\\b(?:chief (?:executive|financial|operating) officer|general counsel|lead independent director|executive chairman|non-executive chairman)\\b',
  adviser_definition: '\\b(?:act(?:ed|ing)?|serv(?:ed|ing|e)|engaged|retained)\\s+(?:as\\s+)?(?:its\\s+|their\\s+|the\\s+|an?\\s+)?(?:financial advis(?:e|o)r|legal counsel)\\b'
});
const EXTENDED_SCHEMA = 'storylines-role-source-retrieval/1.1.0';
const EXTENDED_RULES = Object.freeze({ ...RULES,
  additional_officer_title: '\\b(?:group managing director|managing director|president|chairman|chairwoman|chairperson|chair of (?:the )?board)\\b'
});

function selectRoleSourceEvidence({ input, profile, admission, retrievalVersion = SCHEMA }) {
  if (![SCHEMA, EXTENDED_SCHEMA].includes(retrievalVersion)) throw new Error('ROLE_SOURCE_RETRIEVAL_VERSION_INVALID');
  const rules = retrievalVersion === SCHEMA ? RULES : EXTENDED_RULES;
  if (!Array.isArray(input?.ordered_section?.source_unit_ids) || !input.ordered_section.source_unit_ids.length
    || new Set(input.ordered_section.source_unit_ids).size !== input.ordered_section.source_unit_ids.length) {
    throw new Error('ROLE_SOURCE_RETRIEVAL_SECTION_REQUIRED');
  }
  const matches = [];
  const allEvidence = [];
  for (const [sequence_index, id] of input.ordered_section.source_unit_ids.entries()) {
    const units = admission.sourceUnits.filter(unit => unit.source_unit_id === id);
    if (units.length !== 1) throw new Error('ROLE_SOURCE_RETRIEVAL_UNIT_MISMATCH');
    const unit = units[0];
    const descriptor = { transaction_id: input.transaction_id, admission_set_id: input.admission_set_id,
      ...Object.fromEntries(['document_id', 'source_unit_id', 'start_byte', 'end_byte', 'text_sha256'].map(k => [k, unit[k]])) };
    verifiedPersistentSourceUnits({ input: { ...input,
      persistent_source_evidence: { version: VERSION, sources: [descriptor] } }, profile, admission });
    const reasons = Object.entries(rules).flatMap(([rule, pattern]) =>
      [...unit.text.matchAll(new RegExp(pattern, 'ig'))].map(match => ({ rule, matched_text: match[0],
        start_byte: unit.start_byte + Buffer.byteLength(unit.text.slice(0, match.index)),
        end_byte: unit.start_byte + Buffer.byteLength(unit.text.slice(0, match.index + match[0].length)) })));
    if (!reasons.length) continue;
    matches.push({ sequence_index, descriptor, reasons });
    allEvidence.push({ transaction_id: input.transaction_id, admission_set_id: input.admission_set_id,
      evidence: verifyQuotation(unit, unit.text) });
  }
  const envelopeBytes = Buffer.byteLength(JSON.stringify({
    version: 'storylines-phase1a-prior-source-context/1.0.0', sources: allEvidence }));
  const overflow = matches.length > profile.limits.max_context_items || envelopeBytes > profile.limits.max_context_bytes;
  const body = { schema: retrievalVersion, state: overflow ? 'OVERFLOW_REFUSED' : matches.length ? 'EVIDENCE_SELECTED' : 'NO_MATCH_ROLE_UNKNOWN',
    transaction_id: input.transaction_id, admission_set_id: input.admission_set_id,
    ordered_section: structuredClone(input.ordered_section), profile_id: profile.profile_id,
    ...(['storylines-process-extraction/2.11.0','storylines-process-extraction/2.12.0','storylines-process-extraction/2.13.0','storylines-process-extraction/2.14.0'].includes(profile.process_contract_version) ? {
      extraction_profile_version: profile.version, extraction_profile_digest: contentId('extraction-profile', profile)
    } : {}),
    rules, source_unit_count: input.ordered_section.source_unit_ids.length,
    matches, full_evidence_envelope_bytes: envelopeBytes,
    limits: { max_context_items: profile.limits.max_context_items, max_context_bytes: profile.limits.max_context_bytes },
    persistent_source_evidence: !overflow && matches.length ? { version: VERSION, sources: matches.map(row => row.descriptor) } : null,
    role_facts_inferred: false, complete_role_coverage: false,
    delivery_requires_current_unit_and_combined_context_budget: true };
  if (body.persistent_source_evidence) {
    verifiedPersistentSourceUnits({ input: { ...input, persistent_source_evidence: body.persistent_source_evidence }, profile, admission });
  }
  return { selection_id: contentId('role-source-retrieval', body), ...body };
}

module.exports = { SCHEMA, RULES, EXTENDED_SCHEMA, EXTENDED_RULES, selectRoleSourceEvidence };
