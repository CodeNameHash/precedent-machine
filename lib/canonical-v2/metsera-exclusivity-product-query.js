const { canonicalJson, contentId } = require('./canonical-bytes');
const {
  PRODUCT_QUERY_ADMISSION_CONTEXT_SCHEMA,
  compileProductQueryIr,
} = require('./product-query-ir');
const {
  PILOT_PRODUCT_AUTHORITY_CONTEXT_SCHEMA,
  validatePilotProductAuthorityContext,
} = require('./pilot-product-authority-context');
const PROCESS_RESULT_DEFINITION = Object.freeze({
  stable_id: 'PROCESS_PHRASEBOOK_PASSAGE_RESULT',
  version: 1,
});
const CHECKED_PROCESS_EVIDENCE_KEYS = Object.freeze([
  'result_identity',
  'narration_revision',
  'predicate_witness_revision',
  'atomic_response_predicate_witness_revision',
  'result_input_lineage',
  'matched_passage_preview',
  'exact_detail_reference',
]);
const CANDIDATE_RELEASE_BINDING_KEYS = Object.freeze([
  'candidate_release_manifest_id',
  'candidate_release_manifest_payload_digest',
  'corpus_release_id',
]);

function fail(message) {
  throw new Error(`Metsera Product row: ${message}`);
}

function clone(value) {
  return JSON.parse(canonicalJson(value));
}

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) {
    return value;
  }
  Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}

function requireObject(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fail(`${label} must be an object`);
  }
}

function requireExactKeys(value, expected, label) {
  requireObject(value, label);
  if (
    canonicalJson(Object.keys(value).sort())
      !== canonicalJson([...expected].sort())
  ) {
    fail(`${label} does not have the exact required fields`);
  }
}

function authorityBoundContext(admission, authorityContext, authorityInput) {
  requireObject(authorityContext, 'Pilot Product authority context');
  requireObject(authorityInput, 'Pilot Product authority context input');
  try {
    validatePilotProductAuthorityContext(authorityContext, authorityInput);
  } catch (error) {
    fail(`the Pilot Product authority context is invalid: ${error.code || error.message}`);
  }
  if (
    authorityContext.schema_version !== PILOT_PRODUCT_AUTHORITY_CONTEXT_SCHEMA
    || authorityContext.candidate_release_manifest
      ?.candidate_release_manifest_id
      !== admission.candidate_release_manifest_id
    || authorityContext.candidate_release_manifest
      ?.canonical_payload_digest
      !== admission.candidate_release_manifest_payload_digest
  ) {
    fail('the Pilot Product authority context does not bind the admitted candidate release');
  }
  const queryAdmission = authorityContext.product_query_admission_context;
  if (
    !queryAdmission
    || queryAdmission.schema_version !== PRODUCT_QUERY_ADMISSION_CONTEXT_SCHEMA
    || queryAdmission.candidate_release_manifest_id
      !== admission.candidate_release_manifest_id
    || queryAdmission.candidate_release_manifest_payload_digest
      !== admission.candidate_release_manifest_payload_digest
  ) {
    fail('the exact Product query admission context is absent or cross-release');
  }
  const predicateAdmissions = queryAdmission.predicate_admissions.filter(
    (entry) => (
      entry.domain_key === 'PROCESS'
      && entry.predicate_key === 'EXCLUSIVITY_GRANTED'
      && entry.predicate_version === 1
    ),
  );
  if (
    predicateAdmissions.length !== 1
    || canonicalJson(predicateAdmissions[0].result_definitions)
      !== canonicalJson([PROCESS_RESULT_DEFINITION])
    || canonicalJson(predicateAdmissions[0].evidence_requirement_ids.slice().sort())
      !== canonicalJson(['EXACT_PASSAGE', 'EXACT_SOURCE_CITATION'])
  ) {
    fail('the exact Process predicate admission is absent');
  }
  const coverageIdentity = contentId(
    'PILOT_PRODUCT_AUTHORITY_CONTEXT_COVERAGE_ADMISSION/V1',
    {
      approved_pm_data_version_id: authorityContext.approved_pm_data_version_id,
      candidate_release_manifest_id:
        authorityContext.candidate_release_manifest
          .candidate_release_manifest_id,
      candidate_release_manifest_payload_digest:
        authorityContext.candidate_release_manifest
          .canonical_payload_digest,
      contract_bundle_id:
        authorityContext.canonical_contract_bundle.contract_bundle_id,
      contract_bundle_digest:
        authorityContext.canonical_contract_bundle.contract_bundle_digest,
      domain_key: predicateAdmissions[0].domain_key,
      predicate_key: predicateAdmissions[0].predicate_key,
      predicate_version: predicateAdmissions[0].predicate_version,
    },
  );
  if (!queryAdmission.coverage_identities.includes(coverageIdentity)) {
    fail('the exact Process coverage admission is absent');
  }
  return {
    authority_context: clone(authorityContext),
    coverage_identity: coverageIdentity,
    product_query_admission_context: clone(queryAdmission),
  };
}

function checkedProcessEvidence(input) {
  requireObject(input, 'Checked Process admission evidence');
  const evidence = {};
  for (const key of CHECKED_PROCESS_EVIDENCE_KEYS) {
    if (!(key in input)) {
      fail(`Checked Process admission evidence does not retain ${key}`);
    }
    evidence[key] = input[key];
  }
  return clone(evidence);
}

function queryDefinitionDigest(kind, evidence, authorityContext) {
  return contentId('METSERA_EXCLUSIVITY_PRODUCT_QUERY_DEFINITION/V1', {
    definition_kind: kind,
    checked_process_admission_evidence: {
      process_phrasebook_passage_result_id:
        evidence.result_identity.process_phrasebook_passage_result_id,
      result_identity_payload_digest:
        evidence.result_identity.canonical_payload_digest,
      narration_revision: evidence.narration_revision,
      predicate_witness_revision: evidence.predicate_witness_revision,
      atomic_response_predicate_witness_revision:
        evidence.atomic_response_predicate_witness_revision,
      result_input_lineage: evidence.result_input_lineage,
      matched_passage_preview: evidence.matched_passage_preview,
      exact_detail_reference: evidence.exact_detail_reference,
    },
    pilot_product_authority_context: authorityContext,
    candidate_release: authorityContext.candidate_release_manifest,
  });
}

function queryDefinition(kind, evidence, authorityContext) {
  const definitionInputDigest = queryDefinitionDigest(
    kind,
    evidence,
    authorityContext,
  );
  return {
    definition_id: contentId('METSERA_EXCLUSIVITY_PRODUCT_QUERY_DEFINITION_ID/V1', {
      definition_kind: kind,
      definition_input_digest: definitionInputDigest,
    }),
    payload_digest: contentId(
      'METSERA_EXCLUSIVITY_PRODUCT_QUERY_DEFINITION_PAYLOAD/V1',
      {
        definition_kind: kind,
        definition_input_digest: definitionInputDigest,
      },
    ),
  };
}

function buildProductQueryIr(admission, authority) {
  const evidence = checkedProcessEvidence(admission.admission_input);
  const cohort = queryDefinition(
    'METSERA_EXCLUSIVITY_COHORT',
    evidence,
    authority.authority_context,
  );
  const diversity = queryDefinition(
    'SOURCE_ORDER_DIVERSITY',
    evidence,
    authority.authority_context,
  );
  const coverage = queryDefinition(
    'METSERA_EXCLUSIVITY_COVERAGE',
    evidence,
    authority.authority_context,
  );
  const coveredSet = queryDefinition(
    'METSERA_EXCLUSIVITY_COVERED_SET',
    evidence,
    authority.authority_context,
  );
  const exclusions = queryDefinition(
    'METSERA_EXCLUSIVITY_COVERED_SET_EXCLUSIONS',
    evidence,
    authority.authority_context,
  );
  return compileProductQueryIr({
    admission: authority.product_query_admission_context,
    query: {
      domain_key: 'PROCESS',
      predicate_key: 'EXCLUSIVITY_GRANTED',
      predicate_version: 1,
      result_definition: clone(PROCESS_RESULT_DEFINITION),
      evidence_requirement_ids: [
        'EXACT_PASSAGE',
        'EXACT_SOURCE_CITATION',
      ],
      cohort: {
        cohort_definition_id: cohort.definition_id,
        cohort_definition_payload_digest: cohort.payload_digest,
      },
      filters: [{
        field_key: 'process_outcome',
        field_version: 1,
        operator: 'EQ',
        value: 'EXCLUSIVITY_GRANTED',
      }],
      sort: [],
      diversity: {
        definition_id: diversity.definition_id,
        payload_digest: diversity.payload_digest,
      },
      requested_columns: [{
        field_key: 'process_outcome',
        field_version: 1,
      }],
      pagination: {
        page_size: 8,
        cursor: null,
      },
      detail_actions: [
        'PARENT_BOUND_PARAGRAPH_CONTEXT',
        'PROCESS_NARRATION_EVIDENCE',
      ],
      coverage: {
        coverage_identity: authority.coverage_identity,
        coverage_payload_digest: coverage.payload_digest,
        covered_set_identity: coveredSet.definition_id,
        exclusions_identity: exclusions.definition_id,
      },
    },
  });
}

function compileMetseraExclusivityProductQueryFromCheckedProcessEvidence(input) {
  requireExactKeys(input, [
    'checked_process_admission_evidence',
    'candidate_release_binding',
    'pilot_product_authority_context',
    'pilot_product_authority_input',
  ], 'Metsera checked Process query input');
  const candidateRelease = input.candidate_release_binding;
  requireExactKeys(
    candidateRelease,
    CANDIDATE_RELEASE_BINDING_KEYS,
    'Candidate release binding',
  );
  requireExactKeys(
    input.checked_process_admission_evidence,
    CHECKED_PROCESS_EVIDENCE_KEYS,
    'Checked Process admission evidence',
  );
  const evidence = checkedProcessEvidence(input.checked_process_admission_evidence);
  const admission = {
    candidate_release_manifest_id:
      candidateRelease.candidate_release_manifest_id,
    candidate_release_manifest_payload_digest:
      candidateRelease.candidate_release_manifest_payload_digest,
    admission_input: evidence,
  };
  const authority = authorityBoundContext(
    admission,
    clone(input.pilot_product_authority_context),
    clone(input.pilot_product_authority_input),
  );
  if (
    authority.authority_context.candidate_release_manifest.corpus_release_id
      !== candidateRelease.corpus_release_id
  ) {
    fail('the exact Product authority context does not bind the candidate corpus release');
  }
  return deepFreeze(buildProductQueryIr(admission, authority));
}

module.exports = {
  PROCESS_RESULT_DEFINITION,
  authorityBoundContext,
  buildProductQueryIr,
  clone,
  compileMetseraExclusivityProductQueryFromCheckedProcessEvidence,
  deepFreeze,
  fail,
  requireObject,
};
