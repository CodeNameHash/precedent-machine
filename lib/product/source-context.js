'use strict';

const { contentId, sha256Hex, utf8Slice, utf8SliceFromBytes } = require('../canonical-v2/canonical-bytes');
const { validateAgreementStructure } = require('./agreement-structure');

const SOURCE_CLOSURE_VERSION = 'SOURCE_CLOSURE/V1';
const SPAN_VERSION = 'PRODUCT_SOURCE_SPAN/V1';
const INTRO_REFERENCE = /-INTRO$/;

class SourceContextError extends Error {
  constructor(code, detail) {
    super(`${code}: ${detail}`);
    this.name = 'SourceContextError';
    this.code = code;
  }
}

function fail(code, detail) {
  throw new SourceContextError(code, detail);
}

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}

function trimByteRange(bytes, startByte, endByte) {
  let start = startByte;
  let end = endByte;
  while (start < end && /\s/.test(bytes.subarray(start, start + 1).toString('utf8'))) start += 1;
  while (end > start && /\s/.test(bytes.subarray(end - 1, end).toString('utf8'))) end -= 1;
  return { start, end };
}

function makeSpan(sourceDocument, startByte, endByte, kind, nodeId) {
  return spanFromBytes(sourceDocument, Buffer.from(sourceDocument.canonical_text, 'utf8'), startByte, endByte, kind, nodeId);
}

function spanFromBytes(sourceDocument, sourceBytes, startByte, endByte, kind, nodeId) {
  if (!Number.isSafeInteger(startByte) || !Number.isSafeInteger(endByte)
    || startByte < 0 || endByte <= startByte || endByte > sourceBytes.length) {
    fail('SOURCE_SPAN_RANGE', `${kind}:${nodeId}`);
  }
  const selected = sourceBytes.subarray(startByte, endByte);
  const exactText = selected.toString('utf8');
  if (!Buffer.from(exactText, 'utf8').equals(selected)) {
    fail('SOURCE_SPAN_BOUNDARY', `${kind}:${nodeId}`);
  }
  const identity = {
    source_document_id: sourceDocument.source_document_id,
    kind,
    structure_node_id: nodeId,
    coordinate_system: 'UTF8_CANONICAL_TEXT_HALF_OPEN',
    start_byte: startByte,
    end_byte: endByte,
    text_sha256: sha256Hex(selected),
  };
  return deepFreeze({
    schema_version: SPAN_VERSION,
    span_id: contentId(SPAN_VERSION, identity),
    ...identity,
    kind,
    structure_node_id: nodeId,
    exact_text: exactText,
  });
}

function substantiveSections(agreementStructure) {
  return agreementStructure.nodes.filter((node) => node.kind === 'SECTION'
    && typeof node.reference === 'string'
    && !agreementStructure.nodes.some((candidate) => (
      candidate.kind === 'SECTION'
      && candidate.node_id !== node.node_id
      && String(candidate.reference || '').startsWith(`${node.reference}::`)
    )));
}

function enclosingArticleIntroduction(node, nodesById) {
  let current = node;
  const seen = new Set();
  while (current && !seen.has(current.node_id)) {
    seen.add(current.node_id);
    if (current.kind === 'ARTICLE') {
      return [...nodesById.values()].find((candidate) => (
        candidate.kind === 'SECTION'
        && candidate.parent_id === current.node_id
        && INTRO_REFERENCE.test(String(candidate.reference || ''))
      )) || null;
    }
    current = current.parent_id ? nodesById.get(current.parent_id) : null;
  }
  return null;
}

function residualParagraphSpans({ sourceDocument, closure }) {
  const fullSection = closure.spans.find((span) => span.span_id === closure.full_section_span_id);
  if (!fullSection) fail('SOURCE_CLOSURE_FULL_SECTION', closure.source_closure_id);
  const text = fullSection.exact_text;
  const ranges = [];
  const boundary = /\n+/g;
  let start = 0;
  for (const match of text.matchAll(boundary)) {
    if (match.index > start) ranges.push([start, match.index]);
    start = match.index + match[0].length;
  }
  if (start < text.length) ranges.push([start, text.length]);
  const nonEmpty = ranges.filter(([from, to]) => text.slice(from, to).trim().length > 0);
  const blocks = nonEmpty.length > 0 ? nonEmpty : [[0, text.length]];
  const sourceBytes = Buffer.from(sourceDocument.canonical_text, 'utf8');
  let previousEnd = 0;
  let byteOffset = fullSection.start_byte;
  return deepFreeze(blocks.map(([from, to]) => {
    byteOffset += Buffer.byteLength(text.slice(previousEnd, from), 'utf8');
    const blockBytes = Buffer.byteLength(text.slice(from, to), 'utf8');
    const trimmed = trimByteRange(sourceBytes, byteOffset, byteOffset + blockBytes);
    byteOffset += blockBytes;
    previousEnd = to;
    return spanFromBytes(sourceDocument, sourceBytes, trimmed.start, trimmed.end, 'RESIDUAL_PARAGRAPH', closure.structure_node_id);
  }));
}

function sectionTitle(sourceDocument, node) {
  const authoredReference = String(node.reference).replace(/^.*::/, '');
  const firstLine = utf8Slice(sourceDocument.canonical_text, node.span.start_byte, node.span.end_byte)
    .slice(0, 600).split('\n').map((line) => line.trim()).find(Boolean) || node.reference;
  return firstLine.replace(new RegExp(`^(?:Section\\s+)?${authoredReference.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[.\\s:-]*`, 'i'), '').trim()
    || firstLine;
}

function nearestSection(node, nodesById) {
  let current = node;
  const seen = new Set();
  while (current && !seen.has(current.node_id)) {
    seen.add(current.node_id);
    if (current.kind === 'SECTION') return current;
    current = current.parent_id ? nodesById.get(current.parent_id) : null;
  }
  return node;
}

function uniqueNodes(nodes) {
  return [...new Map(nodes.filter(Boolean).map((node) => [node.node_id, node])).values()]
    .sort((left, right) => left.authored_order - right.authored_order);
}

function documentScope(node, nodesById) {
  let current = node;
  const seen = new Set();
  while (current && !seen.has(current.node_id)) {
    seen.add(current.node_id);
    if (/^(?:Exhibit|Annex)-[A-Za-z0-9]+$/.test(String(current.reference || ''))) return current.reference;
    current = current.parent_id ? nodesById.get(current.parent_id) : null;
  }
  return null;
}

function authoredReference(reference) {
  return String(reference || '').replace(/^.*::/, '');
}

function normalizedReference(reference) {
  const parts = String(reference || '').match(/^(\d+)\.(\d+)(.*)$/);
  return parts ? `${parseInt(parts[1], 10)}.${parseInt(parts[2], 10)}${parts[3]}` : String(reference || '');
}

function isAgreementDefinitionsScope(scopeReference, nodesById, sourceBytes) {
  if (!scopeReference) return false;
  const scope = [...nodesById.values()].find((node) => node.reference === scopeReference);
  if (!scope) return false;
  const opening = utf8SliceFromBytes(sourceBytes, scope.span.start_byte, Math.min(scope.span.end_byte, scope.span.start_byte + 1200));
  return /\bCERTAIN DEFINITIONS\b/i.test(opening)
    && /For purposes of this Agreement\s*\(including this Exhibit/i.test(opening);
}

function resolveReferencedNode(nodes, reference, ownerNode, nodesById, crossScopeResolutions, sourceBytes) {
  const ownerScope = documentScope(ownerNode, nodesById);
  let candidate = reference;
  while (candidate) {
    const normalized = normalizedReference(candidate);
    const matches = nodes.filter((node) => normalizedReference(authoredReference(node.reference)) === normalized);
    const localMatches = matches.filter((node) => documentScope(node, nodesById) === ownerScope);
    if (localMatches.length === 1) return localMatches[0];
    const agreementMatches = matches.filter((node) => documentScope(node, nodesById) === null);
    if (localMatches.length === 0 && agreementMatches.length === 1
      && isAgreementDefinitionsScope(ownerScope, nodesById, sourceBytes)) {
      crossScopeResolutions.push(Object.freeze({
        reference: candidate,
        from_scope: ownerScope,
        to_scope: 'MAIN_AGREEMENT',
        target_node_id: agreementMatches[0].node_id,
      }));
      return agreementMatches[0];
    }
    if (localMatches.length === 0 && matches.length === 1) {
      const targetScope = documentScope(matches[0], nodesById);
      if (targetScope !== ownerScope) {
        crossScopeResolutions.push(Object.freeze({
          reference: candidate,
          from_scope: ownerScope || 'MAIN_AGREEMENT',
          to_scope: targetScope || 'MAIN_AGREEMENT',
          target_node_id: matches[0].node_id,
        }));
      }
      return matches[0];
    }
    const shortened = candidate.replace(/\([^()]+\)$/, '');
    if (shortened === candidate) return null;
    candidate = shortened;
  }
  return null;
}

function canonicalCrossScopeReferences(entries) {
  const byIdentity = new Map(entries.map((entry) => (
    [`${entry.reference}:${entry.from_scope}:${entry.to_scope}:${entry.target_node_id}`, entry]
  )));
  return [...byIdentity.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([, entry]) => entry);
}

// Some agreements define the common-share exchange in the introduction and
// use only its name in the conversion clause. Follow the agreement glossary's
// explicit pointer. An exhibit's own recitals and employee equity provisions
// can use the same term for different instruments.
function shareConversionDefinitionSpans(sourceDocument, sourceBytes, structure, nodesById, node, operativeSpans) {
  const conversion = /\beach (?:outstanding Share|Share outstanding)\b[^;\n]*?shall be converted into the right to receive the Merger Consideration\b/i;
  if (!['SECTION', 'LIMB'].includes(node.kind) || documentScope(node, nodesById)) return [];
  // Terns/Merck: "each Share issued and outstanding ... converted into the
  // right to receive the Offer Price (the "Merger Consideration")".
  const tenderConversion = /\beach share( of Company Common Stock)?(?: issued and)? outstanding\b[^;\n]*?converted into the right to receive (?:an amount in cash equal to )?the Offer Price\b/i;
  const offerConversion = operativeSpans.map(span => tenderConversion.exec(span.exact_text)).find(Boolean);
  const needsOfferPrice = Boolean(offerConversion);
  if (!needsOfferPrice && !operativeSpans.some(span => conversion.test(span.exact_text))) return [];

  const firstArticle = structure.nodes.find(candidate => candidate.kind === 'ARTICLE' && candidate.parent_id === structure.root_node_id);
  if (!firstArticle) return [];
  const opening = sourceBytes.subarray(0, firstArticle.span.start_byte).toString('utf8');
  if (needsOfferPrice) {
    // Return the recital's whole tender sentence, including its price-change,
    // interest and tax terms. A duplicate declaration requires review.
    const headers = [...opening.matchAll(/^RECITALS$/gmi)];
    if (headers.length !== 1) return [];
    const startOfRecitals = headers[0].index + headers[0][0].length;
    const recitals = opening.slice(startOfRecitals).split(/^AGREEMENT$/mi, 1)[0];
    // Terns/Merck: "commence a tender offer (as it may be extended ..., the
    // "Offer") ... for $53.00 per share, net to the seller in cash, without
    // interest (such amount, ..., the "Offer Price")": the word "cash" may
    // follow the price rather than precede "tender offer".
    const definitions = [...recitals.matchAll(/^.*\b(?:cash )?tender offer\b[^\n]*?\bto acquire all of the (?:issued and )?outstanding shares of Company Common Stock( \(the [“"]Shares[”"]\))? for \$[\d,]+(?:\.\d+)? per share(?:, net to the seller in cash)?(?:, without interest(?: thereon)?)? \(such amount[^\n]*?[“"]Offer Price[”"]\)[^\n]*$/gmi)];
    if (definitions.length !== 1) return [];
    const match = definitions[0];
    // A bare "Share" in the operative clause needs the recital to name
    // those common shares as the defined Shares.
    if (!offerConversion[1] && !match[1]) return [];
    const start = Buffer.byteLength(opening.slice(0, startOfRecitals + match.index));
    return [spanFromBytes(sourceDocument, sourceBytes, start, start + Buffer.byteLength(match[0]), 'DEFINITION', structure.root_node_id)];
  }
  const headings = [...opening.matchAll(/^INTRODUCTION$/gmi)];
  if (headings.length !== 1) return [];
  const introStart = headings[0].index + headings[0][0].length;
  const introduction = opening.slice(introStart).split(/^AGREEMENT$/mi, 1)[0];
  const exchange = /\beach (?:issued and )?outstanding share of (?:the )?Company Common Stock\b[^;\n]*?shall be converted into the right to receive (\(A\)[^;\n]*?\(B\)[^;\n]*?\(the consideration contemplated by \(A\) and \(B\), together, the [“"]Merger Consideration[”"]\),?)/gi;
  const matches = [...introduction.matchAll(exchange)];
  if (matches.length !== 1) return [];

  const pointers = [];
  for (const exhibit of structure.nodes) {
    if (exhibit.parent_id !== structure.root_node_id || !/^Exhibit-[A-Za-z0-9]+$/.test(exhibit.reference)) continue;
    const text = sourceBytes.subarray(exhibit.span.start_byte, exhibit.span.end_byte).toString('utf8');
    if (!/^EXHIBIT [^\n]+\nCERTAIN DEFINITIONS\nFor purposes of (?:the|this) Agreement \(including this Exhibit/i.test(text)) continue;
    const entries = text.matchAll(/^Merger Consideration\. [“"]Merger Consideration[”"] is defined in the Introduction (?:to|of) the Agreement\.$/gm);
    for (const entry of entries) {
      const start = exhibit.span.start_byte + Buffer.byteLength(text.slice(0, entry.index));
      pointers.push(spanFromBytes(sourceDocument, sourceBytes, start, start + Buffer.byteLength(entry[0]), 'DEFINITION', exhibit.node_id));
    }
  }
  if (pointers.length !== 1) return [];

  const match = matches[0];
  const definition = match[1];
  const from = introStart + match.index + match[0].length - definition.length;
  const start = Buffer.byteLength(opening.slice(0, from));
  return [...pointers, spanFromBytes(sourceDocument, sourceBytes, start, start + Buffer.byteLength(definition), 'DEFINITION', structure.root_node_id)];
}

function buildSourceClosure({ sourceDocument, agreementStructure, nodeId }) {
  if (!sourceDocument || sourceDocument.schema_version !== 'SOURCE_DOCUMENT/V1') {
    fail('SOURCE_DOCUMENT', 'SOURCE_DOCUMENT/V1 is required');
  }
  validateAgreementStructure(agreementStructure, sourceDocument.canonical_text);
  if (agreementStructure.agreement_id !== sourceDocument.source_document_id) {
    fail('SOURCE_STRUCTURE_IDENTITY', 'source and structure do not identify the same agreement');
  }
  const nodesById = new Map(agreementStructure.nodes.map((node) => [node.node_id, node]));
  const node = nodesById.get(nodeId);
  if (!node) fail('SOURCE_NODE', nodeId);
  const section = nearestSection(node, nodesById);
  const children = agreementStructure.nodes.filter((candidate) => candidate.parent_id === node.node_id)
    .sort((left, right) => left.authored_order - right.authored_order);
  const chapeauEnd = children.length > 0 ? children[0].span.start_byte : node.span.end_byte;
  const sourceBytes = Buffer.from(sourceDocument.canonical_text, 'utf8');
  const chapeauRange = trimByteRange(sourceBytes, node.span.start_byte, chapeauEnd);
  const operativeNodes = children.length > 0 ? children : [node];
  const operativeSpans = operativeNodes.map((candidate) => spanFromBytes(
    sourceDocument, sourceBytes,
    candidate.span.start_byte,
    candidate.span.end_byte,
    'OPERATIVE',
    candidate.node_id,
  ));
  const localChapeauSpans = chapeauRange.end > chapeauRange.start
    ? [spanFromBytes(sourceDocument, sourceBytes, chapeauRange.start, chapeauRange.end, 'CHAPEAU', node.node_id)]
    : [];

  const definitions = [];
  const references = [];
  const articleIntroductions = [];
  const crossScopeResolutions = [];
  const unresolvedReferences = new Set();
  const traversed = new Set([section.node_id]);
  const queue = [section];
  const enqueueArticleIntroduction = (candidate) => {
    const introduction = enclosingArticleIntroduction(candidate, nodesById);
    if (!introduction || introduction.node_id === section.node_id) return;
    articleIntroductions.push(introduction);
    if (!traversed.has(introduction.node_id)) {
      traversed.add(introduction.node_id);
      queue.push(introduction);
    }
  };
  enqueueArticleIntroduction(section);
  const maxContextNodes = agreementStructure.nodes.length;
  while (queue.length > 0) {
    const current = queue.shift();
    const currentText = utf8SliceFromBytes(sourceBytes, current.span.start_byte, current.span.end_byte);
    const currentAnnotations = agreementStructure.annotations.filter((annotation) => (
      annotation.span.start_byte >= current.span.start_byte && annotation.span.end_byte <= current.span.end_byte
    ));
    for (const annotation of currentAnnotations.filter((item) => item.kind === 'SECTION_REFERENCE')) {
      // Historical structures include external CFR citations as reference
      // candidates. Require the numbered title immediately before the citation
      // and the express patent-law qualifier afterwards. An unqualified
      // Section with the same number still needs its agreement target.
      const prefix = sourceBytes.subarray(Math.max(0, annotation.start_byte - 24), annotation.start_byte).toString('utf8');
      if (/\b37[ \t]+C\.?F\.?R\.?[ \t]+$/i.test(prefix)
        && /^[ \t]+of U\.S\. patent law\b/i.test(sourceBytes.subarray(annotation.end_byte, annotation.end_byte + 48).toString('utf8'))) continue;
      const annotationOwner = nodesById.get(annotation.owner_node_id) || current;
      const target = resolveReferencedNode(
        agreementStructure.nodes,
        annotation.value,
        annotationOwner,
        nodesById,
        crossScopeResolutions,
        sourceBytes,
      );
      if (!target) {
        unresolvedReferences.add(annotation.value);
        continue;
      }
      const targetSection = nearestSection(target, nodesById);
      references.push(targetSection);
      if (!traversed.has(targetSection.node_id)) {
        traversed.add(targetSection.node_id);
        queue.push(targetSection);
      }
      enqueueArticleIntroduction(targetSection);
    }
    const mentionedDefinitions = agreementStructure.annotations.filter((item) => {
      if (item.kind !== 'DEFINED_TERM'
        || !new RegExp(`\\b${String(item.value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(currentText)) return false;
      const owner = nodesById.get(item.owner_node_id);
      return owner && nearestSection(owner, nodesById).kind === 'SECTION';
    });
    for (const value of new Set(mentionedDefinitions.map((item) => item.value))) {
      const candidates = mentionedDefinitions.filter((item) => item.value === value);
      const currentScope = documentScope(current, nodesById);
      const local = candidates.filter((item) => (
        documentScope(nodesById.get(item.owner_node_id), nodesById) === currentScope
      ));
      const agreementDefinitions = currentScope === null ? candidates.filter((item) => (
        isAgreementDefinitionsScope(
          documentScope(nodesById.get(item.owner_node_id), nodesById),
          nodesById,
          sourceBytes,
        )
      )) : [];
      const selected = local.length > 0 ? local : agreementDefinitions;
      for (const annotation of selected) {
        const definitionSection = nearestSection(nodesById.get(annotation.owner_node_id), nodesById);
        definitions.push(definitionSection);
        if (!traversed.has(definitionSection.node_id)) {
          traversed.add(definitionSection.node_id);
          queue.push(definitionSection);
        }
      }
    }
  }

  const definitionSpans = uniqueNodes(definitions).map((candidate) => spanFromBytes(
    sourceDocument, sourceBytes, candidate.span.start_byte, candidate.span.end_byte, 'DEFINITION', candidate.node_id,
  ));
  definitionSpans.push(...shareConversionDefinitionSpans(sourceDocument, sourceBytes, agreementStructure, nodesById, node, operativeSpans));
  const crossReferenceSpans = uniqueNodes(references).map((candidate) => spanFromBytes(
    sourceDocument, sourceBytes, candidate.span.start_byte, candidate.span.end_byte, 'CROSS_REFERENCE', candidate.node_id,
  ));
  const inheritedChapeauSpans = uniqueNodes(articleIntroductions).map((candidate) => spanFromBytes(
    sourceDocument, sourceBytes, candidate.span.start_byte, candidate.span.end_byte, 'CHAPEAU', candidate.node_id,
  ));
  const chapeauSpans = [...new Map([...localChapeauSpans, ...inheritedChapeauSpans]
    .map((span) => [span.span_id, span])).values()];
  const fullSectionSpan = spanFromBytes(
    sourceDocument, sourceBytes, section.span.start_byte, section.span.end_byte, 'FULL_SECTION', section.node_id,
  );
  const allSpans = [...operativeSpans, ...chapeauSpans, ...definitionSpans, ...crossReferenceSpans, fullSectionSpan];
  const spans = [...new Map(allSpans.map((span) => [span.span_id, span])).values()];
  const body = {
    schema_version: SOURCE_CLOSURE_VERSION,
    source_document_id: sourceDocument.source_document_id,
    structure_node_id: node.node_id,
    section_node_id: section.node_id,
    section_reference: section.reference,
    operative_span_ids: operativeSpans.map((span) => span.span_id),
    chapeau_span_ids: chapeauSpans.map((span) => span.span_id),
    definition_span_ids: definitionSpans.map((span) => span.span_id),
    cross_reference_span_ids: crossReferenceSpans.map((span) => span.span_id),
    full_section_span_id: fullSectionSpan.span_id,
    sec_mapping: {
      retrieval_url: sourceDocument.retrieval_url,
      final_url: sourceDocument.final_url,
      filing_accession: sourceDocument.filing_accession,
      exhibit_filename: sourceDocument.exhibit_filename,
      canonical_text_sha256: sourceDocument.canonical_text_sha256,
      source_map_id: sourceDocument.source_map_id,
      coordinate_system: agreementStructure.coordinate_system,
    },
    context_diagnostics: {
      traversal_complete: queue.length === 0,
      traversed_node_count: traversed.size,
      maximum_context_nodes: maxContextNodes,
      unresolved_section_references: [...unresolvedReferences].sort(),
      cross_scope_section_references: canonicalCrossScopeReferences(crossScopeResolutions),
    },
  };
  return deepFreeze({
    ...body,
    source_closure_id: contentId(SOURCE_CLOSURE_VERSION, body),
    spans,
  });
}

function sourceClosureForModel(closure) {
  const byId = new Map(closure.spans.map((span) => [span.span_id, span]));
  const pick = (ids) => ids.map((id) => {
    const span = byId.get(id);
    return {
      span_id: span.span_id,
      source_document_id: span.source_document_id,
      structure_node_id: span.structure_node_id,
      kind: span.kind,
      start_byte: span.start_byte,
      end_byte: span.end_byte,
      exact_text: span.exact_text,
    };
  });
  return deepFreeze({
    schema_version: closure.schema_version,
    source_closure_id: closure.source_closure_id,
    section_reference: closure.section_reference,
    operative: pick(closure.operative_span_ids),
    chapeau: pick(closure.chapeau_span_ids),
    definitions: pick(closure.definition_span_ids),
    cross_references: pick(closure.cross_reference_span_ids),
    full_section: pick([closure.full_section_span_id])[0],
    sec_mapping: closure.sec_mapping,
    context_diagnostics: closure.context_diagnostics,
  });
}

module.exports = {
  SOURCE_CLOSURE_VERSION,
  SPAN_VERSION,
  SourceContextError,
  buildSourceClosure,
  canonicalCrossScopeReferences,
  makeSpan,
  residualParagraphSpans,
  sectionTitle,
  utf8Slice,
  sourceClosureForModel,
  substantiveSections,
};
