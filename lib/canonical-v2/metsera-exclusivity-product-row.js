const {
  METSERA_PRODUCT_ADMISSION_SCHEMA,
  validateMetseraExclusivityProductAdmission,
} = require('./metsera-exclusivity-product-admission');
const {
  canonicalJson,
  contentId,
  sha256Hex,
} = require('./canonical-bytes');
const {
  validateProcessPhrasebookResultAdmissionReceipt,
} = require('./process-phrasebook-result-admission');
const {
  PROCESS_RESULT_DEFINITION,
  authorityBoundContext,
  buildProductQueryIr,
  clone,
  compileMetseraExclusivityProductQueryFromCheckedProcessEvidence,
  deepFreeze,
  fail,
  requireObject,
} = require('./metsera-exclusivity-product-query');
const {
  PRODUCT_DOMAIN_RESULT_VALIDATION_SCHEMA,
} = require('./product-citation-share-compiler');
const {
  PRODUCT_QUERY_RESULT_ADMISSION_RECEIPT_SCHEMA,
  PRODUCT_QUERY_RESULT_ADMISSION_STATE,
  requestedFieldProjectionIdentity,
} = require('./product-query-result-compiler');
const {
  PRODUCT_DOMAIN_VALIDATOR,
  compileProcessPhrasebookSharedRowBridge,
} = require('./process-phrasebook-shared-row-bridge');
const METSERA_PRODUCT_ROW_SCHEMA =
  'METSERA_EXCLUSIVITY_PRODUCT_ROW/V1';
const AUTHORITY_LIMITS = Object.freeze({
  query_execution: 'NONE',
  source_read: 'NONE',
  extraction: 'NONE',
  materialisation: 'NONE',
  writer: 'NONE',
  serving: 'NONE',
  release: 'NONE',
  canonical_write: 'NONE',
  database_write: 'NONE',
  import: 'NONE',
  activation: 'NONE',
  production: 'NONE',
});

function validateMetseraAdmission(value, sourceBytesByIdentity) {
  requireObject(value, 'Metsera Process admission');
  try {
    validateMetseraExclusivityProductAdmission(value, sourceBytesByIdentity);
  } catch (error) {
    fail(
      `the full materialisation-backed Product admission is invalid: ${
        error.code || error.message
      }`,
    );
  }
  if (
    value.schema_version !== METSERA_PRODUCT_ADMISSION_SCHEMA
    || value.source_treatment
      !== 'PROCESS_NARRATION_NOT_ACTUAL_DRAFTING'
    || value.adapter_state !== 'VALIDATED_NOT_RELEASE_BOUND'
    || Object.values(value.authority_limits || {}).some(
      (state) => state !== 'NONE',
    )
  ) {
    fail('the Process admission state is invalid');
  }
  const body = clone(value);
  delete body.product_admission_adapter_receipt_id;
  if (
    value.product_admission_adapter_receipt_id !== contentId(
      METSERA_PRODUCT_ADMISSION_SCHEMA,
      body,
    )
  ) {
    fail('the Process admission identity was changed');
  }
  try {
    validateProcessPhrasebookResultAdmissionReceipt(
      value.admission_receipt,
      value.admission_input,
    );
  } catch (error) {
    fail(`the signed Process admission is invalid: ${error.code || error.message}`);
  }
  const witness = value.admission_input.predicate_witness_revision;
  const membership = value.admission_input.candidate_release_membership;
  if (
    witness.predicate_key !== 'EXCLUSIVITY_GRANTED'
    || witness.predicate_state !== 'PRESENT'
    || witness.source_semantic_kind !== 'GRANT'
    || membership.membership_state !== 'NOT_RELEASE_BOUND'
    || membership.candidate_release_manifest_id
      !== value.candidate_release_manifest_id
    || membership.candidate_release_manifest_payload_digest
      !== value.candidate_release_manifest_payload_digest
  ) {
    fail('the admitted Process result does not preserve the pre-write release boundary');
  }
}

function admittedSourceCitation(admission) {
  const preview = admission.admission_input.matched_passage_preview;
  const label = admission.admission_input.exact_detail_reference
    .human_readable_source_label;
  const match = /^Metsera (DEFM14A), filed (\d{4}-\d{2}-\d{2}), Background of the Merger, event (\d{4}-\d{2}-\d{2})$/.exec(label);
  if (
    !match
    || match[2] !== '2025-10-09'
    || match[3] !== '2025-08-17'
    || match[2] === match[3]
  ) {
    fail('the exact Process citation does not preserve admitted filing and event dates');
  }
  return {
    source_document_identity: preview.source_document_identity,
    source_revision_id: preview.source_revision_id,
    form_type: match[1],
    filed_on: match[2],
    issuer_name: 'Metsera',
    source_location_label: 'Background of the Merger',
    event_date: match[3],
  };
}

function domainResult(admission) {
  const input = admission.admission_input;
  const payload = input.matched_passage_preview.verbatim_text;
  const payloadDigest = sha256Hex(
    Buffer.from(canonicalJson(payload), 'utf8'),
  );
  const validationBody = {
    validator_stable_id: PRODUCT_DOMAIN_VALIDATOR.stable_id,
    validator_version: PRODUCT_DOMAIN_VALIDATOR.version,
    validated_payload_digest: payloadDigest,
    validation_state: 'EXTERNALLY_VALIDATED',
  };
  return {
    domain_key: 'PROCESS',
    domain_result_definition: clone(PROCESS_RESULT_DEFINITION),
    domain_result_identity:
      input.result_identity.process_phrasebook_passage_result_id,
    domain_result_payload: payload,
    domain_result_payload_digest: payloadDigest,
    domain_result_validation: {
      schema_version: PRODUCT_DOMAIN_RESULT_VALIDATION_SCHEMA,
      ...validationBody,
      validation_receipt_id: contentId(
        PRODUCT_DOMAIN_RESULT_VALIDATION_SCHEMA,
        validationBody,
      ),
    },
    domain_result_source_representation_kind: 'VERBATIM_TEXT',
  };
}

function resultFields() {
  return [{
    field_reference: {
      field_key: 'process_outcome',
      field_version: 1,
    },
    value: 'EXCLUSIVITY_GRANTED',
  }];
}

function buildProductAdmissionReceipt(
  admission,
  authority,
  queryIr,
  result,
  fields,
) {
  const body = {
    schema_version: PRODUCT_QUERY_RESULT_ADMISSION_RECEIPT_SCHEMA,
    product_query_definition_id: queryIr.query_definition_id,
    approved_pm_data_version_id:
      queryIr.release_contract.approved_pm_data_version_id,
    candidate_release_manifest_id:
      queryIr.release_contract.candidate_release_manifest_id,
    candidate_release_manifest_payload_digest:
      queryIr.release_contract.candidate_release_manifest_payload_digest,
    domain_key: result.domain_key,
    domain_result_definition: clone(result.domain_result_definition),
    domain_result_identity: result.domain_result_identity,
    domain_result_payload_digest: result.domain_result_payload_digest,
    domain_validator_admission_identity:
      contentId('METSERA_PRODUCT_DOMAIN_VALIDATOR_ADMISSION/V1', {
        product_admission_adapter_receipt_id:
          admission.product_admission_adapter_receipt_id,
        process_admission_receipt_id:
          admission.admission_receipt.admission_receipt_id,
        process_phrasebook_result_id:
          admission.admission_input.result_identity
            .process_phrasebook_passage_result_id,
        exact_detail_reference_id:
          admission.admission_input.exact_detail_reference
            .exact_detail_reference_id,
        matched_passage_preview_id:
          admission.admission_input.matched_passage_preview.preview_id,
        authority_context_id:
          authority.authority_context.authority_context_id,
        product_query_definition_id: queryIr.query_definition_id,
      }),
    domain_validation_receipt_id:
      result.domain_result_validation.validation_receipt_id,
    query_coverage_identity:
      queryIr.coverage_contract.coverage_identity,
    covered_set_identity:
      queryIr.coverage_contract.covered_set_identity,
    query_cohort_identity:
      queryIr.cohort_contract.cohort_definition_id,
    predicate_evaluation_state: 'PASS',
    cohort_evaluation_state: 'PASS',
    filter_evaluation_state: 'PASS',
    covered_set_membership_state: 'PASS',
    requested_field_projection_identity:
      requestedFieldProjectionIdentity({
        queryIr,
        domainResult: result,
        resultFields: fields,
      }),
    admission_state: PRODUCT_QUERY_RESULT_ADMISSION_STATE,
    authority_state: 'NOT_GRANTED',
  };
  return {
    schema_version: body.schema_version,
    admission_receipt_id: contentId(
      PRODUCT_QUERY_RESULT_ADMISSION_RECEIPT_SCHEMA,
      body,
    ),
    ...body,
  };
}

function buildMetseraProductRow(
  admission,
  authorityContext,
  authorityInput,
  sourceBytesByIdentity,
) {
  validateMetseraAdmission(admission, sourceBytesByIdentity);
  const authority = authorityBoundContext(
    admission,
    authorityContext,
    authorityInput,
  );
  const queryIr = buildProductQueryIr(admission, authority);
  if (
    queryIr.query_definition_id
      !== admission.admission_input.passage_order_projection
        .product_query_definition_id
  ) {
    fail('the Process admission does not bind the exact Product Query IR');
  }
  const fields = resultFields();
  const result = domainResult(admission);
  const sourceCitation = admittedSourceCitation(admission);
  const productAdmissionReceipt = buildProductAdmissionReceipt(
    admission,
    authority,
    queryIr,
    result,
    fields,
  );
  const sharedRowReceipt = compileProcessPhrasebookSharedRowBridge({
    process_admission_input: admission.admission_input,
    process_admission_receipt: admission.admission_receipt,
    product_query_ir: queryIr,
    result_fields: fields,
    product_admission_receipt: productAdmissionReceipt,
    admitted_source_citation: sourceCitation,
  });
  const body = {
    schema_version: METSERA_PRODUCT_ROW_SCHEMA,
    product_admission_adapter_receipt_id:
      admission.product_admission_adapter_receipt_id,
    product_query_ir: queryIr,
    product_result_admission_receipt: productAdmissionReceipt,
    shared_row_adapter_receipt: sharedRowReceipt,
    row_state: 'VALIDATED_NOT_SERVED',
    authority_limits: AUTHORITY_LIMITS,
  };
  return {
    schema_version: body.schema_version,
    product_row_receipt_id: contentId(
      METSERA_PRODUCT_ROW_SCHEMA,
      body,
    ),
    ...body,
  };
}

function compileMetseraExclusivityProductRow(
  productAdmission,
  authorityContext,
  authorityInput,
  sourceBytesByIdentity,
) {
  const admission = clone(productAdmission);
  validateMetseraAdmission(admission, sourceBytesByIdentity);
  return deepFreeze(buildMetseraProductRow(
    admission,
    clone(authorityContext),
    clone(authorityInput),
    sourceBytesByIdentity,
  ));
}

function compileMetseraExclusivityProductQuery(
  productAdmission,
  authorityContext,
  authorityInput,
  sourceBytesByIdentity,
) {
  const admission = clone(productAdmission);
  validateMetseraAdmission(admission, sourceBytesByIdentity);
  const authority = authorityBoundContext(
    admission,
    clone(authorityContext),
    clone(authorityInput),
  );
  return deepFreeze(buildProductQueryIr(admission, authority));
}

function validateMetseraExclusivityProductRow(
  value,
  productAdmission,
  authorityContext,
  authorityInput,
  sourceBytesByIdentity,
) {
  const rebuilt = buildMetseraProductRow(
    clone(productAdmission),
    clone(authorityContext),
    clone(authorityInput),
    sourceBytesByIdentity,
  );
  if (canonicalJson(value) !== canonicalJson(rebuilt)) {
    fail('the Product row receipt was changed');
  }
  return true;
}

module.exports = {
  AUTHORITY_LIMITS,
  METSERA_PRODUCT_ROW_SCHEMA,
  compileMetseraExclusivityProductQueryFromCheckedProcessEvidence,
  compileMetseraExclusivityProductQuery,
  compileMetseraExclusivityProductRow,
  admittedSourceCitation,
  validateMetseraExclusivityProductRow,
};
