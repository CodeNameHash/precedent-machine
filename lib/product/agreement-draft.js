'use strict';

const { canonicalJson, contentId, sha256Hex } = require('../canonical-v2/canonical-bytes');
const {
  classifyDeterministicSectionFamilies,
} = require('../canonical-v2/native-producer/section-family-classifier');
const { parseFeeAmount, parseTailPeriodMonths } = require('../canonical-v2/native-producer/termination-fee-parse');
const { parseNoShopPeriod } = require('../canonical-v2/native-producer/no-shop-period-parse');
const { canonicalPeriodUnit, parseProductNoShopPeriod } = require('./no-shop-period-value');
const { FACT_LINES_INSTRUCTION } = require('./fact-lines');
const { parseTerminationDeadline } = require('../canonical-v2/native-producer/termination-deadline-parse');
const { validateLegalSchema, ABSENCE_STATES, RELATIONSHIP_TYPES } = require('./legal-schema');
const { REGISTERED_FAMILY_KEYS } = require('./family-taxonomy');
const { receivedProviderFailure } = require('./model-adapter');
const { canonicalRoleKeys } = require('./role-keys');
const { buildComponentTree, validateFactComponents, headlineSummaryProblems, repairHeadlineSummary, HEADLINE_SUMMARY_RULE, walk } = require('./fact-components');
const { FOOTER_LINE, FOOTER_GAP } = require('./source-display');
const { uncitedSectionSentences } = require('./uncited-sentences');
const { fusedLimbs, exceptionOnlyRepresentation, siblingTexts } = require('./representation-limbs');
const {
  tablesForFamily, familyHasTableShape, validateFactConclusions, normaliseConclusionValues, columnVocabulary, defaultConclusions, stripIntroRowCodes, tableForFact, ambiguousValueComponents,
  detailFromWords, rowFromWords, refineCodesByWords, routeByWords, aliasRowLabel,
} = require('./fact-conclusions');
const COMPONENT_KIND_LIST = require('../../contracts/product/fact-components.v2.json').component.component_kinds.join(', ');
const {
  resolveRecordedCrossSectionRelationships,
} = require('./cross-section-relationship-resolver');
const {
  buildSourceClosure,
  residualParagraphSpans,
  sectionTitle,
  utf8Slice,
  sourceClosureForModel,
  substantiveSections,
} = require('./source-context');

const DRAFT_VERSION = 'AGREEMENT_DRAFT/V1';
const MODEL_CALL_VERSION = 'PRODUCT_MODEL_CALL/V1';
const ROUTING_VERSION = 'PRODUCT_SECTION_ROUTING/V1';
const PROPOSAL_VERSION = 'PRODUCT_PROPOSAL/V1';
// Keys the Review read path attaches to a proposal after it was committed
// (the family's coverage_only flag). They are not part of the proposal's
// content identity. `conclusions` is NOT an annotation: it is compiled into
// the proposal before its id is computed, so it is part of the identity and
// the read path must return it exactly as written (Metsera V9, 2026-09-13).
// 2026-09-13: NCS generation 4 failed draft finalisation with
// DRAFT_NESTED_IDENTITY because coverage_only was hashed in.
const PROPOSAL_READ_ANNOTATIONS = Object.freeze(['coverage_only']);
const GROUP_VERSION = 'PRODUCT_PROPOSITION_GROUP/V1';
const LINK_VERSION = 'PRODUCT_FACT_LINK/V1';
const ISSUE_VERSION = 'PRODUCT_ISSUE/V1';
const COVERAGE_VERSION = 'PRODUCT_COVERAGE_ASSERTION/V1';
const SECTION_DRAFT_VERSION = 'AGREEMENT_SECTION_DRAFT/V1';
const TARGET_FAMILIES = REGISTERED_FAMILY_KEYS;
const SECTION_DISPOSITIONS = new Set(['FAMILY_ASSIGNED', 'IMMATERIAL', 'UNRESOLVED_UNUSUAL_PROVISION']);
const RESIDUAL_DISPOSITIONS = new Set(['KNOWN_FAMILY', 'IMMATERIAL', 'UNRESOLVED_UNUSUAL_PROVISION']);
const RESIDUAL_PASS_VERSION = 'PRODUCT_PARAGRAPH_RESIDUAL_PASS/V1';
const PROVIDER_OMISSION_RATIONALE = 'PROVIDER_OMITTED_REQUIRED_PARAGRAPH_DISPOSITION';
const MODEL_COVERAGE_OMISSION_CODE = 'MODEL_COVERAGE_KEY_OMITTED';
const PROPOSAL_STATES = new Set(['PROPOSED', 'REJECTED', 'SUPERSEDED']);

class AgreementDraftError extends Error {
  constructor(code, detail) {
    super(`${code}: ${detail}`);
    this.name = 'AgreementDraftError';
    this.code = code;
  }
}

function fail(code, detail) {
  throw new AgreementDraftError(code, detail);
}

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}

function plainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function requiredString(value, label) {
  if (typeof value !== 'string' || value.trim().length === 0) fail('MODEL_RESPONSE_SHAPE', label);
  return value;
}

function parseResponse(value, label) {
  if (plainObject(value)) return value;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      if (plainObject(parsed)) return parsed;
    } catch {}
  }
  fail('MODEL_RESPONSE_SHAPE', label);
}

function schemaFamilies(legalSchema) {
  return new Map(legalSchema.families.map((family) => [family.family_key, family]));
}

function routingFamilyContracts(legalSchema) {
  const families = schemaFamilies(legalSchema);
  return Object.fromEntries(TARGET_FAMILIES.map((familyKey) => {
    const family = families.get(familyKey);
    return [familyKey, {
      allowed_fact_types: family.required_fact_types,
      allowed_subtype_keys: family.subtypes.map((subtype) => subtype.subtype_key),
    }];
  }));
}

function ownedStructureNodeIds(agreementStructure, nodeId) {
  const byId = new Map((agreementStructure?.nodes || []).map((candidate) => [candidate.node_id, candidate]));
  const owned = [];
  for (const candidate of byId.values()) {
    const visited = new Set();
    let cursor = candidate;
    while (cursor && !visited.has(cursor.node_id)) {
      if (cursor.node_id === nodeId) {
        owned.push(candidate.node_id);
        break;
      }
      visited.add(cursor.node_id);
      cursor = cursor.parent_id ? byId.get(cursor.parent_id) : null;
    }
  }
  return owned;
}

function subtypeContract(family, subtypeKey) {
  const subtype = family.subtypes.find((candidate) => candidate.subtype_key === subtypeKey);
  if (!subtype) fail('PROPOSAL_SUBTYPE', `${family.family_key}.${subtypeKey}`);
  return subtype;
}

function makeIssue({ kind, code, message, familyKey = null, subtypeKey = null, nodeId = null, proposalId = null, sourceClosureId = null, sourceSpanIds = [] }) {
  const body = {
    schema_version: ISSUE_VERSION,
    kind,
    code,
    message,
    family_key: familyKey,
    subtype_key: subtypeKey,
    structure_node_id: nodeId,
    proposal_id: proposalId,
    source_closure_id: sourceClosureId,
    source_span_ids: sourceSpanIds,
    state: 'OPEN',
  };
  return deepFreeze({ ...body, issue_id: contentId(ISSUE_VERSION, body) });
}

function compileResidualPass({ response, call, node, closure, paragraphs }) {
  if (!Array.isArray(response.paragraphs)) fail('MODEL_RESPONSE_SHAPE', `residual:${node.reference}`);
  const byId = new Map(paragraphs.map((span, paragraphIndex) => [span.span_id, { span, paragraphIndex }]));
  const seen = new Set();
  const returned = new Map();
  const unknownIssues = [];
  let priorParagraphIndex = -1;
  for (const item of response.paragraphs) {
    if (!plainObject(item) || typeof item.source_span_id !== 'string' || !item.source_span_id.trim()) fail('MODEL_RESPONSE_SHAPE', `residual:${node.reference}`);
    const entry = byId.get(item.source_span_id);
    if (!entry) {
      unknownIssues.push(makeIssue({
        kind: 'VALIDATION', code: 'RESIDUAL_PARAGRAPH_UNKNOWN',
        message: canonicalJson({ model_call_id: call.model_call_id, unknown_row: item, context_only: true, explanation: 'Section context only; this is not a matched paragraph citation.' }),
        nodeId: node.node_id, sourceClosureId: closure.source_closure_id,
        sourceSpanIds: closure.full_section_span_id ? [closure.full_section_span_id] : [],
      }));
      continue;
    }
    if (seen.has(item.source_span_id)) fail('RESIDUAL_PARAGRAPH_DUPLICATE', typedJsonDetail(item.source_span_id));
    if (entry.paragraphIndex <= priorParagraphIndex) fail('RESIDUAL_PARAGRAPH_ORDER', node.reference);
    seen.add(item.source_span_id);
    priorParagraphIndex = entry.paragraphIndex;
    // The residual response contract offers the dispositions as a JSON list
    // of the allowed values ("disposition": ["KNOWN_FAMILY", ...]) meaning
    // one of them. A model that reads that literally answers with a
    // one-element list; String() then prints the bare word, which is why the
    // DeepSeek run of 2026-10-23 (34847358, section 3.1) failed every
    // section as "RESIDUAL_DISPOSITION: KNOWN_FAMILY" with the value plainly
    // in the allowed set. compileRouting already reads a one-element list
    // this way (canonicalRoutingDisposition); the residual pass now does
    // too. A list of two or more stays ambiguous and is still refused.
    const dispositionValue = Array.isArray(item.disposition) && item.disposition.length === 1
      && typeof item.disposition[0] === 'string' && RESIDUAL_DISPOSITIONS.has(item.disposition[0])
      ? item.disposition[0] : item.disposition;
    if (!RESIDUAL_DISPOSITIONS.has(dispositionValue)) fail('RESIDUAL_DISPOSITION', String(dispositionValue));
    const familyKeys = canonicalRoutingSet(item.family_keys || [], 'residual.family_keys');
    if (familyKeys.some((key) => !TARGET_FAMILIES.includes(key))) fail('RESIDUAL_FAMILY', familyKeys.join(','));
    // A known family needs its families. An unusual or immaterial paragraph
    // may name the families it sits near (NCS generation 5, 1.2: the Tolling
    // Period blackout answered UNRESOLVED_UNUSUAL_PROVISION with
    // MERGER_STRUCTURE_CLOSING and TERMINATION three attempts running and
    // failed the section): those names are context for the review, kept on
    // the disposition and in its issue, never a widening of the routing
    // (widenRoutingFromResidual reads KNOWN_FAMILY only).
    if (dispositionValue === 'KNOWN_FAMILY' && familyKeys.length === 0) fail('RESIDUAL_FAMILY_CONSISTENCY', item.source_span_id);
    returned.set(item.source_span_id, {
      source_span_id: item.source_span_id,
      paragraph_index: entry.paragraphIndex,
      disposition: dispositionValue,
      family_keys: familyKeys,
      rationale: requiredString(item.rationale, 'residual.rationale'),
    });
  }
  const dispositions = paragraphs.map((span, paragraphIndex) => returned.get(span.span_id) || {
    source_span_id: span.span_id,
    paragraph_index: paragraphIndex,
    disposition: 'UNRESOLVED_UNUSUAL_PROVISION',
    family_keys: [],
    rationale: PROVIDER_OMISSION_RATIONALE,
  });
  const body = {
    schema_version: RESIDUAL_PASS_VERSION,
    structure_node_id: node.node_id,
    section_reference: node.reference,
    source_closure_id: closure.source_closure_id,
    model_call_id: call.model_call_id,
    dispositions,
  };
  const residualPass = deepFreeze({ ...body, residual_pass_id: contentId(RESIDUAL_PASS_VERSION, body) });
  const issues = dispositions.filter((item) => item.disposition === 'UNRESOLVED_UNUSUAL_PROVISION').map((item) => makeIssue({
    kind: 'COVERAGE', code: 'UNRESOLVED_UNUSUAL_PROVISION',
    message: item.family_keys.length > 0 ? `${item.rationale} (near ${item.family_keys.join(', ')})` : item.rationale,
    nodeId: node.node_id, sourceClosureId: closure.source_closure_id, sourceSpanIds: [item.source_span_id],
  }));
  const coverage = dispositions.map((item) => makeCoverage({
    subjectKind: 'RESIDUAL_PARAGRAPH', subjectId: item.source_span_id,
    state: item.disposition === 'UNRESOLVED_UNUSUAL_PROVISION' ? 'UNRESOLVED' : 'FOUND',
    nodeId: node.node_id, reason: item.disposition, modelCallId: call.model_call_id,
  }));
  return { residualPass, issues: [...issues, ...unknownIssues], coverage };
}

function makeCoverage({ subjectKind, subjectId, state, familyKey = null, subtypeKey = null, requiredRole = null, nodeId = null, reason = null, modelCallId = null }) {
  if (!ABSENCE_STATES.includes(state)) fail('COVERAGE_STATE', state);
  const body = {
    schema_version: COVERAGE_VERSION,
    subject_kind: subjectKind,
    subject_id: subjectId,
    family_key: familyKey,
    subtype_key: subtypeKey,
    required_role: requiredRole,
    structure_node_id: nodeId,
    state,
    reason,
    model_call_id: modelCallId,
    lawyer_confirmed: false,
  };
  return deepFreeze({ ...body, coverage_assertion_id: contentId(COVERAGE_VERSION, body) });
}

// Work package 43 (plan finding (260)): the sentence-level silent absence of
// one section, as the coverage issue a lawyer acknowledges in review. Written
// once here so the draft and the audit script (lib/product/uncited-sentences.js)
// share the rule. Null when the section proposed nothing (the thin guard and
// the page's section list own that case) or when every operative sentence is
// cited.
function sectionUncitedIssue({ closure, proposals, node }) {
  if (!Array.isArray(proposals) || proposals.length === 0) return null;
  const spans = (closure && closure.spans) || [];
  const full = spans.find((span) => span.span_id === closure.full_section_span_id);
  if (!full || typeof full.exact_text !== 'string') return null;
  const uncited = uncitedSectionSentences({
    sectionText: full.exact_text,
    startByte: Number(full.start_byte) || 0,
    proposals,
  });
  if (uncited.length === 0) return null;
  const snippetOf = (text) => {
    const words = text.replace(/\s+/g, ' ').trim();
    if (words.length <= 140) return words;
    const cut = words.slice(0, 140);
    // Cut at the last space when it is past the halfway point; a long token
    // with no space before 140 (a URL) is cut where it is (the review of
    // 2026-10-25, nit 16).
    const at = cut.lastIndexOf(' ');
    return `${(at > 70 ? cut.slice(0, at) : cut).trim()}…`;
  };
  const snippets = uncited.slice(0, 3).map((sentence) => `"${snippetOf(sentence.text)}"`);
  const more = uncited.length > snippets.length ? ` and ${uncited.length - snippets.length} more` : '';
  return makeIssue({
    kind: 'COVERAGE', code: 'UNCITED_OPERATIVE_SENTENCES',
    message: `${uncited.length} sentence${uncited.length === 1 ? '' : 's'} in this section state${uncited.length === 1 ? 's' : ''} an obligation and no fact cites ${uncited.length === 1 ? 'it' : 'them'}: ${snippets.join('; ')}${more}. Add a fact or record why the words state no separate effect.`,
    nodeId: node?.node_id ?? null, sourceClosureId: closure?.source_closure_id ?? null,
    sourceSpanIds: closure?.full_section_span_id ? [closure.full_section_span_id] : [],
  });
}

function sealSectionResult(result) {
  const sorted = (items, key) => [...items].sort((left, right) => String(left[key]).localeCompare(String(right[key])));
  const canonicalItems = (items, key) => sorted(uniqueById(items, key), key);
  const spans = canonicalItems(result.spans, 'span_id');
  const body = {
    schema_version: SECTION_DRAFT_VERSION,
    ...result,
    source_closure: { ...result.source_closure, spans },
    model_calls: canonicalItems(result.model_calls, 'model_call_id'),
    spans,
    proposals: canonicalItems(result.proposals, 'proposal_id'),
    groups: canonicalItems(result.groups, 'proposition_group_id'),
    links: canonicalItems(result.links, 'fact_link_id'),
    issues: canonicalItems(result.issues, 'issue_id'),
    coverage: canonicalItems(result.coverage, 'coverage_assertion_id'),
  };
  return deepFreeze({ ...body, section_result_id: contentId(SECTION_DRAFT_VERSION, body) });
}

function extractionDeclined(response, routedFamilies) {
  if (!plainObject(response)) return false;
  const proposals = Array.isArray(response.proposals) ? response.proposals : [];
  if (proposals.length > 0) return false;
  // A decline is the model's explicit answer: no proposals and a coverage
  // object marking every routed family UNRESOLVED (Metsera generation 2:
  // nine sections came back that way). A response with no coverage object
  // at all (a recorded pre-coverage response replayed in tests) is not a
  // decline; its families resolve to UNRESOLVED as before.
  if (!plainObject(response.coverage)) return false;
  // A replayed recording whose provider could not be adapted for a family
  // says so in provider_incompatibilities; that UNRESOLVED has a stated
  // cause and is not a decline either.
  if (Array.isArray(response.provider_incompatibilities) && response.provider_incompatibilities.length > 0) return false;
  const coverage = response.coverage;
  return routedFamilies.every((familyKey) => (Object.hasOwn(coverage, familyKey) ? coverage[familyKey] : 'UNRESOLVED') === 'UNRESOLVED');
}

function modelInvocationId(attemptToken, kind) {
  if (!attemptToken) return null;
  return sha256Hex(['PRODUCT_MODEL_INVOCATION/V1', attemptToken, kind].join('\x1f'));
}

async function invokeModel(model, {
  kind, promptVersion, request, nodeId, attemptToken = null, onModelCall = null, context = null,
}) {
  if (!model || typeof model.complete !== 'function') fail('MODEL_REQUIRED', 'model.complete is required');
  if (onModelCall !== null && typeof onModelCall !== 'function') fail('MODEL_CALL_CALLBACK', 'onModelCall must be a function');
  const started = Date.now();
  const recordFailure = async (error, failure) => {
    const inputKnown = Number.isSafeInteger(failure.input_tokens) && failure.input_tokens >= 0;
    const outputKnown = Number.isSafeInteger(failure.output_tokens) && failure.output_tokens >= 0;
    const costKnown = Number.isSafeInteger(failure.cost_microusd) && failure.cost_microusd >= 0;
    const usageStatus = inputKnown && outputKnown ? 'KNOWN' : inputKnown || outputKnown ? 'PARTIAL' : 'UNKNOWN';
    const body = {
      schema_version: MODEL_CALL_VERSION,
      call_kind: kind,
      prompt_version: promptVersion,
      provider_id: requiredString(failure.provider_id, `${kind}.provider_id`),
      model_id: requiredString(failure.model_id, `${kind}.model_id`),
      structure_node_id: nodeId,
      request: failure.raw_request === undefined ? request : failure.raw_request,
      response: {
        schema_version: 'PRODUCT_MODEL_FAILURE_RESPONSE/V1',
        status: failure.provider_completion_confirmed ? 'LOCAL_VALIDATION_FAILED' : 'PROVIDER_RESPONSE_REJECTED',
        provider_completion_confirmed: failure.provider_completion_confirmed === true,
        raw_response: failure.raw_response,
        usage: {
          status: usageStatus,
          input_tokens: inputKnown ? failure.input_tokens : null,
          output_tokens: outputKnown ? failure.output_tokens : null,
        },
        cost: {
          status: costKnown ? 'KNOWN' : 'UNKNOWN',
          cost_microusd: costKnown ? failure.cost_microusd : null,
        },
        validation_error: {
          name: error.name || 'Error',
          code: typeof error.code === 'string' ? error.code : null,
          message: error.message,
        },
      },
      ...(attemptToken ? { invocation_id: modelInvocationId(attemptToken, kind) } : {}),
      input_tokens: inputKnown ? failure.input_tokens : 0,
      output_tokens: outputKnown ? failure.output_tokens : 0,
      cost_microusd: costKnown ? failure.cost_microusd : 0,
      duration_ms: Number.isSafeInteger(failure.duration_ms) && failure.duration_ms >= 0
        ? failure.duration_ms : Math.max(0, Date.now() - started),
    };
    const call = deepFreeze({ ...body, model_call_id: contentId(MODEL_CALL_VERSION, body) });
    if (onModelCall) await onModelCall(call);
    throw error;
  };
  let result;
  try {
    // `context` (work package E1: the agreement's text for the
    // cached-agreement profile) travels beside the request and is never
    // part of it: the provider sends it under its own cache breakpoint and
    // stores a marker; the recorded adapter's key ignores it.
    result = await model.complete({ call_kind: kind, prompt_version: promptVersion, request, ...(context ? { context } : {}) });
  } catch (error) {
    const failure = receivedProviderFailure(error);
    if (!failure) throw error;
    return recordFailure(error, failure);
  }
  if (!plainObject(result)) fail('MODEL_RESULT', `${kind}:${nodeId}`);
  let response;
  try {
    response = parseResponse(result.response ?? result.raw_response, `${kind}:${nodeId}`);
  } catch (error) {
    return recordFailure(error, {
      provider_id: result.provider_id,
      model_id: result.model_id,
      raw_request: result.raw_request,
      raw_response: result.raw_response === undefined ? result.response : result.raw_response,
      provider_completion_confirmed: result.provider_completion_confirmed === true,
      input_tokens: result.input_tokens,
      output_tokens: result.output_tokens,
      cost_microusd: result.cost_microusd,
      duration_ms: result.duration_ms,
    });
  }
  const rawRequest = result.raw_request === undefined ? request : result.raw_request;
  const rawResponse = result.raw_response === undefined ? response : result.raw_response;
  const metrics = {
    input_tokens: Number.isSafeInteger(result.input_tokens) && result.input_tokens >= 0 ? result.input_tokens : 0,
    output_tokens: Number.isSafeInteger(result.output_tokens) && result.output_tokens >= 0 ? result.output_tokens : 0,
    cost_microusd: Number.isSafeInteger(result.cost_microusd) && result.cost_microusd >= 0 ? result.cost_microusd : 0,
    duration_ms: Number.isSafeInteger(result.duration_ms) && result.duration_ms >= 0 ? result.duration_ms : Math.max(0, Date.now() - started),
  };
  const body = {
    schema_version: MODEL_CALL_VERSION,
    call_kind: kind,
    prompt_version: promptVersion,
    provider_id: requiredString(result.provider_id, `${kind}.provider_id`),
    model_id: requiredString(result.model_id, `${kind}.model_id`),
    structure_node_id: nodeId,
    request: rawRequest,
    response: rawResponse,
    ...(attemptToken ? { invocation_id: modelInvocationId(attemptToken, kind) } : {}),
    ...metrics,
    // A call answered from an earlier attempt's record (work package D3,
    // lib/product/attempt-resume.js) names that record and spends nothing.
    ...(typeof result.resumed_from_model_call_id === 'string' ? { resumed_from_model_call_id: result.resumed_from_model_call_id } : {}),
  };
  const call = deepFreeze({ ...body, model_call_id: contentId(MODEL_CALL_VERSION, body) });
  if (onModelCall) await onModelCall(call);
  return deepFreeze({ call, response });
}

function uniqueStrings(value, label) {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) fail('MODEL_RESPONSE_SHAPE', label);
  return [...new Set(value)];
}

function typedJsonDetail(value) {
  const type = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
  try {
    return canonicalJson({ type, value });
  } catch {
    return canonicalJson({ type, value: null, representation: String(value) });
  }
}

function canonicalRoutingSet(value, label) {
  return uniqueStrings(value, label).sort((left, right) => left.localeCompare(right));
}

function canonicalLinkSourceSpanIds(value) {
  return canonicalRoutingSet(value, 'link.source_span_ids');
}

function canonicalProposalSourceSpanIds(value) {
  return canonicalRoutingSet(value, 'proposal.source_span_ids');
}

function canonicalRoutingDisagreements(value) {
  if (!Array.isArray(value)) return [];
  const byCanonicalValue = new Map();
  for (const item of value) {
    if (!plainObject(item) || canonicalJson(Object.keys(item).sort()) !== canonicalJson(['family_key', 'reason'])) {
      fail('ROUTING_DISAGREEMENT_SHAPE', typedJsonDetail(item));
    }
    requiredString(item.family_key, 'routing.deterministic_disagreements[].family_key');
    requiredString(item.reason, 'routing.deterministic_disagreements[].reason');
    if (!TARGET_FAMILIES.includes(item.family_key)) continue;
    const key = canonicalJson(item);
    if (!byCanonicalValue.has(key)) byCanonicalValue.set(key, item);
  }
  return [...byCanonicalValue.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([, item]) => item);
}

function canonicalRoutingDisposition(value, families = []) {
  if (Array.isArray(value) && value.length === 1
    && typeof value[0] === 'string' && SECTION_DISPOSITIONS.has(value[0])) return value[0];
  if (Array.isArray(value) && value.length === 2 && families.length > 0
    && new Set(value).size === 2 && value.includes('FAMILY_ASSIGNED') && value.includes('IMMATERIAL')) {
    return 'FAMILY_ASSIGNED';
  }
  return value;
}

function compileRouting({ response, call, node, deterministicEvidence, source = null }) {
  const families = canonicalRoutingSet(response.families, 'routing.families');
  if (families.some((family) => !TARGET_FAMILIES.includes(family))) fail('ROUTING_FAMILY', families.join(','));
  const disposition = canonicalRoutingDisposition(response.disposition, families);
  if (!SECTION_DISPOSITIONS.has(disposition)) fail('ROUTING_DISPOSITION', typedJsonDetail(response.disposition));
  if ((families.length > 0) !== (disposition === 'FAMILY_ASSIGNED')) {
    fail('ROUTING_CONSISTENCY', node.reference);
  }
  const disagreements = canonicalRoutingDisagreements(response.deterministic_disagreements);
  for (const evidence of deterministicEvidence) {
    if (families.includes(evidence.section_family)) continue;
    const disagreement = disagreements.find((item) => item?.family_key === evidence.section_family
      && typeof item.reason === 'string' && item.reason.trim().length > 0);
    if (!disagreement) fail('ROUTING_EVIDENCE_UNRECONCILED', `${node.reference}:${evidence.section_family}`);
  }
  const body = {
    schema_version: ROUTING_VERSION,
    structure_node_id: node.node_id,
    section_reference: node.reference,
    model_call_id: call ? call.model_call_id : null,
    deterministic_evidence: deterministicEvidence,
    deterministic_disagreements: disagreements,
    families,
    disposition,
    rationale: typeof response.rationale === 'string' ? response.rationale : null,
    // Work package E3 part 2 (the fresh sheet, plan finding (185)): a
    // routing the code decided from the heading and the defined terms,
    // with no model call, says so.
    ...(source ? { routing_source: source } : {}),
  };
  return deepFreeze({ ...body, section_routing_id: contentId(ROUTING_VERSION, body) });
}

// Metsera generation 5 (2026-09-14): 3.04 (authority, board approval,
// takeover statutes) was routed IMMATERIAL because the router reads the
// family catalogue's allowed fact types, and 3.08 (absence of changes) to
// INTERIM_OPERATING alone, so neither was extracted as a representation
// although the residual pass named REPRESENTATIONS on their paragraphs.
// The routing is widened, never narrowed, by two facts the code holds:
// a section under an article headed "Representations and Warranties" is
// routed to REPRESENTATIONS, and a family the residual pass names on a
// paragraph of the section is routed. The record keeps the model's own
// answer (model_families) and says which families were added and why.
const REPRESENTATIONS_ARTICLE = /representations?\s+and\s+warranties/i;

// A synthetic article-introduction node ("III-INTRO"): the sectionizer's
// name for the words between an article heading and its first section.
// The section that carries the agreement's no-other-representations clause
// is headed as such; its heading is the section text's first line.
const NO_OTHER_REPS_HEADING = /no\s+other\s+representations|non-?reliance|exclusivity\s+of\s+representations|no\s+additional\s+representations|disclaimer\s+of\s+(other\s+)?representations/i;
function isNoOtherRepsSection(closure) {
  const section = (closure?.spans || []).find((span) => span.span_id === closure.full_section_span_id);
  const heading = String(section?.exact_text || '').slice(0, 200).split(/\n/)[0];
  return NO_OTHER_REPS_HEADING.test(heading);
}

function isArticleIntroduction(node) {
  return /-INTRO$/.test(String(node?.reference || ''));
}

function schemaHasSubtype(familyMap, familyKey, subtypeKey) {
  const family = familyMap.get(familyKey);
  return !!family && (family.subtypes || []).some((subtype) => subtype.subtype_key === subtypeKey);
}

function sectionWords(sourceDocument, node) {
  if (!node?.span) return null;
  return utf8Slice(sourceDocument.canonical_text, node.span.start_byte, node.span.end_byte);
}

function articleHeading(sourceDocument, agreementStructure, node) {
  const byId = new Map((agreementStructure.nodes || []).map((item) => [item.node_id, item]));
  let cursor = byId.get(node.parent_id);
  while (cursor && cursor.kind !== 'ARTICLE') cursor = byId.get(cursor.parent_id);
  if (!cursor || !cursor.span) return null;
  return utf8Slice(sourceDocument.canonical_text, cursor.span.start_byte, cursor.span.end_byte)
    .slice(0, 400).split('\n').map((line) => line.trim()).filter(Boolean).slice(0, 2).join(' ');
}

// Terns/Merck (run 8cdb7c16, 2026-12-16): Section 8.3 says each fee is the
// payee's "sole and exclusive remedy" and "liquidated damages", but the
// router sent 8.3 to TERMINATION_FEE alone, and the fee-as-exclusive-remedy
// subtype lives in SPECIFIC_PERFORMANCE_REMEDIES, so no fact recorded it.
// A section whose own words make a termination fee the exclusive remedy or
// liquidated damages is routed to that family too.
const FEE_EXCLUSIVE_REMEDY = /\btermination fee\b(?:[^.;]|\.(?=\S)){0,400}?\b(?:sole and exclusive remedy|exclusive remedy|liquidated damages)\b/i;

function widenRouting({ routing, residual, heading, sectionText = null }) {
  const added = new Map();
  if (heading && REPRESENTATIONS_ARTICLE.test(heading) && !routing.families.includes('REPRESENTATIONS')) {
    added.set('REPRESENTATIONS', 'ARTICLE_HEADING');
  }
  if (typeof sectionText === 'string' && FEE_EXCLUSIVE_REMEDY.test(sectionText) && !routing.families.includes('SPECIFIC_PERFORMANCE_REMEDIES')) {
    added.set('SPECIFIC_PERFORMANCE_REMEDIES', 'FEE_EXCLUSIVE_REMEDY_WORDS');
  }
  for (const item of residual?.residualPass?.dispositions || []) {
    if (item.disposition !== 'KNOWN_FAMILY') continue;
    for (const familyKey of item.family_keys) {
      if (!routing.families.includes(familyKey) && !added.has(familyKey)) added.set(familyKey, 'RESIDUAL_PARAGRAPH');
    }
  }
  if (added.size === 0) return routing;
  const { section_routing_id: _id, ...body } = routing;
  const widened = {
    ...body,
    model_families: routing.model_families || routing.families,
    model_disposition: routing.model_disposition || routing.disposition,
    families: [...new Set([...routing.families, ...added.keys()])].sort(),
    disposition: 'FAMILY_ASSIGNED',
    widened_families: [...added].map(([family_key, reason]) => ({ family_key, reason })).sort((left, right) => left.family_key.localeCompare(right.family_key)),
  };
  return deepFreeze({ ...widened, section_routing_id: contentId(ROUTING_VERSION, widened) });
}

// Work package 13 (plan finding (79)): the closure span kinds a component's
// origin may cite. OWN words are the section's (the full-section fallback
// below); CHAPEAU and INTRO words come from the chapeau spans (the governing
// chapeau, the article introduction); DEFINITION words from the definition
// spans.
// The manager's terms (work package 13 (a), 2026-10-18 16:45 UTC): "INTRO/
// CHAPEAU origins to chapeau spans; OWN to operative/full-section spans of
// the section; DEFINITION to definition spans; CROSS_REFERENCE to
// cross-reference spans". OWN words resolve through the full section span
// above; the inherited origins resolve through the kinds named here.
const INHERITED_SPAN_KINDS = Object.freeze({ CHAPEAU: ['CHAPEAU'], INTRO: ['CHAPEAU'], DEFINITION: ['DEFINITION'], CROSS_REFERENCE: ['CROSS_REFERENCE'] });
// The context spans of a closure (never the section's own words), keyed by
// span kind: an evidence quote cited on one of them carries no origin, so
// the span's kind stands for it (work package 20, below).
const CONTEXT_SPAN_RELOCATION = Object.freeze({ CHAPEAU: ['CHAPEAU'], DEFINITION: ['DEFINITION'], CROSS_REFERENCE: ['CROSS_REFERENCE'] });

// Work package 21 (finding (172), the manager's message of 22:30 UTC;
// implementer E's ledger, lever 1: the 64-hex span ids are 20 per cent of
// the model's answer). Two ways a span may be cited short of its id, both
// read here so the validator stands on its own whichever request profile
// produced the answer. (1) The manager's form: a per-call alias table
// supplied with the response (response.span_aliases, a small integer to a
// 64-hex id, as an object or a list of {alias, span_id}); expandSpanAliases
// replaces every integer alias in the answer with its id before any other
// rule runs, and an integer alias the table does not hold stays as written
// and holds its component SPAN_ALIAS_UNKNOWN. (2) Implementer E's lean
// request profile (finding (182)): the closure's spans aliased s1..sn in
// closure order (spanAliases, below), which normaliseLeanResponse maps
// back before the compiler and resolveSpanReference also reads directly;
// or a unique prefix of eight or more hex characters of the id. The
// request side (what the model is told, what the closure shows) is E's;
// nothing here changes it.
function resolveSpanReference(closure, reference) {
  if (typeof reference !== 'string' || !reference) return null;
  const spans = closure?.spans || [];
  if (spans.some((span) => span.span_id === reference)) return { span_id: reference, how: 'id' };
  const lean = spanAliases(spans).toId.get(reference.toLowerCase());
  if (lean) return { span_id: lean, how: 'alias' };
  if (/^[0-9a-f]{8,63}$/.test(reference)) {
    const matches = spans.filter((span) => span.span_id.startsWith(reference));
    if (matches.length === 1) return { span_id: matches[0].span_id, how: 'prefix' };
  }
  return null;
}

// The response's alias table as a Map of alias string to span id; an
// absent or malformed table is empty.
function spanAliasTable(response) {
  const table = new Map();
  const raw = response?.span_aliases;
  if (Array.isArray(raw)) {
    for (const entry of raw) if (plainObject(entry) && entry.alias !== undefined && typeof entry.span_id === 'string') table.set(String(entry.alias), entry.span_id);
  } else if (plainObject(raw)) {
    for (const [alias, id] of Object.entries(raw)) if (typeof id === 'string') table.set(String(alias), id);
  }
  return table;
}

const INTEGER_ALIAS = /^\d{1,6}$/;
// Every source_span_id (components, their children, evidence quotes, links
// and cross-section links) that is an integer alias in the table is
// replaced by its id, on a copy of the response; an integer alias the
// table lacks is left as written. Returns the copy and the table's size.
function expandSpanAliases(response) {
  const table = spanAliasTable(response);
  if (table.size === 0) return { response, expanded: 0 };
  let expanded = 0;
  const expandId = (value) => {
    const key = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : (typeof value === 'string' ? value : null);
    if (key !== null && INTEGER_ALIAS.test(key) && table.has(key)) { expanded += 1; return table.get(key); }
    return typeof value === 'number' ? String(value) : value;
  };
  const expandList = (list) => (Array.isArray(list) ? list.map(expandId) : list);
  const expandItems = (items) => (Array.isArray(items) ? items.map((item) => (plainObject(item) ? {
    ...item,
    ...(item.source_span_id !== undefined ? { source_span_id: expandId(item.source_span_id) } : {}),
    ...(item.children !== undefined ? { children: expandItems(item.children) } : {}),
    ...(item.evidence_quotes !== undefined ? { evidence_quotes: expandItems(item.evidence_quotes) } : {}),
    ...(item.components !== undefined ? { components: expandItems(item.components) } : {}),
    ...(item.source_span_ids !== undefined ? { source_span_ids: expandList(item.source_span_ids) } : {}),
    ...(item.target_source_span_ids !== undefined ? { target_source_span_ids: expandList(item.target_source_span_ids) } : {}),
  } : item)) : items);
  const copy = { ...response };
  for (const key of ['proposals', 'links', 'cross_section_links']) if (Array.isArray(copy[key])) copy[key] = expandItems(copy[key]);
  return { response: copy, expanded };
}

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Work package 20 (b) (B's defect (5), finding (105); NCS generation 5, 5.4:
// "any information relating to the Transactions,\n49\nthe Company or Parent",
// the model's TRIGGER cut at the footer): a quote whose words run across an
// SEC page footer is matched with the footer line skipped. The quote's
// words, in order, with any whitespace between them, must enclose exactly a
// footer line (source-display.js FOOTER_LINE: "-43-", "-ii-" or a bare page
// number on a line of its own); a quote the words match without a footer
// inside is not taken this way, so whitespace alone never relaxes the
// verbatim rule. The match's bytes include the footer; the span's text is
// those bytes, which the page shows without the footer.
function footerTolerantMatches(sourceBytes, span, quote) {
  const tokens = String(quote).split(/\s+/).filter(Boolean);
  if (tokens.length < 2) return [];
  const text = sourceBytes.subarray(span.start_byte, span.end_byte).toString('utf8');
  if (!FOOTER_LINE.test(text)) return [];
  const pattern = new RegExp(tokens.map(escapeRegExp).join(`(?:${FOOTER_GAP}|\\s+)`), 'g');
  const matches = [];
  for (let found = pattern.exec(text); found; found = pattern.exec(text)) {
    const footer = FOOTER_LINE.exec(found[0]);
    if (footer) {
      const start = span.start_byte + Buffer.byteLength(text.slice(0, found.index), 'utf8');
      matches.push({ start, end: start + Buffer.byteLength(found[0], 'utf8'), footer: footer[0].trim() });
    }
    pattern.lastIndex = found.index + 1;
  }
  return matches;
}

// Work package 21 (finding (172); implementer E's ledger, lever 7 and the
// output floor): the words of an evidence item or component may be named
// three ways. A quote (the verbatim words, as before); byte offsets
// (start_byte and end_byte on the canonical text, half-open, as the
// request's spans are given; the words are those bytes); or anchors
// (quote_start and quote_end, the first and last few words, the words
// being the shortest run of the cited span that opens on the one and
// closes on the other, exactly one such run or the item is held
// ANCHORS_AMBIGUOUS / ANCHORS_NOT_FOUND). Every form resolves through the
// same matching, relocation and footer rules below and yields the same
// span, so the facts are identical whichever the model wrote.
function evidenceWords(sourceDocument, evidence, span = null) {
  const hasQuote = typeof evidence?.quote === 'string' && evidence.quote.trim().length > 0;
  // Implementer E's lean profile (finding (182)): quote_offsets, the
  // zero-based character offsets of the words within the cited span's
  // exact_text, end exclusive. Read here as the absolute byte pair they
  // name, so one rule serves both forms; without the span there is no
  // text to count in, and the component holds.
  if (Array.isArray(evidence?.quote_offsets) && evidence.quote_offsets.length === 2 && !Number.isSafeInteger(evidence?.start_byte)) {
    const [first, last] = evidence.quote_offsets.map(Number);
    if (!span) return { mode: 'offsets', quote: hasQuote ? evidence.quote : '', offsets: [first, last], invalid: 'OFFSETS_SPAN_UNKNOWN' };
    const characters = Array.from(String(span.exact_text || ''));
    if (!Number.isInteger(first) || !Number.isInteger(last) || first < 0 || last <= first || last > characters.length) {
      return { mode: 'offsets', quote: hasQuote ? evidence.quote : '', offsets: [first, last], invalid: 'INVALID_OFFSETS' };
    }
    const startByte = span.start_byte + Buffer.byteLength(characters.slice(0, first).join(''), 'utf8');
    const quote = characters.slice(first, last).join('');
    const offsets = [startByte, startByte + Buffer.byteLength(quote, 'utf8')];
    if (hasQuote && evidence.quote !== quote) return { mode: 'offsets', quote: evidence.quote, offsets, invalid: 'OFFSETS_DISAGREE_WITH_QUOTE' };
    return { mode: 'offsets', quote, offsets, relative: evidence.quote_offsets };
  }
  const hasOffsets = Number.isSafeInteger(evidence?.start_byte) && Number.isSafeInteger(evidence?.end_byte);
  if (hasOffsets) {
    // Offsets are absolute, on the canonical text: the request's spans
    // carry absolute start_byte and end_byte, so an absolute pair names one
    // place in the document with no arithmetic against the span and the
    // same pair in two spans (a chapeau inside its section) is one place.
    const bytes = Buffer.from(sourceDocument.canonical_text, 'utf8');
    const offsets = [evidence.start_byte, evidence.end_byte];
    if (evidence.start_byte < 0 || evidence.end_byte <= evidence.start_byte || evidence.end_byte > bytes.length) {
      return { mode: 'offsets', quote: hasQuote ? evidence.quote : '', offsets, invalid: 'INVALID_OFFSETS' };
    }
    const quote = bytes.subarray(evidence.start_byte, evidence.end_byte).toString('utf8');
    // A quote given beside the offsets must be the bytes they name; the
    // fact is held when they disagree rather than one of them guessed.
    if (hasQuote && evidence.quote !== quote) return { mode: 'offsets', quote: evidence.quote, offsets, invalid: 'OFFSETS_DISAGREE_WITH_QUOTE' };
    return { mode: 'offsets', quote, offsets };
  }
  if (hasQuote) return { mode: 'quote', quote: evidence.quote };
  // Anchors: quote_start and quote_end, or E's lean names quote_from and quote_to.
  const first = typeof evidence?.quote_start === 'string' ? evidence.quote_start : evidence?.quote_from;
  const last = typeof evidence?.quote_end === 'string' ? evidence.quote_end : evidence?.quote_to;
  if (typeof first === 'string' && first.trim() && typeof last === 'string' && last.trim()) {
    return { mode: 'anchors', quote: null, anchors: [first.trim(), last.trim()] };
  }
  return null;
}

// The evidence a proposal without evidence_quotes carries: every
// component's words, own and inherited, parents and children alike, as
// the model's evidence_quotes cited them under V9. The fact's occurrence
// id follows its evidence spans, so two proposals whose own words are the
// same and whose inherited words differ (NCS generation 5, 3.1 and 3.2:
// two qualification facts on one heading, one the SEC-documents exception
// and one the Disclosure Letter) stay two occurrences; own words alone
// made them one and held both as duplicates. The own words among them
// still decide exactOwned.
function ownWordsAsEvidence(components) {
  const own = (list) => (Array.isArray(list) ? list : []).filter((item) => plainObject(item));
  const asEvidence = (item) => ({
    source_span_id: item.source_span_id, occurrence: Number.isSafeInteger(item.occurrence) ? item.occurrence : (typeof item.quote_start === 'string' || typeof item.quote_from === 'string' ? undefined : 0),
    ...(typeof item.quote === 'string' ? { quote: item.quote } : {}),
    ...(Number.isSafeInteger(item.start_byte) ? { start_byte: item.start_byte, end_byte: item.end_byte } : {}),
    ...(Array.isArray(item.quote_offsets) ? { quote_offsets: item.quote_offsets } : {}),
    ...(typeof item.quote_start === 'string' ? { quote_start: item.quote_start, quote_end: item.quote_end } : {}),
    ...(typeof item.quote_from === 'string' ? { quote_from: item.quote_from, quote_to: item.quote_to } : {}),
  });
  const all = [];
  (function walkRaw(list) {
    for (const item of own(list)) {
      if (hasWords(item) && typeof item.source_span_id === 'string') all.push(asEvidence(item));
      walkRaw(item.children);
    }
  }(components));
  return all;
}

// True when a model component or evidence item names words in any form.
function hasWords(item) {
  return (typeof item?.quote === 'string' && item.quote.trim().length > 0)
    || (Number.isSafeInteger(item?.start_byte) && Number.isSafeInteger(item?.end_byte))
    || (Array.isArray(item?.quote_offsets) && item.quote_offsets.length === 2)
    || (typeof item?.quote_start === 'string' && typeof item?.quote_end === 'string')
    || (typeof item?.quote_from === 'string' && typeof item?.quote_to === 'string');
}

// The runs of a span's text that open on the first anchor and close on the
// second (the shortest from each opening), as byte ranges in order.
// Ablation run 1 (finding (188); NCS generation 5, 5.17): the trimmed rung
// lost the Registration Statement fact because its first words are "The
// Registration\n57\nStatement (or any prospectus": a page footer inside the
// anchor. The anchors were matched byte for byte, so an anchor phrase across
// a footer was never found while the same words as a quote matched under
// work package 20 (b). An anchor phrase is now found verbatim or, when no
// verbatim occurrence exists, with the footer line skipped between two of
// its words (footerTolerantMatches' rule: a footer must lie inside the match;
// whitespace alone never relaxes the verbatim rule). A run that contains a
// footer line, in an anchor or between the anchors, carries it as the
// match's footer, recorded on the context as page_footer_skipped.
function anchorMatchesWithin(sourceBytes, span, [first, last]) {
  const text = sourceBytes.subarray(span.start_byte, span.end_byte).toString('utf8');
  const heads = anchorPhraseMatches(text, first);
  if (heads.length === 0) return [];
  const tails = anchorPhraseMatches(text, last);
  const byteAt = (index) => span.start_byte + Buffer.byteLength(text.slice(0, index), 'utf8');
  const matches = [];
  for (const head of heads) {
    const tail = tails.find((candidate) => candidate.index >= head.index);
    if (!tail) continue;
    const run = text.slice(head.index, tail.index + tail.length);
    const footer = FOOTER_LINE.exec(run);
    matches.push({ start: byteAt(head.index), end: byteAt(tail.index + tail.length), ...(footer ? { footer: footer[0].trim() } : {}) });
  }
  return [...new Map(matches.map((match) => [`${match.start}:${match.end}`, match])).values()].sort((left, right) => left.start - right.start);
}

// Every occurrence of an anchor phrase in a span's text, as character
// index and length: the verbatim occurrences, or, when there is none and
// the text holds a page footer line, the occurrences with a footer line
// between two of the phrase's words.
function anchorPhraseMatches(text, phrase) {
  const exact = [];
  for (let at = text.indexOf(phrase); at >= 0; at = text.indexOf(phrase, at + 1)) exact.push({ index: at, length: phrase.length });
  if (exact.length > 0 || !FOOTER_LINE.test(text)) return exact;
  const tokens = String(phrase).split(/\s+/).filter(Boolean);
  if (tokens.length < 2) return [];
  const pattern = new RegExp(tokens.map(escapeRegExp).join(`(?:${FOOTER_GAP}|\\s+)`), 'g');
  const across = [];
  for (let found = pattern.exec(text); found; found = pattern.exec(text)) {
    if (FOOTER_LINE.test(found[0])) across.push({ index: found.index, length: found[0].length });
    pattern.lastIndex = found.index + 1;
  }
  return across;
}

function resolveEvidenceQuote(sourceDocument, closure, evidence) {
  const citedReference = requiredString(evidence?.source_span_id, 'proposal.evidence_quotes[].source_span_id');
  // Work package 21: the span may be cited by its id, by E's lean alias
  // (s1..sn), by an integer alias the response's table expanded before
  // this, or by a unique prefix of its id.
  const spanReference = resolveSpanReference(closure, citedReference);
  const sourceSpanId = spanReference ? spanReference.span_id : citedReference;
  let allowed = closure.spans.find((span) => span.span_id === sourceSpanId);
  const words = evidenceWords(sourceDocument, evidence, allowed || null);
  if (!words) requiredString(evidence?.quote, 'proposal.evidence_quotes[].quote');
  const quote = words.quote;
  const heldContext = (reason) => ({ context: { quote: words.quote || '', ...(words.offsets ? { offsets: words.offsets } : {}), occurrence: evidence.occurrence ?? null, source_span_id: sourceSpanId, ...(spanReference && spanReference.how !== 'id' ? { cited_as: citedReference, cited_by: spanReference.how } : {}), component_kind: allowed?.kind || null, component_structure_node_id: allowed?.structure_node_id || closure.section_node_id, reason }, span: null });
  if (words.invalid) return heldContext(words.invalid);
  // An integer alias the response's table did not hold (expandSpanAliases
  // left it as written) holds the component by name, never resolved
  // through the section as an unknown id would be.
  if (!allowed && INTEGER_ALIAS.test(citedReference)) return heldContext('SPAN_ALIAS_UNKNOWN');
  // Offsets must lie inside the span they are cited on.
  if (allowed && words.offsets && (words.offsets[0] < allowed.start_byte || words.offsets[1] > allowed.end_byte)) return heldContext('OFFSETS_OUTSIDE_SPAN');
  const anchors = words.mode === 'anchors' ? words.anchors : null;
  const anchorsIn = (span) => anchorMatchesWithin(Buffer.from(sourceDocument.canonical_text, 'utf8'), span, anchors);
  // Metsera generation 6, 7.01 (2026-09-14): the model cited the
  // stockholder approval condition on a span id that is in no closure (a
  // mistyped id) and the whole fact was INVALID, though the words are the
  // section's own. A quote on an unknown span that is verbatim in the
  // section is taken from the section's full span, recorded in the
  // context as unknown_span_resolved_from; a quote absent from the
  // section stays UNKNOWN_SOURCE_COMPONENT.
  let unknownSpanResolved = false;
  if (!allowed) {
    const section = closure.spans.find((span) => span.span_id === closure.full_section_span_id);
    if (section && anchors) {
      if (anchorsIn(section).length > 0) { allowed = section; unknownSpanResolved = true; }
    } else if (section && quote && Buffer.from(sourceDocument.canonical_text, 'utf8')
      .indexOf(Buffer.from(quote, 'utf8'), section.start_byte) >= 0) {
      const at = Buffer.from(sourceDocument.canonical_text, 'utf8').indexOf(Buffer.from(quote, 'utf8'), section.start_byte);
      if (at + Buffer.byteLength(quote, 'utf8') <= section.end_byte) { allowed = section; unknownSpanResolved = true; }
    }
  }
  // NCS generation 5, 3.4 (2026-10-18; Metsera generation 8's 3.19 the
  // same): every component the model cut from the Article III introduction
  // (origin INTRO) cited a span id one character off the closure's chapeau
  // span, which holds every quote verbatim, and ten of ten facts were held
  // UNKNOWN_SOURCE_COMPONENT. A quote on an unknown span that is verbatim
  // in exactly one closure span of a kind its origin allows is taken from
  // that span, recorded as unknown_span_resolved_from with the span's kind;
  // the id the model wrote is evidence of what it read, not the fact. Two
  // candidate spans, or none, leave it unknown.
  let resolvedKind = null;
  if (!allowed && (quote || anchors) && INHERITED_SPAN_KINDS[evidence?.origin]) {
    const kinds = INHERITED_SPAN_KINDS[evidence.origin];
    const text = Buffer.from(sourceDocument.canonical_text, 'utf8');
    const needle = anchors ? null : Buffer.from(quote, 'utf8');
    const holding = closure.spans.filter((span) => {
      if (!kinds.includes(span.kind)) return false;
      if (anchors) return anchorsIn(span).length > 0;
      const at = text.indexOf(needle, span.start_byte);
      return at >= 0 && at + needle.length <= span.end_byte;
    });
    if (holding.length === 1) { allowed = holding[0]; unknownSpanResolved = true; resolvedKind = allowed.kind; }
  }
  if (!allowed) {
    const containingSection = closure.spans.find((span) => span.span_id === closure.full_section_span_id);
    return {
      context: {
        quote: anchors ? null : quote,
        ...(anchors ? { anchors } : {}),
        ...(words.offsets ? { offsets: words.offsets } : {}),
        occurrence: evidence.occurrence ?? null,
        source_span_id: sourceSpanId,
        component_kind: null,
        component_structure_node_id: containingSection?.structure_node_id || closure.section_node_id,
        fallback_source_span_id: closure.full_section_span_id,
        reason: 'UNKNOWN_SOURCE_COMPONENT',
      },
      span: null,
    };
  }
  // Offsets name their occurrence by position; anchors and quotes by the
  // model's zero-based occurrence (0 when it gave none).
  let occurrence = Number.isSafeInteger(evidence.occurrence) ? evidence.occurrence : (words.mode === 'quote' && evidence.occurrence !== undefined ? evidence.occurrence : 0);
  const context = {
    quote: anchors ? null : quote,
    ...(anchors ? { anchors } : {}),
    ...(words.offsets ? { offsets: words.offsets } : {}),
    occurrence,
    source_span_id: sourceSpanId,
    ...(spanReference && spanReference.how !== 'id' ? { cited_as: citedReference, cited_by: spanReference.how } : {}),
    component_kind: allowed.kind,
    component_structure_node_id: allowed.structure_node_id,
  };
  if (!Number.isSafeInteger(occurrence) || occurrence < 0) {
    return { context: { ...context, reason: 'INVALID_OCCURRENCE' }, span: null };
  }
  const sourceBytes = Buffer.from(sourceDocument.canonical_text, 'utf8');
  const quoteBytes = Buffer.from(quote || '', 'utf8');
  // Every verbatim occurrence of the quote inside a span, in byte order;
  // when there is none, every occurrence across a page footer (work
  // package 20 (b)).
  const matchesWithin = (span) => {
    if (anchors) return anchorsIn(span);
    const matches = [];
    let cursor = span.start_byte;
    while (cursor <= span.end_byte - quoteBytes.length) {
      const found = sourceBytes.indexOf(quoteBytes, cursor);
      if (found < 0 || found + quoteBytes.length > span.end_byte) break;
      matches.push({ start: found, end: found + quoteBytes.length });
      cursor = found + Math.max(1, quoteBytes.length);
    }
    const exact = [...new Map(matches.map((match) => [`${match.start}:${match.end}`, match])).values()]
      .sort((left, right) => left.start - right.start);
    return exact.length > 0 ? exact : footerTolerantMatches(sourceBytes, span, quote);
  };
  let unique = matchesWithin(allowed);
  // Metsera generation 5, 2026-09-14: the model cited a verbatim quote from
  // a sibling limb's span ("the directors of the Surviving Corporation"
  // cited on the chapeau span) or with an occurrence index past the last
  // occurrence (occurrence 1 of a phrase that appears once). The words are
  // in the section either way: a quote not in the cited span is looked for
  // across the whole section (the closure's full section span), and an
  // occurrence past the end takes the last occurrence. Both are recorded
  // in the context so the correction is visible; a quote absent from the
  // section is still NOT_EXACT_CONTIGUOUS_SOURCE_TEXT.
  let relocated = false;
  if (unique.length === 0) {
    const section = closure.spans.find((span) => span.span_id === closure.full_section_span_id);
    if (section && section.span_id !== allowed.span_id) {
      const found = matchesWithin(section);
      if (found.length > 0) { unique = found; relocated = true; }
    }
  }
  // Work package 18 (a) (NCS generation 5, 4.7; 2026-10-18): the model cut
  // the Article IV introduction's words (origin INTRO: "Parent and Merger
  // Sub represent and warrant to the Company as follows", the two
  // Except-as-set-forth qualifiers) and cited them on the Article III
  // chapeau span, a span the closure knows that does not hold them; three
  // of four facts were held "byte range missing". Work package 13 (a)'s
  // rule for an unknown span applies to a known span without the quote: a
  // quote of inherited origin (INTRO, CHAPEAU, DEFINITION, CROSS_REFERENCE)
  // found verbatim in exactly one closure span of a kind its origin allows
  // is taken from that span and recorded with the same COMPONENT_SPAN_RELOCATED
  // note, the id the model wrote kept as evidence; two candidates or none
  // keep the hold; own words stay as they are.
  // Work package 20 (NCS generation 5, 4.7; 2026-10-18): the same rule for
  // an evidence quote (proposal.evidence_quotes carries no origin) cited on
  // a context span of the closure that does not hold it, keyed on the kind
  // of the span the model cited: the three 4.7 facts cited the Article IV
  // introduction's words on the Article III chapeau span (in the closure
  // through 4.7's reference to Section 3.8) and were held
  // PROPOSAL_EVIDENCE_NOT_EXACT, while their components, carrying origin
  // INTRO, were relocated by the rule above. A quote the model marked OWN
  // is never relocated across spans.
  const relocationKinds = INHERITED_SPAN_KINDS[evidence?.origin]
    || (typeof evidence?.origin === 'string' ? null : CONTEXT_SPAN_RELOCATION[allowed.kind]);
  if (unique.length === 0 && relocationKinds) {
    const kinds = relocationKinds;
    const holding = closure.spans.filter((span) => span.span_id !== allowed.span_id && kinds.includes(span.kind) && matchesWithin(span).length > 0);
    if (holding.length === 1) {
      allowed = holding[0];
      unique = matchesWithin(allowed);
      unknownSpanResolved = true;
      resolvedKind = allowed.kind;
      context.component_kind = allowed.kind;
      context.component_structure_node_id = allowed.structure_node_id;
      context.known_span_without_quote = true;
    }
  }
  if (unique.length === 0) {
    return { context: { ...context, reason: anchors ? 'ANCHORS_NOT_FOUND' : 'NOT_EXACT_CONTIGUOUS_SOURCE_TEXT' }, span: null };
  }
  // Anchors must name one run; two runs with no occurrence to pick one hold.
  if (anchors && unique.length > 1 && !Number.isSafeInteger(evidence.occurrence)) {
    return { context: { ...context, reason: 'ANCHORS_AMBIGUOUS', candidates: unique.length }, span: null };
  }
  // Offsets pick the run at their own position when it is among the runs.
  if (words.offsets) {
    const at = unique.findIndex((match) => match.start === words.offsets[0]);
    if (at >= 0) occurrence = at; else context.offsets_relocated = true;
  }
  const clamped = occurrence >= unique.length;
  const match = unique[clamped ? unique.length - 1 : occurrence];
  if (anchors) context.quote = sourceBytes.subarray(match.start, match.end).toString('utf8');
  // The bytes the quote stands on: the quote's own bytes, or, across a page
  // footer, the quote's words with the footer line between them.
  const matchedBytes = sourceBytes.subarray(match.start, match.end);
  if (match.footer) context.page_footer_skipped = match.footer;
  if (relocated) context.relocated_from_span_id = sourceSpanId;
  if (unknownSpanResolved) { context.unknown_span_resolved_from = sourceSpanId; context.unknown_span_resolved_to = allowed.span_id; }
  if (resolvedKind) context.unknown_span_resolved_kind = resolvedKind;
  if (clamped) context.occurrence_clamped_to = unique.length - 1;
  const identity = {
    source_document_id: sourceDocument.source_document_id,
    kind: 'SUPPORTING_EVIDENCE',
    structure_node_id: closure.structure_node_id,
    coordinate_system: 'UTF8_CANONICAL_TEXT_HALF_OPEN',
    start_byte: match.start,
    end_byte: match.end,
    text_sha256: sha256Hex(matchedBytes),
  };
  return {
    context,
    span: deepFreeze({
    schema_version: 'PRODUCT_SOURCE_SPAN/V1',
    span_id: contentId('PRODUCT_SOURCE_SPAN/V1', identity),
    ...identity,
    kind: 'SUPPORTING_EVIDENCE',
    structure_node_id: closure.structure_node_id,
    exact_text: matchedBytes.toString('utf8'),
    }),
  };
}

function valueValidation(proposal, spans) {
  if (spans.length === 0) return { value: proposal.value ?? null, issue: 'NO_SUPPORTING_SPAN' };
  let parser = null;
  if (proposal.fact_type === 'FEE_AMOUNT') parser = parseFeeAmount;
  else if (proposal.fact_type === 'TAIL_PERIOD') parser = parseTailPeriodMonths;
  else if (proposal.fact_type === 'OUTSIDE_DATE') parser = parseTerminationDeadline;
  else if (['NOTICE_PERIOD', 'INITIAL_MATCH_PERIOD', 'SUBSEQUENT_MATCH_PERIOD', 'CURE_OR_NOTICE_PERIOD'].includes(proposal.fact_type)) {
    parser = proposal.family_key === 'NO_SHOP' ? parseProductNoShopPeriod : parseNoShopPeriod;
  }
  if (!parser) return { value: proposal.value ?? null, issue: null };

  const parsed = spans.map((span) => parser(span.exact_text));
  const resolved = parsed.filter((item) => item.outcome === 'RESOLVED');
  const resolvedValues = [...new Set(resolved.map((item) => String(item.iso_date || item.canonical_value)))];
  const resolvedUnits = [...new Set(resolved.map((item) => item.unit || item.day_kind || null))];
  const neutralReasons = new Set([
    'NO_MONEY_LITERAL', 'NO_NUMERIC_LITERAL', 'NO_PERIOD_LITERAL', 'NO_CALENDAR_DATE',
  ]);
  const materialReasons = [...new Set(parsed.filter((item) => item.outcome !== 'RESOLVED'
    && !neutralReasons.has(item.reason)).map((item) => item.reason))];

  if (resolvedValues.length > 1 || resolvedUnits.length > 1) {
    return { value: proposal.value ?? null, issue: 'VALUE_EVIDENCE_CONFLICT' };
  }
  if (materialReasons.length > 0) {
    return {
      value: proposal.value ?? null,
      issue: materialReasons.length === 1
        ? `VALUE_${materialReasons[0]}` : 'VALUE_EVIDENCE_AMBIGUOUS',
    };
  }
  if (resolvedValues.length === 0) {
    const reasons = [...new Set(parsed.map((item) => item.reason).filter(Boolean))];
    return {
      value: proposal.value ?? null,
      issue: reasons.length === 1 ? `VALUE_${reasons[0]}` : 'VALUE_EVIDENCE_AMBIGUOUS',
    };
  }
  const [value] = resolvedValues;
  const resolvedUnit = resolvedUnits[0];
  if (proposal.family_key === 'NO_SHOP' && resolvedUnit
    && canonicalPeriodUnit(proposal.roles?.period_unit) !== resolvedUnit) {
    return { value, issue: 'VALUE_UNIT_MODEL_MISMATCH' };
  }
  if (proposal.value !== undefined && proposal.value !== null
    && String(proposal.value).replace(/[$,]/g, '') !== String(value)) {
    return { value, issue: 'VALUE_MODEL_MISMATCH' };
  }
  return { value, issue: null };
}

// V2 (plan Phase 5B): resolves a proposal's component tree to byte spans,
// records each component quote as a SUPPORTING_EVIDENCE span, validates the
// tree against FACT_COMPONENTS/V2 and derives the headline. Problems make the
// proposal INVALID; they never drop it.
// Work package 19 (c) (NCS generation 5, 6.4; 2026-10-18): "may rely on the
// failure of any condition set forth in this Article VI" cited a
// CROSS_REFERENCE "this Article VI" with nothing to resolve to, and the
// three frustration facts were held; the draft then named
// FRUSTRATION_BREACH_STANDARD unresolved. An Article-level reference
// resolves to the article node of the agreement structure as a Section
// reference resolves to its section: "this Article VI" is the enclosing
// article whose number it names (else the agreement's one article of that
// number), "this Section 6.4" the section, "this Agreement" the root; the
// resolution's text is the node's heading words. The model's own
// resolves_to, when it gave one, stands.
const ROMAN_VALUES = { I: 1, V: 5, X: 10, L: 50, C: 100 };
function referenceNumber(token) {
  const value = String(token || '').toUpperCase();
  if (/^\d+$/.test(value)) return Number(value);
  if (!/^[IVXLC]+$/.test(value)) return null;
  let total = 0;
  for (let index = 0; index < value.length; index += 1) {
    const current = ROMAN_VALUES[value[index]];
    const next = ROMAN_VALUES[value[index + 1]] || 0;
    total += current < next ? -current : current;
  }
  return total;
}
function articleNumberOf(reference) {
  const match = /^(?:[^:]*::)?ARTICLE\s+([IVXLC]+|\d+)$/i.exec(String(reference || ''));
  return match ? referenceNumber(match[1]) : null;
}
function headingWords(sourceDocument, node) {
  const bytes = Buffer.from(sourceDocument.canonical_text, 'utf8');
  const text = bytes.subarray(node.span.start_byte, Math.min(node.span.end_byte, node.span.start_byte + 400)).toString('utf8');
  const lines = text.split('\n').map((line) => line.trim()).filter(Boolean);
  return lines.slice(0, 2).join(' ').slice(0, 160);
}
// Work package 22 (the manager's (216); the Sonnet confirmation on NCS
// generation 5, 3.1 and 4.1): ten MAE carve-out, carve-back and
// underlying-cause facts were held "CROSS_REFERENCE must resolve" because
// Sonnet 5.5 wrote the reference as the definition's own clause numbers,
// "clauses (1), (2), (3), (4) and (7)", "this clause (10)", "the exception
// in this clause (9)", with no resolves_to: a clause inside a definition
// or a section has no node of the structure, so the model had no
// structure_node_id to give. Opus 5 wrote the same words and filled
// resolves_to itself with the section's own node and the clause's words.
// The code now resolves the form: the enumerators the words name are
// looked for in the closure span that holds the referring component (the
// full section, else the definition or context span the component sits
// in), the occurrence nearest the component is the clause, its words run
// to the next enumerator of the list, and the target is that span's node
// with the clauses' words as the text. A plain "Section 2.1(a)" (8.3, the
// same confirmation) resolves to its section as "this Section 2.1" does.
const CLAUSE_REFERENCE_WORDS = /^(?:(?:the|in|of|with|respect|to|this|that|foregoing|preceding|exception|exceptions|proviso|set|forth|and|or|through|each|any|under|pursuant|described|referred|subclause|subclauses|clause|clauses|paragraph|paragraphs|item|items|sub-clause|sub-clauses|\([a-z0-9]{1,6}\)|,)\s*)+$/i;
const ENUMERATOR_TOKEN = /\(([a-z0-9]{1,6})\)/gi;
const ROMAN_LOWER = /^[ivxlc]+$/;
function enumeratorAfter(token) {
  if (/^\d+$/.test(token)) return String(Number(token) + 1);
  if (ROMAN_LOWER.test(token.toLowerCase())) {
    const value = referenceNumber(token);
    if (!value) return null;
    const next = toRoman(value + 1);
    return token === token.toUpperCase() ? next : next.toLowerCase();
  }
  if (/^[a-z]$/i.test(token) && token.toLowerCase() !== 'z') return String.fromCharCode(token.charCodeAt(0) + 1);
  return null;
}
function toRoman(value) {
  const table = [[100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
  let rest = value; let out = '';
  for (const [amount, letters] of table) while (rest >= amount) { out += letters; rest -= amount; }
  return out;
}
const CLAUSE_WORDS_LIMIT = 400;
// Work package 23 (the guard's check of 2026-10-22, NCS generation 5, 4.1
// on the plain Sonnet rung after (203)): Sonnet cut the clause numbers
// alone, "(1), (2), (3), (4) and (7)", the word "clauses" left in the
// component before it, where Opus 5 wrote "with respect to clauses (1),
// (2), (3), (4) and (7)". A reference that is nothing but enumerators and
// their connectors is the clause form too.
const BARE_ENUMERATOR_LIST = /^\([a-z0-9]{1,6}\)(?:\s*(?:,\s*(?:and|or)?|and|or|through|to)\s*\([a-z0-9]{1,6}\))*$/i;
const SECTION_AFTER_CLAUSES = /^[\s,]*of\s+(?:this\s+)?Section\s+(\d+(?:\.\d+)+)((?:\([a-z0-9]{1,6}\))*)/i;
function otherSectionAfter(bytes, component, agreementStructure, closure) {
  if (!agreementStructure || !Array.isArray(agreementStructure.nodes) || !Number.isSafeInteger(component.end_byte)) return null;
  const after = bytes.subarray(component.end_byte, Math.min(bytes.length, component.end_byte + 60)).toString('utf8');
  const match = SECTION_AFTER_CLAUSES.exec(after);
  if (!match) return null;
  const wanted = match[1].split('.').map((part) => String(parseInt(part, 10))).join('.') + match[2];
  const ownScope = String(closure.section_reference || '').includes('::') ? String(closure.section_reference).replace(/::.*$/, '') : null;
  const candidates = agreementStructure.nodes.filter((node) => {
    const reference = String(node.reference || '');
    if (ownScope ? !reference.startsWith(`${ownScope}::`) : reference.includes('::')) return false;
    const bare = reference.replace(/^.*::/, '');
    const dotted = bare.replace(/^([\d.]+)/, (number) => number.split('.').map((part) => (/^\d+$/.test(part) ? String(parseInt(part, 10)) : part)).join('.'));
    return dotted === wanted;
  });
  return candidates.length === 1 && candidates[0].span ? candidates[0] : null;
}
function clauseReferenceTarget(words, component, { sourceDocument, closure, agreementStructure = null }) {
  if (!component || !Number.isSafeInteger(component.start_byte) || !closure || !Array.isArray(closure.spans)) return null;
  const clauseWord = /\b(?:clauses?|paragraphs?|items?|sub-?clauses?)\b/i.test(words) && CLAUSE_REFERENCE_WORDS.test(words);
  if (!clauseWord && !BARE_ENUMERATOR_LIST.test(words.trim())) return null;
  const tokens = [...words.matchAll(ENUMERATOR_TOKEN)].map((match) => match[1]);
  if (tokens.length === 0) return null;
  const bytes = Buffer.from(sourceDocument.canonical_text, 'utf8');
  // The span the component sits in: the full section first, else a
  // definition or other context span of the closure that holds its bytes.
  const holding = closure.spans.filter((span) => span.start_byte <= component.start_byte && component.end_byte <= span.end_byte);
  let scope = holding.find((span) => span.span_id === closure.full_section_span_id) || holding.find((span) => span.kind === 'DEFINITION') || holding[0] || null;
  if (!scope) return null;
  // Terns/Merck 3.6(c): "clauses (viii), (ix) ... (xxiv), of Section
  // 5.2(b)": the clauses are another section's, named right after the
  // component, so they are looked for in that section.
  const named = otherSectionAfter(bytes, component, agreementStructure, closure);
  if (named) scope = { start_byte: named.span.start_byte, end_byte: named.span.end_byte, structure_node_id: named.node_id };
  const text = bytes.subarray(scope.start_byte, scope.end_byte).toString('utf8');
  const byteAt = (index) => scope.start_byte + Buffer.byteLength(text.slice(0, index), 'utf8');
  const occurrences = (token) => {
    const found = [];
    const pattern = new RegExp(`(?:^|[\\s(;:,])\\(${escapeRegExp(token)}\\)(?=\\s)`, 'g');
    for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
      const index = match.index + match[0].indexOf('(');
      found.push(index);
      pattern.lastIndex = match.index + 1;
    }
    return found;
  };
  const clauses = [];
  for (const token of tokens) {
    // The reference's own words name the enumerators too ("clauses (1),
    // (2), (3) and (4)"): an occurrence inside the component is never the
    // clause.
    const starts = occurrences(token).filter((index) => { const at = byteAt(index); return at < component.start_byte || at >= component.end_byte; });
    if (starts.length === 0) return null;
    const start = starts.reduce((best, index) => (Math.abs(byteAt(index) - component.start_byte) < Math.abs(byteAt(best) - component.start_byte) ? index : best));
    const next = enumeratorAfter(token);
    const nextStarts = next ? occurrences(next).filter((index) => index > start) : [];
    const end = nextStarts.length ? nextStarts[0] : Math.min(text.length, start + CLAUSE_WORDS_LIMIT);
    const clauseWords = text.slice(start, end).replace(/\s+/g, ' ').replace(/[\s,;]*(?:\b(?:or|and)\b)?[\s,;]*$/, '').trim();
    clauses.push(clauseWords.length > CLAUSE_WORDS_LIMIT ? `${clauseWords.slice(0, CLAUSE_WORDS_LIMIT).trim()} …` : clauseWords);
  }
  return { structure_node_id: scope.structure_node_id, text: clauses.join(' | ') };
}
// The 5.10 and 8.3 holds of the same confirmation: "set forth in Article
// VI" and "For purposes of this Agreement" cut as the reference with the
// words that introduce it. The introducing words are stripped before the
// article, section and agreement forms are read.
const REFERENCE_LEAD = /^(?:(?:as\s+)?(?:set\s+forth|described|provided|specified|contemplated|referred\s+to|required|defined|listed)\s+(?:in|by|under|on)\s+|(?:pursuant\s+to|for\s+(?:the\s+)?purposes\s+of|in\s+accordance\s+with|subject\s+to|under|in|of|by|to)\s+)+/i;
// Work package 34 (plan finding (247), Apogee run 88d4032a, 7.1(e)): the
// Company's mirror breach termination right was held "CROSS_REFERENCE must
// resolve" because its condition cites several provisions at once ("Section
// 6.1, Section 6.2(a), or Section 6.2(b)"); the same reference form on the
// buyer's side is VALID only because that fact's component does not make the
// reference a component of its own. The single forms below resolve one
// section or article; a reference that names several is resolved part by
// part and points at the nearest common node of every part named (the
// article that holds them, or the agreement when they span articles), with
// each named provision's heading in the text the sidebar shows. The forms
// the agreement itself writes: "Section 6.3(a), Section 6.3(b) and Section
// 6.3(c)", "Section 6.1(b) or Section 6.1(c)", "Sections 3.3(b), (c) and
// (e)", a section with a title in parentheses between the parts, and a
// limb only in parentheses after a numbered reference.
const REFERENCE_LIST_ITEM = /(?:^|[\s,;])(?:(?:and|or|through|to)\s+)?(Sections?|Articles?)[\s\u00a0]+(\d+(?:\.\d+)*|[IVXLC]+)((?:\s*\([a-z0-9]{1,6}\))*)/gi;
// What may stand between two named references: separators, a conjunction and
// a section's title in parentheses ("(Due Organization; Good Standing)").
const REFERENCE_LIST_GAP = /^[\s,;]*(?:(?:and|or|through|to)\s+)?(?:\([^()]{1,80}\))?[\s,;]*(?:(?:and|or|through|to)\s+)?$/i;
// The limbs listed after a numbered reference without repeating its number:
// "Section 3.3(b), (c) and (e)".
const REFERENCE_LIMB_CONTINUATION = /^[\s,]*(?:(?:and|or|through|to)\s+)?((?:\([a-z0-9]{1,6}\)[\s,]*(?:(?:and|or|through|to)\s+)?)+)/i;

function referenceListParts(words) {
  const text = String(words || '').trim();
  if (!text || !/(?:Sections?|Articles?)\s/i.test(text)) return null;
  const parts = [];
  let consumed = 0;
  REFERENCE_LIST_ITEM.lastIndex = 0;
  for (let match = REFERENCE_LIST_ITEM.exec(text); match; match = REFERENCE_LIST_ITEM.exec(text)) {
    if (!REFERENCE_LIST_GAP.test(text.slice(consumed, match.index))) return null;
    const keyword = /^article/i.test(match[1]) ? 'Article' : 'Section';
    // The limbs do not change which provision a part names (a limb of a
    // section resolves to its section, as "this Section 2.1" does), so a
    // part is resolved by its keyword and number and the limb list only
    // says that more than one limb is named.
    parts.push(`${keyword} ${match[2]}`);
    consumed = match.index + match[0].length;
    const limbs = REFERENCE_LIMB_CONTINUATION.exec(text.slice(consumed));
    if (limbs) consumed += limbs[0].length;
  }
  if (parts.length === 0 || !REFERENCE_LIST_GAP.test(text.slice(consumed))) return null;
  return parts;
}

function singleReferenceNode(words, { sourceDocument, closure, agreementStructure }, nodesById, own) {
  const ownScope = own && /::/.test(String(own.reference || '')) ? String(own.reference).replace(/::.*$/, '') : null;
  const sameScope = (node) => (ownScope ? String(node.reference || '').startsWith(`${ownScope}::`) : !/::/.test(String(node.reference || '')));
  if (/^this\s+Agreement$/i.test(words)) return nodesById.get(agreementStructure.root_node_id) || null;
  // Terns/Merck Annex I: "the Agreement to which this Annex I is attached".
  if (/^the\s+Agreement\s+to\s+which\s+this\s+(?:Annex|Exhibit|Schedule)\s+[A-Z0-9-]{1,6}\s+is\s+attached$/i.test(words)) return nodesById.get(agreementStructure.root_node_id) || null;
  // QXO run 24dbdaca: a list "Sections 4.12 (Expenses), 4.17 (Financing
  // Provisions) and 6.5" cut into its parts, so each part is a bare number,
  // sometimes with the section's title after it. A title must be the
  // section's own heading words.
  const bare = /^(\d+(?:\.\d+)+)((?:\s*\([a-z0-9]{1,6}\))*)(?:\s+\(([^()]{3,80})\))?$/i.exec(words);
  if (bare && (!bare[3] || /[A-Za-z]{3,}/.test(bare[3]))) {
    const target = singleReferenceNode(`Section ${bare[1]}${bare[2]}`, { sourceDocument, closure, agreementStructure }, nodesById, own);
    if (!target) return null;
    if (bare[3]) {
      const squash = (value) => String(value).toLowerCase().replace(/[’']/g, "'").replace(/[^a-z0-9']+/g, ' ').trim();
      if (!squash(headingWords(sourceDocument, target)).includes(squash(bare[3]))) return null;
    }
    return target;
  }
  if (/^(?:this\s+)?Article\s+([IVXLC]+|\d+)$/i.test(words)) {
    const number = referenceNumber(/^(?:this\s+)?Article\s+([IVXLC]+|\d+)$/i.exec(words)[1]);
    for (let current = own; current; current = current.parent_id ? nodesById.get(current.parent_id) : null) {
      if (current.kind === 'ARTICLE' && articleNumberOf(current.reference) === number) return current;
    }
    const candidates = agreementStructure.nodes.filter((node) => node.kind === 'ARTICLE' && sameScope(node) && articleNumberOf(node.reference) === number);
    return candidates.length === 1 ? candidates[0] : null;
  }
  if (/^(?:this\s+)?Section\s+(\d+(?:\.\d+)+)(?:\s*\([a-z0-9]{1,6}\))*$/i.test(words)) {
    const wanted = /^(?:this\s+)?Section\s+(\d+(?:\.\d+)+)/i.exec(words)[1].split('.').map((part) => parseInt(part, 10)).join('.');
    const candidates = agreementStructure.nodes.filter((node) => sameScope(node)
      && String(node.reference || '').replace(/^.*::/, '').split('.').map((part) => (/^\d+$/.test(part) ? String(parseInt(part, 10)) : part)).join('.') === wanted);
    return candidates.length === 1 ? candidates[0] : (own && candidates.includes(own) ? own : null);
  }
  return null;
}

// The node every named reference is under: the first named node's nearest
// ancestor that is also an ancestor of each other named node.
function nearestCommonNode(nodesById, nodes) {
  if (nodes.length === 0) return null;
  let chain = [];
  for (let current = nodes[0]; current; current = current.parent_id ? nodesById.get(current.parent_id) : null) chain.push(current.node_id);
  for (const node of nodes.slice(1)) {
    const ancestors = new Set();
    for (let current = node; current; current = current.parent_id ? nodesById.get(current.parent_id) : null) ancestors.add(current.node_id);
    chain = chain.filter((candidate) => ancestors.has(candidate));
    if (chain.length === 0) break;
  }
  return chain.length > 0 ? nodesById.get(chain[0]) : null;
}

// Resolve an explicit "above" only to earlier, authored siblings of the
// referring limb. In-text mentions such as "(i) and (ii)" inside clause (iii)
// are references themselves and cannot establish targets.
const ABOVE_SIBLINGS = /^clauses?\s+\([a-z0-9]{1,6}\)(?:(?:\s*,\s*(?:and\s+)?|\s+and\s+)\([a-z0-9]{1,6}\))*\s+above$/i;
function precedingSiblingTarget(words, component, { sourceDocument, closure, agreementStructure }) {
  if (!component || !agreementStructure?.nodes || !Number.isSafeInteger(component.start_byte)
    || !Number.isSafeInteger(component.end_byte)) return null;
  const section = closure?.spans?.find(span => span.span_id === closure.full_section_span_id);
  if (!section || component.start_byte < section.start_byte || component.end_byte > section.end_byte) return null;
  const bytes = Buffer.from(sourceDocument.canonical_text, 'utf8');
  if (bytes.subarray(component.start_byte, component.end_byte).toString('utf8').trim().replace(/[.,;:]+$/, '') !== words) return null;
  const limbs = agreementStructure.nodes.filter(node => node.kind === 'LIMB'
    && node.span.start_byte >= section.start_byte && node.span.end_byte <= section.end_byte);
  const enclosing = limbs.filter(node => node.span.start_byte <= component.start_byte && node.span.end_byte >= component.end_byte);
  const parents = new Set(enclosing.map(node => node.parent_id));
  const leaves = enclosing.filter(node => !parents.has(node.node_id));
  if (leaves.length !== 1) return null;
  const owner = leaves[0];
  const parent = agreementStructure.nodes.find(node => node.node_id === owner.parent_id);
  if (!parent) return null;
  const prefix = bytes.subarray(owner.span.start_byte, component.start_byte).toString('utf8');
  const parts = [];
  for (const [, token] of words.matchAll(ENUMERATOR_TOKEN)) {
    const label = '(' + token + ')';
    // An unindexed list or reference in the current limb could use the same label.
    if (prefix.includes(label)) return null;
    const targets = limbs.filter(node => node.parent_id === parent.node_id && node.reference === parent.reference + label);
    if (targets.length !== 1 || targets[0].span.end_byte > owner.span.start_byte) return null;
    const span = targets[0].span;
    const slice = bytes.subarray(span.start_byte, span.end_byte);
    const text = slice.toString('utf8').trim();
    if (sha256Hex(slice) !== span.text_sha256 || !text.startsWith(label)
      || !/\p{L}/u.test(text.slice(label.length))) return null;
    parts.push(text);
  }
  return { structure_node_id: parent.node_id, text: parts.join(' | ') };
}

function structureReferenceTarget(text, { sourceDocument, closure, agreementStructure }, component = null) {
  const given = String(text || '').trim().replace(/[.,;:]+$/, '');
  if (ABOVE_SIBLINGS.test(given)) return precedingSiblingTarget(given, component, { sourceDocument, closure, agreementStructure });
  const clause = clauseReferenceTarget(given, component, { sourceDocument, closure, agreementStructure });
  if (clause) return clause;
  if (!agreementStructure || !Array.isArray(agreementStructure.nodes)) return null;
  const words = given.replace(REFERENCE_LEAD, '');
  const nodesById = new Map(agreementStructure.nodes.map((node) => [node.node_id, node]));
  const own = nodesById.get(closure.structure_node_id) || nodesById.get(closure.section_node_id) || null;
  const context = { sourceDocument, closure, agreementStructure };
  const parts = referenceListParts(words);
  if (parts) {
    const nodes = parts.map((part) => singleReferenceNode(part, context, nodesById, own));
    if (nodes.some((node) => !node)) return null;
    const common = nearestCommonNode(nodesById, nodes);
    if (!common) return null;
    const texts = [...new Set(nodes.map((node) => (node.kind === 'AGREEMENT' ? 'this Agreement' : headingWords(sourceDocument, node))))];
    const joined = texts.join(' | ');
    return { structure_node_id: common.node_id, text: joined.length > CLAUSE_WORDS_LIMIT ? `${joined.slice(0, CLAUSE_WORDS_LIMIT).trim()} …` : joined };
  }
  const target = singleReferenceNode(words, context, nodesById, own);
  if (!target) return null;
  return { structure_node_id: target.node_id, text: target.kind === 'AGREEMENT' ? 'this Agreement' : headingWords(sourceDocument, target) };
}
function resolveStructureReferences(components, context) {
  if (!Array.isArray(components)) return components;
  return components.map((raw) => {
    if (!raw || typeof raw !== 'object') return raw;
    const children = resolveStructureReferences(raw.children, context);
    const unresolved = raw.kind === 'CROSS_REFERENCE' && !(raw.resolves_to && raw.resolves_to.structure_node_id);
    const target = unresolved ? structureReferenceTarget(raw.quote, context) : null;
    return { ...raw, ...(target ? { resolves_to: target } : {}), ...(children !== raw.children ? { children } : {}) };
  });
}

// Work package 20 (a) (implementer B's rule, finding (105); the manager's
// (168); NCS generation 5, 3.4, where nine facts were held on an Article III
// introduction quote cited one character off): an inherited context
// component (origin INTRO, CHAPEAU, DEFINITION or CROSS_REFERENCE) whose
// quote does not resolve after the relocation rules is dropped from the
// tree with a note, never holding a fact whose own words resolved. The
// fact keeps every resolved component; a fact with no resolved own words,
// or with an own word that does not resolve, is held as before. Returns
// the dropped components; the tree and its problems are pruned in place.
function dropUnresolvedInherited(tree) {
  const unresolved = [];
  let ownResolved = false;
  (function scan(list, path) {
    (list || []).forEach((component, index) => {
      const here = [...path, index];
      const resolved = Number.isSafeInteger(component.start_byte) && Number.isSafeInteger(component.end_byte);
      if (component.text && !resolved) unresolved.push({ path: here, component });
      else if (resolved && component.origin === 'OWN') ownResolved = true;
      scan(component.children, here);
    });
  }(tree.components, []));
  if (unresolved.length === 0 || !ownResolved || unresolved.some(({ component }) => component.origin === 'OWN')) return [];
  const droppedPaths = new Set(unresolved.map((entry) => entry.path.join('.')));
  const prune = (list, path) => (list || [])
    .map((component, index) => ({ component, here: [...path, index] }))
    .filter(({ here }) => !droppedPaths.has(here.join('.')))
    .map(({ component, here }) => ({ ...component, children: prune(component.children, here) }));
  tree.components = prune(tree.components, []);
  const ofDropped = (problem) => [...droppedPaths].some((path) => problem.startsWith(`${path}:`) || problem.startsWith(`${path}.`));
  const reasonOf = (where) => {
    const problem = tree.problems.find((item) => item.startsWith(`${where}: quote not found`));
    const match = problem ? /\(([A-Z_]+)\)/.exec(problem) : null;
    return match ? match[1] : null;
  };
  const dropped = unresolved.map(({ path, component }) => ({
    path: path.join('.'), kind: component.kind, origin: component.origin, label: component.label,
    quote: component.text, source_span_id: component.source_span_id, reason: reasonOf(path.join('.')),
  }));
  tree.problems = tree.problems.filter((problem) => !ofDropped(problem));
  return dropped;
}

function compileProposalComponents({ sourceDocument, closure, proposal, subtype, factOccurrenceId, spansById, agreementStructure = null }) {
  const problems = [];
  // The components whose cited span was unknown and whose words were found
  // in one closure span their origin allows (work package 13); reported by
  // the caller as a note, never a hold.
  const relocations = [];
  const resolve = (raw) => {
    const resolved = resolveEvidenceQuote(sourceDocument, closure, {
      quote: raw.quote, source_span_id: raw.source_span_id, occurrence: Number.isSafeInteger(raw.occurrence) ? raw.occurrence : (typeof raw.quote_start === 'string' || typeof raw.quote_from === 'string' ? undefined : 0),
      ...(typeof raw.origin === 'string' ? { origin: raw.origin } : {}),
      // Work package 21: words by offsets or anchors instead of a quote.
      ...(Number.isSafeInteger(raw.start_byte) ? { start_byte: raw.start_byte, end_byte: raw.end_byte } : {}),
      ...(Array.isArray(raw.quote_offsets) ? { quote_offsets: raw.quote_offsets } : {}),
      ...(typeof raw.quote_start === 'string' ? { quote_start: raw.quote_start, quote_end: raw.quote_end } : {}),
      ...(typeof raw.quote_from === 'string' ? { quote_from: raw.quote_from, quote_to: raw.quote_to } : {}),
    });
    if (resolved.span) {
      spansById.set(resolved.span.span_id, resolved.span);
      if (resolved.context?.unknown_span_resolved_from) {
        // The note names the id the model wrote, the closure span whose
        // words were used and the component's own span within it.
        relocations.push({
          // Work package 21: the words as resolved (a quote, or the bytes
          // offsets or anchors named), never an undefined quote.
          quote: resolved.context.quote ?? (typeof raw.quote === 'string' ? raw.quote : null),
          ...(resolved.context.anchors ? { anchors: resolved.context.anchors } : {}),
          ...(resolved.context.offsets ? { offsets: resolved.context.offsets } : {}),
          from_span_id: resolved.context.unknown_span_resolved_from,
          to_closure_span_id: resolved.context.unknown_span_resolved_to || null, to_span_id: resolved.span.span_id,
          to_span_kind: resolved.context.unknown_span_resolved_kind || resolved.context.component_kind || null,
          to_structure_node_id: resolved.context.component_structure_node_id || null,
          // Work package 18 (a): the span the model wrote was known and
          // simply did not hold the words.
          ...(resolved.context.known_span_without_quote ? { known_span: true } : { unknown_span: true }),
        });
      }
      return { span: { ...resolved.span, source_span_id: resolved.span.span_id }, context: resolved.context };
    }
    return resolved;
  };
  const modelComponents = agreementStructure ? resolveStructureReferences(proposal.components, { sourceDocument, closure, agreementStructure }) : proposal.components;
  const tree = Array.isArray(modelComponents) && modelComponents.length > 0
    ? buildComponentTree({ modelComponents, resolve, factId: factOccurrenceId, contentId, sectionSpanId: closure.full_section_span_id })
    : { components: [], problems: ['no components proposed'] };
  const rawHeadline = plainObject(proposal.headline) ? proposal.headline : {};
  // The model's refs are indexed against the full tree, before any
  // inherited component is dropped, so positions still correspond.
  const refToId = new Map();
  (function index(list, raw) {
    (list || []).forEach((component, position) => {
      const source = (raw || [])[position];
      if (source && typeof source.ref === 'string') refToId.set(source.ref, component.component_id);
      index(component.children, source?.children);
    });
  }(tree.components, proposal.components));
  // Work package 21: a CROSS_REFERENCE named by offsets or anchors has
  // no quote before it resolves, so the article, section and agreement
  // references (work package 19 (c)) are resolved again on the built tree
  // from each component's text.
  // Work package 22: a clause number inside the section or a definition
  // resolves from the built component's bytes, with or without the
  // structure.
  if (agreementStructure || closure) {
    (function resolveBuilt(list) {
      for (const component of list || []) {
        if (component.kind === 'CROSS_REFERENCE' && !(component.resolves_to && component.resolves_to.structure_node_id)) {
          const target = structureReferenceTarget(component.text, { sourceDocument, closure, agreementStructure }, component);
          if (target) component.resolves_to = target;
        }
        resolveBuilt(component.children);
      }
    }(tree.components));
  }
  const droppedInherited = dropUnresolvedInherited(tree);
  problems.push(...tree.problems);
  const droppedIds = new Set(droppedInherited.map((entry) => entry.component_id).filter(Boolean));
  const kept = new Set([...walk(tree.components)].map(([component]) => component.component_id));
  const distinguishing = (Array.isArray(rawHeadline.distinguishing_refs) ? rawHeadline.distinguishing_refs : [])
    .map((ref) => refToId.get(ref)).filter((id) => id && kept.has(id) && !droppedIds.has(id));
  const headline = {
    label: typeof rawHeadline.label === 'string' && rawHeadline.label.trim() ? rawHeadline.label.trim() : subtype.label || subtype.subtype_key,
    distinguishing_component_ids: distinguishing,
  };
  // headline.summary travels from the model's proposal into the fact the
  // same way as label and distinguishing_refs (Ben, 2026-09-14, on the
  // Other provisions table: "it needs to be a summary of the provision on
  // the right etc - like in the normal course. Not just a sec ref...!";
  // asked whether the extractor should write a short summary per fact as
  // part of the fact contract: "1. for now - yes"; standing rule:
  // "everything to be driven by coding and not just a layer on top so all
  // edits need to be repeatable across corpus"). A missing summary is
  // reported by the caller as a VALIDATION note; a malformed one is dropped
  // here and reported as HEADLINE_SUMMARY_DROPPED with its problems, the
  // way CONCLUSIONS_DROPPED works. Neither holds the fact: legal content is
  // never lost over a formatting slip in a one-line summary.
  const summaryMissing = !(typeof rawHeadline.summary === 'string' && rawHeadline.summary.trim());
  let summaryProblems = summaryMissing ? [] : headlineSummaryProblems(rawHeadline.summary.trim());
  // Work package 35 (plan finding (248)): a line over the cap or ending with
  // a period is shortened in code, never dropped, so the fact keeps its
  // one-line reading; the original and the line are reported as
  // HEADLINE_SUMMARY_SHORTENED. A summary that is only a locator, quotes the
  // agreement or carries a foreign-script character is still dropped with
  // its problems, as before.
  let summaryRepaired = null;
  if (!summaryMissing && summaryProblems.length > 0) {
    const repaired = repairHeadlineSummary(rawHeadline.summary);
    if (repaired) {
      headline.summary = repaired;
      summaryRepaired = { from: rawHeadline.summary.trim(), to: repaired, problems: summaryProblems };
      summaryProblems = [];
    }
  }
  if (!summaryMissing && summaryProblems.length === 0 && headline.summary === undefined) headline.summary = rawHeadline.summary.trim();
  const fact = { headline, components: tree.components };
  if (tree.components.length > 0) {
    problems.push(...validateFactComponents(fact, {
      sourceText: sourceDocument.canonical_text,
      spansById: new Map(closure.spans.map((span) => [span.span_id, span])),
    }));
  }
  return {
    headline, components: tree.components, problems: [...new Set(problems)], refToId, summaryMissing, summaryProblems, summaryRepaired, relocations, droppedInherited,
    formulas: Array.isArray(tree.formulas) ? tree.formulas : [],
    references: Array.isArray(tree.references) ? tree.references : [],
    derivedLists: Array.isArray(tree.derivedLists) ? tree.derivedLists : [],
    derivedElements: Array.isArray(tree.derivedElements) ? tree.derivedElements : [],
  };
}

// V9 (plan Phase 5B, decided 2026-09-12/13): resolves a proposal's raw
// The sorted byte ranges of a fact's components, as a string key; null when
// the fact has no anchored components (V1 schema, or an invalid tree).
// Every component counts, inherited as well as OWN. The live preview of
// 2026-10-23 (744cf5…, the REPRESENTATIONS article introduction's two
// qualification facts) held both as DUPLICATE_FACT_OCCURRENCE though one
// excepts the Disclosure Schedule (34376-34511) and the other the Company
// SEC Documents (34519-34604): their one OWN component is the same
// "Section 3.3 Capitalization." heading at 39321-39348, and an OWN-only
// footprint made the two distinct legal effects look identical. The rule's
// own comment says each fact has a byte footprint of its own; for an
// inherited fact the INTRO words are its footprint.
function componentFootprint(components) {
  const ranges = [];
  const visit = (list) => {
    for (const component of list || []) {
      if (Number.isSafeInteger(component.start_byte) && Number.isSafeInteger(component.end_byte)) {
        ranges.push(`${component.start_byte}-${component.end_byte}`);
      }
      visit(component.children);
    }
  };
  visit(components);
  return ranges.length > 0 ? ranges.sort().join(',') : null;
}

// `conclusions` (component references by `ref`, matching the components
// tree's own refs) to the FACT_CONCLUSIONS/V1 shape (component_ids). Returns
// null when the model returned no conclusions at all.
function compileProposalConclusions({ conclusions, refToId }) {
  if (!conclusions || !plainObject(conclusions)) return null;
  const cells = Array.isArray(conclusions.cells) ? conclusions.cells : [];
  return {
    table_key: conclusions.table_key,
    row_label: conclusions.row_label,
    ...(typeof conclusions.row_detail === 'string' && conclusions.row_detail.trim() ? { row_detail: conclusions.row_detail.trim() } : {}),
    cells: cells.map((cell) => {
      const refs = Array.isArray(cell?.component_refs) ? cell.component_refs : [];
      const body = { column_id: cell?.column_id };
      if (cell?.code !== undefined) body.code = cell.code;
      if (cell?.value !== undefined) body.value = cell.value;
      if (cell?.text !== undefined) body.text = cell.text;
      if (cell?.present !== undefined) body.present = cell.present;
      body.component_ids = refs.map((ref) => refToId.get(ref)).filter(Boolean);
      return body;
    }),
  };
}

function compileExtraction({
  sourceDocument, legalSchema, node, closure, call, response: answered, routedFamilies, ownedNodeIds, tableShapes = null, agreementStructure = null, rolesOptional = false,
}) {
  // Work package 21 (b): the response's span alias table is expanded
  // before any other rule reads a span id.
  const { response } = expandSpanAliases(answered);
  const families = schemaFamilies(legalSchema);
  if (!Array.isArray(response.proposals) || !Array.isArray(response.groups) || !Array.isArray(response.links)) {
    fail('MODEL_RESPONSE_SHAPE', `extraction:${node.reference}`);
  }
  if (response.coverage !== undefined && !plainObject(response.coverage)) {
    fail('MODEL_RESPONSE_SHAPE', `extraction:${node.reference}:coverage`);
  }
  if (response.fact_type_coverage !== undefined && !plainObject(response.fact_type_coverage)) {
    fail('MODEL_RESPONSE_SHAPE', `extraction:${node.reference}:fact_type_coverage`);
  }
  const issues = [];
  const rawGroups = new Map();
  const skippedGroupRefs = new Map();
  const groupEntries = new Map();
  for (const group of response.groups) {
    const ref = requiredString(group.client_ref, 'group.client_ref');
    if (!routedFamilies.includes(group.family_key)) fail('GROUP_FAMILY', ref);
    if (!groupEntries.has(ref)) groupEntries.set(ref, []);
    groupEntries.get(ref).push(group);
  }
  for (const [ref, entries] of groupEntries) {
    const unsupported = entries.filter((group) => (
      !families.get(group.family_key).subtypes.some((item) => item.subtype_key === group.subtype_key)
    ));
    if (entries.length > 1 || unsupported.length > 0) {
      skippedGroupRefs.set(ref, entries);
      if (entries.length > 1) {
        for (const group of entries) {
          issues.push(makeIssue({
            kind: 'VALIDATION', code: 'DUPLICATE_PROPOSITION_GROUP', message: canonicalJson(group),
            familyKey: group.family_key, subtypeKey: group.subtype_key, nodeId: node.node_id,
            sourceClosureId: closure.source_closure_id, sourceSpanIds: [closure.full_section_span_id],
          }));
        }
      }
      for (const group of unsupported) {
        issues.push(makeIssue({
          kind: 'VALIDATION', code: 'UNSUPPORTED_SUBTYPE', message: canonicalJson(group),
          familyKey: group.family_key, subtypeKey: group.subtype_key, nodeId: node.node_id,
          sourceClosureId: closure.source_closure_id, sourceSpanIds: [closure.full_section_span_id],
        }));
      }
      continue;
    }
    rawGroups.set(ref, entries[0]);
  }

  const spansById = new Map(closure.spans.map((span) => [span.span_id, span]));
  const roleCollisions = [];
  for (const incompatibility of (response.provider_incompatibilities || [])) {
    if (!routedFamilies.includes(incompatibility.family_key) || !spansById.has(incompatibility.source_span_id)) fail('PROVIDER_INCOMPATIBILITY_SOURCE', incompatibility.code || 'unknown');
    issues.push(makeIssue({ kind: 'VALIDATION', code: requiredString(incompatibility.code, 'provider_incompatibility.code'), message: requiredString(incompatibility.message, 'provider_incompatibility.message'), familyKey: incompatibility.family_key, nodeId: node.node_id, sourceClosureId: closure.source_closure_id, sourceSpanIds: [incompatibility.source_span_id] }));
  }
  const temporary = [];
  const proposalRefs = new Map();
  const skippedProposalRefs = new Map();
  const heldFactTypesByFamily = new Map();
  const seenProposalRefs = new Set();
  for (const proposal of response.proposals) {
    const clientRef = requiredString(proposal.client_ref, 'proposal.client_ref');
    if (seenProposalRefs.has(clientRef)) fail('PROPOSAL_DUPLICATE_REF', clientRef);
    seenProposalRefs.add(clientRef);
    const family = families.get(proposal.family_key);
    if (!family || !routedFamilies.includes(proposal.family_key)) fail('PROPOSAL_FAMILY', clientRef);
    const rawGroup = rawGroups.get(proposal.group_ref);
    const skippedGroup = skippedGroupRefs.get(proposal.group_ref);
    const subtype = family.subtypes.find((item) => item.subtype_key === proposal.subtype_key);
    if (!rawGroup && !skippedGroup || !subtype || skippedGroup) {
      skippedProposalRefs.set(clientRef, proposal);
      if (family.required_fact_types.includes(proposal.fact_type)) {
        if (!heldFactTypesByFamily.has(proposal.family_key)) {
          heldFactTypesByFamily.set(proposal.family_key, new Set());
        }
        heldFactTypesByFamily.get(proposal.family_key).add(proposal.fact_type);
      }
      issues.push(makeIssue({
        kind: 'VALIDATION', code: skippedGroup || !rawGroup
          ? 'UNSUPPORTED_PROPOSITION_GROUP_MEMBER' : 'UNSUPPORTED_SUBTYPE',
        message: canonicalJson(proposal), familyKey: proposal.family_key,
        subtypeKey: proposal.subtype_key, nodeId: node.node_id,
        sourceClosureId: closure.source_closure_id, sourceSpanIds: [closure.full_section_span_id],
      }));
      continue;
    }
    if (!family.required_fact_types.includes(proposal.fact_type)) {
      skippedProposalRefs.set(clientRef, proposal);
      issues.push(makeIssue({
        kind: 'VALIDATION', code: 'UNSUPPORTED_FACT_TYPE', message: canonicalJson(proposal),
        familyKey: proposal.family_key, subtypeKey: proposal.subtype_key, nodeId: node.node_id,
        sourceClosureId: closure.source_closure_id, sourceSpanIds: [closure.full_section_span_id],
      }));
      continue;
    }
    // Work package 21 (finding (172); implementer E's ledger, lever 1: the V1
    // roles are 12 per cent of the answer and the V2 page never shows
    // them): roles the model left out are an empty set, and a required
    // role missing holds nothing once the component tree compiles (the
    // rule below); roles given in the wrong shape still fail the response.
    const givenRoles = proposal.roles === undefined || proposal.roles === null ? {} : proposal.roles;
    if (!plainObject(givenRoles)) fail('PROPOSAL_ROLES', clientRef);
    const canonicalRoles = canonicalRoleKeys(givenRoles, [
      ...subtype.required_roles, ...(subtype.optional_roles || []),
    ]);
    if (canonicalRoles.collisions.length > 0) {
      roleCollisions.push({ clientRef, collisions: canonicalRoles.collisions });
    }
    // Work package 21, lever 1: evidence_quotes repeat the components' own
    // words (15 per cent of the answer). A proposal without them takes its
    // evidence from its OWN components (the top-level ones that name
    // words; all OWN components when no top-level one does), recorded as
    // evidence_derived; a proposal with neither still fails the response.
    let evidence = Array.isArray(proposal.evidence_quotes) ? proposal.evidence_quotes : [];
    let evidenceDerived = false;
    if (evidence.length === 0 && Array.isArray(proposal.components) && proposal.components.length > 0) {
      evidence = ownWordsAsEvidence(proposal.components);
      evidenceDerived = evidence.length > 0;
    }
    if (evidence.length === 0) fail('PROPOSAL_EVIDENCE', clientRef);
    const evidenceResults = evidence.map((item) => resolveEvidenceQuote(sourceDocument, closure, item));
    const exactOwned = evidenceResults.some((item) => item.span
      && ownedNodeIds.has(item.context.component_structure_node_id));
    const evidenceSpans = exactOwned ? evidenceResults.filter((item) => item.span).map((item) => item.span) : [];
    evidenceSpans.forEach((span) => spansById.set(span.span_id, span));
    const allUnmatched = evidenceResults.filter((item) => !item.span).map((item) => item.context);
    // Work package 20 (a): an evidence quote cited on a context span of the
    // closure (a chapeau, a definition, a cross-reference) that resolves
    // nowhere is dropped with a note when the fact's own words resolved
    // (exactOwned); an own quote that does not resolve, or a fact with no
    // resolved own quote, is held as before.
    const droppedEvidence = exactOwned ? allUnmatched.filter((context) => CONTEXT_SPAN_RELOCATION[context.component_kind]) : [];
    const unmatchedEvidence = allUnmatched.filter((context) => !droppedEvidence.includes(context));
    // The evidence quotes relocated by resolveEvidenceQuote's known-span
    // rule, for the EVIDENCE_SPAN_RELOCATED note.
    const relocatedEvidence = evidenceResults.filter((item) => item.span && item.context.known_span_without_quote).map((item) => ({
      quote: item.context.quote, from_span_id: item.context.source_span_id, to_closure_span_id: item.context.unknown_span_resolved_to || null,
      to_span_kind: item.context.unknown_span_resolved_kind || item.context.component_kind || null, to_structure_node_id: item.context.component_structure_node_id || null,
    }));
    const contextOnlyEvidence = evidenceResults.filter((item) => item.context.reason !== 'UNKNOWN_SOURCE_COMPONENT'
      && !ownedNodeIds.has(item.context.component_structure_node_id))
      .map((item) => item.context);
    // Under the lean format (work package E1) the roles are not asked for:
    // the components carry them, and no role is missing.
    const missingRoles = rolesOptional ? [] : subtype.required_roles.filter((role) => canonicalRoles.roles[role] === undefined
      || canonicalRoles.roles[role] === null || canonicalRoles.roles[role] === '');
    const normalized = valueValidation(proposal, evidenceSpans);
    const proposalSourceSpanIds = canonicalProposalSourceSpanIds(evidenceSpans.map((span) => span.span_id));
    const occurrenceBody = {
      source_document_id: sourceDocument.source_document_id,
      family_key: proposal.family_key,
      subtype_key: proposal.subtype_key,
      fact_type: proposal.fact_type,
      source_span_ids: proposalSourceSpanIds,
    };
    const evidenceInvalid = unmatchedEvidence.length > 0 || !exactOwned;
    let softLegacy = false;
    if (evidenceInvalid) {
      occurrenceBody.invalid_evidence_occurrence_id = contentId('PRODUCT_INVALID_EVIDENCE_OCCURRENCE/V1', {
        client_ref: clientRef,
        evidence: evidenceResults.map((item) => item.context),
      });
    }
    const factOccurrenceId = contentId('PRODUCT_FACT_OCCURRENCE/V1', occurrenceBody);
    const temporaryProposal = {
      client_ref: clientRef,
      group_ref: proposal.group_ref,
      family_key: proposal.family_key,
      subtype_key: proposal.subtype_key,
      fact_type: proposal.fact_type,
      statement: requiredString(proposal.statement, 'proposal.statement'),
      roles: canonicalRoles.roles,
      canonical_value: normalized.value,
      source_span_ids: proposalSourceSpanIds,
      source_closure_id: closure.source_closure_id,
      model_call_id: call.model_call_id,
      fact_occurrence_id: factOccurrenceId,
      structure_node_id: node.node_id,
      state: PROPOSAL_STATES.has(proposal.state) ? proposal.state : 'PROPOSED',
      validation_status: missingRoles.length === 0 && canonicalRoles.collisions.length === 0
        && !normalized.issue && !evidenceInvalid ? 'VALID' : 'INVALID',
    };
    if (evidenceInvalid) {
      temporaryProposal.invalid_evidence_occurrence_id = occurrenceBody.invalid_evidence_occurrence_id;
      if (unmatchedEvidence.length > 0) temporaryProposal.unmatched_evidence = unmatchedEvidence;
      if (contextOnlyEvidence.length > 0) temporaryProposal.context_only_evidence = contextOnlyEvidence;
    }
    if (droppedEvidence.length > 0) temporaryProposal.dropped_evidence = droppedEvidence;
    if (relocatedEvidence.length > 0) temporaryProposal.relocated_evidence = relocatedEvidence;
    if (evidenceDerived) temporaryProposal.evidence_derived = true;
    // A REPRESENTATIONS proposal cut from an article introduction is a
    // REPRESENTATION_QUALIFICATION or it is held: the introduction states
    // the exceptions to every representation, never a representation
    // (Ben, 2026-09-14: "all of this is miscoded. This is the standard intro
    // to the reps that provides the exceptions for all reps"). A rule of the
    // structure, applied the same way on every deal; the page's
    // intro_facts_row rule (lib/product/table-view.js) places stored
    // generations' intro facts on the General Exceptions row. Ben, 2026-09-14: "do you have an agent looking at all of our tweaks and seeing if they should be made systematically/throughout the code base back to extraction? I don't want to make surface level/one deal level fixes".
    if (proposal.family_key === 'REPRESENTATIONS' && isArticleIntroduction(node)
      && family.subtypes.some((item) => item.subtype_key === 'REPRESENTATION_QUALIFICATION')
      && proposal.subtype_key !== 'REPRESENTATION_QUALIFICATION') {
      temporaryProposal.validation_status = 'INVALID';
      issues.push(makeIssue({
        kind: 'VALIDATION', code: 'INTRO_NOT_QUALIFICATION',
        message: canonicalJson({ client_ref: clientRef, section_reference: node.reference, subtype_key: proposal.subtype_key }),
        familyKey: proposal.family_key, subtypeKey: proposal.subtype_key, nodeId: node.node_id,
        sourceClosureId: closure.source_closure_id, sourceSpanIds: [closure.full_section_span_id],
      }));
    }
    // A "no representation is made with respect to <one subject>" inside a
    // representation (Metsera generation 6, 3.09: the tax-asset disclaimer)
    // is that representation's exclusion, not the agreement's no-other-
    // representations clause; only the section headed as such carries the
    // family's readout. The proposal stays VALID with its components, its
    // readout is dropped and the review sees why. The page applies the same
    // rule to stored generations (lib/product/table-view.js).
    if (proposal.family_key === 'NO_OTHER_REPS_FRAUD' && !isNoOtherRepsSection(closure)) {
      const dropped = Array.isArray(temporaryProposal.conclusions?.cells) ? temporaryProposal.conclusions : (proposal.conclusions || null);
      if (dropped) {
        temporaryProposal.conclusions = null;
        proposal.conclusions = null;
        issues.push(makeIssue({
          kind: 'VALIDATION', code: 'NO_OTHER_REPS_SCOPE_LIMITED',
          message: canonicalJson({ client_ref: clientRef, section_reference: node.reference, dropped_row_label: dropped.row_label || null }),
          familyKey: proposal.family_key, subtypeKey: proposal.subtype_key, nodeId: node.node_id,
          sourceClosureId: closure.source_closure_id, sourceSpanIds: [closure.full_section_span_id],
        }));
      }
    }
    if (legalSchema.schema_version === 'LEGAL_SCHEMA/V2') {
      const componentResult = compileProposalComponents({
        agreementStructure,
        sourceDocument, closure, proposal, subtype, factOccurrenceId, spansById,
      });
      temporaryProposal.headline = componentResult.headline;
      temporaryProposal.components = componentResult.components;
      if (componentResult.relocations.length > 0) {
        issues.push(makeIssue({
          kind: 'NOTE', code: 'COMPONENT_SPAN_RELOCATED',
          message: canonicalJson({ client_ref: clientRef, relocated: componentResult.relocations }),
          familyKey: proposal.family_key, subtypeKey: proposal.subtype_key, nodeId: node.node_id,
          sourceClosureId: closure.source_closure_id, sourceSpanIds: [closure.full_section_span_id],
        }));
      }
      // Work package 20 (a): the inherited context components dropped for
      // want of a resolution, named with the id the model cited and why.
      if (componentResult.droppedInherited.length > 0) {
        issues.push(makeIssue({
          kind: 'NOTE', code: 'CONTEXT_COMPONENT_DROPPED',
          message: canonicalJson({ client_ref: clientRef, dropped: componentResult.droppedInherited }),
          familyKey: proposal.family_key, subtypeKey: proposal.subtype_key, nodeId: node.node_id,
          sourceClosureId: closure.source_closure_id, sourceSpanIds: [closure.full_section_span_id],
        }));
      }
      // Work package 22: a LIST whose words were taken from its resolved
      // elements (the model wrote the elements and no words for the list).
      if (componentResult.derivedLists && componentResult.derivedLists.length > 0) {
        issues.push(makeIssue({
          kind: 'NOTE', code: 'LIST_WORDS_FROM_ELEMENTS',
          message: canonicalJson({ client_ref: clientRef, lists: componentResult.derivedLists }),
          familyKey: proposal.family_key, subtypeKey: proposal.subtype_key, nodeId: node.node_id,
          sourceClosureId: closure.source_closure_id, sourceSpanIds: [closure.full_section_span_id],
        }));
      }
      // Work package 23: a LIST whose elements were cut from its own words
      // (the model wrote the words and no elements).
      if (componentResult.derivedElements && componentResult.derivedElements.length > 0) {
        issues.push(makeIssue({
          kind: 'NOTE', code: 'LIST_ELEMENTS_FROM_WORDS',
          message: canonicalJson({ client_ref: clientRef, lists: componentResult.derivedElements }),
          familyKey: proposal.family_key, subtypeKey: proposal.subtype_key, nodeId: node.node_id,
          sourceClosureId: closure.source_closure_id, sourceSpanIds: [closure.full_section_span_id],
        }));
      }
      // Work package 14 (finding (81)): an AMOUNT defined as a formula over
      // defined terms has no number of its own; the fact stays VALID and
      // the formula is noted.
      if (componentResult.formulas.length > 0) {
        issues.push(makeIssue({
          kind: 'NOTE', code: 'VALUE_IS_FORMULA',
          message: canonicalJson({ client_ref: clientRef, formulas: componentResult.formulas }),
          familyKey: proposal.family_key, subtypeKey: proposal.subtype_key, nodeId: node.node_id,
          sourceClosureId: closure.source_closure_id, sourceSpanIds: [closure.full_section_span_id],
        }));
      }
      // Work package 18 (b) (finding (91)): an AMOUNT naming a reference
      // quantity ("the last aggregate annual premium paid by the Company
      // prior to the date hereof") has no number of its own; the fact
      // stays VALID and the reference is noted.
      if (componentResult.references && componentResult.references.length > 0) {
        issues.push(makeIssue({
          kind: 'NOTE', code: 'VALUE_IS_REFERENCE',
          message: canonicalJson({ client_ref: clientRef, references: componentResult.references }),
          familyKey: proposal.family_key, subtypeKey: proposal.subtype_key, nodeId: node.node_id,
          sourceClosureId: closure.source_closure_id, sourceSpanIds: [closure.full_section_span_id],
        }));
      }
      // A proposal without headline.summary keeps its status (older
      // generations have none); the note shows in the review so the
      // Other provisions line falls back to the label-built term
      // knowingly (Ben, 2026-09-14: "1. for now - yes").
      if (componentResult.summaryMissing) {
        issues.push(makeIssue({
          kind: 'VALIDATION', code: 'HEADLINE_SUMMARY_MISSING', message: clientRef,
          familyKey: proposal.family_key, subtypeKey: proposal.subtype_key, nodeId: node.node_id,
          sourceClosureId: closure.source_closure_id, sourceSpanIds: [closure.full_section_span_id],
        }));
      } else if (componentResult.summaryRepaired) {
        issues.push(makeIssue({
          kind: 'NOTE', code: 'HEADLINE_SUMMARY_SHORTENED',
          message: canonicalJson({ client_ref: clientRef, ...componentResult.summaryRepaired }),
          familyKey: proposal.family_key, subtypeKey: proposal.subtype_key, nodeId: node.node_id,
          sourceClosureId: closure.source_closure_id, sourceSpanIds: [closure.full_section_span_id],
        }));
      } else if (componentResult.summaryProblems.length > 0) {
        // A malformed summary is dropped with a note; the fact keeps its
        // components and status.
        issues.push(makeIssue({
          kind: 'VALIDATION', code: 'HEADLINE_SUMMARY_DROPPED',
          message: canonicalJson({ client_ref: clientRef, summary: proposal.headline.summary, problems: componentResult.summaryProblems }),
          familyKey: proposal.family_key, subtypeKey: proposal.subtype_key, nodeId: node.node_id,
          sourceClosureId: closure.source_closure_id, sourceSpanIds: [closure.full_section_span_id],
        }));
      }
      // Under the layered model a fact whose component tree compiles is
      // read from its components: a legacy role the model left out or a
      // value the legacy parsers could not settle is a note, not a hold
      // (Metsera generation 7, 5.02: ten no-shop facts INVALID on a
      // missing permitted_trigger role, a period unit the model named
      // differently and "two business days" beside "four business days";
      // the components carried every word). Evidence problems and role
      // collisions still hold the fact.
      if (componentResult.problems.length === 0 && temporaryProposal.validation_status === 'INVALID'
        && !evidenceInvalid && canonicalRoles.collisions.length === 0 && (missingRoles.length > 0 || normalized.issue)) {
        temporaryProposal.validation_status = 'VALID';
        softLegacy = true;
      }
      if (componentResult.problems.length > 0) {
        temporaryProposal.validation_status = 'INVALID';
        issues.push(makeIssue({
          kind: 'VALIDATION', code: 'INVALID_FACT_COMPONENTS',
          message: canonicalJson({ client_ref: clientRef, problems: componentResult.problems }),
          familyKey: proposal.family_key, subtypeKey: proposal.subtype_key, nodeId: node.node_id,
          sourceClosureId: closure.source_closure_id, sourceSpanIds: [closure.full_section_span_id],
        }));
      }
      // Work package 20 (c) and (d) (lib/product/representation-limbs.js):
      // the shape rules of the one-effect rule on a representation whose
      // tree compiled. (c) Two predicates of one subject joined by "or"
      // ("has taken any action or knows of any fact ... that would
      // reasonably be expected to prevent"; NCS generation 5, 3.27 and
      // 4.13) are two facts: a reviewer note, FUSED_REPRESENTATION_LIMBS,
      // on a REPRESENTATIONS fact or any fact stated as a representation.
      // (d) An enumerated exception of a representation cut as a fact of
      // its own (3.5(b), 3.7 and 4.4(b): "except for (i) ..., (ii) ..." as
      // one fact per item) is held, REPRESENTATION_EXCEPTION_NOT_A_FACT:
      // the representations table has no row per exception, so the
      // exception is an EXCEPTION component of the representation (the
      // REPRESENTATIONS layer rule says so to the extractor). The article
      // introduction's REPRESENTATION_QUALIFICATION facts are exceptions
      // by design and are never held by it.
      if (componentResult.problems.length === 0) {
        const statedAsRepresentation = proposal.family_key === 'REPRESENTATIONS' || /\brepresents?\s+and\s+warrants?\b/i.test(temporaryProposal.statement);
        if (statedAsRepresentation) {
          const fused = fusedLimbs(componentResult.components, Buffer.from(sourceDocument.canonical_text, 'utf8'));
          if (fused.length > 0) {
            issues.push(makeIssue({
              kind: 'NOTE', code: 'FUSED_REPRESENTATION_LIMBS',
              message: canonicalJson({ client_ref: clientRef, limbs: fused, rule: 'One fact states one independently operative legal effect: each predicate is its own fact.' }),
              familyKey: proposal.family_key, subtypeKey: proposal.subtype_key, nodeId: node.node_id,
              sourceClosureId: closure.source_closure_id, sourceSpanIds: [closure.full_section_span_id],
            }));
          }
        }
        // (d) runs after every proposal has compiled (below), since the
        // sharing test reads the siblings' resolved words.
      }
      // V9: a fact whose family has a table shape may also carry conclusions
      // (FACT_CONCLUSIONS/V1), a coded readout of the fact's own components.
      // Only evaluated once the component tree itself is valid -- an invalid
      // tree already holds the proposal via INVALID_FACT_COMPONENTS above.
      if (tableShapes && componentResult.problems.length === 0
        && familyHasTableShape(proposal.family_key, tableShapes)) {
        const modelConclusions = compileProposalConclusions({
          conclusions: proposal.conclusions, refToId: componentResult.refToId,
        });
        // A proposal the model returned without a readout takes the row its
        // fact type names when the shapes name one (defaultConclusions);
        // the note CONCLUSIONS_DEFAULTED records the row it was given.
        const defaulted = modelConclusions ? null : defaultConclusions(
          { family_key: proposal.family_key, subtype_key: proposal.subtype_key, fact_type: proposal.fact_type, statement: proposal.statement },
          tableShapes,
        );
        const compiledConclusions = modelConclusions || defaulted;
        if (defaulted) {
          issues.push(makeIssue({
            kind: 'NOTE', code: 'CONCLUSIONS_DEFAULTED', message: canonicalJson({ client_ref: clientRef, table_key: defaulted.table_key, row_label: defaulted.row_label }),
            familyKey: proposal.family_key, subtypeKey: proposal.subtype_key, nodeId: node.node_id,
          }));
        }
        // Value cells take the code-parsed value of their cited words (R6);
        // the intro row's exception codes never sit on a representation row.
        let rawConclusions = compiledConclusions ? normaliseConclusionValues(
          { family_key: proposal.family_key, subtype_key: proposal.subtype_key, components: componentResult.components, conclusions: compiledConclusions },
          tableShapes,
        ) : null;
        if (rawConclusions) {
          let resolvedTable = tableForFact({ family_key: proposal.family_key, conclusions: rawConclusions }, tableShapes);
          // A value cell left empty because the cited words name two values
          // and nothing deems one the other is noted (work package 7;
          // generation 8, 5.02(e)): the row shows the summary alone.
          for (const ambiguous of resolvedTable ? ambiguousValueComponents({
            table: resolvedTable.table, rowLabel: rawConclusions.row_label, subtypeKey: proposal.subtype_key, cells: rawConclusions.cells || [], components: [...walk(componentResult.components || [])].map(([component]) => component),
          }) : []) {
            issues.push(makeIssue({
              kind: 'NOTE', code: `VALUE_AMBIGUOUS_${ambiguous.value_kind}`,
              message: canonicalJson({ client_ref: clientRef, column_id: ambiguous.column_id, component_id: ambiguous.component_id, text: ambiguous.text }),
              familyKey: proposal.family_key, subtypeKey: proposal.subtype_key, nodeId: node.node_id,
            }));
          }
          // Work package 18 (c): on a row with detail_from_words_by_row, the
          // fact's own words name its sub-item (NCS generation 5, 5.14: the
          // twelve publicity facts); the rule wins over the model's detail
          // and the change is noted.
          // Work package 18 (d): a words_rows rule marked over_readout moves
          // the fact to its row first (NCS generation 5, 5.17: the
          // registration-rights covenants), noted ROW_FROM_WORDS.
          const ruleRow = resolvedTable ? rowFromWords({ statement: proposal.statement, headline: proposal.headline, components: componentResult.components, conclusions: rawConclusions }, resolvedTable.table) : null;
          if (ruleRow) {
            issues.push(makeIssue({
              kind: 'NOTE', code: 'ROW_FROM_WORDS',
              message: canonicalJson({ client_ref: clientRef, from: rawConclusions.row_label, to: ruleRow.row_label, ...(ruleRow.table_key ? { from_table_key: rawConclusions.table_key, to_table_key: ruleRow.table_key } : {}) }),
              familyKey: proposal.family_key, subtypeKey: proposal.subtype_key, nodeId: node.node_id,
            }));
            rawConclusions = { ...rawConclusions, row_label: ruleRow.row_label, ...(ruleRow.table_key ? { table_key: ruleRow.table_key } : {}) };
            resolvedTable = tableForFact({ family_key: proposal.family_key, conclusions: rawConclusions }, tableShapes) || resolvedTable;
          }
          // A table marked no_sub_items keeps no row_detail (Ben, plan
          // finding (166): "I wouldn't go into anywhere near this depth in
          // this product").
          if (resolvedTable?.table?.no_sub_items && rawConclusions.row_detail !== undefined) {
            const { row_detail: _dropped, ...flat } = rawConclusions;
            rawConclusions = flat;
          }
          const ruleDetail = resolvedTable ? detailFromWords({ statement: proposal.statement, headline: proposal.headline, components: componentResult.components, conclusions: rawConclusions }, resolvedTable.table) : null;
          if (ruleDetail && rawConclusions.row_detail !== ruleDetail) {
            issues.push(makeIssue({
              kind: 'NOTE', code: 'ROW_DETAIL_FROM_WORDS',
              message: canonicalJson({ client_ref: clientRef, row_label: rawConclusions.row_label, from: rawConclusions.row_detail || null, to: ruleDetail }),
              familyKey: proposal.family_key, subtypeKey: proposal.subtype_key, nodeId: node.node_id,
            }));
            rawConclusions = { ...rawConclusions, row_detail: ruleDetail };
          }
          // Plan finding (311), the persistence audit: the (309) page rules
          // run here too, so a re-extraction stores what the page would
          // otherwise repair. A renamed row's old label is mapped
          // (row_aliases); a coded cell is sharpened by the fact's own words
          // (refine_by_words: "immediately" is REQUIRED_IMMEDIATELY,
          // "contest and resist" is MUST_DEFEND_INCLUDING_APPEALS, Ben's
          // readings); a fact a table's route_by_words names is placed among
          // its Other provisions, never on a row (the control-of-operations
          // boilerplate). Each change is noted.
          const aliased = aliasRowLabel(resolvedTable?.table, rawConclusions.row_label);
          if (aliased) {
            issues.push(makeIssue({
              kind: 'NOTE', code: 'ROW_ALIASED', message: canonicalJson({ client_ref: clientRef, from: rawConclusions.row_label, to: aliased }),
              familyKey: proposal.family_key, subtypeKey: proposal.subtype_key, nodeId: node.node_id,
            }));
            rawConclusions = { ...rawConclusions, row_label: aliased };
          }
          const refinedCodes = refineCodesByWords({ statement: proposal.statement, headline: proposal.headline, components: componentResult.components }, resolvedTable?.table, rawConclusions);
          if (refinedCodes) {
            issues.push(makeIssue({
              kind: 'NOTE', code: 'CODE_REFINED_BY_WORDS', message: canonicalJson({ client_ref: clientRef, row_label: rawConclusions.row_label, refined: refinedCodes.refined }),
              familyKey: proposal.family_key, subtypeKey: proposal.subtype_key, nodeId: node.node_id,
            }));
            rawConclusions = { ...rawConclusions, cells: refinedCodes.cells };
          }
          const routed = routeByWords({ statement: proposal.statement, headline: proposal.headline, components: componentResult.components }, resolvedTable?.table);
          if (routed) {
            issues.push(makeIssue({
              kind: 'NOTE', code: 'ROUTED_TO_OTHER_PROVISIONS', message: canonicalJson({ client_ref: clientRef, table_key: rawConclusions.table_key, row_label: rawConclusions.row_label }),
              familyKey: proposal.family_key, subtypeKey: proposal.subtype_key, nodeId: node.node_id,
            }));
            rawConclusions = { ...rawConclusions, placement: 'other_provisions' };
          }
          const stripped = stripIntroRowCodes(rawConclusions, resolvedTable?.table);
          if (stripped.dropped.length) {
            rawConclusions = stripped.conclusions;
            issues.push(makeIssue({
              kind: 'NOTE', code: 'CONCLUSIONS_CELLS_DROPPED', message: canonicalJson({ client_ref: clientRef, dropped: stripped.dropped }),
              familyKey: proposal.family_key, subtypeKey: proposal.subtype_key, nodeId: node.node_id,
            }));
          }
        }
        if (rawConclusions) {
          let conclusionProblems = validateFactConclusions(
            { family_key: proposal.family_key, subtype_key: proposal.subtype_key, components: componentResult.components, conclusions: rawConclusions },
            { tableShapes },
          );
          // A readout with one malformed cell keeps its row: the cells the
          // problems name are dropped and the rest revalidated (Metsera
          // generation 7, 3.08: two facts lost their row on a value cell
          // the model wrote without { canonical, unit }).
          const badCells = new Set(conclusionProblems.map((problem) => (problem.match(/^cells\[(\d+)\]/) || [])[1]).filter((index) => index !== undefined).map(Number));
          if (conclusionProblems.length > 0 && badCells.size > 0 && conclusionProblems.every((problem) => /^cells\[\d+\]/.test(problem))) {
            const kept = { ...rawConclusions, cells: rawConclusions.cells.filter((_, index) => !badCells.has(index)) };
            const remaining = validateFactConclusions(
              { family_key: proposal.family_key, subtype_key: proposal.subtype_key, components: componentResult.components, conclusions: kept },
              { tableShapes },
            );
            if (remaining.length === 0) {
              issues.push(makeIssue({
                kind: 'NOTE', code: 'CONCLUSIONS_CELLS_DROPPED', message: canonicalJson({ client_ref: clientRef, dropped: [...badCells].map((index) => ({ column_id: rawConclusions.cells[index]?.column_id || null, problem: conclusionProblems.find((problem) => problem.startsWith(`cells[${index}]`)) })) }),
                familyKey: proposal.family_key, subtypeKey: proposal.subtype_key, nodeId: node.node_id,
              }));
              rawConclusions = kept;
              conclusionProblems = [];
            }
          }
          if (conclusionProblems.length > 0) {
            // Ben, 2026-09-13: "I'd keep the fact and drop readout with a
            // note". The fact stays VALID on its components; the readout is
            // dropped and the note records why (CONCLUSIONS_DROPPED).
            issues.push(makeIssue({
              kind: 'NOTE', code: 'CONCLUSIONS_DROPPED',
              message: canonicalJson({ client_ref: clientRef, problems: conclusionProblems }),
              familyKey: proposal.family_key, subtypeKey: proposal.subtype_key, nodeId: node.node_id,
              sourceClosureId: closure.source_closure_id, sourceSpanIds: [closure.full_section_span_id],
            }));
          } else {
            temporaryProposal.conclusions = rawConclusions;
          }
        } else {
          issues.push(makeIssue({
            kind: 'NOTE', code: 'CONCLUSIONS_MISSING', message: clientRef,
            familyKey: proposal.family_key, subtypeKey: proposal.subtype_key, nodeId: node.node_id,
          }));
        }
      }
      const forbiddenRoles = Object.entries(canonicalRoles.roles).filter(([, value]) => typeof value === 'string' && /^(none|n\/a|not applicable|none stated)$/i.test(value.trim()));
      if (forbiddenRoles.length > 0) {
        temporaryProposal.validation_status = 'INVALID';
        issues.push(makeIssue({ kind: 'VALIDATION', code: 'INVENTED_ROLE_TEXT', message: forbiddenRoles.map(([key]) => key).join(','), familyKey: proposal.family_key, subtypeKey: proposal.subtype_key, nodeId: node.node_id }));
      }
    }
    temporary.push(temporaryProposal);
    proposalRefs.set(clientRef, temporaryProposal);
    for (const role of missingRoles) {
      issues.push(makeIssue({ kind: softLegacy ? 'NOTE' : 'VALIDATION', code: 'MISSING_REQUIRED_ROLE', message: role, familyKey: proposal.family_key, subtypeKey: proposal.subtype_key, nodeId: node.node_id }));
    }
    if (normalized.issue) {
      issues.push(makeIssue({ kind: softLegacy ? 'NOTE' : 'VALIDATION', code: normalized.issue, message: clientRef, familyKey: proposal.family_key, subtypeKey: proposal.subtype_key, nodeId: node.node_id }));
    }
  }

  const occurrenceCandidates = new Map();
  for (const proposal of temporary) {
    if (!occurrenceCandidates.has(proposal.fact_occurrence_id)) {
      occurrenceCandidates.set(proposal.fact_occurrence_id, []);
    }
    occurrenceCandidates.get(proposal.fact_occurrence_id).push(proposal);
  }
  const occurrenceCollisions = [];
  for (const [sharedFactOccurrenceId, candidates] of occurrenceCandidates) {
    if (candidates.length < 2) continue;
    // Two facts of one subtype quoting the same sentence share an occurrence
    // id, but with V2 components each has a byte footprint of its own: the
    // "no default" and "no event that would become a default" limbs of one
    // representation are distinct facts, not a duplicate (Metsera generation
    // 5, 3.13). Candidates whose footprints all differ are re-keyed and stay
    // valid; identical footprints (or no components) are held as before.
    const footprints = candidates.map((candidate) => componentFootprint(candidate.components));
    const distinct = footprints.every((footprint) => footprint)
      && new Set(footprints).size === footprints.length;
    for (const candidate of candidates) {
      candidate.fact_occurrence_id = contentId('PRODUCT_COLLIDED_FACT_OCCURRENCE/V1', {
        shared_fact_occurrence_id: sharedFactOccurrenceId,
        client_ref: candidate.client_ref,
        group_ref: candidate.group_ref,
        statement: candidate.statement,
        roles: candidate.roles,
        canonical_value: candidate.canonical_value,
        source_span_ids: candidate.source_span_ids,
      });
      if (!distinct) candidate.validation_status = 'INVALID';
    }
    if (!distinct) occurrenceCollisions.push({ sharedFactOccurrenceId, candidates });
  }

  // Work package 20 (d), after the loop so the sibling test reads every
  // proposal's resolved component words (under work package 21 a sibling
  // may name its words by offsets or anchors, with no quote to compare).
  if (!isArticleIntroduction(node)) {
    for (const candidate of temporary) {
      if (candidate.family_key !== 'REPRESENTATIONS' || candidate.subtype_key === 'REPRESENTATION_QUALIFICATION') continue;
      if (!Array.isArray(candidate.components) || candidate.components.length === 0) continue;
      const exceptionOnly = exceptionOnlyRepresentation(candidate.components, siblingTexts(temporary, candidate));
      if (!exceptionOnly) continue;
      candidate.validation_status = 'INVALID';
      issues.push(makeIssue({
        kind: 'VALIDATION', code: 'REPRESENTATION_EXCEPTION_NOT_A_FACT',
        message: canonicalJson({ client_ref: candidate.client_ref, ...exceptionOnly, rule: 'An exception to a representation is an EXCEPTION component of the representation it qualifies, never a fact of its own; the representations table has no row per exception.' }),
        familyKey: candidate.family_key, subtypeKey: candidate.subtype_key, nodeId: node.node_id,
        sourceClosureId: closure.source_closure_id, sourceSpanIds: [closure.full_section_span_id],
      }));
    }
  }

  const groups = [];
  const groupIds = new Map();
  for (const [ref, raw] of rawGroups) {
    const members = temporary.filter((proposal) => proposal.group_ref === ref);
    if (members.length === 0) {
      issues.push(makeIssue({ kind: 'VALIDATION', code: 'EMPTY_PROPOSITION_GROUP', message: ref, familyKey: raw.family_key, subtypeKey: raw.subtype_key, nodeId: node.node_id }));
      continue;
    }
    if (members.some((proposal) => proposal.family_key !== raw.family_key || proposal.subtype_key !== raw.subtype_key)) {
      issues.push(makeIssue({ kind: 'VALIDATION', code: 'GROUP_MEMBER_MISMATCH', message: ref, familyKey: raw.family_key, subtypeKey: raw.subtype_key, nodeId: node.node_id }));
    }
    const body = {
      schema_version: GROUP_VERSION,
      source_document_id: sourceDocument.source_document_id,
      structure_node_id: node.node_id,
      family_key: raw.family_key,
      subtype_key: raw.subtype_key,
      fact_occurrence_ids: members.map((proposal) => proposal.fact_occurrence_id).sort(),
      source_closure_id: closure.source_closure_id,
    };
    const group = deepFreeze({ ...body, proposition_group_id: contentId(GROUP_VERSION, body) });
    groups.push(group);
    groupIds.set(ref, group.proposition_group_id);
  }

  const proposals = temporary.map((proposal) => {
    const { client_ref: clientRef, group_ref: groupRef, ...bodyBase } = proposal;
    const body = {
      schema_version: PROPOSAL_VERSION,
      ...bodyBase,
      proposition_group_id: groupIds.get(groupRef) || null,
    };
    const compiled = deepFreeze({ ...body, proposal_id: contentId(PROPOSAL_VERSION, body) });
    proposalRefs.set(clientRef, compiled);
    return compiled;
  });

  for (const collision of occurrenceCollisions) {
    const candidateProposals = collision.candidates.map((candidate) => proposalRefs.get(candidate.client_ref));
    const first = candidateProposals[0];
    issues.push(makeIssue({
      kind: 'VALIDATION',
      code: 'DUPLICATE_FACT_OCCURRENCE',
      message: canonicalJson({
        shared_fact_occurrence_id: collision.sharedFactOccurrenceId,
        candidates: collision.candidates.map((candidate, index) => ({
          client_ref: candidate.client_ref,
          fact_occurrence_id: candidate.fact_occurrence_id,
          proposal_id: candidateProposals[index].proposal_id,
        })),
      }),
      familyKey: first.family_key,
      subtypeKey: first.subtype_key,
      nodeId: node.node_id,
      sourceClosureId: closure.source_closure_id,
      sourceSpanIds: first.source_span_ids,
    }));
  }

  for (const collision of roleCollisions) {
    const proposal = proposalRefs.get(collision.clientRef);
    issues.push(makeIssue({
      kind: 'VALIDATION', code: 'ROLE_KEY_COLLISION', message: canonicalJson(collision.collisions),
      familyKey: proposal.family_key, subtypeKey: proposal.subtype_key, nodeId: node.node_id,
      proposalId: proposal.proposal_id,
    }));
  }

  for (const proposal of proposals) {
    if (proposal.dropped_evidence?.length > 0) {
      issues.push(makeIssue({
        kind: 'NOTE', code: 'CONTEXT_EVIDENCE_DROPPED',
        message: canonicalJson({ dropped: proposal.dropped_evidence.map((item) => ({ quote: item.quote, source_span_id: item.source_span_id, span_kind: item.component_kind, reason: item.reason })) }),
        familyKey: proposal.family_key, subtypeKey: proposal.subtype_key, nodeId: node.node_id,
        proposalId: proposal.proposal_id, sourceClosureId: closure.source_closure_id,
      }));
    }
    if (proposal.relocated_evidence?.length > 0) {
      issues.push(makeIssue({
        kind: 'NOTE', code: 'EVIDENCE_SPAN_RELOCATED',
        message: canonicalJson({ relocated: proposal.relocated_evidence }),
        familyKey: proposal.family_key, subtypeKey: proposal.subtype_key, nodeId: node.node_id,
        proposalId: proposal.proposal_id, sourceClosureId: closure.source_closure_id,
      }));
    }
    if (proposal.unmatched_evidence?.length > 0) {
      const unknownComponents = proposal.unmatched_evidence
        .filter((item) => item.reason === 'UNKNOWN_SOURCE_COMPONENT');
      const nonExactEvidence = proposal.unmatched_evidence
        .filter((item) => item.reason !== 'UNKNOWN_SOURCE_COMPONENT');
      if (unknownComponents.length > 0) {
        issues.push(makeIssue({
          kind: 'VALIDATION', code: 'UNKNOWN_SOURCE_COMPONENT',
          message: canonicalJson(unknownComponents.map((item) => ({
            quote: item.quote, source_span_id: item.source_span_id,
          }))),
          familyKey: proposal.family_key, subtypeKey: proposal.subtype_key, nodeId: node.node_id,
          proposalId: proposal.proposal_id, sourceClosureId: closure.source_closure_id,
        }));
      }
      if (nonExactEvidence.length > 0) {
        issues.push(makeIssue({
          kind: 'VALIDATION', code: 'PROPOSAL_EVIDENCE_NOT_EXACT',
          message: proposal.invalid_evidence_occurrence_id, familyKey: proposal.family_key,
          subtypeKey: proposal.subtype_key, nodeId: node.node_id, proposalId: proposal.proposal_id,
          sourceClosureId: closure.source_closure_id,
          sourceSpanIds: canonicalProposalSourceSpanIds(nonExactEvidence.map((item) => item.source_span_id)),
        }));
      }
    }
    const hasOwnedEvidence = proposal.source_span_ids.length > 0;
    if (!hasOwnedEvidence) {
      issues.push(makeIssue({
        kind: 'VALIDATION', code: 'PROPOSAL_CONTEXT_ONLY',
        message: proposal.invalid_evidence_occurrence_id, familyKey: proposal.family_key,
        subtypeKey: proposal.subtype_key, nodeId: node.node_id, proposalId: proposal.proposal_id,
        sourceClosureId: closure.source_closure_id,
        sourceSpanIds: canonicalProposalSourceSpanIds((proposal.context_only_evidence || []).map((item) => item.source_span_id)),
      }));
    }
  }

  const links = response.links.map((link) => {
    const from = proposalRefs.get(link.from_ref);
    const to = proposalRefs.get(link.to_ref);
    if (!from || !to) {
      const skipped = skippedProposalRefs.get(link.from_ref) || skippedProposalRefs.get(link.to_ref);
      if (!skipped) fail('FACT_LINK_ENDPOINT', `${link.from_ref}:${link.to_ref}`);
      issues.push(makeIssue({
        kind: 'VALIDATION', code: 'UNSUPPORTED_FACT_LINK', message: canonicalJson(link),
        familyKey: skipped.family_key, subtypeKey: skipped.subtype_key, nodeId: node.node_id,
        sourceClosureId: closure.source_closure_id, sourceSpanIds: [closure.full_section_span_id],
      }));
      return null;
    }
    const relationshipType = Array.isArray(link.relationship_type)
      && link.relationship_type.length === 1 && typeof link.relationship_type[0] === 'string'
      ? link.relationship_type[0] : link.relationship_type;
    if (Array.isArray(link.relationship_type) && (link.relationship_type.length !== 1 || typeof link.relationship_type[0] !== 'string')) {
      fail('FACT_LINK_TYPE', typedJsonDetail(link.relationship_type));
    }
    if (!RELATIONSHIP_TYPES.includes(relationshipType)) fail('FACT_LINK_TYPE', typedJsonDetail(link.relationship_type));
    const fromSubtype = subtypeContract(families.get(from.family_key), from.subtype_key);
    if (!fromSubtype.relationships.includes(relationshipType)) {
      issues.push(makeIssue({ kind: 'VALIDATION', code: 'RELATIONSHIP_NOT_ALLOWED', message: relationshipType, familyKey: from.family_key, subtypeKey: from.subtype_key, nodeId: node.node_id, proposalId: from.proposal_id }));
    }
    const body = {
      schema_version: LINK_VERSION,
      from_proposal_id: from.proposal_id,
      to_proposal_id: to.proposal_id,
      relationship_type: relationshipType,
      source_span_ids: canonicalLinkSourceSpanIds((link.source_span_ids || []).map((reference) => resolveSpanReference(closure, reference)?.span_id || reference)),
    };
    // A link citing a span that is in no closure is the model's slip, not
    // the section's: the link is dropped with an issue and the facts stay
    // (Metsera generation 7, 3.11: the whole section failed on one
    // QUALIFIES link, FACT_LINK_SPAN).
    const unknownSpans = body.source_span_ids.filter((id) => !spansById.has(id));
    if (unknownSpans.length) {
      issues.push(makeIssue({
        kind: 'VALIDATION', code: 'UNSUPPORTED_FACT_LINK', message: canonicalJson({ ...link, unknown_source_span_ids: unknownSpans }),
        familyKey: from.family_key, subtypeKey: from.subtype_key, nodeId: node.node_id, proposalId: from.proposal_id,
        sourceClosureId: closure.source_closure_id, sourceSpanIds: [closure.full_section_span_id],
      }));
      return null;
    }
    return deepFreeze({ ...body, fact_link_id: contentId(LINK_VERSION, body) });
  }).filter(Boolean);

  const coverage = [];
  for (const familyKey of routedFamilies) {
    const family = families.get(familyKey);
    const familyCoveragePresent = plainObject(response.coverage)
      && Object.hasOwn(response.coverage, familyKey);
    const factTypeFamilyPresent = plainObject(response.fact_type_coverage)
      && Object.hasOwn(response.fact_type_coverage, familyKey);
    if (factTypeFamilyPresent && !plainObject(response.fact_type_coverage[familyKey])) {
      fail('MODEL_RESPONSE_SHAPE', `extraction:${node.reference}:fact_type_coverage.${familyKey}`);
    }
    const missingPaths = [
      ...(familyCoveragePresent ? [] : [`coverage.${familyKey}`]),
      ...family.required_fact_types.filter((factType) => (
        !factTypeFamilyPresent || !Object.hasOwn(response.fact_type_coverage[familyKey], factType)
      )).map((factType) => `fact_type_coverage.${familyKey}.${factType}`),
    ];
    for (const missingPath of missingPaths) {
      issues.push(makeIssue({
        kind: 'COVERAGE', code: MODEL_COVERAGE_OMISSION_CODE,
        message: `Required model response field/key was absent: ${missingPath}`,
        familyKey, nodeId: node.node_id, sourceClosureId: closure.source_closure_id,
        sourceSpanIds: [closure.full_section_span_id],
      }));
    }
    // The response contract prints the allowed states as a JSON list
    // ("coverage": {"FAMILY": ["FOUND", "NOT_FOUND", "UNRESOLVED"]}), meaning
    // one of them. A model that reads that literally answers with a
    // one-element list: the DeepSeek run of 2026-10-23 (34847358, 1.6)
    // failed as "COVERAGE_STATE: 1.6:MERGER_STRUCTURE_CLOSING" with the state
    // plainly in the allowed set, the same shape as the residual
    // disposition above. One element is the state; two or more is ambiguous
    // and still fails.
    const coverageState = (value) => (Array.isArray(value) && value.length === 1
      && typeof value[0] === 'string' && ABSENCE_STATES.includes(value[0]) ? value[0] : value);
    const coverageInput = coverageState(familyCoveragePresent ? response.coverage[familyKey] : null);
    let state = coverageInput === null ? 'UNRESOLVED' : coverageInput;
    if (!ABSENCE_STATES.includes(state)) fail('COVERAGE_STATE', `${node.reference}:${familyKey}`);
    const familyProposals = proposals.filter((proposal) => proposal.family_key === familyKey);
    const hasInvalid = familyProposals.some((proposal) => proposal.validation_status !== 'VALID')
      || issues.some((issue) => issue.family_key === familyKey);
    if (hasInvalid || (state === 'FOUND' && familyProposals.length === 0)
      || (state === 'NOT_FOUND' && familyProposals.length > 0)) state = 'UNRESOLVED';
    coverage.push(makeCoverage({ subjectKind: 'SECTION_FAMILY', subjectId: `${node.node_id}:${familyKey}`, state, familyKey, nodeId: node.node_id, reason: familyCoveragePresent ? response.coverage_reason?.[familyKey] || null : `MODEL_RESPONSE_OMISSION:coverage.${familyKey}`, modelCallId: routedFamilies.includes(familyKey) ? call.model_call_id : null }));
    for (const factType of family.required_fact_types) {
      const factCoveragePresent = factTypeFamilyPresent
        && Object.hasOwn(response.fact_type_coverage[familyKey], factType);
      let factState = factCoveragePresent
        ? coverageState(response.fact_type_coverage[familyKey][factType]) : 'UNRESOLVED';
      if (!['FOUND', 'NOT_FOUND', 'UNRESOLVED'].includes(factState)) {
        fail('COVERAGE_STATE', `${node.reference}:${familyKey}:${factType}`);
      }
      const hasValidProposal = familyProposals.some((proposal) => proposal.fact_type === factType
        && proposal.validation_status === 'VALID');
      const hasAnyProposal = familyProposals.some((proposal) => proposal.fact_type === factType);
      const hasHeldProposal = heldFactTypesByFamily.get(familyKey)?.has(factType) === true;
      if (hasHeldProposal || (factState === 'FOUND' && !hasValidProposal)
        || (factState === 'NOT_FOUND' && hasAnyProposal)) {
        factState = 'UNRESOLVED';
      }
      coverage.push(makeCoverage({
        subjectKind: 'FACT_TYPE', subjectId: `${node.node_id}:${familyKey}:${factType}`, state: factState,
        familyKey, nodeId: node.node_id, reason: `FACT_TYPE:${factType}`,
        modelCallId: routedFamilies.includes(familyKey) ? call.model_call_id : null,
      }));
    }
  }
  for (const proposal of proposals) {
    const subtype = subtypeContract(families.get(proposal.family_key), proposal.subtype_key);
    for (const role of subtype.required_roles) {
      const roleInComponents = rolesOptional && proposal.validation_status === 'VALID';
      coverage.push(makeCoverage({
        subjectKind: 'ROLE', subjectId: `${proposal.fact_occurrence_id}:${role}`,
        state: roleInComponents || !(proposal.roles[role] === undefined || proposal.roles[role] === null || proposal.roles[role] === '') ? 'FOUND' : 'UNRESOLVED',
        familyKey: proposal.family_key, subtypeKey: proposal.subtype_key, requiredRole: role,
        nodeId: node.node_id, modelCallId: call.model_call_id, ...(roleInComponents ? { reason: 'ROLE_IN_COMPONENTS' } : {}),
      }));
    }
  }
  // Plan finding (188): an issue raised before its proposal had an id (a
  // component problem, a missing readout, a representation exception)
  // names the proposal by client_ref in its message. The comparison
  // (lib/product/generation-comparison.js) reads a held fact's reason by
  // proposal_id, and the first ladder's reports showed "no issue code" for
  // every held fact. The id is filled in here once the proposal has one.
  for (let index = 0; index < issues.length; index += 1) {
    const issue = issues[index];
    if (issue.proposal_id) continue;
    const compiled = proposalRefs.get(issueClientRef(issue));
    if (!compiled) continue;
    issues[index] = makeIssue({
      kind: issue.kind, code: issue.code, message: issue.message, familyKey: issue.family_key, subtypeKey: issue.subtype_key,
      nodeId: issue.structure_node_id, proposalId: compiled.proposal_id, sourceClosureId: issue.source_closure_id, sourceSpanIds: issue.source_span_ids,
    });
  }
  return { proposals, groups, links, issues, coverage, spans: [...spansById.values()] };
}

// The client_ref an issue's message names: the message is that ref (the
// codes whose message is the ref alone) or JSON with a client_ref.
function issueClientRef(issue) {
  const message = typeof issue?.message === 'string' ? issue.message : '';
  if (!message) return null;
  if (message[0] !== '{') return message;
  try {
    const parsed = JSON.parse(message);
    return typeof parsed?.client_ref === 'string' ? parsed.client_ref : null;
  } catch {
    return null;
  }
}

function deterministicEvidence(sourceDocument, node) {
  const text = Buffer.from(sourceDocument.canonical_text, 'utf8')
    .subarray(node.span.start_byte, node.span.end_byte).toString('utf8');
  return classifyDeterministicSectionFamilies({
    title: sectionTitle(sourceDocument, node),
    source_text: text,
  }).filter((item) => TARGET_FAMILIES.includes(item.section_family));
}

// Q6 (plan Phase 5B, 2026-09-14). A long section is extracted per group of
// its child limbs, not in one call: Metsera generation 3's interim operating
// covenants (5.01, one node with twenty-odd lettered limbs, 57k input
// tokens) came back with five facts and the family UNRESOLVED, a partial
// decline no check caught. When the section's text exceeds
// min_section_bytes and the node has at least min_children children, the
// operative spans are grouped in source order into runs of about
// group_bytes and each run is one extraction call carrying the chapeau,
// definitions and cross-references as context; the responses merge into
// one, with the part number prefixed on every client_ref so refs never
// collide. Each part is checked for a decline on its own.
// 8000 bytes: Metsera 2.02 (8.9k bytes, seven limbs) took one 13-minute
// call and yielded one fact in generation 5. 5000 / 3500 bytes: Claude
// Opus 5 at high effort answers a 7k-byte section with over 60k output
// tokens (thinking and a 45k-token JSON), past Claude Code's output cap,
// and the continuation is a second object (generation 6, 3.09 with eleven
// limbs, 3.02, 3.06); a part of about 3,500 bytes stays well inside it.
const LONG_SECTION_SPLIT = Object.freeze({ min_section_bytes: 5000, min_children: 3, group_bytes: 3500 });

// Work package 15 (plan finding (83), 2026-10-18): NCS generation 5's 5.1
// lost two attempts to the API provider's output cap on part 2 of 3 (the
// restrictions list), and each attempt sent the same three parts. The split
// for an attempt reads the section's earlier failures (the claim's
// error_history, lib/product/phase-1-store.js): for every earlier attempt
// that ran past an output cap (ANTHROPIC_API_OUTPUT_TRUNCATED,
// CLAUDE_OUTPUT_TRUNCATED), the parts are half the size, down to a floor
// one limb or paragraph wide, and a section too short to split before is
// split now. A limb is never cut: a single limb that still overflows is
// left to the cap, which is the documented maximum
// (lib/product/product-model-config.js).
const OUTPUT_CAP_FAILURE = /OUTPUT_TRUNCATED|ran past the output cap/i;
const SPLIT_GROUP_BYTES_FLOOR = 500;

function outputCapFailures(claim) {
  const history = Array.isArray(claim?.error_history) ? claim.error_history : [];
  return history.filter((entry) => {
    const error = entry && typeof entry === 'object' ? entry.error : null;
    const code = error && typeof error === 'object' ? error.code : null;
    const message = error && typeof error === 'object' ? error.message : error;
    return OUTPUT_CAP_FAILURE.test(String(code || '')) || OUTPUT_CAP_FAILURE.test(String(message || ''));
  }).length;
}

// The manager's terms (work package 15 message, 2026-10-18 18:00 UTC): "for
// limbs mode, each part of the previous split that passed the cap is halved
// by its limbs (a part of one limb that still passes the cap goes to
// paragraphs mode within that limb); for paragraphs mode, the part size
// halves". A failure record that names the part it fell on (`part`, written
// by the runner from the error's extraction_part since work package 15)
// re-splits that part alone (resplitAfterOutputCap, in order of failure);
// a record without it (5.1's two, recorded before) halves every part's
// size, the earlier rule, which cannot cut a limb.
function capFailureParts(claim) {
  const history = Array.isArray(claim?.error_history) ? claim.error_history : [];
  return history.filter((entry) => outputCapFailures({ error_history: [entry] }) === 1)
    .map((entry) => (entry.error && typeof entry.error === 'object' && entry.error.part && Array.isArray(entry.error.part.span_ids) ? entry.error.part : null));
}

// Plan finding (199) (the proposal of (196), built): a part, or an unsplit
// section, whose answer is thin. NCS 5.1 on Opus 5.5 at medium effort
// (finding (219)) wrote 2,079 and 4,429 output tokens on parts 1 and 3
// against 22,739 and 92,153 on parts 2 and 4 and lost part 1's 17 facts
// whole; no call failed, so nothing retried. On a fresh deal there is no
// stored count to measure against, so the floor is read from the answer
// and the request: the residual pass's own reading of the same paragraphs
// (a paragraph it put in a routed family that no fact cites), the share
// of the part's operative bytes no component cites, and the fact budget's
// floor with the output tokens against the bytes. A thin answer is a
// failed attempt once (THIN_ANSWER, which the pipeline's attempt retry
// and the ablation's (193) retry re-run) and on a later attempt is kept
// and marked (THIN_PART_ANSWER, the routed families UNRESOLVED on the
// section), never accepted in silence.
// Plan finding (199c): the sentence an article introduction hears under
// introduction_counts (the derived rung held III-INTRO's two qualification
// facts whole; the plain rung wrote them).
const INTRODUCTION_COUNT_INSTRUCTION = 'An introduction that states exceptions yields one REPRESENTATION_QUALIFICATION proposal per source of exception it names (the disclosure letter, the SEC documents, the agreement, the law, each a proposal of its own); return them although no numbered representation is in this section, each citing the words of its exception.';

// The sentences of a span's words: a full stop, question or exclamation
// mark followed by white space and a capital or an opening quote, with a
// page-footer number between two words not a boundary.
function sentenceCount(text) {
  const words = String(text || '').replace(/\s+\d{1,3}\s+(?=[a-z(])/g, ' ').trim();
  if (!words) return 0;
  return words.split(/(?<=[.!?]["\u201d)]?)\s+(?=[A-Z\u201c("])/).filter((sentence) => sentence.trim().length > 0).length;
}

// Plan finding (199d): the chapeau becomes its own part at this many sentences.
const CHAPEAU_OWN_PART_SENTENCES = 3;

// Plan finding (199e): a limb's lead paragraph, the words before its first
// numbered sub-limb ("(i)" or "(1)" after white space, not a cross-reference
// such as "clause (i)"), the limb's own label stripped. NCS 5.1(a) states
// its covenants, consent standard and exceptions in two sentences before
// "(i)"; 5.1(b) its consent standard in one; the plain rung lost them in
// every roll and the counted rung held them (finding (226)).
const SUB_LIMB_MARKER = /\((?:i|1)\)(?=\s|$)/g;
const REFERENCE_WORD = /^(?:clause|clauses|paragraph|paragraphs|subsection|subsections|sub-clause|sub-clauses|item|items|section|sections|and|or|through|to|in|of|under|see)$/i;
function limbLead(text) {
  const words = String(text || '');
  for (const match of words.matchAll(SUB_LIMB_MARKER)) {
    const before = words.slice(0, match.index);
    if (before.length === 0 || !/\s/.test(before[before.length - 1])) continue;
    const lastWord = (/(\S+)\s*$/.exec(before) || [])[1] || '';
    if (!/[:;.]$/.test(lastWord) && REFERENCE_WORD.test(lastWord.replace(/[^\w-]/g, ''))) continue;
    const lead = before.replace(/^\s*\([a-z]{1,2}\)\s*/i, '').trim();
    return { text: lead, bytes: Buffer.byteLength(lead, 'utf8'), sentences: sentenceCount(lead) };
  }
  return null;
}

// Plan finding (199e): no part of a heading alone. A group whose members
// are together under `minBytes` (5.1's 32-byte heading chapeau, split off
// by the output-cap re-split: part 1 read 300 KB of context to write
// nothing and tripped the count minimum) is folded into the group that
// follows it, or the one before when it is last.
function foldShortGroups(groups, bytesOf, minBytes) {
  const folded = [];
  let carry = [];
  for (const group of groups) {
    const members = [...carry, ...group];
    carry = [];
    if (members.reduce((sum, id) => sum + bytesOf(id), 0) < minBytes) { carry = members; continue; }
    folded.push(members);
  }
  if (carry.length > 0) {
    if (folded.length > 0) folded[folded.length - 1].push(...carry);
    else folded.push(carry);
  }
  return folded;
}

const THIN_ANSWER = Object.freeze({
  uncited_share: 0.5,
  uncited_min_bytes: 1500,
  min_operative_bytes: 2000,
  budget_fraction: 0.25,
  // A residual paragraph shorter than this (a heading line, a number) cannot
  // carry a fact and does not count as uncited.
  paragraph_min_bytes: 80,
  // Output tokens include the thinking on the CLI: NCS 5.1's healthy parts
  // wrote two to nine tokens a byte, the thin ones a fifth.
  output_tokens_per_byte: 0.5,
});

function citedSpanIdsOf(answer) {
  const cited = new Set();
  const walk = (items) => {
    for (const item of Array.isArray(items) ? items : []) {
      if (!plainObject(item)) continue;
      if (typeof item.source_span_id === 'string') cited.add(item.source_span_id);
      walk(item.children); walk(item.members);
    }
  };
  for (const proposal of Array.isArray(answer?.proposals) ? answer.proposals : []) {
    if (!plainObject(proposal)) continue;
    walk(proposal.components);
    for (const quote of Array.isArray(proposal.evidence_quotes) ? proposal.evidence_quotes : []) if (plainObject(quote) && typeof quote.source_span_id === 'string') cited.add(quote.source_span_id);
  }
  return cited;
}

function thinAnswerSignals({ answer, spans, paragraphs = [], dispositions = [], routedFamilies = [], outputTokens = null, minimumProposals = null, thresholds = THIN_ANSWER }) {
  const operative = (Array.isArray(spans) ? spans : []).filter((span) => plainObject(span) && Number.isSafeInteger(span.start_byte) && Number.isSafeInteger(span.end_byte));
  const known = new Map([...operative, ...(Array.isArray(paragraphs) ? paragraphs : [])].filter((span) => plainObject(span) && typeof span.span_id === 'string').map((span) => [span.span_id, span]));
  const citedRanges = [...citedSpanIdsOf(answer)].map((id) => known.get(id)).filter(Boolean).map((span) => [span.start_byte, span.end_byte]);
  const overlaps = (span) => citedRanges.some(([start, end]) => start < span.end_byte && end > span.start_byte);
  const operativeBytes = operative.reduce((sum, span) => sum + (span.end_byte - span.start_byte), 0);
  const uncitedSpans = operative.filter((span) => !overlaps(span));
  const uncitedBytes = uncitedSpans.reduce((sum, span) => sum + (span.end_byte - span.start_byte), 0);
  const uncitedShare = operativeBytes > 0 ? uncitedBytes / operativeBytes : 0;
  const routed = new Set(routedFamilies);
  const insidePart = (span) => operative.some((item) => span.start_byte < item.end_byte && span.end_byte > item.start_byte);
  const uncitedKnownParagraphs = (Array.isArray(dispositions) ? dispositions : [])
    .filter((item) => plainObject(item) && item.disposition === 'KNOWN_FAMILY' && (item.family_keys || []).some((key) => routed.has(key)))
    .map((item) => known.get(item.source_span_id))
    .filter((span) => span && (span.end_byte - span.start_byte) >= thresholds.paragraph_min_bytes && insidePart(span) && !overlaps(span))
    .map((span) => span.span_id);
  const proposals = Array.isArray(answer?.proposals) ? answer.proposals.length : 0;
  const expected = factBudgetFor(operativeBytes).expected;
  const budgetThin = operativeBytes >= thresholds.min_operative_bytes && proposals < expected * thresholds.budget_fraction;
  const tokensThin = Number.isSafeInteger(outputTokens) && operativeBytes >= thresholds.min_operative_bytes && outputTokens < operativeBytes * thresholds.output_tokens_per_byte;
  const reasons = [];
  if (uncitedKnownParagraphs.length > 0) reasons.push('RESIDUAL_PARAGRAPHS_UNCITED');
  if (uncitedBytes >= thresholds.uncited_min_bytes && uncitedShare > thresholds.uncited_share) reasons.push('OPERATIVE_BYTES_UNCITED');
  if (budgetThin && tokensThin) reasons.push('BELOW_FACT_BUDGET_AND_OUTPUT');
  // Plan finding (199d): the part's required minimum under part_counts;
  // (199e): none on a part under min_operative_bytes.
  const minimum = Number.isSafeInteger(minimumProposals) && minimumProposals > 0 && operativeBytes >= thresholds.min_operative_bytes ? minimumProposals : null;
  if (minimum !== null && proposals < minimum) reasons.push('BELOW_PART_MINIMUM');
  return {
    thin: reasons.length > 0,
    reasons,
    ...(minimum !== null ? { minimum_proposals: minimum } : {}),
    operative_bytes: operativeBytes,
    uncited_bytes: uncitedBytes,
    uncited_share: Number(uncitedShare.toFixed(3)),
    uncited_span_ids: uncitedSpans.map((span) => span.span_id),
    uncited_known_paragraphs: uncitedKnownParagraphs,
    proposals,
    expected_facts: expected,
    output_tokens: Number.isSafeInteger(outputTokens) ? outputTokens : null,
  };
}

function thinAnswerFailures(claim) {
  const history = Array.isArray(claim?.error_history) ? claim.error_history : [];
  return history.filter((entry) => {
    const error = entry && typeof entry === 'object' ? entry.error : null;
    const code = error && typeof error === 'object' ? error.code : null;
    const message = error && typeof error === 'object' ? error.message : error;
    return code === 'THIN_ANSWER' || /^THIN_ANSWER\b/.test(String(message || ''));
  }).length;
}

function splitForAttempt(split = LONG_SECTION_SPLIT, claim = null) {
  const capFailures = outputCapFailures(claim);
  const thinAnswers = thinAnswerFailures(claim);
  if (!split || (capFailures === 0 && thinAnswers === 0)) return split;
  if (capFailures === 0) return Object.freeze({ ...split, thin_answers: thinAnswers });
  const parts = capFailureParts(claim);
  const targeted = parts.filter(Boolean);
  const untargeted = parts.length - targeted.length;
  return Object.freeze({
    ...split,
    min_section_bytes: 0,
    group_bytes: Math.max(SPLIT_GROUP_BYTES_FLOOR, Math.floor(split.group_bytes / 2 ** untargeted)),
    after_output_cap: capFailures,
    ...(targeted.length ? { cap_failed_parts: targeted } : {}),
    ...(thinAnswers > 0 ? { thin_answers: thinAnswers } : {}),
  });
}

// Re-split after output-cap failures that name their part. Each failed part
// is found in the current groups by its span ids; a part of two or more
// spans is halved by bytes into two parts; a part of one limb becomes the
// paragraphs within that limb, grouped to the usual size (a limb is never
// cut mid-sentence: the paragraph spans are the residual pass's, each whole);
// a part of one paragraph cannot shrink and stays. Returns the new groups,
// the paragraph spans brought in and whether the groups now mix limbs and
// paragraphs.
function resplitAfterOutputCap({ groups, closure, paragraphs, split, failedParts }) {
  const spanById = new Map(closure.spans.map((span) => [span.span_id, span]));
  const paragraphById = new Map((paragraphs || []).map((span) => [span.span_id, span]));
  const bytesOf = (id) => { const span = spanById.get(id) || paragraphById.get(id); return span ? span.end_byte - span.start_byte : 0; };
  let current = groups.map((group) => [...group]);
  const used = new Map();
  let resplit = 0;
  for (const failed of failedParts) {
    const wanted = new Set(failed.span_ids);
    const index = current.findIndex((group) => group.length === wanted.size && group.every((id) => wanted.has(id)));
    if (index === -1) continue;
    const group = current[index];
    // Plan finding (199e): a member under paragraph_min_bytes (5.1's heading
    // chapeau) is never a part of its own: the halving cuts between
    // substantive members, and a group with one substantive member is split
    // by that member's paragraphs with the short members folded into the
    // first run (the heading with limb (a)'s opening words).
    const minBytes = THIN_ANSWER.paragraph_min_bytes;
    const substantive = group.map((id, position) => (bytesOf(id) >= minBytes ? position : -1)).filter((position) => position >= 0);
    if (substantive.length >= 2) {
      const total = group.reduce((sum, id) => sum + bytesOf(id), 0);
      let running = 0;
      let cut = 0;
      while (cut < group.length - 1 && running + bytesOf(group[cut]) < total / 2) { running += bytesOf(group[cut]); cut += 1; }
      cut = Math.min(Math.max(cut, substantive[0] + 1), substantive[substantive.length - 1]);
      current.splice(index, 1, group.slice(0, cut), group.slice(cut));
      resplit += 1;
      continue;
    }
    const limbId = substantive.length === 1 ? group[substantive[0]] : (group.length === 1 ? group[0] : null);
    const limb = limbId ? spanById.get(limbId) : null;
    if (!limb || paragraphById.has(limbId)) continue;
    const inside = (paragraphs || []).filter((span) => span.start_byte >= limb.start_byte && span.end_byte <= limb.end_byte);
    if (inside.length < 2) continue;
    const grouped = [];
    let run = [];
    let runBytes = 0;
    for (const span of inside) {
      const bytes = span.end_byte - span.start_byte;
      if (run.length > 0 && runBytes + bytes > split.group_bytes) { grouped.push(run); run = []; runBytes = 0; }
      run.push(span.span_id);
      runBytes += bytes;
    }
    if (run.length > 0) grouped.push(run);
    if (grouped.length < 2) continue;
    grouped[0].unshift(...group.slice(0, group.indexOf(limbId)));
    grouped[grouped.length - 1].push(...group.slice(group.indexOf(limbId) + 1));
    for (const span of inside) used.set(span.span_id, span);
    current.splice(index, 1, ...grouped);
    resplit += 1;
  }
  return { groups: current, paragraph_spans: [...used.values()], resplit };
}

// The section's own opening words (the local chapeau: the text between the
// heading and the first child limb) are extracted by the first part as a
// unit of their own. When a section's limb (a) runs on from its heading
// line, the structure keeps it as the section's own text and only (b)
// onwards are children, so the chapeau span is limb (a): Metsera generation
// 6 sent it to every part as context and told each part to answer for its
// listed limbs only, and all ten split sections lost their (a) (6.03(a),
// the reasonable best efforts covenant and the no-divestiture proviso;
// 5.02(a), the no-shop covenant; 5.01's "shall not" chapeau; 2.02(a) the
// paying agent; 3.13(a) the material contracts list).
function localChapeauSpan(closure) {
  const byId = new Map(closure.spans.map((span) => [span.span_id, span]));
  return closure.chapeau_span_ids.map((id) => byId.get(id))
    .find((span) => span && span.structure_node_id === closure.structure_node_id) || null;
}

function longSectionGroups(closure, split = LONG_SECTION_SPLIT) {
  const byId = new Map(closure.spans.map((span) => [span.span_id, span]));
  const operative = closure.operative_span_ids.map((id) => byId.get(id)).filter(Boolean);
  const full = byId.get(closure.full_section_span_id);
  const sectionBytes = full ? full.end_byte - full.start_byte : 0;
  if (operative.length < split.min_children || sectionBytes < split.min_section_bytes) return [];
  const chapeau = localChapeauSpan(closure);
  const groups = [];
  // Plan finding (199d): under part_counts a chapeau of enough sentences
  // is a part of its own, so the model's attention on the section's
  // opening covenants is theirs alone (NCS 5.1 part 1, the chapeau and
  // the first limbs together, lost the chapeau's facts in three runs of
  // five on identical bytes).
  // Plan finding (199e): never a chapeau under paragraph_min_bytes (a
  // heading line states no covenant), and no group of short spans alone.
  const minBytes = THIN_ANSWER.paragraph_min_bytes;
  const chapeauOwnPart = Boolean(split.chapeau_own_part) && chapeau && chapeau.end_byte - chapeau.start_byte >= minBytes
    && sentenceCount(chapeau.exact_text) >= (Number(split.chapeau_min_sentences) || CHAPEAU_OWN_PART_SENTENCES);
  if (chapeauOwnPart) groups.push([chapeau.span_id]);
  let current = [];
  let currentBytes = 0;
  for (const span of chapeau && !chapeauOwnPart ? [chapeau, ...operative] : operative) {
    const bytes = span.end_byte - span.start_byte;
    if (current.length > 0 && currentBytes + bytes > split.group_bytes) {
      groups.push(current);
      current = [];
      currentBytes = 0;
    }
    current.push(span.span_id);
    currentBytes += bytes;
  }
  if (current.length > 0) groups.push(current);
  const folded = foldShortGroups(groups, (id) => { const span = byId.get(id); return span ? span.end_byte - span.start_byte : 0; }, minBytes);
  return folded.length > 1 ? folded : [];
}

// Work package 9 (plan finding (62), 2026-10-18): generation 8 FAILED on
// 9.03, the definitions section, after a 30-minute timeout and two
// CLAUDE_OUTPUT_TRUNCATED attempts (115k and 124k output tokens). 9.03 has
// no lettered limbs, so longSectionGroups never split it and every
// generation sent it as one call. A long section with fewer operative
// children than the split asks for is extracted by its paragraphs instead:
// parts of the usual size, each paragraph (each definition) whole in
// exactly one part. The paragraph spans are the residual pass's, so their
// ids are already in the section's span inventory.
function limblessSectionParts({ closure, paragraphs, split = LONG_SECTION_SPLIT }) {
  const byId = new Map(closure.spans.map((span) => [span.span_id, span]));
  const operative = closure.operative_span_ids.map((id) => byId.get(id)).filter(Boolean);
  const full = byId.get(closure.full_section_span_id);
  const sectionBytes = full ? full.end_byte - full.start_byte : 0;
  if (operative.length >= split.min_children || sectionBytes < split.min_section_bytes) return null;
  if (!Array.isArray(paragraphs) || paragraphs.length < 2) return null;
  const groups = [];
  let current = [];
  let currentBytes = 0;
  for (const span of paragraphs) {
    const bytes = span.end_byte - span.start_byte;
    if (current.length > 0 && currentBytes + bytes > split.group_bytes) {
      groups.push(current);
      current = [];
      currentBytes = 0;
    }
    current.push(span.span_id);
    currentBytes += bytes;
  }
  if (current.length > 0) groups.push(current);
  return groups.length > 1 ? { spans: paragraphs, groups } : null;
}

// Work package E1: how many parts of a split section go out at once (the
// environment's PRODUCT_EXTRACTION_PART_CONCURRENCY, 1 to 8; 1 when unset
// or malformed, which is the serial order every generation so far ran).
const PART_CONCURRENCY_MAX = 8;
// Work package E3 (plan finding (177): "a split section's parts together"):
// four at a time unless the environment says otherwise; with eight section
// loops that is at most 32 streams, 167,000 output tokens a minute at 87
// a second, under the Start tier's 400,000 (finding (181)).
const PART_CONCURRENCY_DEFAULT = 4;
function extractionPartConcurrency(env = process.env) {
  const raw = env.PRODUCT_EXTRACTION_PART_CONCURRENCY;
  if (raw === undefined || raw === '') return PART_CONCURRENCY_DEFAULT;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) return 1;
  return Math.min(value, PART_CONCURRENCY_MAX);
}

// `fn` over `items`, at most `limit` in flight, every result kept (the
// first rejection rejects once the others in flight have settled, so a
// failed part's siblings finish recording their calls).
async function mapWithConcurrency(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  let failure = null;
  const worker = async () => {
    while (next < items.length && !failure) {
      const index = next;
      next += 1;
      try {
        results[index] = await fn(items[index], index);
      } catch (error) {
        if (!failure) failure = error;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, () => worker()));
  if (failure) throw failure;
  return results;
}

function prefixRef(prefix, ref) {
  return typeof ref === 'string' && ref ? `${prefix}${ref}` : ref;
}

const COVERAGE_RANK = Object.freeze({ FOUND: 3, UNRESOLVED: 2, NOT_FOUND: 1 });

function mergeCoverageStates(states) {
  const known = states.filter((state) => COVERAGE_RANK[state]);
  if (known.length === 0) return undefined;
  return known.sort((left, right) => COVERAGE_RANK[right] - COVERAGE_RANK[left])[0];
}

function mergePartResponses(parts) {
  const merged = { proposals: [], groups: [], links: [], cross_section_links: [], coverage: {}, fact_type_coverage: {}, coverage_reason: {} };
  const familyKeys = new Set();
  parts.forEach((response, index) => {
    const prefix = `part${index + 1}:`;
    for (const proposal of Array.isArray(response.proposals) ? response.proposals : []) {
      merged.proposals.push({ ...proposal, client_ref: prefixRef(prefix, proposal.client_ref), group_ref: prefixRef(prefix, proposal.group_ref) });
    }
    for (const group of Array.isArray(response.groups) ? response.groups : []) {
      merged.groups.push({ ...group, client_ref: prefixRef(prefix, group.client_ref) });
    }
    for (const link of Array.isArray(response.links) ? response.links : []) {
      merged.links.push({ ...link, from_ref: prefixRef(prefix, link.from_ref), to_ref: prefixRef(prefix, link.to_ref) });
    }
    for (const link of Array.isArray(response.cross_section_links) ? response.cross_section_links : []) {
      merged.cross_section_links.push({ ...link, from_ref: prefixRef(prefix, link.from_ref) });
    }
    for (const familyKey of Object.keys(plainObject(response.coverage) ? response.coverage : {})) familyKeys.add(familyKey);
    for (const familyKey of Object.keys(plainObject(response.fact_type_coverage) ? response.fact_type_coverage : {})) familyKeys.add(familyKey);
  });
  for (const familyKey of familyKeys) {
    const state = mergeCoverageStates(parts.map((response) => response.coverage?.[familyKey]));
    if (state) merged.coverage[familyKey] = state;
    const reasons = parts.map((response) => response.coverage_reason?.[familyKey]).filter((reason) => typeof reason === 'string' && reason);
    if (reasons.length) merged.coverage_reason[familyKey] = reasons.join(' | ');
    const factTypes = new Set(parts.flatMap((response) => Object.keys(plainObject(response.fact_type_coverage?.[familyKey]) ? response.fact_type_coverage[familyKey] : {})));
    if (factTypes.size > 0) {
      merged.fact_type_coverage[familyKey] = {};
      for (const factType of factTypes) {
        const factState = mergeCoverageStates(parts.map((response) => response.fact_type_coverage?.[familyKey]?.[factType]));
        if (factState) merged.fact_type_coverage[familyKey][factType] = factState;
      }
    }
  }
  if (Object.keys(merged.coverage_reason).length === 0) delete merged.coverage_reason;
  return merged;
}

// Work package 18 (e) as revised (manager, 2026-10-18 20:48, on plan finding
// (123): Metsera generation 8's Exhibit-B, the Form CVR Agreement, carried 51
// UNRESOLVED fact types and no facts). Ben: "For CVRs - I want to build a
// separate product for that os I'd leave those". An exhibit or annex whose
// own text is an agreement (a Form of ... Agreement, or "THIS ... AGREEMENT
// is made and entered into") with articles or sections of its own is a
// separate agreement and out of this product's scope: the section records
// one OUT_OF_SCOPE_EXHIBIT note, its families and their fact types are
// NOT_FOUND rather than UNRESOLVED, and no extraction call is made.
const EXHIBIT_REFERENCE = /^(?:Exhibit|Annex)-[A-Za-z0-9]+$/;
const AGREEMENT_OPENING = /\b(?:FORM\s+OF\s+[A-Z][A-Z\s,'’()-]{0,80}?AGREEMENT|THIS\s+[A-Z][A-Z\s,'’()-]{0,80}?AGREEMENT\b[\s\S]{0,240}?\b(?:is\s+made|is\s+entered\s+into|is\s+dated|dated\s+as\s+of|by\s+and\s+(?:between|among)))/;
const OWN_HEADINGS = /(?:^|\n)[ \t]*(?:(?:Section\s+)?\d{1,2}\.\d{1,2}[.\s]|ARTICLE\s+[IVXL0-9]+\b)/g;
function outOfScopeExhibit(sourceDocument, node) {
  if (!node || !EXHIBIT_REFERENCE.test(String(node.reference || ''))) return null;
  const bytes = Buffer.from(sourceDocument.canonical_text, 'utf8');
  const text = bytes.subarray(node.span.start_byte, node.span.end_byte).toString('utf8');
  const opening = text.slice(0, 4000);
  if (!AGREEMENT_OPENING.test(opening)) return null;
  const headings = (text.match(OWN_HEADINGS) || []).length;
  if (headings < 3) return null;
  // The exhibit's own title: the first line of its cover that names an
  // agreement other than the one it is attached to ("Form of CVR
  // Agreement"), else its reference.
  const lines = opening.split('\n').map((line) => line.trim()).filter(Boolean).slice(0, 12);
  const title = lines.find((line) => /\bagreement\b/i.test(line) && !/^agreement and plan of merger$/i.test(line) && !/^THIS\b/i.test(line)) || String(node.reference);
  return { title, own_headings: headings };
}

// Work package E1 (plan finding (167); implementer E, findings from (180)).
// Ben: "I agree but I'd say get AS much cost reduction and increase in speed
// as possible." The lean request profile (lib/product/product-model-config.js
// ANTHROPIC_API_REQUEST_PROFILES.LEAN) changes how the extraction request is
// written and how its answer is read, never what the compiler checks:
// every closure span gets a short alias (s1, s2, ...) in place of its 64-hex
// id (20 per cent of NCS generation 5's answer bytes), the answer is mapped
// back to the ids before anything reads it; the components alone are asked
// for (evidence_quotes repeated the components' words, roles the V1
// dictionary the V2 page never shows), the evidence quotes are derived
// from the OWN components and the roles are empty; a long component's
// words are asked for as its first and last words (quote_from, quote_to)
// and resolved to the one run of text between them inside the cited span;
// and, under the cached-agreement context, the definitions and
// cross-referenced sections are listed by section, span and first words
// for the model to read in the agreement block the provider sends once
// under its own cache breakpoint, instead of their text in every call
// (14.4 MB over the run for a 0.31 MB agreement).
// Work package 36 (plan finding (249)): the individual-and-aggregate caps
// rule Ben decided in (239) rides in the instruction, so the extractor
// contract is V11. A stored V10 call no longer matches a request rebuilt
// from this code (run replay reports the drift, attempt resume re-runs the
// interrupted section), which is the convention every instruction change
// here follows.
// The instruction below is shared with the earlier V9 and V8 layered
// profiles, whose labels did not change with it; a call's identity is the
// whole request (lib/product/attempt-resume.js callIdentity), so nothing is
// reused across the change — only the label is older than the words.
const LEAN_PROMPT_VERSION = 'PRODUCT_ALL_FAMILY_EXTRACTOR/V11';
// The component instruction's quote rule as the V9 request states it (its
// opening words fixed, whatever rule is added after "with occurrence"
// inside the same parenthesis, such as the SEC page-footer rule), so the
// lean profile rewrites the whole rule and keeps the tail.
const QUOTE_RULE = /quote \(a contiguous verbatim substring of the closure component named by source_span_id, with occurrence((?:[^()]|\([^()]*\))*)\)/;
const LEAN_ANCHOR_WORDS = 4;
const LEAN_SHORT_QUOTE_WORDS = 6;

function spanAliases(spans) {
  const toAlias = new Map();
  const toId = new Map();
  for (const span of spans) {
    if (!span || typeof span.span_id !== 'string' || toAlias.has(span.span_id)) continue;
    const alias = `s${toAlias.size + 1}`;
    toAlias.set(span.span_id, alias);
    toId.set(alias, span.span_id);
  }
  return { toAlias, toId };
}

function firstWords(text, count = 8) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  return words.slice(0, count).join(' ') + (words.length > count ? ' ...' : '');
}

// The closure as the lean extraction request carries it: aliased span ids
// everywhere, and under the cached-agreement context the definitions and
// cross-references without their text (section, span, byte range, first
// words), the operative limbs, chapeau and full section still inline.
// The ids of the closure spans the lean request lists without their text,
// by the same rules leanClosureForModel applies.
function listedClosureSpanIds(closureForModel, { cachedAgreement, trimmed = false, directDefinitions = false, nodesById }) {
  const listed = new Set();
  const ownWords = `${closureForModel.full_section?.exact_text || ''}\n${closureForModel.chapeau.map((span) => span.exact_text).join('\n')}`;
  const direct = trimmed ? directlyReferencedNodeIds(ownWords, closureForModel.cross_references, nodesById) : null;
  const directDefs = directDefinitions ? directDefinitionSpanIds(ownWords, closureForModel.definitions) : null;
  for (const span of closureForModel.definitions) if (cachedAgreement || (directDefs && !directDefs.has(span.span_id))) listed.add(span.span_id);
  for (const span of closureForModel.cross_references) if (cachedAgreement || (direct && !direct.has(span.structure_node_id))) listed.add(span.span_id);
  return listed;
}

function leanClosureForModel(closureForModel, { aliases, cachedAgreement, trimmed = false, directDefinitions = false, nodesById }) {
  const alias = (id) => (aliases && aliases.toAlias.has(id) ? aliases.toAlias.get(id) : id);
  // The trimmed context: only the cross-references the section's own words
  // name (one hop), each whole and once; the rest are listed by section
  // and first words so a citation of them still resolves.
  const ownWords = `${closureForModel.full_section?.exact_text || ''}\n${closureForModel.chapeau.map((span) => span.exact_text).join('\n')}`;
  const direct = trimmed ? directlyReferencedNodeIds(ownWords, closureForModel.cross_references, nodesById) : null;
  const directDefs = directDefinitions ? directDefinitionSpanIds(ownWords, closureForModel.definitions) : null;
  const withAlias = (span) => (span ? { ...span, span_id: alias(span.span_id) } : span);
  const listed = (span) => ({
    span_id: alias(span.span_id),
    structure_node_id: span.structure_node_id,
    section_reference: nodesById.get(span.structure_node_id)?.reference ?? null,
    kind: span.kind,
    start_byte: span.start_byte,
    end_byte: span.end_byte,
    first_words: firstWords(span.exact_text),
    text_in: 'agreement block',
  });
  return {
    ...closureForModel,
    operative: closureForModel.operative.map(withAlias),
    chapeau: closureForModel.chapeau.map(withAlias),
    definitions: closureForModel.definitions.map((span) => (cachedAgreement || (directDefs && !directDefs.has(span.span_id)) ? listed(span) : withAlias(span))),
    cross_references: closureForModel.cross_references.map((span) => (cachedAgreement || (trimmed && !direct.has(span.structure_node_id)) ? listed(span) : withAlias(span))),
    full_section: withAlias(closureForModel.full_section),
  };
}

// The one run of text from `from` to `to` inside a span, by occurrence
// (runs that start with the same words, in byte order); null when the
// anchors are not both verbatim in the span in that order.
function resolveAnchoredQuote(sourceText, span, from, to, occurrence = 0) {
  const text = Buffer.from(sourceText, 'utf8');
  const fromBytes = Buffer.from(String(from || '').trim(), 'utf8');
  const toBytes = Buffer.from(String(to || '').trim(), 'utf8');
  if (fromBytes.length === 0 || toBytes.length === 0) return null;
  const runs = [];
  let cursor = span.start_byte;
  while (cursor <= span.end_byte - fromBytes.length) {
    const start = text.indexOf(fromBytes, cursor);
    if (start < 0 || start + fromBytes.length > span.end_byte) break;
    const endAt = text.indexOf(toBytes, start);
    if (endAt >= 0 && endAt + toBytes.length <= span.end_byte) runs.push({ start, end: endAt + toBytes.length });
    cursor = start + 1;
  }
  if (runs.length === 0) return null;
  const index = Number.isSafeInteger(occurrence) && occurrence >= 0 ? Math.min(occurrence, runs.length - 1) : 0;
  const run = runs[index];
  return text.subarray(run.start, run.end).toString('utf8');
}

// The words at [start, end) character offsets of a span's own text (the
// manager's offsets mode, 2026-10-18 22:30 UTC); null when the offsets are
// not two integers inside the span's text in order. The words come from
// the span, never from the model, so the verbatim check downstream is the
// span's own.
function resolveOffsetQuote(span, quoteOffsets) {
  if (!Array.isArray(quoteOffsets) || quoteOffsets.length !== 2) return null;
  const [start, end] = quoteOffsets.map(Number);
  const characters = Array.from(String(span.exact_text || ''));
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > characters.length || end <= start) return null;
  const quote = characters.slice(start, end).join('');
  return quote.trim() ? quote : null;
}

// The sections a section's own words name (its cross-references one hop
// deep): the referenced nodes whose reference appears in the section's text
// as "Section 5.2", "Section 5.02(a)", "Article VI" or "Annex A".
function directlyReferencedNodeIds(sectionText, crossReferenceSpans, nodesById) {
  const text = String(sectionText || '');
  const named = new Set();
  for (const span of crossReferenceSpans) {
    const node = nodesById.get(span.structure_node_id);
    const reference = node?.reference;
    if (typeof reference !== 'string' || !reference) continue;
    const escaped = reference.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/-/g, '[\\s-]');
    const pattern = new RegExp(`(?:Section|Sections|Article|Articles|Annex|Exhibit|Schedule)\\s+(?:[0-9IVXL.]+(?:\\([a-z0-9]+\\))*,?\\s+(?:and|or|through|to)?\\s*)*${escaped}(?![0-9])`, 'i');
    const bare = reference.replace(/^0+/, '');
    if (pattern.test(text) || (bare !== reference && new RegExp(`(?:Section|Article)\\s+${bare.replace(/\./g, '\\.')}(?![0-9])`, 'i').test(text))) named.add(span.structure_node_id);
  }
  return named;
}

// A lean answer made into the V9 shape the compiler reads: aliases mapped
// back to span ids, anchored quotes resolved, evidence quotes derived from
// the OWN components, roles defaulted to none. Returns the normalised
// answer and what was done, for the section's note.
// `listedSpanIds` (plan finding (187)): the spans the request listed by
// first words without their text (a trimmed cross-reference, a transitive
// definition, the cached agreement's context). The model never saw their
// words, so a component that cites one with anchors or a quote the span
// does not hold, or with no words at all, is resolved to the whole span:
// the words are the span's, and the review sees the count. The first
// ladder lost one fact on 5.17 under trimmed (two unresolved anchors) and
// one under direct_definitions this way.
function normaliseLeanResponse(response, { aliases = null, anchors = false, offsets = false, sourceDocument, spansById, listedSpanIds = null, derivedStatement = false }) {
  const stats = { aliases_mapped: 0, anchors_resolved: 0, anchors_unresolved: 0, offsets_resolved: 0, offsets_unresolved: 0, listed_spans_resolved: 0, statements_derived: 0, statements_fallback: 0, evidence_derived: 0, evidence_repaired: 0, evidence_dropped: 0, component_spans_repaired: 0, component_spans_inherited: 0, proposals_dropped: 0, refs_repaired: 0, groups_synthesised: 0, groups_dropped: 0, link_endpoints_mapped: 0, links_dropped: 0, roles_defaulted: 0 };
  const mapId = (value) => {
    if (typeof value === 'string' && aliases && aliases.toId.has(value)) { stats.aliases_mapped += 1; return aliases.toId.get(value); }
    return value;
  };
  const walk = (value) => {
    if (Array.isArray(value)) return value.map(walk);
    if (!plainObject(value)) return value;
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      if (key === 'source_span_id') out[key] = mapId(item);
      else if (key === 'source_span_ids' && Array.isArray(item)) out[key] = item.map(mapId);
      else out[key] = walk(item);
    }
    return out;
  };
  const mapped = walk(response);
  const nodes = [];
  const collect = (list) => {
    for (const node of Array.isArray(list) ? list : []) {
      if (!plainObject(node)) continue;
      nodes.push(node);
      collect(node.children);
    }
  };
  // Plan finding (198): every component with words reaches
  // resolveEvidenceQuote in compileProposalComponents, whose required span
  // id throws MODEL_RESPONSE_SHAPE proposal.evidence_quotes[].source_span_id
  // for the whole section; the derived mode asks for every operative word
  // in the components, so more children, more spans the model left off.
  // A component's span is read by any name it gave (source_span_id,
  // source_span, span_id, span; a number as its string); a child without
  // one inherits its nearest ancestor's; a top-level one without any takes
  // the first span the proposal cites; a proposal that cites no span at all
  // is dropped with its ref in the note, never the section.
  const spanIdOf = (node) => {
    const raw = [node.source_span_id, node.source_span, node.span_id, node.span].find((value) => (typeof value === 'string' && value.trim()) || (typeof value === 'number' && Number.isSafeInteger(value)));
    return raw === undefined ? null : mapId(String(raw).trim());
  };
  const repairSpans = (list, inherited) => {
    for (const node of Array.isArray(list) ? list : []) {
      if (!plainObject(node)) continue;
      const own = spanIdOf(node);
      if (own !== null) {
        if (node.source_span_id !== own) { node.source_span_id = own; stats.component_spans_repaired += 1; }
      } else if (inherited !== null) {
        node.source_span_id = inherited;
        stats.component_spans_inherited += 1;
      }
      delete node.source_span; delete node.span_id; delete node.span;
      repairSpans(node.children, own !== null ? own : inherited);
    }
  };
  // Plan finding (199a): the refs the compiler requires as strings
  // (proposal.client_ref, proposal.group_ref, group.client_ref) are read by
  // any name the model gave (client_ref, ref, id; group_ref, group,
  // group_id), a number as its string; a proposal without one is named
  // p<n>, a proposal without a group gets one of its own family and
  // subtype; a group with no ref at all is dropped. The (198) re-fire lost
  // 4.1 whole on MODEL_RESPONSE_SHAPE proposal.client_ref.
  const refOf = (item, names) => {
    const raw = names.map((name) => item[name]).find((value) => (typeof value === 'string' && value.trim()) || (typeof value === 'number' && Number.isSafeInteger(value)));
    return raw === undefined ? null : String(raw).trim();
  };
  if (Array.isArray(mapped.groups)) {
    mapped.groups = mapped.groups.filter((group) => {
      if (!plainObject(group)) { stats.groups_dropped += 1; return false; }
      const ref = refOf(group, ['client_ref', 'ref', 'id', 'group_ref']);
      if (ref === null) { stats.groups_dropped += 1; return false; }
      if (group.client_ref !== ref) { group.client_ref = ref; stats.refs_repaired += 1; }
      return true;
    });
  }
  if (Array.isArray(mapped.proposals)) {
    const taken = new Set(mapped.proposals.filter(plainObject).map((proposal) => refOf(proposal, ['client_ref', 'ref', 'id', 'proposal_ref'])).filter((ref) => ref !== null));
    const groupRefs = new Set((Array.isArray(mapped.groups) ? mapped.groups : []).filter(plainObject).map((group) => group.client_ref));
    mapped.proposals.forEach((proposal, index) => {
      if (!plainObject(proposal)) return;
      let ref = refOf(proposal, ['client_ref', 'ref', 'id', 'proposal_ref']);
      if (ref === null) {
        let n = index + 1;
        while (taken.has(`p${n}`)) n += 1;
        ref = `p${n}`;
        taken.add(ref);
      }
      if (proposal.client_ref !== ref) { proposal.client_ref = ref; stats.refs_repaired += 1; }
      let groupRef = refOf(proposal, ['group_ref', 'group', 'group_id']);
      if (groupRef === null || !groupRefs.has(groupRef)) {
        if (groupRef !== null && !groupRefs.has(groupRef) && typeof proposal.family_key === 'string' && typeof proposal.subtype_key === 'string') {
          // A named group no group line wrote (the cut, or the model's slip): the group is the proposal's own words.
          if (!Array.isArray(mapped.groups)) mapped.groups = [];
          mapped.groups.push({ client_ref: groupRef, family_key: proposal.family_key, subtype_key: proposal.subtype_key });
          groupRefs.add(groupRef);
          stats.groups_synthesised += 1;
        } else if (groupRef === null && typeof proposal.family_key === 'string' && typeof proposal.subtype_key === 'string') {
          groupRef = `g:${ref}`;
          if (!Array.isArray(mapped.groups)) mapped.groups = [];
          if (!groupRefs.has(groupRef)) { mapped.groups.push({ client_ref: groupRef, family_key: proposal.family_key, subtype_key: proposal.subtype_key }); groupRefs.add(groupRef); stats.groups_synthesised += 1; }
        }
      }
      if (groupRef !== null && proposal.group_ref !== groupRef) { proposal.group_ref = groupRef; stats.refs_repaired += 1; }
    });
  }
  const droppedProposals = [];
  if (Array.isArray(mapped.proposals)) {
    mapped.proposals = mapped.proposals.filter((proposal) => {
      if (!plainObject(proposal)) return true;
      nodes.length = 0;
      collect(proposal.components);
      const first = nodes.map(spanIdOf).find((id) => id !== null)
        || (Array.isArray(proposal.evidence_quotes) ? proposal.evidence_quotes.filter(plainObject).map(spanIdOf).find((id) => id !== null) : null)
        || null;
      repairSpans(proposal.components, first);
      const wordsWithoutSpan = nodes.some((node) => typeof node.source_span_id !== 'string' && (typeof node.quote === 'string' || typeof node.quote_from === 'string' || Array.isArray(node.quote_offsets)));
      if (wordsWithoutSpan) {
        droppedProposals.push(typeof proposal.client_ref === 'string' ? proposal.client_ref : '?');
        stats.proposals_dropped += 1;
        return false;
      }
      return true;
    });
    if (droppedProposals.length) stats.dropped_proposals = droppedProposals;
  }
  for (const proposal of Array.isArray(mapped.proposals) ? mapped.proposals : []) {
    if (!plainObject(proposal)) continue;
    nodes.length = 0;
    collect(proposal.components);
    for (const node of nodes) {
      const listedSpan = listedSpanIds && listedSpanIds.has(node.source_span_id) ? spansById.get(node.source_span_id) : null;
      if (listedSpan) {
        const hasWords = typeof node.quote === 'string' && node.quote.trim() && listedSpan.exact_text.includes(node.quote.trim());
        const byAnchors = !hasWords && anchors && typeof node.quote_from === 'string' && typeof node.quote_to === 'string'
          ? resolveAnchoredQuote(sourceDocument.canonical_text, listedSpan, node.quote_from, node.quote_to, node.occurrence) : null;
        if (byAnchors) { node.quote = byAnchors; node.quote_resolved_from = 'anchors'; stats.anchors_resolved += 1; continue; }
        if (!hasWords) {
          node.quote = listedSpan.exact_text;
          node.occurrence = 0;
          node.quote_resolved_from = 'listed_span';
          stats.listed_spans_resolved += 1;
          continue;
        }
      }
      if (typeof node.quote === 'string' && node.quote) continue;
      const span = spansById.get(node.source_span_id);
      if (offsets && Array.isArray(node.quote_offsets)) {
        const quote = span ? resolveOffsetQuote(span, node.quote_offsets) : null;
        if (quote) { node.quote = quote; node.quote_resolved_from = 'offsets'; stats.offsets_resolved += 1; } else stats.offsets_unresolved += 1;
        continue;
      }
      if (!anchors || typeof node.quote_from !== 'string' || typeof node.quote_to !== 'string') continue;
      const quote = span ? resolveAnchoredQuote(sourceDocument.canonical_text, span, node.quote_from, node.quote_to, node.occurrence) : null;
      if (quote) { node.quote = quote; node.quote_resolved_from = 'anchors'; stats.anchors_resolved += 1; } else stats.anchors_unresolved += 1;
    }
    // Plan finding (197): an evidence quote the model wrote anyway (the
    // lean contract asks for none) is read by whatever name it gave the
    // span (source_span_id, source_span, span_id, span) and the words
    // (quote, text), the alias mapped; an entry with no span or no words
    // is dropped, and a proposal left with none takes its evidence from
    // its components below. The second Sonnet job failed five sections
    // whole on proposal.evidence_quotes[].source_span_id this way.
    if (Array.isArray(proposal.evidence_quotes) && proposal.evidence_quotes.length > 0) {
      const repaired = [];
      for (const entry of proposal.evidence_quotes) {
        if (!plainObject(entry)) { stats.evidence_dropped += 1; continue; }
        const rawId = [entry.source_span_id, entry.source_span, entry.span_id, entry.span].find((value) => typeof value === 'string' && value.trim());
        const words = [entry.quote, entry.text].find((value) => typeof value === 'string' && value.trim());
        if (!rawId || !words) { stats.evidence_dropped += 1; continue; }
        const id = mapId(rawId.trim());
        const changed = entry.source_span_id !== id || entry.quote !== words;
        if (changed) stats.evidence_repaired += 1;
        const { source_span: _s, span_id: _i, span: _p, text: _t, ...rest } = entry;
        repaired.push({ ...rest, quote: words, source_span_id: id, occurrence: Number.isSafeInteger(entry.occurrence) && entry.occurrence >= 0 ? entry.occurrence : 0 });
      }
      proposal.evidence_quotes = repaired;
    }
    if (!Array.isArray(proposal.evidence_quotes) || proposal.evidence_quotes.length === 0) {
      const cited = nodes.filter((node) => typeof node.quote === 'string' && node.quote && typeof node.source_span_id === 'string');
      const own = cited.filter((node) => node.origin === 'OWN' || node.origin === undefined);
      const seen = new Set();
      proposal.evidence_quotes = (own.length ? own : cited).map((node) => ({
        quote: node.quote, source_span_id: node.source_span_id, occurrence: Number.isSafeInteger(node.occurrence) && node.occurrence >= 0 ? node.occurrence : 0,
      })).filter((entry) => { const key = `${entry.source_span_id}|${entry.occurrence}|${entry.quote}`; if (seen.has(key)) return false; seen.add(key); return true; });
      stats.evidence_derived += 1;
    }
    if (!plainObject(proposal.roles)) { proposal.roles = {}; stats.roles_defaulted += 1; }
    // Plan finding (190): the statement is the OWN components' words in
    // source order, an ellipsis where the model marked a gap; the model
    // wrote none under statement_mode 'derived'.
    // Plan finding (197): a lean answer without a statement (the derived
    // mode asks for none; a model may omit one anyway) always gets one, so
    // no section fails whole on proposal.statement: the OWN words, else any
    // resolved words, else the anchors the model wrote verbatim (the words
    // did not resolve; the validator holds the fact on its components),
    // else the headline, else a placeholder that says so.
    if (!(typeof proposal.statement === 'string' && proposal.statement.trim())) {
      const joined = (list) => list.map((node, index) => `${index > 0 && node.gap_before ? '... ' : ''}${node.quote.trim()}`).join(' ');
      const own = nodes.filter((node) => (node.origin === 'OWN' || node.origin === undefined) && typeof node.quote === 'string' && node.quote.trim());
      const any = nodes.filter((node) => typeof node.quote === 'string' && node.quote.trim());
      const anchored = nodes.filter((node) => (node.origin === 'OWN' || node.origin === undefined) && typeof node.quote_from === 'string' && node.quote_from.trim() && typeof node.quote_to === 'string' && node.quote_to.trim());
      let source = null;
      if (own.length) { proposal.statement = joined(own); source = 'own_words'; }
      else if (any.length) { proposal.statement = joined(any); source = 'all_words'; }
      else if (anchored.length) { proposal.statement = anchored.map((node) => `${node.quote_from.trim()} ... ${node.quote_to.trim()}`).join(' '); source = 'anchors'; }
      else if (plainObject(proposal.headline) && typeof proposal.headline.summary === 'string' && proposal.headline.summary.trim()) { proposal.statement = proposal.headline.summary.trim(); source = 'headline'; }
      else if (plainObject(proposal.headline) && typeof proposal.headline.label === 'string' && proposal.headline.label.trim()) { proposal.statement = proposal.headline.label.trim(); source = 'headline'; }
      else { proposal.statement = '[no words of this fact resolved; see its components]'; source = 'placeholder'; }
      proposal.statement_derived = true;
      proposal.statement_source = source;
      if (derivedStatement && source === 'own_words') stats.statements_derived += 1; else stats.statements_fallback += 1;
    }
  }
  // Plan finding (197): a link endpoint that names a component ("p3c1")
  // rather than its proposal ("p3") is read as the proposal that owns the
  // component (by the component's ref, else by the proposal ref the name
  // begins with); an endpoint that is neither is dropped with the link,
  // never a FACT_LINK_ENDPOINT failure of the whole section (4.12 and 3.3
  // in the second Sonnet job).
  if (Array.isArray(mapped.proposals)) {
    const refs = new Set(mapped.proposals.filter(plainObject).map((proposal) => proposal.client_ref).filter((ref) => typeof ref === 'string'));
    const owner = new Map();
    for (const proposal of mapped.proposals) {
      if (!plainObject(proposal) || typeof proposal.client_ref !== 'string') continue;
      nodes.length = 0;
      collect(proposal.components);
      for (const node of nodes) if (typeof node.ref === 'string' && !owner.has(node.ref)) owner.set(node.ref, proposal.client_ref);
    }
    const endpoint = (ref) => {
      if (typeof ref !== 'string') return null;
      if (refs.has(ref)) return ref;
      if (owner.has(ref)) { stats.link_endpoints_mapped += 1; return owner.get(ref); }
      const prefixed = [...refs].filter((candidate) => ref.startsWith(candidate) && /^c\d+$/i.test(ref.slice(candidate.length))).sort((left, right) => right.length - left.length)[0];
      if (prefixed) { stats.link_endpoints_mapped += 1; return prefixed; }
      return null;
    };
    if (Array.isArray(mapped.links)) {
      mapped.links = mapped.links.map((link) => {
        if (!plainObject(link)) { stats.links_dropped += 1; return null; }
        const from = endpoint(link.from_ref);
        const to = endpoint(link.to_ref);
        if (!from || !to) { stats.links_dropped += 1; return null; }
        return from === link.from_ref && to === link.to_ref ? link : { ...link, from_ref: from, to_ref: to };
      }).filter(Boolean);
    }
    if (Array.isArray(mapped.cross_section_links)) {
      mapped.cross_section_links = mapped.cross_section_links.map((link) => {
        if (!plainObject(link)) { stats.links_dropped += 1; return null; }
        const from = endpoint(link.from_ref);
        if (!from) { stats.links_dropped += 1; return null; }
        return from === link.from_ref ? link : { ...link, from_ref: from };
      }).filter(Boolean);
    }
  }
  return { response: mapped, stats };
}

// Work package E3 part 2 (plan finding (185); Ben's brief, finding (177):
// "It can experiment, tear up ideas etc. cone at completely fresh").
// Experiments that need no new model behaviour, behind request-profile
// flags, each a rung of the ablation ladder:
// - routing_mode 'deterministic_first': where the section's heading (a
//   title rule of lib/canonical-v2/native-producer/section-family-classifier.js)
//   or an anchoring defined term names the family, the routing is the
//   code's and the routing model call is not made; the residual pass and
//   the compiler's widening stay. Where the words do not decide, the model
//   routes as before. NCS generation 5: 118 routing calls. The ablation
//   runs it; a hosted run cannot store it yet: product_section_routings'
//   model_call_id is NOT NULL with a foreign key to the model calls, so a
//   migration (nullable, or the row citing the residual call) comes first.
// - definitions_scope 'direct': the definitions whose defined term appears
//   in the section's own words go whole; the transitive ones (a definition's
//   definitions, a cross-reference's definitions) are listed by first words
//   for the model to ask for by alias. NCS generation 5: definitions were
//   4.12 MB of the 16.36 MB sent, thirteen agreements' worth.
// - fact_budget: the request carries how many facts a section of this size
//   usually yields (one per FACT_BUDGET_BYTES_PER_FACT bytes of operative
//   text on NCS generation 5, 1,015 facts over 295,516 bytes) with a ceiling;
//   a check, never a target; an answer past the ceiling is a note, not a
//   hold.
const DETERMINISTIC_ROUTING_PROVENANCES = Object.freeze(['SECTION_FAMILY_RULE_CLASSIFIED', 'SECTION_FAMILY_DEFINED_TERM_ANCHORED']);
const FACT_BUDGET_BYTES_PER_FACT = 290;

function deterministicRoutingDecision(evidence) {
  const items = Array.isArray(evidence) ? evidence.filter((item) => item && typeof item.section_family === 'string') : [];
  if (items.length === 0) return null;
  if (!items.every((item) => DETERMINISTIC_ROUTING_PROVENANCES.includes(item.provenance))) return null;
  const families = [...new Set(items.map((item) => item.section_family))].sort();
  return {
    response: {
      families,
      disposition: 'FAMILY_ASSIGNED',
      rationale: `Deterministic: ${items.map((item) => `${item.section_family} by ${item.provenance}`).join('; ')}.`,
      deterministic_disagreements: [],
    },
    provenances: items.map((item) => ({ family_key: item.section_family, provenance: item.provenance })),
  };
}

// The defined term a definition paragraph opens with ("Takeover Proposal"
// means ...), or null when the paragraph does not open with one.
function definedTermOf(text) {
  const match = /^\s*(?:\(\w{1,3}\)\s*)?[“"]([^”"]{1,80})[”"]/.exec(String(text || ''));
  return match ? match[1].trim() : null;
}

function directDefinitionSpanIds(sectionText, definitionSpans) {
  const direct = new Set();
  const text = String(sectionText || '');
  for (const span of definitionSpans) {
    const term = definedTermOf(span.exact_text);
    // No readable term: the words go whole rather than be lost.
    if (!term) { direct.add(span.span_id); continue; }
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(^|[^A-Za-z])${escaped}(?![A-Za-z])`).test(text)) direct.add(span.span_id);
  }
  return direct;
}

function factBudgetFor(operativeBytes) {
  const expected = Math.max(1, Math.round(operativeBytes / FACT_BUDGET_BYTES_PER_FACT));
  return {
    operative_bytes: operativeBytes,
    expected,
    ceiling: expected * 2 + 3,
    basis: `about one fact per ${FACT_BUDGET_BYTES_PER_FACT} bytes of operative text (NCS generation 5: 1,015 facts over 295,516 bytes); the ceiling is twice that plus three`,
  };
}

async function buildAgreementSectionDraft({
  sourceDocument, agreementStructure, legalSchema, model, node, attemptToken = null, onModelCall = null,
  tableShapes = null, longSectionSplit = null, requestProfile = null, thinAnswerGuard = null,
}) {
  const closure = buildSourceClosure({ sourceDocument, agreementStructure, nodeId: node.node_id });
  // Work package E1: the run's request profile (V9 unless the run's config
  // names another; every section of a run is written the same way).
  const profile = plainObject(requestProfile) ? requestProfile : { name: 'V9', response_format: 'V9', quote_mode: 'text', context_mode: 'inline', stable_blocks: 1 };
  const lean = profile.response_format === 'V10';
  const anchors = lean && profile.quote_mode === 'anchors';
  const offsets = lean && profile.quote_mode === 'offsets';
  const cachedAgreement = lean && profile.context_mode === 'cached_agreement';
  const trimmedContext = lean && profile.context_mode === 'trimmed';
  const allContracts = lean && profile.contracts_scope === 'all';
  const deterministicRouting = profile.routing_mode === 'deterministic_first';
  const directDefinitions = lean && profile.definitions_scope === 'direct';
  const factBudget = lean && profile.fact_budget === true;
  // Plan finding (190), the Apollo 13 levers with the largest headroom:
  // the statement derived by the code from the OWN components (the
  // agreement's words written back once, not twice), and the residual
  // question folded into the extraction call of an unsplit section (one
  // model pass over the section's words instead of two).
  const derivedStatement = lean && profile.statement_mode === 'derived';
  const mergedResidual = lean && profile.residual_mode === 'in_extraction';
  // Plan finding (192): the answer as JSON Lines; a capped answer keeps
  // its whole lines and one continuation call asks for the words after
  // the last span those lines cite.
  const factLines = lean && profile.answer_mode === 'lines';
  // Plan finding (199c), work package E10: the counts the model is told.
  // part_counts: the part that covers the section's opening words hears how
  // many sentences they state, and every part carries its own fact budget
  // from its bytes; introduction_counts: an article introduction hears that
  // each source of exception is a qualification fact of its own.
  const partCounts = lean && profile.part_counts === true;
  const introductionCounts = lean && profile.introduction_counts === true;
  if (partCounts && longSectionSplit) longSectionSplit = Object.freeze({ ...longSectionSplit, chapeau_own_part: true, chapeau_min_sentences: Number(longSectionSplit.chapeau_min_sentences) || CHAPEAU_OWN_PART_SENTENCES });
  const nodesById = new Map((agreementStructure.nodes || []).map((item) => [item.node_id, item]));
  const ownedNodeIds = new Set(ownedStructureNodeIds(agreementStructure, node.node_id));
  const evidence = deterministicEvidence(sourceDocument, node);
  const routingRequest = {
    instruction: 'Classify this complete substantive section semantically. Return every applicable family only when the section contains relevant evidence for an allowed fact type, a condition or exception that changes one, or an express absence statement about one. A generic defined term outside a family\'s allowed fact types does not assign that family. Preserve uncertain material evidence as unresolved. Deterministic labels are evidence only. Return an object conforming to response_contract, which is a JSON Schema, not example output. families contains only selected family-key strings, or an empty array when none apply. Never copy the allowed-family catalogue, return per-family objects, or add family_assignments. disposition is one section-level string, not a list.',
    allowed_families: TARGET_FAMILIES,
    family_routing_contracts: routingFamilyContracts(legalSchema),
    section_reference: node.reference,
    section: sourceClosureForModel(closure).full_section,
    deterministic_family_evidence: evidence,
    response_contract: {
      type: 'object',
      additionalProperties: false,
      required: ['families', 'disposition', 'rationale', 'deterministic_disagreements'],
      properties: {
        families: { type: 'array', items: { type: 'string', enum: TARGET_FAMILIES }, uniqueItems: true },
        disposition: { type: 'string', enum: [...SECTION_DISPOSITIONS] },
        rationale: { type: 'string' },
        deterministic_disagreements: {
          type: 'array',
          items: {
            type: 'object', additionalProperties: false,
            required: ['family_key', 'reason'],
            properties: {
              family_key: { type: 'string', enum: TARGET_FAMILIES },
              reason: { type: 'string', minLength: 1 },
            },
          },
        },
      },
    },
  };
  const decided = deterministicRouting ? deterministicRoutingDecision(evidence) : null;
  const routingCall = decided ? { call: null, response: decided.response } : await invokeModel(model, {
    kind: 'ROUTING', promptVersion: 'PRODUCT_MULTI_LABEL_ROUTER/V3', request: routingRequest,
    nodeId: node.node_id, attemptToken, onModelCall,
  });
  const modelRouting = compileRouting({ response: routingCall.response, call: routingCall.call, node, deterministicEvidence: evidence, source: decided ? 'DETERMINISTIC' : null });
  const routingIssues = decided ? [makeIssue({
    kind: 'NOTE', code: 'ROUTING_DETERMINISTIC',
    message: canonicalJson({ section_reference: node.reference, families: decided.response.families, provenances: decided.provenances }),
    nodeId: node.node_id,
  })] : [];
  const paragraphs = residualParagraphSpans({ sourceDocument, closure });
  const residualRequest = {
    instruction: 'Review every paragraph independently for material legal provisions missed by the 25-family catalogue. Do not infer meaning from keywords. Return one disposition for every paragraph.',
    allowed_families: TARGET_FAMILIES,
    section_reference: node.reference,
    routed_families: modelRouting.families,
    paragraphs: paragraphs.map((span, paragraphIndex) => ({
      paragraph_index: paragraphIndex,
      source_span_id: span.span_id,
      exact_text: span.exact_text,
    })),
    response_contract: {
      paragraphs: [{
        source_span_id: 'exact input paragraph span ID',
        disposition: [...RESIDUAL_DISPOSITIONS],
        family_keys: TARGET_FAMILIES,
        rationale: 'source-based reason',
      }],
    },
  };
  // The residual folds into the extraction call when the profile says so
  // and the section will go out as one call (a split section keeps its
  // residual call: its parts each see some paragraphs). The widening the
  // residual gives the routing then comes after the extraction, and a
  // family it adds is not extracted; the row measures that risk.
  const willSplit = Boolean(longSectionSplit) && (longSectionGroups(closure, longSectionSplit).length > 0 || Boolean(limblessSectionParts({ closure, paragraphs, split: longSectionSplit })));
  const residualInExtraction = mergedResidual && !willSplit;
  let residualCall = null;
  let residual = null;
  const askResidual = async () => {
    residualCall = await invokeModel(model, {
      kind: 'RESIDUAL', promptVersion: 'PRODUCT_PARAGRAPH_RESIDUAL/V1', request: residualRequest,
      nodeId: node.node_id, attemptToken, onModelCall,
    });
    residual = compileResidualPass({ response: residualCall.response, call: residualCall.call, node, closure, paragraphs });
  };
  if (!residualInExtraction) await askResidual();
  let routing = widenRouting({ routing: modelRouting, residual, heading: articleHeading(sourceDocument, agreementStructure, node), sectionText: sectionWords(sourceDocument, node) });
  const routingCoverage = () => ({
    baseCoverage: TARGET_FAMILIES.map((familyKey) => makeCoverage({
      subjectKind: 'SECTION_FAMILY', subjectId: `${node.node_id}:${familyKey}`,
      state: routing.families.includes(familyKey) ? 'FOUND' : 'NOT_FOUND', familyKey,
      nodeId: node.node_id, reason: routing.disposition, modelCallId: routingCall.call ? routingCall.call.model_call_id : null,
    })),
    sectionCoverage: makeCoverage({
      subjectKind: 'SECTION', subjectId: node.node_id,
      state: routing.disposition === 'UNRESOLVED_UNUSUAL_PROVISION' ? 'UNRESOLVED'
        : routing.disposition === 'IMMATERIAL' ? 'NOT_FOUND' : 'FOUND',
      nodeId: node.node_id, reason: routing.disposition, modelCallId: routingCall.call ? routingCall.call.model_call_id : null,
    }),
  });
  let { baseCoverage, sectionCoverage } = routingCoverage();
  const familyMap = schemaFamilies(legalSchema);
  const outOfScope = outOfScopeExhibit(sourceDocument, node);
  if (outOfScope) {
    if (!residual) await askResidual();
    const issue = makeIssue({
      kind: 'NOTE', code: 'OUT_OF_SCOPE_EXHIBIT',
      message: canonicalJson({ section_reference: node.reference, title: outOfScope.title, own_headings: outOfScope.own_headings, routed_families: routing.families, reason: 'a separate agreement with its own articles and sections; not extracted' }),
      nodeId: node.node_id,
    });
    const coverage = [
      makeCoverage({ subjectKind: 'SECTION', subjectId: node.node_id, state: 'NOT_FOUND', nodeId: node.node_id, reason: issue.code, modelCallId: routingCall.call ? routingCall.call.model_call_id : null }),
      ...TARGET_FAMILIES.flatMap((familyKey) => [
        makeCoverage({ subjectKind: 'SECTION_FAMILY', subjectId: `${node.node_id}:${familyKey}`, state: 'NOT_FOUND', familyKey, nodeId: node.node_id, reason: issue.code, modelCallId: routingCall.call ? routingCall.call.model_call_id : null }),
        // The routed families' fact types are NOT_FOUND here, never
        // UNRESOLVED: nothing is missing, the exhibit is another product's.
        ...(routing.families.includes(familyKey) ? familyMap.get(familyKey).required_fact_types.map((factType) => makeCoverage({
          subjectKind: 'FACT_TYPE', subjectId: `${node.node_id}:${familyKey}:${factType}`, state: 'NOT_FOUND', familyKey,
          nodeId: node.node_id, reason: `FACT_TYPE:${factType}`, modelCallId: routingCall.call ? routingCall.call.model_call_id : null,
        })) : []),
      ]),
      // Plan finding (313), Metsera run 07922e92 (2026-11-01): the residual
      // question is asked here, so each paragraph it lists needs its own
      // coverage, or the draft gate (one RESIDUAL_PARAGRAPH assertion per
      // disposition) fails the whole run at finalisation. The paragraphs
      // are another product's (the Form CVR Agreement): NOT_FOUND, never
      // UNRESOLVED.
      ...((residual && residual.residualPass && Array.isArray(residual.residualPass.dispositions)) ? residual.residualPass.dispositions.map((item) => makeCoverage({
        subjectKind: 'RESIDUAL_PARAGRAPH', subjectId: item.source_span_id, state: 'NOT_FOUND',
        nodeId: node.node_id, reason: issue.code, modelCallId: residual.residualPass.model_call_id || null,
      })) : []),
    ];
    return sealSectionResult({
      node_id: node.node_id, section_reference: node.reference, source_closure: closure,
      model_calls: [routingCall.call, residualCall ? residualCall.call : null].filter(Boolean), routing, residual_pass: residual ? residual.residualPass : null,
      spans: [...closure.spans, ...paragraphs], proposals: [], groups: [], links: [],
      issues: [issue], coverage,
    });
  }
  const closureIncomplete = !closure.context_diagnostics.traversal_complete
    || closure.context_diagnostics.unresolved_section_references.length > 0;
  if (closureIncomplete) {
    // A section that ends here has no extraction call to carry the
    // residual question; it is asked on its own.
    if (!residual) { await askResidual(); routing = widenRouting({ routing: modelRouting, residual, heading: articleHeading(sourceDocument, agreementStructure, node), sectionText: sectionWords(sourceDocument, node) }); ({ baseCoverage, sectionCoverage } = routingCoverage()); }
    const issue = makeIssue({
      kind: 'COVERAGE', code: 'SOURCE_CLOSURE_INCOMPLETE',
      message: canonicalJson(closure.context_diagnostics), nodeId: node.node_id,
    });
    const heldSection = makeCoverage({ subjectKind: 'SECTION', subjectId: node.node_id,
      state: 'UNRESOLVED', nodeId: node.node_id, reason: issue.code,
      modelCallId: routingCall.call ? routingCall.call.model_call_id : null });
    const coverage = [heldSection, ...TARGET_FAMILIES.flatMap((familyKey) => {
      const state = routing.families.includes(familyKey) ? 'UNRESOLVED' : 'NOT_FOUND';
      return [makeCoverage({ subjectKind: 'SECTION_FAMILY', subjectId: `${node.node_id}:${familyKey}`, state, familyKey, nodeId: node.node_id, reason: issue.code, modelCallId: routingCall.call ? routingCall.call.model_call_id : null }),
        ...(routing.families.includes(familyKey) ? familyMap.get(familyKey).required_fact_types.map((factType) => makeCoverage({
          subjectKind: 'FACT_TYPE', subjectId: `${node.node_id}:${familyKey}:${factType}`, state, familyKey,
          nodeId: node.node_id, reason: `FACT_TYPE:${factType}`, modelCallId: routingCall.call ? routingCall.call.model_call_id : null,
        })) : [])];
    })];
    return sealSectionResult({
      node_id: node.node_id, section_reference: node.reference, source_closure: closure,
      model_calls: [routingCall.call, residualCall ? residualCall.call : null].filter(Boolean), routing, residual_pass: residual ? residual.residualPass : null,
      spans: [...closure.spans, ...paragraphs], proposals: [], groups: [], links: [],
      issues: [issue, ...residual.issues], coverage: [...coverage, ...residual.coverage],
    });
  }
  if (!residual && routing.families.length === 0) {
    await askResidual();
    routing = widenRouting({ routing: modelRouting, residual, heading: articleHeading(sourceDocument, agreementStructure, node), sectionText: sectionWords(sourceDocument, node) });
    ({ baseCoverage, sectionCoverage } = routingCoverage());
  }
  if (routing.families.length === 0) {
    const issues = routing.disposition === 'UNRESOLVED_UNUSUAL_PROVISION'
      ? [makeIssue({ kind: 'COVERAGE', code: 'UNRESOLVED_UNUSUAL_PROVISION', message: routing.rationale || node.reference, nodeId: node.node_id })]
      : [];
    return sealSectionResult({
      node_id: node.node_id,
      section_reference: node.reference,
      source_closure: closure,
      model_calls: [routingCall.call, residualCall ? residualCall.call : null].filter(Boolean),
      routing,
      residual_pass: residual ? residual.residualPass : null,
      spans: [...closure.spans, ...paragraphs],
      proposals: [], groups: [], links: [], issues: [...issues, ...residual.issues],
      coverage: [...baseCoverage, sectionCoverage, ...residual.coverage],
    });
  }

  // The lean profile's span aliases cover every span the answer may cite:
  // the closure's and the residual paragraphs' (the paragraph parts of a
  // split section cite them).
  const aliases = lean ? spanAliases([...closure.spans, ...paragraphs]) : null;
  // The families the extraction is asked for; the merged residual may
  // widen the routing after it (plan finding (190)).
  const extractedFamilies = routing.families;
  const widenedCoverage = [];
  const toModelId = (id) => (aliases && aliases.toAlias.has(id) ? aliases.toAlias.get(id) : id);
  const modelContext = cachedAgreement ? { agreement_text: sourceDocument.canonical_text } : null;
  const extractionRequest = {
    schema_version: legalSchema.schema_version,
    ...(legalSchema.schema_revision === undefined ? {} : { schema_revision: legalSchema.schema_revision }),
    // Work package 26 (plan finding (232), 2026-10-22): three fact shapes
    // Ben decided, written into the instruction once for every section of
    // every deal. Shape 1, NCS 5.1(a)(xi)'s Tax covenant (a semicolon list
    // of five prohibited Tax actions under the opening words' one "shall
    // not"): one proposal with LIST elements, and the limb's proposal does
    // not restate the opening words' consent standard. Ben: "Yep, don't
    // think you even need to say parent consent as that is up too in intro
    // no?". Shape 2, 5.1(b)(i)'s extraordinary dividends ("provided that
    // Parent may make (A) regular quarterly cash dividends ..."): the
    // proviso is the restriction's EXCEPTION component, one fact. Ben: "A
    // on dividend point". Shape 3, placement: the article's qualifiers once,
    // on the introduction ((207) stands; the page joins them above each
    // representation table by code, lib/product/table-view.js
    // articleQualifications). Ben: "Option a on placement". The sentences
    // below ("A list of objects under one operative verb ...", "The opening
    // words' consent standard ...", "A proviso that only carves out ...")
    // and the scope_instruction's "Those opening words are the limb's
    // evidence, not its statement" are the rules; the part instructions
    // say "cite ... as inherited evidence" where they said "repeat".
    instruction: 'Review every authored operative unit in source order. Emit one proposal for each independently operative legal effect. There is no maximum number of proposals for a fact type or subtype, and finding one does not complete that type or subtype. Keep coordinated verbs together only when they jointly express one action. Do not combine distinct duties, actions, protections or remedies merely because they share a type or subtype. Never combine separate numbered or lettered sibling limbs in one proposal. Coordinated verbs within one limb stay together when they express one action. A list of objects under one operative verb inside one lettered or numbered limb (a semicolon or comma list of prohibited actions, assets or persons under one "shall not") is one proposal, its objects one LIST with one LIST_ELEMENT per object, never one proposal per object; separate limbs stay separate proposals. Create a distinct proposition group for each independently operative effect; multiple groups may use the same family and subtype. A group is not a family or subtype bucket. Separate list limbs with distinct legal effects must use distinct group_ref values even when their family_key and subtype_key are identical. Group proposals only when they express the same proposition. Preserve every source-authored subject, polarity, actor-control verb, action, object, standard, condition, exception, threshold, temporal scope, timing rule and qualifier in the applicable statement and roles. The opening words\' consent standard, time window and sources of exception are the opening words\' own proposals, stated once; a limb\'s proposal states the limb\'s own action and cites the governing opening words as its inherited evidence (an evidence quote, or a CHAPEAU or INTRO component) without restating them in its statement. Populate every required role with non-empty source-authored content. When an effect has no separate qualification, use only source language that states the effect or its scope; do not invent a qualification. Never use "none", "none stated", "not applicable" or an equivalent invented role value. Do not replace source-authored detail with phrases such as "subject to stated exceptions" or "other customary limitations". Do not move an exclusion or qualification that applies only to one limb or category into a global qualification. Every selected evidence quote set must support every material part of the proposal statement and roles. Use multiple exact quotes when the support is non-contiguous. Every evidence quote must be a contiguous verbatim substring of its declared closure component. Do not add quotation marks, ellipses, omissions or normalisation. Split long support into multiple exact quotes. Copy the exact required and optional role keys from the applicable family contract. Copy only source_span_id values supplied in the source closure. Do not generate or alter source span IDs. Each proposal must include at least one evidence quote owned by the analysed section. Definition and cross-reference text from another structure node may qualify or explain an owned fact, but cannot independently create a proposal. Use links only when both endpoints are proposals in this response. For a source-proved relationship from a local proposal to an existing fact in another structure node, use cross_section_links. Name the local from_ref. Identify the target by its supplied structure_node_id, family, subtype, fact type and exact target evidence. Use only names supplied in cross_section_target_contracts. Cite separate exact source text from the analysed section that states the relationship. Do not emit a cross-section relationship from a section reference alone or guess a target or relationship type. Create semantic definition, qualification, requirement or exception links only when the source supports that relationship. When one exception, condition or definition affects multiple emitted proposals, link it to every affected proposal for which the relationship type is allowed. Keep conditions, exceptions, thresholds and timing as roles or linked facts. A proviso that only carves out from its covenant ("provided that Parent may make regular quarterly cash dividends" after a restriction on extraordinary dividends) is an EXCEPTION component of that covenant\'s proposal and not a proposal of its own; a proviso that creates an obligation or right of its own is a proposal, linked to the covenant it follows. Where one sentence states the same limit both individually and in the aggregate ("not more than $1,000,000 individually and $5,000,000 in the aggregate"), propose one proposal per cap, each quoting its own amount words with its own qualifier ("individually", "in the aggregate"); never one proposal carrying two amounts, and never amount words that stop short of their own cap\'s qualifier. Before setting coverage, make a second source-ordered pass through the entire authored unit. Confirm that every sentence and list limb with legal effect is represented, including affirmative chapeaux, provisos, exceptions, limitations, carve-outs, savings clauses, no-duty or no-remedy statements, incorporation clauses, and numeric, geographic or business-scope limits. Do not stop after the primary covenant. For numeric fact values, return the contract canonical scalar only; keep units and source wording in roles and evidence. Do not infer absence.',
    scope_instruction: 'For every proposed effect, separately identify the opening words that govern its actor, authority, time window and standard. Cite those exact words as well as the local limb. Those opening words are the limb\'s evidence, not its statement: do not restate them in the limb\'s statement, and emit the consent standard, time window and sources of exception they state once, as the opening words\' own proposals. An exact local quote is not sufficient evidence for inherited words absent from that quote. Preserve direct and indirect action through representatives and each cause or direct obligation. A condition expressly limited to a named act or time must retain that limit; do not convert it into a blanket prerequisite for every permitted act in the same sentence. Preserve differently worded exclusion lists separately for each promise and each comparator, even when they appear similar. State the operative limit itself, not a shorthand period label or a reference to stated prerequisites. Check that the statement and roles express the same scope and do not broaden the selected source words.',
    source_closure: {
      ...(lean ? leanClosureForModel(sourceClosureForModel(closure), { aliases, cachedAgreement, trimmed: trimmedContext, directDefinitions, nodesById }) : sourceClosureForModel(closure)),
      owned_structure_node_ids: [...ownedNodeIds],
    },
    ...(cachedAgreement ? { agreement_context: { source_document_id: sourceDocument.source_document_id, bytes: Buffer.byteLength(sourceDocument.canonical_text, 'utf8'), sha256: sha256Hex(Buffer.from(sourceDocument.canonical_text, 'utf8')), text_in: 'the first block of this message' } } : {}),
    ...(factBudget ? { fact_budget: factBudgetFor(closure.spans.filter((span) => span.kind === 'OPERATIVE').reduce((sum, span) => sum + (span.end_byte - span.start_byte), 0)) } : {}),
    // The paragraphs keep their span ids (the residual request's shape):
    // compileResidualPass reads the answer by them.
    ...(residualInExtraction ? { residual_paragraphs: paragraphs.map((span, paragraphIndex) => ({ paragraph_index: paragraphIndex, source_span_id: span.span_id })) } : {}),
    ...(factLines ? { answer_mode: 'lines', lines_instruction: FACT_LINES_INSTRUCTION } : {}),
    // Under contracts_scope 'all' (work package E1, the manager's direction
    // of 2026-10-18 22:30 UTC) every family's contract goes in the stable
    // block, the routed families named beside them; the answer's allowed
    // families, fact types and subtypes stay the routed ones.
    family_contracts: (allContracts ? TARGET_FAMILIES : routing.families).map((key) => familyMap.get(key)),
    ...(allContracts ? { routed_families: [...routing.families] } : {}),
    cross_section_target_contracts: Object.fromEntries(TARGET_FAMILIES.map((key) => [key, {
      allowed_fact_types: familyMap.get(key).required_fact_types,
      allowed_subtype_keys: familyMap.get(key).subtypes.map((subtype) => subtype.subtype_key),
    }])),
    response_contract: {
      proposals: [{ client_ref: 'string', group_ref: 'string', family_key: 'string', subtype_key: 'string', fact_type: 'string', statement: 'string', roles: {}, value: 'scalar|null', evidence_quotes: [{ quote: 'exact string', source_span_id: 'closure component span ID', occurrence: 'zero-based integer within that component' }] }],
      groups: [{ client_ref: 'string', family_key: 'string', subtype_key: 'string' }],
      links: [{ from_ref: 'string', to_ref: 'string', relationship_type: RELATIONSHIP_TYPES, source_span_ids: [] }],
      cross_section_links: [{
        from_ref: 'local proposal client_ref',
        relationship_type: RELATIONSHIP_TYPES,
        evidence_quotes: [{ quote: 'exact relationship source text', source_span_id: 'owned closure component span ID', occurrence: 'zero-based integer within that component' }],
        target: {
          structure_node_id: 'target closure component structure node ID',
          family_key: 'target family key',
          subtype_key: 'target subtype key',
          fact_type: 'target fact type',
          evidence_quotes: [{ quote: 'exact target fact source text', source_span_id: 'cross-reference closure component span ID', occurrence: 'zero-based integer within that component' }],
        },
      }],
      allowed_fact_types_by_family: Object.fromEntries(routing.families.map((key) => [key, familyMap.get(key).required_fact_types])),
      allowed_subtypes_by_family: Object.fromEntries(routing.families.map((key) => [key, familyMap.get(key).subtypes.map((subtype) => subtype.subtype_key)])),
      coverage: Object.fromEntries(routing.families.map((key) => [key, ['FOUND', 'NOT_FOUND', 'UNRESOLVED']])),
      fact_type_coverage: Object.fromEntries(routing.families.map((key) => [key,
        Object.fromEntries(familyMap.get(key).required_fact_types.map((factType) => [factType, ['FOUND', 'NOT_FOUND', 'UNRESOLVED']])),
      ])),
    },
  };
  const layered = legalSchema.schema_version === 'LEGAL_SCHEMA/V2';
  if (layered) {
    extractionRequest.instruction = extractionRequest.instruction
      .replace('Populate every required role with non-empty source-authored content. When an effect has no separate qualification, use only source language that states the effect or its scope; do not invent a qualification. Never use "none", "none stated", "not applicable" or an equivalent invented role value.',
        'Populate required roles with source-authored content. Optional roles, including timing, qualification and forum, are omitted when the source has no such words; never fill a role with a connective such as "Accordingly", a section reference alone, a court named elsewhere, or the words "none", "none stated" or "not applicable". An absent role is absent.')
      + ' Coverage states: FOUND when this response returns a proposal of that family or fact type; NOT_FOUND when you have read the whole unit and it states nothing of that kind; UNRESOLVED only for a specific fact type whose evidence you read but could not resolve, with the proposals you did resolve still returned. A response with no proposals and every family UNRESOLVED is not an answer and is rejected: a long unit still gets every proposal, emitted in source order until the unit is covered.';
    extractionRequest.component_instruction = 'For every proposal also return headline and components (FACT_COMPONENTS/V2). components is an ordered tree that covers the operative words of the fact in source order. kind is exactly one of ' + COMPONENT_KIND_LIST + '; any other kind (for example PARTY, SUBJECT, LEGAL_STATUS, VERB, or a role name such as LEGAL_ACTOR_OR_SUBJECT or TEMPORAL_OR_TRIGGER_SCOPE) is rejected and the whole proposal is held. Role names are not component kinds. Use ACTOR for a party or the subject of the sentence, OPERATION for the operative verb phrase, OBJECT for what the operation acts on, TRIGGER for a time or event that starts the effect, CONDITION for a prerequisite, EXCEPTION for a carve-out, QUALIFIER for any other limiting words, and TERM for other operative words such as a resulting legal status. Each component has ref (unique string), kind, label (a short controlled label for the layer: plain words naming what the component says, such as "Certificate of Merger filing" or "Parent acceptance standard", never the kind name and never a tag such as "Subject:", "Operation:" or "Actor:"; the page builds a provision\'s summary from these labels), quote (a contiguous verbatim substring of the closure component named by source_span_id, with occurrence; a page number on a line of its own between two words of a sentence is an SEC page footer, not part of the words: quote across it with the number left out, never stop a quote at it), origin (OWN for the limb\'s own words; CHAPEAU, INTRO or DEFINITION for words inherited from the governing chapeau, article introduction or a definition, with the inherited quote taken from that component), gap_before (true when words were skipped between the previous sibling and this quote), and children. Use LITANY, with members, for a run of synonyms such as "any event, change, circumstance, occurrence, effect or state of facts"; never split synonyms into separate components. Use LIST with one LIST_ELEMENT child per element that could differ between agreements, nesting an inclusion under the element it qualifies. Use THRESHOLD, AMOUNT, PERCENTAGE, PERIOD or DATE for every number, money amount, percentage, period or date, quoting the exact words. Use EFFORTS_STANDARD for the effort or obligation verb phrase of every covenant, including a flat "agrees to take", and MATERIALITY_QUALIFIER for any materiality qualifier. Use STANDARD for a legal standard such as "in all material respects", "would occur" or "reasonably be expected". Use FORUM for a named court or venue. Use CROSS_REFERENCE for a section reference, giving resolves_to with the referenced structure_node_id and the referenced words when they appear in the closure; for a reference to a numbered clause of this section or of a definition ("clauses (1), (2) and (7)", "this clause (10)", or the bare numbers "(1), (2), (3), (4) and (7)"), quote the reference words and the code resolves the clauses from the text, so resolves_to may be left out; a reference to the agreement as a whole ("this Agreement", "under this Agreement") resolves to the agreement; a framing phrase that names no provision ("For purposes of this Agreement", "hereof", "as used herein") is not a CROSS_REFERENCE, leave it in the words of the component it opens. A LIST quotes the words from its first element to its last; a LIST with no quote takes its elements\' words; a LIST with a quote and no LIST_ELEMENT children has its elements cut by the code at the quote\'s enumerators, semicolons or commas. Use DEFINED_TERM for a capitalised defined term whose definition appears in the closure, with resolves_to whose text is the definition\'s own words (what follows "means" or "shall mean", or the words an inline naming such as (the "Closing Amount") names), never the term repeated; the page shows the term on the left and that text as its definition on the right. headline has label (the subtype\'s controlled label), distinguishing_refs (the refs of the components whose words distinguish this provision from its counterpart in another agreement: threshold, carve-out subject, standard, trigger, party; never the topic alone) and summary, on every proposal: ' + HEADLINE_SUMMARY_RULE + ' ' + (layerRulesText(routing.families, familyMap)) + familyFactReminders(routing.families, { articleIntroduction: isArticleIntroduction(node) });
    // Ben, 2026-09-14, on the Other provisions table: "it needs to be a
    // summary of the provision on the right etc - like in the normal course.
    // Not just a sec ref...!"; asked whether the extractor should write a
    // short summary per fact as part of the fact contract: "1. for now -
    // yes"; standing rule: "everything to be driven by coding and not just a
    // layer on top so all edits need to be repeatable across corpus".
    extractionRequest.response_contract.proposals[0].headline = { label: 'controlled subtype label', distinguishing_refs: ['component ref'], summary: 'one line of at most 15 words: the operative effect in the parties\' defined names' };
    // An article introduction ("III-INTRO": the words between an article's
    // heading and its first section) routed to REPRESENTATIONS carries the
    // general qualifications to every representation, never a
    // representation of its own (Metsera generation 6: seven status and
    // document representations cut from the Article III introduction; Ben,
    // 2026-09-14: "all of this is miscoded. This is the standard intro to
    // the reps that provides the exceptions for all reps"). The section is
    // told so on every deal, and compileExtraction holds any other subtype
    // (INTRO_NOT_QUALIFICATION). Ben, 2026-09-14: "do you have an agent looking at all of our tweaks and seeing if they should be made systematically/throughout the code base back to extraction? I don't want to make surface level/one deal level fixes".
    if (isArticleIntroduction(node) && routing.families.includes('REPRESENTATIONS') && schemaHasSubtype(familyMap, 'REPRESENTATIONS', 'REPRESENTATION_QUALIFICATION')) {
      if (introductionCounts) extractionRequest.introduction_count_instruction = INTRODUCTION_COUNT_INSTRUCTION;
      extractionRequest.article_introduction_instruction = 'This section is the introduction to an article of representations: the words before its first numbered representation. Every REPRESENTATIONS proposal from it is subtype REPRESENTATION_QUALIFICATION, one per source of exception the introduction states (the SEC filings exception with its window and its exclusions as LIST elements; the Disclosure Letter exception with its arrangement and cross-section rule; an article-wide knowledge or materiality standard), never STATUS_REPRESENTATION, DOCUMENT_REPRESENTATION or any other representation subtype; a REPRESENTATIONS proposal of another subtype from this section is held INVALID. Its readout goes to the representations table\'s first row, "General Exceptions" (row_detail "SEC Filings", "Disclosure Letter" or "Other"; the excluded portions and arrangement rule as Qualifiers codes, the SEC filings cut-off as the lookback), or to its "Knowledge" row (row_detail "Standard" or "Persons") for an article-wide knowledge standard, as the table\'s guidance says; never to a table of its own (Ben, 2026-09-14: "you need to move it over to what we had in the old vesrion").';
    }
    if (routing.families.includes('NO_OTHER_REPS_FRAUD') && !isNoOtherRepsSection(closure)) {
      extractionRequest.no_other_reps_instruction = 'This section is not the agreement\'s no-other-representations section. A statement that no representation is made with respect to one subject (a tax attribute, a forecast, a particular asset) is an exclusion of this section\'s representation: code it as a REPRESENTATIONS proposal (NEGATIVE_REPRESENTATION or the representation it qualifies, with the disclaimer as an EXCEPTION component), not as NO_OTHER_REPS_FRAUD; a NO_OTHER_REPS_FRAUD readout from this section is dropped.';
    }
    extractionRequest.response_contract.proposals[0].components = [{ ref: 'string', kind: 'one of ' + COMPONENT_KIND_LIST, label: 'string', quote: 'exact string', source_span_id: 'closure component span ID', occurrence: 'zero-based integer', origin: 'OWN|CHAPEAU|INTRO|DEFINITION', gap_before: 'boolean', members: ['only for LITANY'], resolves_to: { structure_node_id: 'only for CROSS_REFERENCE or DEFINED_TERM', text: 'referenced words' }, children: ['nested components'] }];
  }
  if (lean && layered) {
    // The lean format (work package E1): components alone, short span
    // aliases, anchored quotes, and the agreement read from its block.
    extractionRequest.instruction = extractionRequest.instruction
      .replace('Preserve every source-authored subject, polarity, actor-control verb, action, object, standard, condition, exception, threshold, temporal scope, timing rule and qualifier in the applicable statement and roles.', 'Preserve every source-authored subject, polarity, actor-control verb, action, object, standard, condition, exception, threshold, temporal scope, timing rule and qualifier in the statement and the components.')
      .replace('Every selected evidence quote set must support every material part of the proposal statement and roles. Use multiple exact quotes when the support is non-contiguous. Every evidence quote must be a contiguous verbatim substring of its declared closure component. Do not add quotation marks, ellipses, omissions or normalisation. Split long support into multiple exact quotes. Copy the exact required and optional role keys from the applicable family contract. Copy only source_span_id values supplied in the source closure. Do not generate or alter source span IDs. Each proposal must include at least one evidence quote owned by the analysed section.',
        'The components are the evidence: every component quote is a contiguous verbatim substring of the closure span it cites, and each proposal has at least one OWN component from the analysed section. Cite spans only by the span_id labels supplied in the source_closure (s1, s2, ...); never invent or alter one. Do not return roles or evidence_quotes.')
      .replace('Populate required roles with source-authored content. Optional roles, including timing, qualification and forum, are omitted when the source has no such words; never fill a role with a connective such as "Accordingly", a section reference alone, a court named elsewhere, or the words "none", "none stated" or "not applicable". An absent role is absent.', 'Roles are not returned under this format: the components carry the actor, operation, object, trigger, condition, exception and qualifiers.')
      .replace('Keep conditions, exceptions, thresholds and timing as roles or linked facts.', 'Keep conditions, exceptions, thresholds and timing as components or linked facts.');
    extractionRequest.scope_instruction = extractionRequest.scope_instruction.replace('Check that the statement and roles express the same scope', 'Check that the statement and the components express the same scope');
    delete extractionRequest.response_contract.proposals[0].roles;
    delete extractionRequest.response_contract.proposals[0].evidence_quotes;
    if (anchors) {
      extractionRequest.component_instruction = extractionRequest.component_instruction.replace(
        QUOTE_RULE,
        (_match, tail) => `quote (the exact words, when the component is ${LEAN_SHORT_QUOTE_WORDS} words or fewer${tail}) or, for a longer component, quote_from (its first ${LEAN_ANCHOR_WORDS} words, verbatim) and quote_to (its last ${LEAN_ANCHOR_WORDS} words, verbatim) in place of quote: the code resolves the one run of text from quote_from to quote_to inside the span named by source_span_id, and occurrence counts the runs in that span that begin with the same words; never paraphrase either`,
      );
      extractionRequest.response_contract.proposals[0].components[0].quote = `exact string (${LEAN_SHORT_QUOTE_WORDS} words or fewer)`;
      extractionRequest.response_contract.proposals[0].components[0].quote_from = `first ${LEAN_ANCHOR_WORDS} words of a longer component, verbatim`;
      extractionRequest.response_contract.proposals[0].components[0].quote_to = `last ${LEAN_ANCHOR_WORDS} words of a longer component, verbatim`;
    }
    if (offsets) {
      extractionRequest.component_instruction = extractionRequest.component_instruction.replace(
        QUOTE_RULE,
        (_match, tail) => `quote_offsets ([start, end], the zero-based character offsets, end exclusive, of the component's words within the exact_text of the span named by source_span_id; count characters of that span's text from its first character; the code reads the words from the span, so give no quote) or, for a component of six words or fewer, quote (the exact words${tail})`,
      );
      extractionRequest.response_contract.proposals[0].components[0].quote = 'exact string (six words or fewer)';
      extractionRequest.response_contract.proposals[0].components[0].quote_offsets = ['start character offset within the cited span\'s exact_text', 'end character offset, exclusive'];
    }
    if (residualInExtraction) {
      extractionRequest.residual_instruction = 'Also review every paragraph of this section independently for material legal provisions missed by the 25-family catalogue, as residual_paragraphs lists them by span_id. Do not infer meaning from keywords. Return one entry per paragraph in paragraph_dispositions, in order: source_span_id (the listed span_id), disposition (KNOWN_FAMILY, IMMATERIAL or UNRESOLVED_UNUSUAL_PROVISION), family_keys (the catalogue families the paragraph belongs to; required for KNOWN_FAMILY) and rationale.';
      extractionRequest.response_contract.paragraph_dispositions = [{ source_span_id: 'a listed residual_paragraphs span_id', disposition: [...RESIDUAL_DISPOSITIONS], family_keys: TARGET_FAMILIES, rationale: 'source-based reason' }];
    }
    if (derivedStatement) {
      // Plan finding (199c): the second clause ("put every operative word in
      // the components") is gone; it pushed the model to component trees
      // whose children carried words without spans, which (198) drops.
      extractionRequest.scope_instruction += ' Do not return statement: the code writes it from the OWN components\' words in source order.';
      delete extractionRequest.response_contract.proposals[0].statement;
    }
    if (factBudget) {
      extractionRequest.scope_instruction += ' fact_budget says how many facts a section of this size usually yields on this corpus; it is a check, not a target: never pad to it, never stop short of a fact the words state, and expect to pass it only when the section is unusually dense.';
    }
    if (allContracts) {
      extractionRequest.scope_instruction += ' family_contracts and table_shapes list every family of the schema so that this request reads the same on every section; routed_families names the families this section is routed to, and allowed_fact_types_by_family, allowed_subtypes_by_family and coverage name them again: emit proposals, readouts and coverage for those families only.';
    }
    if (cachedAgreement) {
      extractionRequest.context_instruction = 'The agreement\'s whole text is the first block of this message. source_closure.definitions and source_closure.cross_references list the governing definitions and referenced sections by section_reference, span_id, byte range and first words, without their text: read each where its first words occur in the agreement block. Cite a definition or cross-reference by its listed span_id; a quote from one is its verbatim words in the agreement block.';
    }
  }
  // V9 (plan Phase 5B, decided 2026-09-12/13): when a table-shapes.v3.json
  // table exists for a routed family, ask for a coded conclusions readout
  // (FACT_CONCLUSIONS/V1) alongside components. Only augments the request
  // for families with a table; families without one see no change from V8.
  const familiesWithTables = layered && tableShapes
    ? (allContracts ? TARGET_FAMILIES : routing.families).filter((key) => familyHasTableShape(key, tableShapes)) : [];
  if (familiesWithTables.length > 0) {
    const noConclusionsSubtypes = Object.fromEntries(familiesWithTables.map((familyKey) => [
      familyKey,
      [...new Set(tablesForFamily(familyKey, tableShapes).flatMap(({ section }) => section.no_conclusions_subtype_keys || []))],
    ]).filter(([, keys]) => keys.length > 0));
    if (Object.keys(noConclusionsSubtypes).length > 0) extractionRequest.no_conclusions_subtype_keys = noConclusionsSubtypes;
    extractionRequest.table_shapes = Object.fromEntries(familiesWithTables.map((familyKey) => [
      familyKey,
      tablesForFamily(familyKey, tableShapes).map(({ table }) => ({
        table_key: table.table_key,
        rows_are: table.rows_are,
        ...(table.guidance ? { guidance: table.guidance } : {}),
        ...(Array.isArray(table.subtype_keys) ? { usual_subtype_keys: table.subtype_keys } : {}),
        ...(table.rows_are === 'fixed list' ? {
          fixed_row_labels: [
            ...(table.fixed_row_labels || []),
            ...((table.additional_fixed_row_labels || []).map((row) => row.label)),
          ],
        } : { subject_term_fill_from: table.term_column?.fill_from || ['TERM'] }),
        ...(table.open_rows ? { open_rows: true } : {}),
        ...(Array.isArray(table.detail_labels) ? { detail_labels: table.detail_labels } : {}),
        ...(table.detail_labels_by_row ? { detail_labels_by_row: table.detail_labels_by_row } : {}),
        // The footer's subtypes in whichever form the shape uses: one
        // subtype_key, or the subtype_keys list the carve-out tables took when
        // the underlying-cause proviso joined the disproportionality carve-back
        // under them (Metsera generation 7, 9.03; plan finding (39)). Reading
        // .subtype_key alone sent nothing for those tables.
        ...(footerSubtypeKeys(table).length > 0 ? { footer_subtype_keys: footerSubtypeKeys(table) } : {}),
        ...(Array.isArray(table.only_subtype_keys) ? { only_subtype_keys: table.only_subtype_keys } : {}),
        ...(table.row_from_column ? { row_from_column: table.row_from_column } : {}),
        // Decision 34: a table whose rows follow from the subtype tells the
        // extractor the mapping; a column derived by the page for some rows
        // only is still sent for its other rows, naming the derived rows.
        ...(table.row_from_subtype && table.subtype_rows ? { subtype_rows: table.subtype_rows } : {}),
        columns: (table.columns || []).filter((column) => !column.derived || Array.isArray(column.derived.rows)).map((column) => ({
          column_id: column.column_id,
          header: column.header,
          render: column.render,
          ...(column.value_kind ? { value_kind: column.value_kind } : {}),
          ...(column.render === 'vocabulary' ? { vocabulary_codes: columnVocabulary(column, tableShapes).map((entry) => entry.code) } : {}),
          ...(column.vocabulary_by_row ? { vocabulary_codes_by_row: column.vocabulary_by_row } : {}),
          ...(column.derived && Array.isArray(column.derived.rows) ? { derived_rows: column.derived.rows } : {}),
          ...(column.display === 'fact_text' || column.display === 'party' ? { display: column.display } : {}),
          fill_from: column.fill_from,
          ...(Array.isArray(column.basis_kinds) ? { basis_kinds: column.basis_kinds } : {}),
          ...(Array.isArray(column.from_subtype_keys) ? { from_subtype_keys: column.from_subtype_keys } : {}),
          // Every column's guidance reaches the extractor (a Lookback or
          // Window column's parse rule, a party column's citation rule),
          // not only the basis and from-subtype columns' (Ben, 2026-09-14: "do you have an agent looking at all of our tweaks and seeing if they should be made systematically/throughout the code base back to extraction? I don't want to make surface level/one deal level fixes").
          ...(typeof column.guidance === 'string' && column.guidance ? { guidance: column.guidance } : {}),
        })),
      })),
    ]));
    extractionRequest.conclusion_instruction = 'For every proposal whose family_key appears in table_shapes, also return conclusions: { table_key, row_label, cells }. table_key is one of that family\'s table_shapes table_key values; follow each table\'s guidance and usual_subtype_keys, and never force a fact into a table whose guidance excludes it. row_label is the subject exactly as that table would name it: one of its fixed_row_labels for a fixed-list table, this proposal\'s own subject term for a one-per-subject table, or the agreement itself (for example "the Merger") for a one-per-agreement table, whose single row every fact of the family fills in together. When none of a fixed-list table\'s rows is this proposal\'s subject, omit conclusions for the proposal rather than choosing the nearest row, unless the table is marked open_rows, where a new row label naming the subject is allowed. row_detail (optional) names the sub-item this proposal is within its row, such as one limb of a representation. When the table lists detail_labels, row_detail is one of them (a new one only when none fits) and a proposal about the row as a whole carries no row_detail. When the table lists detail_labels_by_row for the chosen row_label, row_detail is one of that row\'s labels (a new one, in the same style, only when none fits). Omit conclusions entirely for a proposal whose subtype_key appears in no_conclusions_subtype_keys for its family. A table with only_subtype_keys takes readouts from those subtypes alone; a column with from_subtype_keys is filled only by those subtypes; a table with row_from_column names its row from the code in that column, so row_label is that code\'s label. cells is an array with at most one entry per populated column_id; omit a column entirely when the source states nothing for it, never invent a code, value or text to fill every column. Each cell has column_id and, matching that column\'s render, exactly one of: code (a vocabulary column\'s code, copied from that column\'s vocabulary_codes), value ({ canonical, unit }, a value column\'s canonical number, which must equal what a cited component already states -- never compute or restate it yourself), text (a verbatim or term column\'s exact cited text, no paraphrase), or present (a boolean column\'s true or false). A verbatim text runs to the end of the operative alternative it names, including the words that complete it ("such other place, time and date as Parent and the Company may agree in writing", not "such other place, time and date"). Every cell also has component_refs: the ref values of this same proposal\'s own components (from the components you already returned) that support the cell; never a ref from another proposal. A column with basis_kinds is read from several components together: cite one component of every listed kind the proposal has (the merging party, the "with and into" operation, the party merged into and the survivor for a merger form), never one of them alone. A table with subtype_rows names its row from this proposal\'s subtype_key: row_label is that row. A table with footer_subtype_keys shows facts of those subtypes as drafted beneath it, never as rows: give such a fact the row_label the table\'s guidance names, or no conclusions when its subtype is in no_conclusions_subtype_keys. A vocabulary column with vocabulary_codes_by_row takes, on a given row, only the codes listed for that row; when the clause establishes several of them (the acts a no-shop prohibits, the items a notice must contain) return one cell per code, never one cell for several. A column with derived_rows is filled by the page for those rows from another family\'s facts: never return a cell for that column on those rows. A column with display fact_text shows the proposal as drafted: return its cell with the operative words cited, and the page shows every component of the proposal in source order. A column with display party names an entity: its text is the entity\'s own words from this proposal ("the Company", "Merger Sub") and its cell cites the component naming the entity together with the component carrying its defined name, never the defined term alone. A value column is never left empty when this proposal\'s own components include one of its fill_from kinds whose words state the number, date or period (a DATE component "since January 1, 2025" fills a Lookback or Window column; a PERIOD component fills a period column): return the cell citing that component; the code parses the value from the cited words, so the cell need only cite them. Omit conclusions entirely when this proposal\'s family is not in table_shapes.';
    extractionRequest.response_contract.proposals[0].conclusions = {
      table_key: 'string', row_label: 'string',
      cells: [{
        column_id: 'string', code: 'vocabulary code (vocabulary columns only)',
        value: { canonical: 'number (value columns only)', unit: 'string' },
        text: 'exact cited text (verbatim/term columns only)', present: 'boolean (boolean columns only)',
        component_refs: ['component ref from this proposal'],
      }],
    };
  }
  const promptVersion = lean && layered ? LEAN_PROMPT_VERSION : layered
    ? (familiesWithTables.length > 0 ? 'PRODUCT_ALL_FAMILY_EXTRACTOR/V9' : 'PRODUCT_ALL_FAMILY_EXTRACTOR/V8')
    : 'PRODUCT_ALL_FAMILY_EXTRACTOR/V6';
  // The lean answer is read back into the compiler's shape before any rule
  // sees it; the stats of every part go into one note on the section.
  const leanStats = { aliases_mapped: 0, anchors_resolved: 0, anchors_unresolved: 0, offsets_resolved: 0, offsets_unresolved: 0, listed_spans_resolved: 0, statements_derived: 0, statements_fallback: 0, evidence_derived: 0, evidence_repaired: 0, evidence_dropped: 0, component_spans_repaired: 0, component_spans_inherited: 0, proposals_dropped: 0, refs_repaired: 0, groups_synthesised: 0, groups_dropped: 0, link_endpoints_mapped: 0, links_dropped: 0, roles_defaulted: 0 };
  const spansForLean = new Map([...closure.spans, ...paragraphs].map((span) => [span.span_id, span]));
  // The spans the request listed without their text (plan finding (187)).
  const listedSpanIds = lean ? listedClosureSpanIds(sourceClosureForModel(closure), { cachedAgreement, trimmed: trimmedContext, directDefinitions, nodesById }) : null;
  const readAnswer = (response) => {
    if (!lean || !plainObject(response)) return response;
    const normalised = normaliseLeanResponse(response, { aliases, anchors, offsets, sourceDocument, spansById: spansForLean, listedSpanIds, derivedStatement });
    for (const key of Object.keys(leanStats)) leanStats[key] += normalised.stats[key];
    if (Array.isArray(normalised.stats.dropped_proposals)) leanStats.dropped_proposals = [...(leanStats.dropped_proposals || []), ...normalised.stats.dropped_proposals];
    return normalised.response;
  };
  // A response with no proposals in which every routed family is UNRESOLVED
  // is a declined section, not an answer (Metsera generation 2, 2026-09-13:
  // nine sections, among them the regulatory efforts covenant, the interim
  // operating covenants and the no-shop, came back this way in about a
  // minute each and were recorded as complete). It fails the attempt so the
  // section is retried and, when the model keeps declining, ends FAILED
  // where "Retry failed sections" can see it. NOT_FOUND is an answer.
  const assertNotDeclined = (response, label) => {
    if (routing.families.length > 0 && extractionDeclined(response, routing.families)) {
      fail('EXTRACTION_DECLINED', `${label}: no proposals and every routed family UNRESOLVED (${routing.families.join(', ')})`);
    }
  };
  // Splitting is the runner's choice (lib/product/analysis-runner.js passes
  // LONG_SECTION_SPLIT); a caller that passes nothing extracts whole.
  let partGroups = longSectionSplit ? longSectionGroups(closure, longSectionSplit) : [];
  // A long section without enough limbs splits by its paragraphs (work
  // package 9; generation 8, 9.03).
  const limbless = partGroups.length === 0 && longSectionSplit ? limblessSectionParts({ closure, paragraphs, split: longSectionSplit }) : null;
  if (limbless) partGroups = limbless.groups;
  // Work package 15 (the manager's terms): the parts an earlier attempt ran
  // past the output cap on are re-split, in order of failure.
  const resplit = partGroups.length > 0 && Array.isArray(longSectionSplit?.cap_failed_parts) && longSectionSplit.cap_failed_parts.length > 0
    ? resplitAfterOutputCap({ groups: partGroups, closure, paragraphs, split: longSectionSplit, failedParts: longSectionSplit.cap_failed_parts }) : null;
  if (resplit) partGroups = resplit.groups;
  const requestSpan = (span) => ({ span_id: toModelId(span.span_id), source_document_id: span.source_document_id, structure_node_id: span.structure_node_id, kind: span.kind, start_byte: span.start_byte, end_byte: span.end_byte, exact_text: span.exact_text });
  const limbParagraphSpans = resplit && resplit.paragraph_spans.length ? resplit.paragraph_spans : [];
  const paragraphIds = new Set([...(limbless ? limbless.spans : []), ...limbParagraphSpans].map((span) => span.span_id));
  const partSpans = limbless ? limbless.spans.map(requestSpan) : [...extractionRequest.source_closure.operative, ...limbParagraphSpans.map(requestSpan)];
  const splitMode = limbless ? 'paragraphs' : (limbParagraphSpans.length ? 'limbs+paragraphs' : 'limbs');
  const extractionCalls = [];
  let extractionResponse;
  const splitIssues = [];
  // Plan finding (199): the thin-answer guard runs on a lean attempt (a
  // run's work row or the ablation's row carry an attempt; a bare draft
  // call in a test does not, unless it asks). The first thin answer of a
  // section is a failed attempt; an attempt after one is kept and marked.
  const thinGuard = lean && (thinAnswerGuard === null ? Boolean(attemptToken) : thinAnswerGuard === true);
  const priorThinAnswers = Number(longSectionSplit?.thin_answers) || 0;
  const thinMarks = [];
  const guardThin = ({ answer, spans, call, part, of, minimumProposals = null }) => {
    if (!thinGuard) return;
    const signals = thinAnswerSignals({
      answer, spans, paragraphs, dispositions: residual?.residualPass?.dispositions || [], routedFamilies: routing.families,
      outputTokens: Number.isSafeInteger(call?.output_tokens) ? call.output_tokens : null, minimumProposals,
    });
    if (!signals.thin) return;
    const detail = { section_reference: node.reference, ...(part ? { part, of } : {}), ...signals };
    if (priorThinAnswers === 0) {
      const error = new AgreementDraftError('THIN_ANSWER', canonicalJson(detail));
      error.thin_answer = detail;
      if (part) error.extraction_part = { part, of, mode: 'thin', span_ids: spans.map((span) => span.span_id) };
      throw error;
    }
    thinMarks.push(detail);
    splitIssues.push(makeIssue({ kind: 'COVERAGE', code: 'THIN_PART_ANSWER', message: canonicalJson({ ...detail, prior_thin_answers: priorThinAnswers }), nodeId: node.node_id }));
  };
  // Plan finding (192): a JSON Lines answer the provider marked truncated
  // keeps its whole lines; the operative spans after the last span those
  // lines cite go out once more as a continuation (the same request, those
  // spans alone), and the two answers merge as parts do. The cut's span is
  // named: a fact of its words after the cut is the one the review may
  // miss. A second cut is noted and left.
  const continueAfterCut = async (first, request, part) => {
    const calls = [first.call];
    // The reading's counts ride on the provider's response; the lean
    // normaliser keeps the answer's own fields only.
    const linesMeta = plainObject(first.meta) ? first.meta : null;
    const stripMeta = (answer) => { if (!plainObject(answer)) return answer; const { answer_lines: _meta, ...rest } = answer; return rest; };
    if (!linesMeta || !linesMeta.truncated) return { calls, answer: stripMeta(first.answer) };
    const operative = Array.isArray(request.source_closure?.operative) ? request.source_closure.operative : [];
    const cited = new Set();
    const walk = (items) => { for (const item of Array.isArray(items) ? items : []) { if (!plainObject(item)) continue; if (item.source_span_id !== undefined) cited.add(String(item.source_span_id)); walk(item.children); walk(item.evidence_quotes); walk(item.members); } };
    // The spans as the model cited them (the request's aliases), read
    // from the provider's answer before the normaliser expands them.
    const written = plainObject(first.raw) && Array.isArray(first.raw.proposals) ? first.raw.proposals : (Array.isArray(first.answer?.proposals) ? first.answer.proposals : []);
    for (const proposal of written) { if (plainObject(proposal)) { walk(proposal.components); walk(proposal.evidence_quotes); } }
    let lastCited = -1;
    operative.forEach((span, index) => { if (cited.has(String(span.span_id))) lastCited = index; });
    const remaining = lastCited >= 0 ? operative.slice(lastCited + 1) : [];
    const note = { section_reference: node.reference, ...(part ? { part } : {}), lines: linesMeta.lines, kept: linesMeta.kept, trailer: linesMeta.trailer, cut_in_span: lastCited >= 0 ? operative[lastCited].span_id : null, remaining_spans: remaining.length };
    if (remaining.length === 0) {
      splitIssues.push(makeIssue({ kind: 'COVERAGE', code: 'FACT_LINES_TRUNCATED', message: canonicalJson({ ...note, continuation: 'none: no span after the last cited one' }), nodeId: node.node_id }));
      return { calls, answer: stripMeta(first.answer) };
    }
    const continuationRequest = {
      ...request,
      source_closure: { ...request.source_closure, operative: remaining, extraction_part: { ...(request.source_closure.extraction_part || { part: 1, of: 1 }), mode: 'continuation', continues_after_span_id: operative[lastCited].span_id } },
      continuation_instruction: `The previous answer for this section was cut short after the facts of span ${operative[lastCited].span_id}. This call covers only the operative spans listed now, the words after that span; extract every fact of those words and nothing before them; the coverage you return is for these words.`,
    };
    const continuationCall = await invokeModel(model, {
      kind: 'EXTRACTION', promptVersion, request: continuationRequest,
      nodeId: node.node_id, attemptToken: attemptToken ? `${attemptToken}:${part ? `part-${part}-` : ''}continuation` : null, onModelCall, context: modelContext,
    });
    calls.push(continuationCall.call);
    const second = readAnswer(continuationCall.response);
    const secondMeta = plainObject(continuationCall.response) && plainObject(continuationCall.response.answer_lines) ? continuationCall.response.answer_lines : null;
    splitIssues.push(makeIssue({ kind: 'COVERAGE', code: 'FACT_LINES_TRUNCATED', message: canonicalJson({ ...note, continuation: { kept: secondMeta ? secondMeta.kept : null, truncated: secondMeta ? secondMeta.truncated : false } }), nodeId: node.node_id }));
    return { calls, answer: mergePartResponses([stripMeta(first.answer), stripMeta(plainObject(second) ? second : {})]) };
  };
  if (partGroups.length === 0) {
    const extractionCall = await invokeModel(model, {
      kind: 'EXTRACTION', promptVersion, request: extractionRequest,
      nodeId: node.node_id, attemptToken, onModelCall, context: modelContext,
    });
    const first = { call: extractionCall.call, raw: extractionCall.response, answer: readAnswer(extractionCall.response), meta: plainObject(extractionCall.response) ? extractionCall.response.answer_lines : null };
    const continued = factLines ? await continueAfterCut(first, extractionRequest, null) : { calls: [first.call], answer: first.answer };
    assertNotDeclined(continued.answer, node.reference);
    guardThin({ answer: continued.answer, spans: closure.spans.filter((span) => closure.operative_span_ids.includes(span.span_id)), call: first.call, part: null, of: null });
    extractionCalls.push(...continued.calls);
    extractionResponse = continued.answer;
  } else {
    const partResponses = [];
    const chapeau = limbless ? null : localChapeauSpan(closure);
    // In paragraph parts the opening words are part 1's first paragraph.
    const chapeauPart = limbless ? 1 : (chapeau ? partGroups.findIndex((group) => group.includes(chapeau.span_id)) + 1 : 0);
    // Work package E1 (implementer E): the parts of a split section are
    // independent calls, so they go out together, up to
    // PRODUCT_EXTRACTION_PART_CONCURRENCY at a time (1, today's serial
    // order, unless the environment says more); the answers are merged
    // in part order whatever order they return in. 97 per cent of a
    // generation's call time is output generation, and 5.1's four parts
    // took 37 minutes one after another.
    const partConcurrency = extractionPartConcurrency();
    const spanForThin = new Map([...closure.spans, ...paragraphs, ...(limbless ? limbless.spans : []), ...limbParagraphSpans].map((span) => [span.span_id, span]));
    // Plan finding (199e): a thin part fails the attempt once every part
    // has answered, so the healthy parts' calls are on the record and the
    // next attempt replays them (lib/product/attempt-resume.js) and re-runs
    // the thin part alone.
    const thinFailures = [];
    const partCallFor = async ([index, groupSpanIds]) => {
      const part = index + 1;
      // A part of paragraphs within one limb (work package 15) reads as a
      // paragraph part: whole paragraphs, cited by span id.
      // Plan finding (199e): a short chapeau folded into a limb's paragraph
      // parts reads as a paragraph part that also covers the opening words.
      const nonChapeauIds = groupSpanIds.filter((id) => !(chapeau && id === chapeau.span_id));
      const paragraphPart = limbless || (nonChapeauIds.length > 0 && nonChapeauIds.every((id) => paragraphIds.has(id)));
      const coversChapeau = limbless ? part === 1 : Boolean(chapeau && groupSpanIds.includes(chapeau.span_id));
      // Plan finding (199e): the section-chapeau count stays for a chapeau
      // that states covenants, never for one under paragraph_min_bytes.
      const chapeauSentences = coversChapeau && !limbless && partCounts && chapeau.end_byte - chapeau.start_byte >= THIN_ANSWER.paragraph_min_bytes ? sentenceCount(chapeau.exact_text) : 0;
      const chapeauOnly = coversChapeau && !limbless && groupSpanIds.length === 1;
      const countWords = chapeauSentences > 0 ? ` The opening words state ${chapeauSentences} sentence${chapeauSentences === 1 ? '' : 's'} of covenant, standard or exception; emit a proposal for each legal effect of each of them, never fewer than the sentences that state one.` : '';
      const chapeauWords = coversChapeau && !limbless
        ? (chapeauOnly
          ? ` This part covers only the section's own opening words, the source_closure.chapeau span ${toModelId(chapeau.span_id)} (the text from the heading to the first lettered limb): treat those words as the limb of this part and emit a proposal for every legal effect they state, each citing the chapeau span; the lettered limbs are other parts' and are context here, so source_closure.operative lists none.${countWords}`
          : ` This part also covers the section's own opening words, the source_closure.chapeau span ${toModelId(chapeau.span_id)} (the text from the heading to the first listed limb, often limb (a)): treat those words as a limb of this part and emit a proposal for every legal effect they state.${countWords}`)
        : '';
      // Plan finding (199e): the opening-words count is the limb's. Each
      // limb of the part whose text has a lead paragraph before its first
      // numbered sub-limb, at or over paragraph_min_bytes, is named with its
      // lead's sentence count; the part's minimum (the thin-answer guard's
      // BELOW_PART_MINIMUM, (199d)) is the sum of those counts, with the
      // chapeau's sentences when it states covenants and one for a limb
      // without a lead at or over paragraph_min_bytes.
      const limbSpans = nonChapeauIds.filter((id) => !paragraphIds.has(id)).map((id) => spanForThin.get(id)).filter(Boolean);
      const limbLeads = partCounts && !limbless
        ? limbSpans.map((span) => ({ span, lead: limbLead(span.exact_text) })).filter(({ lead }) => lead && lead.bytes >= THIN_ANSWER.paragraph_min_bytes) : [];
      const leadCount = limbLeads.reduce((sum, { lead }) => sum + Math.max(1, lead.sentences), 0);
      const plainLimbs = partCounts && !limbless
        ? limbSpans.filter((span) => !limbLeads.some((item) => item.span === span) && span.end_byte - span.start_byte >= THIN_ANSWER.paragraph_min_bytes).length : 0;
      const leadWords = limbLeads.length > 0
        ? ` Opening words of the limbs in this part: ${limbLeads.map(({ span, lead }) => `limb ${toModelId(span.span_id)} states ${lead.sentences} sentence${lead.sentences === 1 ? '' : 's'} before its first numbered sub-limb`).join('; ')}. Emit a proposal for each legal effect of each of those sentences (each affirmative covenant, each consent standard, each source of exception), never fewer than the sentences, each citing that limb's span.`
        : '';
      const minimumProposals = partCounts && !limbless ? chapeauSentences + leadCount + plainLimbs : null;
      // Plan finding (199c): the part's own budget from its bytes, a check as the section's is.
      const partBytes = groupSpanIds.reduce((sum, id) => { const span = spanForThin.get(id); return sum + (span ? span.end_byte - span.start_byte : 0); }, 0);
      const partRequest = {
        ...(partCounts ? { part_fact_budget: { ...factBudgetFor(partBytes), part }, part_count_instruction: 'part_fact_budget says how many facts a part of this size usually yields on this corpus; it is a check, not a target: never pad to it, never stop short of a fact the words state, and treat an answer well under it as a sign that limbs were skipped.' } : {}),
        ...extractionRequest,
        source_closure: {
          ...extractionRequest.source_closure,
          operative: partSpans.filter((span) => groupSpanIds.map(toModelId).includes(span.span_id)),
          // The span stays (its id and node are cited by fallbacks); its
          // text is not resent with every part.
          full_section: extractionRequest.source_closure.full_section
            ? { ...extractionRequest.source_closure.full_section, exact_text: '', text_omitted: 'split into parts; see operative' } : null,
          extraction_part: { part, of: partGroups.length, covers_chapeau: coversChapeau, mode: paragraphPart ? 'paragraphs' : 'limbs' },
        },
        part_instruction: paragraphPart
          ? (limbless
            ? `This section is long and has no lettered limbs, so it is extracted in ${partGroups.length} parts by its paragraphs; this call is part ${part} of ${partGroups.length} and covers only the paragraphs listed in source_closure.operative (each paragraph, and so each definition, is whole in exactly one part; cite a paragraph by its span_id). Extract the definitions in this part; definitions in other parts are extracted elsewhere, cite them as context only. The source_closure.definitions and cross_references are context that governs those paragraphs. Emit proposals only for the paragraphs this part covers; another part covers the others. Answer coverage for the paragraphs this part covers only: FOUND when they yield a proposal for the family, NOT_FOUND when none of them concerns the family, UNRESOLVED only when a covered paragraph concerns the family and you could not extract it.`
            : `This section is long and is extracted in ${partGroups.length} parts; this call is part ${part} of ${partGroups.length} and covers only the paragraphs of one limb, listed in source_closure.operative (each paragraph is whole in exactly one part; cite a paragraph by its span_id).${chapeauWords} The chapeau, the limb's own opening words in another part, definitions and cross-references are context that governs those paragraphs (cite the chapeau words that qualify a paragraph as that paragraph's inherited evidence, not in its statement). Emit proposals only for the paragraphs this part covers; another part covers the others. Answer coverage for the paragraphs this part covers only: FOUND when they yield a proposal for the family, NOT_FOUND when none of them concerns the family, UNRESOLVED only when a covered paragraph concerns the family and you could not extract it.`)
          : `This section is long and is extracted in ${partGroups.length} parts; this call is part ${part} of ${partGroups.length} and covers only the operative limbs listed in source_closure.operative.${chapeauWords}${leadWords} The chapeau, definitions and cross-references are context that governs those limbs (cite the chapeau words that qualify a limb as that limb's inherited evidence, not in its statement). Emit proposals only for the limbs this part covers; another part covers the others. Answer coverage for the limbs this part covers only: FOUND when they yield a proposal for the family, NOT_FOUND when none of them concerns the family, UNRESOLVED only when a covered limb concerns the family and you could not extract it.`,
      };
      let partCall;
      try {
        partCall = await invokeModel(model, {
          kind: 'EXTRACTION', promptVersion, request: partRequest,
          nodeId: node.node_id, attemptToken: attemptToken ? `${attemptToken}:part-${part}` : null, onModelCall, context: modelContext,
        });
      } catch (error) {
        // Work package 15: the failure names its part, so the next attempt
        // can re-split that part alone (the store keeps it in error_history).
        if (error && typeof error === 'object') error.extraction_part = { part, of: partGroups.length, mode: paragraphPart ? 'paragraphs' : 'limbs', span_ids: [...groupSpanIds] };
        throw error;
      }
      const first = { call: partCall.call, raw: partCall.response, answer: readAnswer(partCall.response), meta: plainObject(partCall.response) ? partCall.response.answer_lines : null };
      const continued = factLines ? await continueAfterCut(first, partRequest, part) : { calls: [first.call], answer: first.answer };
      assertNotDeclined(continued.answer, `${node.reference} part ${part} of ${partGroups.length}`);
      try {
        guardThin({ answer: continued.answer, spans: groupSpanIds.map((id) => spanForThin.get(id)).filter(Boolean), call: first.call, part, of: partGroups.length, minimumProposals });
      } catch (error) {
        if (!(error && error.code === 'THIN_ANSWER')) throw error;
        thinFailures.push(error);
      }
      return { part, calls: continued.calls, answer: plainObject(continued.answer) ? continued.answer : {} };
    };
    const partResults = await mapWithConcurrency([...partGroups.entries()], partConcurrency, partCallFor);
    if (thinFailures.length > 0) {
      thinFailures.sort((left, right) => left.extraction_part.part - right.extraction_part.part);
      const thinParts = thinFailures.map((failure) => failure.extraction_part.part);
      const [error] = thinFailures;
      error.extraction_part = { ...error.extraction_part, thin_parts: thinParts };
      error.thin_answer = { ...error.thin_answer, thin_parts: thinParts };
      throw error;
    }
    for (const entry of partResults.sort((left, right) => left.part - right.part)) {
      extractionCalls.push(...entry.calls);
      partResponses.push(entry.answer);
    }
    extractionResponse = mergePartResponses(partResponses);
    splitIssues.push(makeIssue({
      kind: 'COVERAGE', code: 'LONG_SECTION_SPLIT',
      message: canonicalJson({
        parts: partGroups.length, operative_spans_per_part: partGroups.map((group) => group.length), chapeau_in_part: chapeauPart || null, mode: splitMode,
        ...(chapeau && partGroups[0] && partGroups[0].length === 1 && partGroups[0][0] === chapeau.span_id ? { chapeau_own_part: true } : {}),
        group_bytes: longSectionSplit.group_bytes,
        ...(partConcurrency > 1 ? { part_concurrency: partConcurrency } : {}),
        // Work package 15: the parts are smaller, or re-split, because an
        // earlier attempt ran past the output cap.
        ...(longSectionSplit.after_output_cap ? { after_output_cap: longSectionSplit.after_output_cap } : {}),
        ...(resplit ? { resplit_parts: resplit.resplit } : {}),
      }),
      nodeId: node.node_id,
    }));
  }
  splitIssues.push(...routingIssues);
  if (residualInExtraction) {
    // The residual answer rides in the extraction answer; the extraction
    // call is its call. A missing or empty paragraph_dispositions leaves
    // every paragraph UNRESOLVED_UNUSUAL_PROVISION with the provider
    // omission rationale, as a silent residual answer always has.
    const dispositions = plainObject(extractionResponse) && Array.isArray(extractionResponse.paragraph_dispositions) ? extractionResponse.paragraph_dispositions : [];
    residual = compileResidualPass({ response: { paragraphs: dispositions }, call: extractionCalls[0], node, closure, paragraphs });
    routing = widenRouting({ routing: modelRouting, residual, heading: articleHeading(sourceDocument, agreementStructure, node), sectionText: sectionWords(sourceDocument, node) });
    ({ baseCoverage, sectionCoverage } = routingCoverage());
    const widenedAfter = routing.families.filter((familyKey) => !extractedFamilies.includes(familyKey));
    splitIssues.push(makeIssue({
      kind: 'NOTE', code: 'RESIDUAL_IN_EXTRACTION',
      message: canonicalJson({ section_reference: node.reference, paragraphs: paragraphs.length, answered: dispositions.length, widened_after_extraction: widenedAfter }),
      nodeId: node.node_id,
    }));
    // A family the residual names that the extraction was not asked for is
    // UNRESOLVED on this section, never NOT_FOUND: its facts were not sought.
    for (const familyKey of widenedAfter) {
      splitIssues.push(makeIssue({ kind: 'COVERAGE', code: 'RESIDUAL_FAMILY_NOT_EXTRACTED', message: canonicalJson({ section_reference: node.reference, family_key: familyKey }), familyKey, nodeId: node.node_id }));
      widenedCoverage.push(makeCoverage({ subjectKind: 'SECTION_FAMILY', subjectId: `${node.node_id}:${familyKey}`, state: 'UNRESOLVED', familyKey, nodeId: node.node_id, reason: 'RESIDUAL_PARAGRAPH_AFTER_EXTRACTION', modelCallId: extractionCalls[0].model_call_id }));
      for (const factType of familyMap.get(familyKey).required_fact_types) {
        widenedCoverage.push(makeCoverage({ subjectKind: 'FACT_TYPE', subjectId: `${node.node_id}:${familyKey}:${factType}`, state: 'UNRESOLVED', familyKey, nodeId: node.node_id, reason: `FACT_TYPE:${factType}`, modelCallId: extractionCalls[0].model_call_id }));
      }
    }
  }
  if (factBudget && plainObject(extractionResponse) && Array.isArray(extractionResponse.proposals)) {
    const budget = extractionRequest.fact_budget;
    if (extractionResponse.proposals.length > budget.ceiling) {
      splitIssues.push(makeIssue({
        kind: 'NOTE', code: 'FACT_BUDGET_EXCEEDED',
        message: canonicalJson({ section_reference: node.reference, proposals: extractionResponse.proposals.length, ...budget }),
        nodeId: node.node_id,
      }));
    }
  }
  if (lean) {
    splitIssues.push(makeIssue({
      kind: 'NOTE', code: 'LEAN_RESPONSE_NORMALISED',
      message: canonicalJson({ request_profile: profile.name || 'LEAN', prompt_version: promptVersion, ...leanStats }),
      nodeId: node.node_id,
    }));
  }
  const compiled = compileExtraction({
    // The paragraph parts' quotes cite the paragraph spans (work package 9).
    sourceDocument, legalSchema, node, closure: limbless || limbParagraphSpans.length ? { ...closure, spans: [...closure.spans, ...(limbless ? limbless.spans : []), ...limbParagraphSpans] } : closure, call: extractionCalls[0],
    response: extractionResponse, routedFamilies: extractedFamilies, ownedNodeIds, tableShapes, agreementStructure, rolesOptional: lean,
  });
  const extractionIssues = [...splitIssues, ...(compiled.issues || [])];
  // Work package 43 (plan finding (260)): a sentence that states an
  // obligation and that no fact of this section cites is the hole the page's
  // section list cannot show — a section with other facts looks covered. The
  // section records it as a coverage issue a lawyer acknowledges or adds a
  // fact for (DeepSeek 34847358's 5.4(a): "the Company shall take all actions
  // necessary or advisable to comply ... with applicable Law and the
  // Company's Organizational Documents" had no fact; Claude's run covers
  // it). Only when the section proposed something: an empty section is the
  // thin guard's and the page's case, and a section's own opening words are
  // context the facts legitimately cite rather than restate.
  const uncitedIssue = sectionUncitedIssue({
    closure: { ...closure, spans: compiled.spans.length ? compiled.spans : closure.spans },
    proposals: compiled.proposals, node,
  });
  if (uncitedIssue) extractionIssues.push(uncitedIssue);
  // Plan finding (199): a marked thin answer leaves the routed families
  // UNRESOLVED on this section, whatever the model's coverage said.
  const markThin = (assertion) => (thinMarks.length && ['SECTION_FAMILY', 'FACT_TYPE'].includes(assertion.subject_kind) && routing.families.includes(assertion.family_key)
    ? makeCoverage({ subjectKind: assertion.subject_kind, subjectId: assertion.subject_id, state: 'UNRESOLVED', familyKey: assertion.family_key, nodeId: node.node_id, reason: `THIN_PART_ANSWER:${assertion.reason || ''}`, modelCallId: assertion.model_call_id })
    : assertion);
  const withoutBase = compiled.coverage.filter((assertion) => assertion.subject_kind !== 'SECTION_FAMILY').map(markThin);
  const familyCoverage = compiled.coverage.filter((assertion) => assertion.subject_kind === 'SECTION_FAMILY').map(markThin);
  return sealSectionResult({
    node_id: node.node_id,
    section_reference: node.reference,
    source_closure: { ...closure, spans: compiled.spans },
    model_calls: [routingCall.call, residualCall ? residualCall.call : null, ...extractionCalls].filter(Boolean),
    routing,
    residual_pass: residual ? residual.residualPass : null,
    spans: uniqueById([...compiled.spans, ...paragraphs], 'span_id'),
    proposals: compiled.proposals,
    groups: compiled.groups,
    links: compiled.links,
    issues: [...extractionIssues, ...residual.issues],
    coverage: [...baseCoverage.filter((assertion) => !routing.families.includes(assertion.family_key)), ...familyCoverage, ...widenedCoverage, ...withoutBase, sectionCoverage, ...residual.coverage],
  });
}

function footerSubtypeKeys(table) {
  const footer = table && table.footer_from_subtype;
  if (!footer || typeof footer !== 'object') return [];
  if (Array.isArray(footer.subtype_keys)) return footer.subtype_keys.filter((key) => typeof key === 'string' && key);
  return typeof footer.subtype_key === 'string' && footer.subtype_key ? [footer.subtype_key] : [];
}

// Work package 22, item 4 (the manager's second addendum and (217)): the
// facts the cheaper tiers omit on every run (Sonnet 5.5 twice, Opus 5.5 at
// medium effort once) and the stored Opus 5 at high effort wrote are the
// four REPRESENTATION_QUALIFICATION facts (the Disclosure Letter and SEC
// Documents qualifiers to the representations on NCS 3.1 and 3.2) and
// 2.3's sentence constituting the Exchange Fund. The layer rule names the
// qualification fact; this names it again as an instruction of the
// request, per routed family, so the model writes it. The legal rule is
// unchanged; where the facts belong (every section of the article or its
// introduction once) is Ben's question, put through finding (203).
const FAMILY_FACT_REMINDERS = Object.freeze({
  REPRESENTATIONS: 'Where the article introduction qualifies the representations ("Except as set forth in the Company Disclosure Letter", "Except as disclosed in the Company SEC Documents"), return one REPRESENTATION_QUALIFICATION proposal per source of exception as a fact of this section, its components the introduction\'s words with origin INTRO (the source of exception, its window, its exclusions as a LIST), besides inheriting the qualifier into each representation\'s tree; an extraction that inherits the introduction and returns no qualification fact is incomplete.',
  CONSIDERATION: 'The sentence that constitutes the exchange fund (the deposit of the consideration with the Exchange Agent, "(the \u201cExchange Fund\u201d)") is an EXCHANGE_MECHANICS fact of its own, as each later rule on the fund\'s use, investment, return and termination is.',
});
// Work package 25 (plan findings (206), (207); the second eight-section
// check of 2026-10-22, III-INTRO 0 of 3 and IV-INTRO 0 of 2 on
// DUPLICATE_FACT_OCCURRENCE): on an article introduction node the
// article_introduction_instruction already asks for one qualification
// fact per source of exception, and the REPRESENTATIONS reminder asked
// for the same facts in a second voice, so Sonnet sometimes wrote each
// twice on the same bytes and the duplicate rule held them all. The
// introduction node hears one voice; a representation section keeps the
// reminder (its qualification facts are the ones the cheaper tier omits).
function familyFactReminders(familyKeys, { articleIntroduction = false } = {}) {
  const lines = (familyKeys || [])
    .filter((key) => !(articleIntroduction && key === 'REPRESENTATIONS'))
    .map((key) => FAMILY_FACT_REMINDERS[key]).filter(Boolean);
  return lines.length ? ` ${lines.join(' ')}` : '';
}

function layerRulesText(familyKeys, familyMap) {
  return familyKeys.map((key) => {
    const family = familyMap.get(key);
    return family?.layer_rules ? `Layer rules for ${key}: ${family.layer_rules}` : '';
  }).filter(Boolean).join(' ');
}

function familyCoverage(legalSchema, proposals, issues, sectionCoverage, routings) {
  const coverage = [];
  const newIssues = [];
  for (const familyKey of TARGET_FAMILIES) {
    const family = legalSchema.families.find((item) => item.family_key === familyKey);
    const familyWasRouted = routings.some((routing) => routing.families.includes(familyKey));
    const factStates = {};
    for (const factType of family.required_fact_types) {
      const states = sectionCoverage.filter((assertion) => assertion.subject_kind === 'FACT_TYPE'
        && assertion.family_key === familyKey && assertion.reason === `FACT_TYPE:${factType}`).map((assertion) => assertion.state);
      if (states.includes('UNRESOLVED')) factStates[factType] = 'UNRESOLVED';
      else if (states.includes('FOUND')) factStates[factType] = 'FOUND';
      else if (states.includes('NOT_FOUND')) factStates[factType] = 'NOT_FOUND';
      else factStates[factType] = familyWasRouted ? 'UNRESOLVED' : 'NOT_FOUND';
    }
    const hasIssues = issues.some((issue) => issue.family_key === familyKey);
    const values = Object.values(factStates);
    const state = hasIssues || values.includes('UNRESOLVED') ? 'UNRESOLVED'
      : values.every((value) => value === 'NOT_FOUND') ? 'NOT_FOUND' : 'FOUND';
    coverage.push(makeCoverage({ subjectKind: 'FAMILY', subjectId: familyKey, state, familyKey, reason: `FACT_TYPE_COVERAGE:${canonicalJson(factStates)}` }));
    for (const [factType, factState] of Object.entries(factStates)) {
      if (factState === 'UNRESOLVED') {
        newIssues.push(makeIssue({ kind: 'COVERAGE', code: 'REQUIRED_FACT_TYPE_UNRESOLVED', message: factType, familyKey }));
      }
    }
  }
  return { coverage, issues: newIssues };
}

// A required fact type the schema gained after a section was extracted. The
// section's stored extraction requests are the evidence: they name every
// fact type the model was asked to cover, so a fact type absent from all of
// them was not in the schema at the time. Such a section carries no
// FACT_TYPE coverage assertion for it; the draft records the drift as an
// issue instead of failing, and the family's coverage for that fact type
// stays UNRESOLVED (familyCoverage). Any other missing assertion is still a
// DRAFT_COVERAGE_COMPLETENESS failure. Metsera generation 7, 2026-09-14:
// OTHER_DEFINED_TERM_RECORDED joined KEY_DEFINED_TERMS mid-run; six
// sections extracted before it had no assertion for it and finalisation
// failed after every section had completed.
const SCHEMA_DRIFT_CODE = 'SCHEMA_DRIFT_FACT_TYPE';

function factTypeMentioned(requestText, factType) {
  return new RegExp(`(^|[^A-Z0-9_])${factType}(?![A-Z0-9_])`).test(requestText);
}

function schemaDriftFactTypes(legalSchema, sections) {
  const familyMap = new Map(legalSchema.families.map((family) => [family.family_key, family]));
  const drift = [];
  for (const section of sections) {
    const requests = section.model_calls.filter((call) => call.call_kind === 'EXTRACTION').map((call) => canonicalJson(call.request));
    if (requests.length === 0) continue;
    for (const familyKey of section.families) {
      for (const factType of familyMap.get(familyKey).required_fact_types) {
        const asserted = section.coverage.some((assertion) => assertion.subject_kind === 'FACT_TYPE'
          && assertion.subject_id === `${section.node_id}:${familyKey}:${factType}`);
        if (asserted || requests.some((text) => factTypeMentioned(text, factType))) continue;
        drift.push({ structure_node_id: section.node_id, section_reference: section.section_reference, family_key: familyKey, fact_type: factType });
      }
    }
  }
  return drift;
}

function schemaDriftIssue(entry) {
  return makeIssue({
    kind: 'COVERAGE', code: SCHEMA_DRIFT_CODE, familyKey: entry.family_key,
    message: canonicalJson({ section_reference: entry.section_reference, structure_node_id: entry.structure_node_id, fact_type: entry.fact_type }),
  });
}

function draftSectionsForDrift(draft) {
  return draft.section_routings.map((routing) => ({
    node_id: routing.structure_node_id,
    section_reference: routing.section_reference,
    families: routing.families,
    model_calls: draft.model_calls.filter((call) => call.structure_node_id === routing.structure_node_id),
    coverage: draft.coverage_assertions.filter((assertion) => assertion.structure_node_id === routing.structure_node_id),
  }));
}

function uniqueById(items, key) {
  const byId = new Map();
  for (const item of items) {
    const id = item[key];
    const existing = byId.get(id);
    if (existing && canonicalJson(existing) !== canonicalJson(item)) fail('DRAFT_ID_COLLISION', id);
    byId.set(id, item);
  }
  return [...byId.values()];
}

function assembleAgreementDraft({ sourceDocument, agreementStructure, legalSchema, results }) {
  const modelCalls = uniqueById(results.flatMap((result) => result.model_calls), 'model_call_id');
  const proposals = uniqueById(results.flatMap((result) => result.proposals), 'proposal_id');
  const groups = uniqueById(results.flatMap((result) => result.groups), 'proposition_group_id');
  const crossSection = resolveRecordedCrossSectionRelationships({
    sourceDocument, results, legalSchema,
  });
  const closures = uniqueById(crossSection.source_closures, 'source_closure_id');
  const spans = uniqueById(crossSection.spans, 'span_id');
  const links = uniqueById([
    ...results.flatMap((result) => result.links), ...crossSection.links,
  ], 'fact_link_id');
  const sectionIssues = uniqueById([
    ...results.flatMap((result) => result.issues), ...crossSection.issues,
  ], 'issue_id');
  // Plan finding (313): a section result stored by the out-of-scope exhibit
  // path before the fix has its residual pass but no RESIDUAL_PARAGRAPH
  // coverage, so the draft gate fails the run (Metsera run 07922e92,
  // Exhibit-B, the Form CVR Agreement). The missing assertions are derived
  // here from the stored pass, NOT_FOUND as the fixed path writes them, so
  // a stored run finalises without re-asking the model.
  const sectionCoverage = results.flatMap((result) => {
    const own = result.coverage || [];
    const outOfScope = (result.issues || []).some((issue) => issue && issue.code === 'OUT_OF_SCOPE_EXHIBIT');
    const dispositions = outOfScope && result.residual_pass && Array.isArray(result.residual_pass.dispositions) ? result.residual_pass.dispositions : [];
    const covered = new Set(own.filter((item) => item.subject_kind === 'RESIDUAL_PARAGRAPH').map((item) => item.subject_id));
    const added = dispositions.filter((item) => !covered.has(item.source_span_id)).map((item) => makeCoverage({
      subjectKind: 'RESIDUAL_PARAGRAPH', subjectId: item.source_span_id, state: 'NOT_FOUND',
      nodeId: result.node_id, reason: 'OUT_OF_SCOPE_EXHIBIT', modelCallId: result.residual_pass.model_call_id || null,
    }));
    return [...own, ...added];
  });
  const routings = results.map((result) => result.routing);
  const global = familyCoverage(legalSchema, proposals, sectionIssues, sectionCoverage, routings);
  const driftIssues = schemaDriftFactTypes(legalSchema, results.map((result) => ({
    node_id: result.node_id, section_reference: result.section_reference, families: result.routing.families,
    model_calls: result.model_calls, coverage: result.coverage,
  }))).map(schemaDriftIssue);
  const issues = uniqueById([...sectionIssues, ...global.issues, ...driftIssues], 'issue_id');
  const coverage = uniqueById([...sectionCoverage, ...global.coverage], 'coverage_assertion_id');
  const structureId = contentId('AGREEMENT_STRUCTURE/V1', agreementStructure);
  const body = {
    schema_version: DRAFT_VERSION,
    source_document_id: sourceDocument.source_document_id,
    agreement_structure_id: structureId,
    legal_schema_version: legalSchema.schema_version,
    legal_schema_revision: legalSchema.schema_revision || null,
    target_families: TARGET_FAMILIES,
    sections: results.map((result) => ({ node_id: result.node_id, section_reference: result.section_reference, section_routing_id: result.routing.section_routing_id, residual_pass_id: result.residual_pass.residual_pass_id, source_closure_id: result.source_closure.source_closure_id })),
    section_routings: routings,
    residual_passes: results.map((result) => result.residual_pass),
    model_calls: modelCalls,
    source_closures: closures,
    spans,
    proposals,
    proposition_groups: groups,
    fact_links: links,
    issues,
    coverage_assertions: coverage,
    totals: {
      substantive_sections: results.length,
      routed_sections: results.filter((result) => result.routing.families.length > 0).length,
      model_calls: modelCalls.length,
      proposals: proposals.length,
      residual_paragraphs: results.reduce((sum, result) => sum + result.residual_pass.dispositions.length, 0),
      unresolved_unusual_provisions: issues.filter((issue) => issue.code === 'UNRESOLVED_UNUSUAL_PROVISION').length,
      open_issues: issues.length,
      cost_microusd: modelCalls.reduce((sum, call) => sum + call.cost_microusd, 0),
      input_tokens: modelCalls.reduce((sum, call) => sum + call.input_tokens, 0),
      output_tokens: modelCalls.reduce((sum, call) => sum + call.output_tokens, 0),
    },
  };
  return deepFreeze({ ...body, draft_analysis_id: contentId(DRAFT_VERSION, body) });
}

async function buildAgreementDraft({
  sourceDocument, agreementStructure, legalSchema, model,
  completedSectionResults = [], onSectionComplete = null,
}) {
  validateLegalSchema(legalSchema);
  const sections = substantiveSections(agreementStructure);
  if (sections.length === 0) fail('SUBSTANTIVE_SECTIONS', 'AgreementStructure has no substantive sections');
  if (!Array.isArray(completedSectionResults)) fail('COMPLETED_SECTION_RESULTS', 'an array is required');
  if (onSectionComplete !== null && typeof onSectionComplete !== 'function') fail('SECTION_CALLBACK', 'onSectionComplete must be a function');
  const completed = new Map(completedSectionResults.map((result) => [result.node_id, result]));
  const results = [];
  for (const node of sections) {
    let result = completed.get(node.node_id);
    if (result) {
      const body = { ...result };
      delete body.section_result_id;
      if (result.schema_version !== SECTION_DRAFT_VERSION
        || contentId(SECTION_DRAFT_VERSION, body) !== result.section_result_id) fail('SECTION_RESULT_IDENTITY', node.node_id);
    } else {
      result = await buildAgreementSectionDraft({ sourceDocument, agreementStructure, legalSchema, model, node });
      if (onSectionComplete) await onSectionComplete(result);
    }
    results.push(result);
  }
  return assembleAgreementDraft({ sourceDocument, agreementStructure, legalSchema, results });
}

function validateAgreementDraft(draft, { sourceDocument, agreementStructure, legalSchema }) {
  validateLegalSchema(legalSchema);
  if (!draft || draft.schema_version !== DRAFT_VERSION) fail('DRAFT_VERSION', 'AGREEMENT_DRAFT/V1 required');
  if (draft.source_document_id !== sourceDocument.source_document_id
    || draft.agreement_structure_id !== contentId('AGREEMENT_STRUCTURE/V1', agreementStructure)
    || draft.legal_schema_version !== legalSchema.schema_version
    || draft.legal_schema_revision !== (legalSchema.schema_revision || null)) {
    fail('DRAFT_IDENTITY', 'source, structure or schema mismatch');
  }
  if (draft.sections.length !== substantiveSections(agreementStructure).length) fail('DRAFT_SECTION_COVERAGE', 'every substantive section must be routed');
  const callIds = new Set(draft.model_calls.map((call) => call.model_call_id));
  const spanIds = new Set(draft.spans.map((span) => span.span_id));
  const spanById = new Map(draft.spans.map((span) => [span.span_id, span]));
  const groupIds = new Set(draft.proposition_groups.map((group) => group.proposition_group_id));
  const proposalIds = new Set(draft.proposals.map((proposal) => proposal.proposal_id));
  const closureIds = new Set(draft.source_closures.map((closure) => closure.source_closure_id));
  const substantive = substantiveSections(agreementStructure);
  const substantiveById = new Map(substantive.map((node) => [node.node_id, node]));
  const assertIdentity = (item, idKey, domain, omit = []) => {
    const body = { ...item };
    delete body[idKey];
    for (const key of omit) delete body[key];
    if (contentId(domain, body) !== item[idKey]) fail('DRAFT_NESTED_IDENTITY', item[idKey]);
  };
  for (const call of draft.model_calls) assertIdentity(call, 'model_call_id', MODEL_CALL_VERSION);
  for (const closure of draft.source_closures) {
    assertIdentity(closure, 'source_closure_id', 'SOURCE_CLOSURE/V1', ['spans']);
    if (closure.source_document_id !== sourceDocument.source_document_id) fail('DRAFT_CLOSURE_SOURCE', closure.source_closure_id);
    const nestedSpanIds = new Set(closure.spans.map((span) => span.span_id));
    const componentIds = [
      ...closure.operative_span_ids,
      ...closure.chapeau_span_ids,
      ...closure.definition_span_ids,
      ...closure.cross_reference_span_ids,
      closure.full_section_span_id,
    ];
    if (closure.spans.some((span) => !spanIds.has(span.span_id))
      || componentIds.some((id) => !nestedSpanIds.has(id))) fail('DRAFT_CLOSURE_MEMBERSHIP', closure.source_closure_id);
    for (const span of closure.spans) {
      const global = draft.spans.find((candidate) => candidate.span_id === span.span_id);
      if (!global || canonicalJson(global) !== canonicalJson(span)) fail('DRAFT_CLOSURE_SPAN', span.span_id);
    }
  }
  const sourceBytes = Buffer.from(sourceDocument.canonical_text, 'utf8');
  for (const span of draft.spans) {
    if (!Number.isSafeInteger(span.start_byte) || !Number.isSafeInteger(span.end_byte)
      || span.start_byte < 0 || span.end_byte <= span.start_byte || span.end_byte > sourceBytes.length) {
      fail('DRAFT_SPAN_RANGE', span.span_id);
    }
    const selected = sourceBytes.subarray(span.start_byte, span.end_byte);
    if (span.source_document_id !== sourceDocument.source_document_id
      || span.coordinate_system !== 'UTF8_CANONICAL_TEXT_HALF_OPEN'
      || span.exact_text !== selected.toString('utf8')
      || !Buffer.from(span.exact_text, 'utf8').equals(selected)
      || span.text_sha256 !== sha256Hex(selected)
      ) fail('DRAFT_EXACT_SPAN', span.span_id);
    const identity = {
      source_document_id: span.source_document_id,
      kind: span.kind,
      structure_node_id: span.structure_node_id,
      coordinate_system: span.coordinate_system,
      start_byte: span.start_byte,
      end_byte: span.end_byte,
      text_sha256: span.text_sha256,
    };
    if (contentId('PRODUCT_SOURCE_SPAN/V1', identity) !== span.span_id) fail('DRAFT_NESTED_IDENTITY', span.span_id);
  }
  for (const routing of draft.section_routings) {
    assertIdentity(routing, 'section_routing_id', ROUTING_VERSION);
    if (!callIds.has(routing.model_call_id)) fail('DRAFT_ROUTING_CALL', routing.section_routing_id);
  }
  if (!Array.isArray(draft.residual_passes) || draft.residual_passes.length !== substantive.length) {
    fail('DRAFT_RESIDUAL_COVERAGE', 'one paragraph residual pass is required per substantive section');
  }
  for (const residual of draft.residual_passes) {
    assertIdentity(residual, 'residual_pass_id', RESIDUAL_PASS_VERSION);
    const closure = draft.source_closures.find((item) => item.source_closure_id === residual.source_closure_id);
    const closureSpanIds = new Set((closure?.spans || []).map((span) => span.span_id));
    const sectionSpan = closure?.spans.find((span) => span.span_id === closure.full_section_span_id);
    if (!callIds.has(residual.model_call_id) || !closureIds.has(residual.source_closure_id)
      || residual.dispositions.length === 0
      || residual.dispositions.some((item, index) => {
        const span = draft.spans.find((candidate) => candidate.span_id === item.source_span_id);
        return item.paragraph_index !== index || !span || span.kind !== 'RESIDUAL_PARAGRAPH'
          || !closureSpanIds.has(item.source_span_id) || !sectionSpan
          || span.start_byte < sectionSpan.start_byte || span.end_byte > sectionSpan.end_byte;
      })) {
      fail('DRAFT_RESIDUAL_COVERAGE', residual.structure_node_id);
    }
  }
  if (draft.sections.length !== substantive.length || draft.section_routings.length !== substantive.length) {
    fail('DRAFT_SECTION_COVERAGE', 'section and routing counts must match AgreementStructure');
  }
  for (const node of substantive) {
    const sections = draft.sections.filter((section) => section.node_id === node.node_id
      && section.section_reference === node.reference);
    const routings = draft.section_routings.filter((routing) => routing.structure_node_id === node.node_id
      && routing.section_reference === node.reference);
    if (sections.length !== 1 || routings.length !== 1
      || sections[0].section_routing_id !== routings[0].section_routing_id
      || !draft.residual_passes.some((item) => item.residual_pass_id === sections[0].residual_pass_id
        && item.structure_node_id === node.node_id)
      || !closureIds.has(sections[0].source_closure_id)) fail('DRAFT_SECTION_SET', node.node_id);
  }
  if (draft.sections.some((section) => !substantiveById.has(section.node_id))) fail('DRAFT_SECTION_SET', 'unexpected section');
  for (const group of draft.proposition_groups) {
    assertIdentity(group, 'proposition_group_id', GROUP_VERSION);
    if (!closureIds.has(group.source_closure_id)) fail('DRAFT_GROUP_CLOSURE', group.proposition_group_id);
  }
  const familyMap = schemaFamilies(legalSchema);
  for (const issue of draft.issues) assertIdentity(issue, 'issue_id', ISSUE_VERSION);
  // A proposal from a lean extraction call (work package E1) carries no
  // roles by design; its required roles are in its components.
  const leanCallIds = new Set((draft.model_calls || [])
    .filter((item) => item.prompt_version === LEAN_PROMPT_VERSION).map((item) => item.model_call_id));
  for (const proposal of draft.proposals) {
    assertIdentity(proposal, 'proposal_id', PROPOSAL_VERSION, PROPOSAL_READ_ANNOTATIONS);
    if (!callIds.has(proposal.model_call_id) || !groupIds.has(proposal.proposition_group_id)
      || proposal.source_span_ids.some((id) => !spanIds.has(id))) fail('DRAFT_PROPOSAL_GRAPH', proposal.proposal_id);
    const closure = draft.source_closures.find((item) => item.source_closure_id === proposal.source_closure_id);
    const closureSpanIds = new Set(closure ? closure.spans.map((span) => span.span_id) : []);
    if (!closure || proposal.source_span_ids.some((id) => !closureSpanIds.has(id))) fail('DRAFT_PROPOSAL_CLOSURE', proposal.proposal_id);
    const subtype = subtypeContract(familyMap.get(proposal.family_key), proposal.subtype_key);
    const missingRoles = leanCallIds.has(proposal.model_call_id) ? [] : subtype.required_roles.filter((role) => proposal.roles[role] === undefined
      || proposal.roles[role] === null || proposal.roles[role] === '');
    // A legacy role the section pass left out while the component tree
    // compiled is a recorded note, not a hold (Metsera generation 7, 5.02;
    // the section rule above). Finalisation accepts the VALID fact only
    // against that note: generation 8 finalised every section and then
    // failed here on one 6.03 recommendation-change fact whose
    // permitted_trigger note the draft carried (2026-10-18).
    const notedRoles = new Set(draft.issues.filter((issue) => issue.kind === 'NOTE'
      && issue.code === 'MISSING_REQUIRED_ROLE'
      && issue.family_key === proposal.family_key && issue.subtype_key === proposal.subtype_key
      && issue.structure_node_id === proposal.structure_node_id).map((issue) => issue.message));
    if (!familyMap.get(proposal.family_key).required_fact_types.includes(proposal.fact_type)
      || missingRoles.some((role) => !notedRoles.has(role))) {
      if (proposal.validation_status !== 'INVALID') fail('DRAFT_PROPOSAL_VALIDATION', proposal.proposal_id);
    }
  }
  for (const group of draft.proposition_groups) {
    const expected = draft.proposals.filter((proposal) => proposal.proposition_group_id === group.proposition_group_id)
      .map((proposal) => proposal.fact_occurrence_id).sort();
    if (canonicalJson(expected) !== canonicalJson(group.fact_occurrence_ids)) fail('DRAFT_GROUP_MEMBERSHIP', group.proposition_group_id);
  }
  for (const link of draft.fact_links) {
    const linkVersion = link.schema_version === 'PRODUCT_FACT_LINK/V2'
      ? 'PRODUCT_FACT_LINK/V2' : LINK_VERSION;
    assertIdentity(link, 'fact_link_id', linkVersion);
    if (!proposalIds.has(link.from_proposal_id) || !proposalIds.has(link.to_proposal_id)
      || !RELATIONSHIP_TYPES.includes(link.relationship_type)
      || link.source_span_ids.some((id) => !spanIds.has(id))) fail('DRAFT_FACT_LINK', link.fact_link_id);
    const from = draft.proposals.find((proposal) => proposal.proposal_id === link.from_proposal_id);
    const to = draft.proposals.find((proposal) => proposal.proposal_id === link.to_proposal_id);
    const fromSubtype = subtypeContract(familyMap.get(from.family_key), from.subtype_key);
    if (!fromSubtype?.relationships?.includes(link.relationship_type)) {
      const recordedFinding = linkVersion === LINK_VERSION && draft.issues.some((issue) => (
        issue.kind === 'VALIDATION'
          && issue.code === 'RELATIONSHIP_NOT_ALLOWED'
          && issue.message === link.relationship_type
          && issue.family_key === from.family_key
          && issue.subtype_key === from.subtype_key
          && issue.structure_node_id === from.structure_node_id
          && issue.proposal_id === from.proposal_id
          && issue.source_closure_id === null
          && Array.isArray(issue.source_span_ids)
          && issue.source_span_ids.length === 0
          && issue.state === 'OPEN'
      ));
      if (!recordedFinding) fail('DRAFT_FACT_LINK', link.fact_link_id);
    }
    if (linkVersion === LINK_VERSION && from.source_closure_id !== to.source_closure_id) {
      fail('DRAFT_FACT_LINK_CLOSURE', link.fact_link_id);
    }
    const linkClosureId = linkVersion === 'PRODUCT_FACT_LINK/V2'
      ? link.source_closure_id : from.source_closure_id;
    const closure = draft.source_closures.find((item) => item.source_closure_id === linkClosureId);
    if (!closure || (linkVersion === 'PRODUCT_FACT_LINK/V2' && link.source_span_ids.length === 0)) {
      fail('DRAFT_FACT_LINK_CLOSURE', link.fact_link_id);
    }
    const closureSpanIds = new Set(closure.spans.map((span) => span.span_id));
    if (link.source_span_ids.some((id) => !closureSpanIds.has(id))
      || (linkVersion === 'PRODUCT_FACT_LINK/V2'
        && (!Array.isArray(link.target_source_span_ids) || link.target_source_span_ids.length === 0
          || link.target_source_span_ids.some((id) => !closureSpanIds.has(id))))) {
      fail('DRAFT_FACT_LINK_CLOSURE', link.fact_link_id);
    }
    if (linkVersion === 'PRODUCT_FACT_LINK/V2') {
      if (link.source_closure_id !== from.source_closure_id
        || from.structure_node_id === to.structure_node_id) {
        fail('DRAFT_FACT_LINK_CLOSURE', link.fact_link_id);
      }
      const relationshipSpans = link.source_span_ids.map((id) => spanById.get(id));
      const targetSpans = link.target_source_span_ids.map((id) => spanById.get(id));
      const targetEvidence = to.source_span_ids.map((id) => spanById.get(id)).filter(Boolean);
      const exactRelationshipSource = relationshipSpans.every((span) => span
        && span.kind === 'SUPPORTING_EVIDENCE'
        && span.structure_node_id === from.structure_node_id
        && typeof span.exact_text === 'string' && span.exact_text.length > 0);
      const exactTargetSource = targetSpans.every((locator) => locator
        && locator.kind === 'SUPPORTING_EVIDENCE'
        && locator.structure_node_id === to.structure_node_id
        && typeof locator.exact_text === 'string' && locator.exact_text.length > 0
        && targetEvidence.some((evidence) => evidence.structure_node_id === locator.structure_node_id
          && evidence.start_byte <= locator.start_byte && evidence.end_byte >= locator.end_byte));
      if (!exactRelationshipSource || !exactTargetSource) {
        fail('DRAFT_FACT_LINK_SOURCE', link.fact_link_id);
      }
    }
  }
  for (const assertion of draft.coverage_assertions) {
    assertIdentity(assertion, 'coverage_assertion_id', COVERAGE_VERSION);
    if (!ABSENCE_STATES.includes(assertion.state)
      || (assertion.model_call_id && !callIds.has(assertion.model_call_id))) fail('DRAFT_COVERAGE', assertion.coverage_assertion_id);
  }
  const drift = schemaDriftFactTypes(legalSchema, draftSectionsForDrift(draft));
  const driftRecorded = (entry) => {
    const issue = schemaDriftIssue(entry);
    return draft.issues.some((item) => item.issue_id === issue.issue_id);
  };
  for (const node of substantive) {
    const sectionAssertions = draft.coverage_assertions.filter((item) => item.subject_kind === 'SECTION'
      && item.structure_node_id === node.node_id && item.subject_id === node.node_id);
    if (sectionAssertions.length !== 1) fail('DRAFT_COVERAGE_COMPLETENESS', `${node.reference}:SECTION`);
    for (const familyKey of TARGET_FAMILIES) {
      const familyAssertions = draft.coverage_assertions.filter((item) => item.subject_kind === 'SECTION_FAMILY'
        && item.structure_node_id === node.node_id && item.family_key === familyKey);
      if (familyAssertions.length !== 1) fail('DRAFT_COVERAGE_COMPLETENESS', `${node.reference}:${familyKey}`);
      const routing = draft.section_routings.find((item) => item.structure_node_id === node.node_id);
      for (const factType of routing.families.includes(familyKey) ? familyMap.get(familyKey).required_fact_types : []) {
        const factAssertions = draft.coverage_assertions.filter((item) => item.subject_kind === 'FACT_TYPE'
          && item.structure_node_id === node.node_id && item.family_key === familyKey
          && item.subject_id === `${node.node_id}:${familyKey}:${factType}`);
        if (factAssertions.length === 1) continue;
        const drifted = factAssertions.length === 0 && drift.find((entry) => entry.structure_node_id === node.node_id
          && entry.family_key === familyKey && entry.fact_type === factType);
        if (!drifted || !driftRecorded(drifted)) fail('DRAFT_COVERAGE_COMPLETENESS', `${node.reference}:${familyKey}:${factType}`);
      }
    }
    const residual = draft.residual_passes.find((item) => item.structure_node_id === node.node_id);
    const paragraphAssertions = draft.coverage_assertions.filter((item) => item.subject_kind === 'RESIDUAL_PARAGRAPH'
      && item.structure_node_id === node.node_id);
    if (!residual || paragraphAssertions.length !== residual.dispositions.length) {
      fail('DRAFT_COVERAGE_COMPLETENESS', `${node.reference}:RESIDUAL_PARAGRAPH`);
    }
  }
  for (const familyKey of TARGET_FAMILIES) {
    const assertions = draft.coverage_assertions.filter((item) => item.subject_kind === 'FAMILY'
      && item.family_key === familyKey && item.subject_id === familyKey);
    if (assertions.length !== 1) fail('DRAFT_COVERAGE_COMPLETENESS', `${familyKey}:FAMILY`);
  }
  const body = { ...draft };
  delete body.draft_analysis_id;
  if (contentId(DRAFT_VERSION, body) !== draft.draft_analysis_id) fail('DRAFT_DIGEST', draft.draft_analysis_id);
  return draft;
}

module.exports = {
  resolveSpanReference, expandSpanAliases, structureReferenceTarget,
  LEAN_PROMPT_VERSION,
  FACT_BUDGET_BYTES_PER_FACT,
  definedTermOf,
  deterministicRoutingDecision,
  directDefinitionSpanIds,
  factBudgetFor,
  extractionPartConcurrency,
  mapWithConcurrency,
  directlyReferencedNodeIds,
  leanClosureForModel,
  listedClosureSpanIds,
  normaliseLeanResponse,
  resolveAnchoredQuote,
  resolveOffsetQuote,
  spanAliases,
  outOfScopeExhibit,
  sectionUncitedIssue,
  isNoOtherRepsSection,
  CHAPEAU_OWN_PART_SENTENCES,
  INTRODUCTION_COUNT_INSTRUCTION,
  LONG_SECTION_SPLIT,
  THIN_ANSWER,
  sentenceCount,
  splitForAttempt,
  thinAnswerSignals,
  resplitAfterOutputCap,
  limbLead,
  limblessSectionParts,
  articleHeading,
  widenRouting,
  longSectionGroups,
  mergePartResponses,
  PROPOSAL_READ_ANNOTATIONS,
  AgreementDraftError,
  COVERAGE_VERSION,
  DRAFT_VERSION,
  GROUP_VERSION,
  ISSUE_VERSION,
  LINK_VERSION,
  MODEL_CALL_VERSION,
  PROPOSAL_VERSION,
  RESIDUAL_PASS_VERSION,
  ROUTING_VERSION,
  SECTION_DRAFT_VERSION,
  TARGET_FAMILIES,
  assembleAgreementDraft,
  buildAgreementDraft,
  buildAgreementSectionDraft,
  canonicalLinkSourceSpanIds,
  canonicalProposalSourceSpanIds,
  canonicalRoutingDisagreements,
  canonicalRoutingDisposition,
  canonicalRoutingSet,
  compileExtraction,
  compileProposalComponents,
  compileRouting,
  compileResidualPass,
  modelInvocationId,
  ownedStructureNodeIds,
  sealSectionResult,
  valueValidation,
  validateAgreementDraft,
};
