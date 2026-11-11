'use strict';

const { canonicalJson, sha256 } = require('../publish/hash');
const { termsHref } = require('../storylines/deal-terms-presentation');
const HASH = /^[a-f0-9]{64}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const fail = code => { throw Error(`CORPUS_${code}`); };
const clone = value => JSON.parse(JSON.stringify(value));
const text = value => typeof value === 'string' && value.trim().length > 0;

function producerContentId(domain, body) {
  return sha256(`CANONICAL_CONTENT_ID/V1\0${Buffer.byteLength(domain)}:${domain}\0${canonicalJson(body)}`);
}

function secIdentity(url) {
  if (typeof url !== 'string') fail('SOURCE_URL_INVALID');
  const match = /^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/(\d{1,10})\/(\d{18})\/([A-Za-z0-9][A-Za-z0-9._-]{0,127})$/.exec(url);
  if (!match) fail('SOURCE_URL_INVALID');
  return { issuer_cik: match[1].padStart(10, '0'), accession: `${match[2].slice(0, 10)}-${match[2].slice(10, 12)}-${match[2].slice(12)}`,
    document_name: match[3] };
}

function exactSlice(bytes, start, end, expected) {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || end > bytes.length
    || !text(expected)) fail('SOURCE_SPAN_INVALID');
  const part = bytes.subarray(start, end);
  if (!Buffer.from(expected, 'utf8').equals(part)) fail('SOURCE_SPAN_MISMATCH');
  return expected;
}

function rejectNonPublished(value) {
  for (const key of ['status', 'state', 'review_state', 'decision', 'validation_status']) {
    if (typeof value?.[key] === 'string' && /DRAFT|PENDING|REJECTED|HELD|INVALID|UNRESOLVED|NOT_RUN|REVIEW_ONLY/.test(value[key])) {
      fail('UNPUBLISHED_INPUT');
    }
  }
}

function convertCorpusPublishedRelease({ head, release, source, spans, source_closures: closures, mapping } = {}) {
  if (!head || !release || !source || !mapping || !Array.isArray(spans) || !Array.isArray(closures)) fail('INPUT_INVALID');
  [head, release, release.summary, source].forEach(rejectNonPublished);
  if (!HASH.test(mapping.transaction_id || '') || !text(mapping.label) || mapping.label.length > 200
    || !text(mapping.source_document_id) || !HASH.test(mapping.canonical_text_sha256 || '')) fail('MAPPING_INVALID');
  for (const key of ['target', 'buyer']) if (mapping[key] != null && (!text(mapping[key]) || mapping[key].length > 200)) fail('MAPPING_INVALID');
  if (head.release_id !== release.release_id || head.source_document_id !== release.source_document_id) fail('CURRENT_HEAD_MISMATCH');
  if (source.source_document_id !== release.source_document_id || mapping.source_document_id !== source.source_document_id
    || mapping.retrieval_url !== source.retrieval_url || mapping.canonical_text_sha256 !== source.canonical_text_sha256) fail('SOURCE_IDENTITY_MISMATCH');
  if (!UUID.test(release.run_id || '') || !HASH.test(release.release_id || '')
    || !Number.isSafeInteger(release.publication_version) || release.publication_version < 1
    || !Number.isSafeInteger(release.review_version) || release.review_version < 1
    || !text(release.published_at) || !Number.isFinite(Date.parse(release.published_at))) fail('RELEASE_INVALID');
  if (release.released_with_warning !== undefined && typeof release.released_with_warning !== 'boolean'
    || release.released_with_warning === true && release.release_warning == null) fail('RELEASE_WARNING_INVALID');
  if (!text(source.canonical_text) || Buffer.byteLength(source.canonical_text) > 32 * 1024 * 1024
    || sha256(source.canonical_text) !== source.canonical_text_sha256) fail('SOURCE_HASH_MISMATCH');
  const sec = secIdentity(source.retrieval_url), bytes = Buffer.from(source.canonical_text, 'utf8');
  const summary = release.summary;
  if (summary?.schema_version !== 'PRODUCT_REVIEW_SUMMARY/V1' || !HASH.test(summary.summary_id || '')
    || !Array.isArray(summary.families) || !Array.isArray(summary.relationships)) fail('SUMMARY_INVALID');
  const { summary_id: summaryId, ...summaryBody } = summary;
  if (producerContentId(summary.schema_version, summaryBody) !== summaryId) fail('SUMMARY_IDENTITY_MISMATCH');
  if (sha256([source.source_document_id, release.run_id, release.publication_version, summaryId].join('\u001f')) !== release.release_id) {
    fail('RELEASE_IDENTITY_MISMATCH');
  }
  const spanMap = new Map();
  for (const span of spans) {
    if (!HASH.test(span.span_id || '') || spanMap.has(span.span_id) || span.source_document_id !== source.source_document_id
      || span.coordinate_system !== 'UTF8_CANONICAL_TEXT_HALF_OPEN') fail('SPAN_IDENTITY_INVALID');
    exactSlice(bytes, span.start_byte, span.end_byte, span.exact_text);
    if (span.text_sha256 !== sha256(span.exact_text)) fail('SPAN_HASH_MISMATCH');
    const spanIdentity = { source_document_id: span.source_document_id, kind: span.kind, structure_node_id: span.structure_node_id,
      coordinate_system: span.coordinate_system, start_byte: span.start_byte, end_byte: span.end_byte, text_sha256: span.text_sha256 };
    if (producerContentId('PRODUCT_SOURCE_SPAN/V1', spanIdentity) !== span.span_id) fail('SPAN_IDENTITY_MISMATCH');
    spanMap.set(span.span_id, span);
  }
  const closureMap = new Map();
  for (const closure of closures) {
    if (!HASH.test(closure.source_closure_id || '') || closureMap.has(closure.source_closure_id)
      || closure.source_document_id !== source.source_document_id) fail('CLOSURE_IDENTITY_INVALID');
    const { source_closure_id: closureId, spans: closureSpans, ...closureBody } = closure;
    if (!Array.isArray(closureSpans) || closure.schema_version !== 'SOURCE_CLOSURE/V1'
      || producerContentId(closure.schema_version, closureBody) !== closureId) fail('CLOSURE_IDENTITY_MISMATCH');
    const ids = [...(closure.operative_span_ids || []), ...(closure.chapeau_span_ids || []),
      ...(closure.definition_span_ids || []), ...(closure.cross_reference_span_ids || []), closure.full_section_span_id];
    if (!ids.length || ids.some(id => !spanMap.has(id)) || closureSpans.some(span => !spanMap.has(span.span_id)
      || canonicalJson(spanMap.get(span.span_id)) !== canonicalJson(span))) fail('CLOSURE_SOURCE_MISSING');
    const allIds = closureSpans.map(span => span.span_id);
    if (new Set(allIds).size !== allIds.length || ids.some(id => !allIds.includes(id))) fail('CLOSURE_SOURCE_MISSING');
    if (closure.sec_mapping?.canonical_text_sha256 !== source.canonical_text_sha256
      || closure.sec_mapping?.retrieval_url !== source.retrieval_url) fail('CLOSURE_SOURCE_MISMATCH');
    closureMap.set(closure.source_closure_id, { ...closure, allIds });
  }
  const claims = [], units = new Map(), contexts = new Map(), contextGroups = new Map(), seenFacts = new Set(), seenFamilies = new Set();
  function checkComponents(components, closureIds, seen = new Set()) {
    if (!Array.isArray(components)) fail('COMPONENTS_INVALID');
    for (const component of components) {
      if (!text(component.component_id) || seen.has(component.component_id) || !closureIds.has(component.source_span_id)) fail('COMPONENT_SOURCE_INVALID');
      seen.add(component.component_id);
      const span = spanMap.get(component.source_span_id);
      if (component.start_byte < span.start_byte || component.end_byte > span.end_byte) fail('COMPONENT_SOURCE_INVALID');
      exactSlice(bytes, component.start_byte, component.end_byte, component.text);
      if (component.children !== undefined) checkComponents(component.children, closureIds, seen);
    }
  }
  for (const family of summary.families) {
    if (!text(family.family_key) || seenFamilies.has(family.family_key) || !Array.isArray(family.facts)) fail('FAMILY_INVALID');
    seenFamilies.add(family.family_key);
    for (const fact of family.facts) {
      rejectNonPublished(fact);
      if (!text(fact.review_item_id) || seenFacts.has(fact.review_item_id) || fact.family_key !== family.family_key
        || !text(fact.statement) || !Array.isArray(fact.source_span_ids) || !fact.source_span_ids.length) fail('FACT_INVALID');
      seenFacts.add(fact.review_item_id);
      const closure = closureMap.get(fact.source_closure_id);
      if (!closure || closure.structure_node_id !== fact.structure_node_id) fail('FACT_CLOSURE_MISMATCH');
      const closureIds = new Set(closure.allIds);
      if (fact.source_span_ids.some(id => !closureIds.has(id))) fail('FACT_SOURCE_MISSING');
      if (fact.components !== undefined) checkComponents(fact.components, closureIds);
      const evidence = [...new Set(fact.source_span_ids)];
      const contextIds = [...new Set([closure.full_section_span_id, ...(closure.chapeau_span_ids || []),
        ...(closure.definition_span_ids || []), ...(closure.cross_reference_span_ids || [])])];
      if (!contextGroups.has(closure.source_closure_id)) contextGroups.set(closure.source_closure_id,
        { source_closure_id: closure.source_closure_id, context_span_ids: contextIds });
      for (const contextId of contextIds) if (!contexts.has(contextId)) {
        const context = spanMap.get(contextId);
        contexts.set(contextId, { kind: context.kind || 'SOURCE_CONTEXT', node_occurrence_id: contextId,
          text: context.exact_text, start_byte: context.start_byte, end_byte: context.end_byte });
      }
      for (const id of evidence) {
        const span = spanMap.get(id);
        if (!units.has(id)) units.set(id, { node_occurrence_id: id, heading_or_reference: fact.section_reference || closure.section_reference || 'Agreement provision',
          document_order: span.start_byte, text: span.exact_text, start_byte: span.start_byte, end_byte: span.end_byte,
          text_sha256: sha256(span.exact_text), context_spans: [], context_group_ids: [] });
        const unit = units.get(id);
        if (!unit.context_group_ids.includes(closure.source_closure_id)) unit.context_group_ids.push(closure.source_closure_id);
      }
      const claimId = producerContentId('CORPUS_PUBLISHED_CLAIM/V1', { release_id: release.release_id, review_item_id: fact.review_item_id });
      const limit = typeof fact.limitation?.text === 'string' && fact.limitation.text.trim() ? fact.limitation.text : null;
      claims.push({ claim_occurrence_id: claimId, claim_revision_id: claimId, family_key: fact.family_key,
        classification_levels: [{ level: 'FAMILY', value: fact.family_key },
          { level: 'PROVISION_TYPE', value: fact.headline?.label || fact.subtype_key || fact.fact_type || fact.family_key }],
        section_reference: fact.section_reference || closure.section_reference || null,
        state: { review_state: 'NORMAL', producer_state: 'PUBLISHED', producer_release_id: release.release_id },
        limitation: limit ? clone(fact.limitation) : null,
        fields: [{ field_key: 'ACCEPTED_STATEMENT', label: 'Provision', fact_state: 'PRESENT', rendered_value: fact.statement,
          typed_value: fact.canonical_value ?? null }, ...(fact.components || []).map((component, ordinal) => ({
          field_key: `COMPONENT_${ordinal}`, label: component.label || component.kind, fact_state: 'PRESENT',
          rendered_value: component.text, typed_value: component.value ?? null,
          evidence_spans: [{ source_unit_id: component.source_span_id, start_byte: component.start_byte, end_byte: component.end_byte }] }))],
        source: { node_occurrence_ids: evidence, spans: evidence.map(id => ({ ...clone(spanMap.get(id)), node_occurrence_id: id })) },
        producer_fact: clone(fact), producer_context_diagnostics: clone(closure.context_diagnostics || {}) });
    }
  }
  const documentId = producerContentId('CORPUS_PUBLISHED_DOCUMENT/V1', { transaction_id: mapping.transaction_id,
    source_document_id: source.source_document_id, release_id: release.release_id });
  return { transactionId: mapping.transaction_id, label: mapping.label, target: mapping.target || null, buyer: mapping.buyer || null,
    href: termsHref(mapping.transaction_id), releaseId: release.release_id,
    packageDigest: producerContentId('CORPUS_PUBLISHED_IMPORT/V1', { release_id: release.release_id, mapping }),
    documents: [{ transaction_id: mapping.transaction_id, deal_key: documentId,
      deal_identity: { issuer_cik: sec.issuer_cik, accession: sec.accession, document_role_key: 'MERGER_AGREEMENT' },
      provenance: { sec_document_name: sec.document_name, producer: 'CORPUS_PRODUCT', source_document_id: source.source_document_id,
        source_url: source.retrieval_url, canonical_text_sha256: source.canonical_text_sha256, release_id: release.release_id,
        run_id: release.run_id, publication_version: release.publication_version, review_version: release.review_version,
        published_at: release.published_at, summary_id: summaryId, current_head: clone(head),
        released_with_warning: release.released_with_warning ?? null, release_warning: clone(release.release_warning ?? null) },
      claims, source_units: [...units.values()].sort((a, b) => a.document_order - b.document_order), source_context_units: [...contexts.values()],
      source_context_groups: [...contextGroups.values()],
      producer_relationships: clone(summary.relationships) }] };
}

function hydrateCorpusUnitContext(document, unit) {
  const groups = new Set(unit.context_group_ids || []);
  const ids = new Set([...(unit.context_span_ids || []), ...(document.source_context_groups || [])
    .filter(group => groups.has(group.source_closure_id)).flatMap(group => group.context_span_ids)]);
  ids.delete(unit.node_occurrence_id);
  return { ...unit, context_spans: [...(unit.context_spans || []), ...(document.source_context_units || [])
    .filter(context => ids.has(context.node_occurrence_id))] };
}

module.exports = { convertCorpusPublishedRelease, hydrateCorpusUnitContext, producerContentId };
