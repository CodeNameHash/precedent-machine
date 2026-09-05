const { contentId } = require('./phase0-analysis');
const { sha256 } = require('./utf8-coordinates');

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function utf8Length(value) {
  return Buffer.byteLength(JSON.stringify(value), 'utf8');
}

function sectionProvenance(section, units, canonicalBytes) {
  const result = {};
  if (section.structural_provenance != null) {
    const provenance = section.structural_provenance;
    if (typeof provenance.locator_version !== 'string' || !provenance.locator_version) {
      throw new Error('ORDERED_SECTION_PROVENANCE_INVALID');
    }
    for (const key of ['start_heading', 'end_heading']) {
      const heading = provenance[key];
      if (!heading || !Number.isSafeInteger(heading.canonical_start_byte)
        || !Number.isSafeInteger(heading.canonical_end_byte)
        || heading.canonical_start_byte < 0 || heading.canonical_end_byte > canonicalBytes.length
        || heading.canonical_end_byte <= heading.canonical_start_byte
        || canonicalBytes.subarray(heading.canonical_start_byte, heading.canonical_end_byte).toString('utf8').trim() !== heading.label
        || heading.canonical_start_byte !== (key === 'start_heading' ? section.start_byte : section.end_byte)) {
        throw new Error('ORDERED_SECTION_HEADING_PROVENANCE_INVALID');
      }
    }
    result.structural_provenance = clone(provenance);
  }
  if (section.unit_provenance != null) {
    if (!Array.isArray(section.unit_provenance) || section.unit_provenance.length !== units.length) {
      throw new Error('ORDERED_SECTION_UNIT_PROVENANCE_INVALID');
    }
    const byUnit = new Map();
    for (const row of section.unit_provenance) {
      if (!row || byUnit.has(row.source_unit_id)) throw new Error('ORDERED_SECTION_UNIT_PROVENANCE_INVALID');
      byUnit.set(row.source_unit_id, row.paragraph_ref);
    }
    const paragraphs = new Map();
    result.unit_provenance = units.map((unit) => {
      const ref = byUnit.get(unit.source_unit_id);
      if (!ref || typeof ref.paragraph_id !== 'string' || !ref.paragraph_id
        || !Number.isSafeInteger(ref.start_byte) || !Number.isSafeInteger(ref.end_byte)
        || ref.start_byte < section.start_byte || ref.end_byte > section.end_byte
        || ref.start_byte > unit.start_byte || ref.end_byte < unit.end_byte
        || !Number.isSafeInteger(ref.fragment_index) || !Number.isSafeInteger(ref.fragment_count)
        || ref.fragment_index < 0 || ref.fragment_count < 1 || ref.fragment_index >= ref.fragment_count
        || !['heading', 'paragraph'].includes(ref.text_kind)) {
        throw new Error('ORDERED_SECTION_PARAGRAPH_PROVENANCE_INVALID');
      }
      const siblings = paragraphs.get(ref.paragraph_id) || [];
      siblings.push({ unit, ref });
      paragraphs.set(ref.paragraph_id, siblings);
      return { source_unit_id: unit.source_unit_id, paragraph_ref: clone(ref) };
    });
    for (const siblings of paragraphs.values()) {
      const first = siblings[0].ref;
      let cursor = first.start_byte;
      if (siblings.length !== first.fragment_count) throw new Error('ORDERED_SECTION_PARAGRAPH_FRAGMENTS_INCOMPLETE');
      siblings.forEach(({ unit, ref }, index) => {
        if (ref.start_byte !== first.start_byte || ref.end_byte !== first.end_byte
          || ref.fragment_count !== first.fragment_count || ref.fragment_index !== index || unit.start_byte !== cursor
          || ref.text_kind !== first.text_kind) {
          throw new Error('ORDERED_SECTION_PARAGRAPH_FRAGMENTS_INVALID');
        }
        cursor = unit.end_byte;
      });
      if (cursor !== first.end_byte) throw new Error('ORDERED_SECTION_PARAGRAPH_FRAGMENTS_INCOMPLETE');
    }
  }
  return result;
}

function buildOrderedSectionManifest({ admission, admissionSetId, orderedSection }) {
  if (!orderedSection || typeof orderedSection !== 'object' || Array.isArray(orderedSection)) {
    throw new Error('ORDERED_SECTION_REQUIRED');
  }
  for (const field of ['section_id', 'document_id']) {
    if (typeof orderedSection[field] !== 'string' || orderedSection[field].length === 0) {
      throw new Error(`ORDERED_SECTION_${field.toUpperCase()}_REQUIRED`);
    }
  }
  if (!Number.isSafeInteger(orderedSection.start_byte) || !Number.isSafeInteger(orderedSection.end_byte)
    || orderedSection.start_byte < 0 || orderedSection.end_byte <= orderedSection.start_byte) {
    throw new Error('ORDERED_SECTION_RANGE_INVALID');
  }
  const document = admission.documents.find((row) => row.document_id === orderedSection.document_id);
  if (!document) throw new Error('ORDERED_SECTION_DOCUMENT_NOT_ADMITTED');
  const canonicalBytes = admission.documentBytes?.get(orderedSection.document_id);
  if (!canonicalBytes || orderedSection.end_byte > canonicalBytes.length) throw new Error('ORDERED_SECTION_RANGE_INVALID');
  if (!Array.isArray(orderedSection.source_unit_ids) || orderedSection.source_unit_ids.length === 0
    || orderedSection.source_unit_ids.some((id) => typeof id !== 'string' || id.length === 0)
    || new Set(orderedSection.source_unit_ids).size !== orderedSection.source_unit_ids.length) {
    throw new Error('ORDERED_SECTION_SOURCE_UNIT_IDS_INVALID');
  }
  const selectedIds = new Set(orderedSection.source_unit_ids);
  const selected = admission.sourceUnits.filter((unit) => selectedIds.has(unit.source_unit_id));
  if (selected.length !== selectedIds.size) throw new Error('ORDERED_SECTION_SOURCE_UNIT_NOT_ADMITTED');
  if (selected.some((unit) => unit.document_id !== orderedSection.document_id
    || unit.start_byte < orderedSection.start_byte || unit.end_byte > orderedSection.end_byte)) {
    throw new Error('ORDERED_SECTION_SOURCE_UNIT_OUTSIDE_BOUNDS');
  }
  const intersecting = admission.sourceUnits.filter((unit) => unit.document_id === orderedSection.document_id
    && unit.start_byte < orderedSection.end_byte && unit.end_byte > orderedSection.start_byte);
  if (intersecting.some((unit) => !selectedIds.has(unit.source_unit_id))) {
    throw new Error('ORDERED_SECTION_MANIFEST_INCOMPLETE');
  }
  const units = selected
    .sort((left, right) => left.start_byte - right.start_byte || left.source_unit_id.localeCompare(right.source_unit_id));
  if (units.length === 0) throw new Error('ORDERED_SECTION_HAS_NO_UNITS');
  if (!Array.isArray(orderedSection.structural_segments)
    || orderedSection.structural_segments.some((segment) => !['heading', 'separator', 'furniture'].includes(segment.kind)
      || !Number.isSafeInteger(segment.start_byte) || !Number.isSafeInteger(segment.end_byte)
      || segment.start_byte < orderedSection.start_byte || segment.end_byte > orderedSection.end_byte
      || segment.end_byte <= segment.start_byte || typeof segment.text_sha256 !== 'string')) {
    throw new Error('ORDERED_SECTION_STRUCTURAL_SEGMENTS_INVALID');
  }
  const structuralSegments = orderedSection.structural_segments.map(clone)
    .sort((left, right) => left.start_byte - right.start_byte || left.end_byte - right.end_byte);
  if (structuralSegments.some((segment) => sha256(canonicalBytes.subarray(segment.start_byte, segment.end_byte))
    !== segment.text_sha256)) throw new Error('ORDERED_SECTION_STRUCTURAL_SEGMENT_BYTES_MISMATCH');
  const accounted = [
    ...units.map((unit) => ({ kind: 'source_unit', start_byte: unit.start_byte, end_byte: unit.end_byte })),
    ...structuralSegments
  ].sort((left, right) => left.start_byte - right.start_byte || left.end_byte - right.end_byte);
  let cursor = orderedSection.start_byte;
  for (const segment of accounted) {
    if (segment.start_byte !== cursor) throw new Error(segment.start_byte < cursor
      ? 'ORDERED_SECTION_SEGMENTS_OVERLAP' : 'ORDERED_SECTION_BYTES_UNACCOUNTED');
    cursor = segment.end_byte;
  }
  if (cursor !== orderedSection.end_byte) throw new Error('ORDERED_SECTION_BYTES_UNACCOUNTED');
  const body = {
    mode: 'ordered-section-v1',
    admission_set_id: admissionSetId,
    document_id: orderedSection.document_id,
    section_id: orderedSection.section_id,
    start_byte: orderedSection.start_byte,
    end_byte: orderedSection.end_byte,
    structural_segments: structuralSegments,
    ...sectionProvenance(orderedSection, units, canonicalBytes),
    units: units.map((unit, sequenceIndex) => ({
      source_unit_id: unit.source_unit_id,
      document_id: unit.document_id,
      start_byte: unit.start_byte,
      end_byte: unit.end_byte,
      sequence_index: sequenceIndex,
      text_sha256: unit.text_sha256
    }))
  };
  return { section_manifest_id: contentId('ordered-section-manifest', body), ...body };
}

function contextItems(manifest, unitResults, nextSequenceIndex) {
  const items = [];
  for (const unit of manifest.units.filter((row) => row.sequence_index < nextSequenceIndex)) {
    const result = unitResults[unit.source_unit_id];
    for (const candidate of result?.candidates || []) {
      if (candidate.evidence?.verification_state !== 'EXACT_UNIQUE_MATCH') continue;
      items.push({
        kind: 'candidate',
        sequence_index: unit.sequence_index,
        candidate_id: candidate.candidate_id,
        concept_id: candidate.concept_id,
        value: clone(candidate.value),
        source_unit_id: candidate.source_unit_id,
        evidence_span_id: candidate.evidence.evidence_span_id,
        quotation: candidate.evidence.quotation,
        evidence: clone(candidate.evidence),
        field_evidence: clone(candidate.field_evidence || {}),
        supporting_evidence: clone(candidate.supporting_evidence || [])
      });
    }
    for (const reference of result?.unresolved_references || []) {
      items.push({ kind: 'unresolved_reference', sequence_index: unit.sequence_index, ...clone(reference) });
    }
  }
  return items.sort((left, right) => left.sequence_index - right.sequence_index
    || left.kind.localeCompare(right.kind)
    || (left.candidate_id || left.unresolved_reference_id).localeCompare(right.candidate_id || right.unresolved_reference_id));
}

function reconstructSectionContext({ manifest, unitResults, nextSequenceIndex, limits, currentUnit,
  selectorVersion = 'ordered-section-context/1.0.0' }) {
  if (selectorVersion === 'ordered-section-context/2.0.0') {
    return reconstructRecentContext({ manifest, unitResults, nextSequenceIndex, limits, currentUnit });
  }
  if (selectorVersion !== 'ordered-section-context/1.0.0') throw new Error('ORDERED_CONTEXT_SELECTOR_UNSUPPORTED');
  if (!Number.isInteger(nextSequenceIndex) || nextSequenceIndex < 0 || nextSequenceIndex > manifest.units.length) {
    throw new Error('ORDERED_SECTION_SEQUENCE_INVALID');
  }
  const priorUnits = manifest.units.filter((unit) => unit.sequence_index < nextSequenceIndex);
  if (priorUnits.some((unit) => !unitResults[unit.source_unit_id])) throw new Error('ORDERED_SECTION_PRIOR_RESULT_MISSING');
  const priorResultDigests = priorUnits.map((unit) => ({
    source_unit_id: unit.source_unit_id,
    sequence_index: unit.sequence_index,
    result_digest: contentId('ordered-section-unit-result', unitResults[unit.source_unit_id])
  }));
  const allItems = contextItems(manifest, unitResults, nextSequenceIndex);
  const included = [];
  const overflow = [];
  let usedBytes = 0;
  for (const item of allItems) {
    const itemBytes = utf8Length(item);
    const reason = included.length >= limits.max_context_items
      ? 'ITEM_LIMIT'
      : usedBytes + itemBytes > limits.max_context_bytes ? 'BYTE_LIMIT' : null;
    if (reason) {
      const body = {
        section_manifest_id: manifest.section_manifest_id,
        next_sequence_index: nextSequenceIndex,
        kind: item.kind,
        source_unit_id: item.source_unit_id,
        item_id: item.candidate_id || item.unresolved_reference_id,
        reason
      };
      overflow.push({ context_overflow_id: contentId('context-overflow', body), ...body, state: 'UNRESOLVED' });
    } else {
      included.push(item);
      usedBytes += itemBytes;
    }
  }
  function overflowFor(item, reason) {
    const body = {
      section_manifest_id: manifest.section_manifest_id,
      next_sequence_index: nextSequenceIndex,
      kind: item.kind,
      source_unit_id: item.source_unit_id,
      item_id: item.candidate_id || item.unresolved_reference_id,
      reason
    };
    return { context_overflow_id: contentId('context-overflow', body), ...body, state: 'UNRESOLVED' };
  }
  let provisionalPacket = {
    candidates: included.filter((item) => item.kind === 'candidate'),
    unresolved_references: included.filter((item) => item.kind === 'unresolved_reference'),
    overflow_summary: { count: overflow.length, state: overflow.length === 0 ? 'NONE' : 'UNRESOLVED',
      digest: contentId('context-overflow-set', overflow.map((item) => item.context_overflow_id)) }
  };
  const checkpointIdPlaceholder = `section-context-checkpoint:${'0'.repeat(64)}`;
  while (utf8Length({ context_checkpoint_id: checkpointIdPlaceholder, ...provisionalPacket })
    > limits.max_context_bytes && included.length > 0) {
    overflow.push(overflowFor(included.pop(), 'PACKET_BYTE_LIMIT'));
    provisionalPacket = {
      candidates: included.filter((item) => item.kind === 'candidate'),
      unresolved_references: included.filter((item) => item.kind === 'unresolved_reference'),
      overflow_summary: { count: overflow.length, state: 'UNRESOLVED',
        digest: contentId('context-overflow-set', overflow.map((item) => item.context_overflow_id)) }
    };
  }
  if (utf8Length({ context_checkpoint_id: checkpointIdPlaceholder, ...provisionalPacket })
    > limits.max_context_bytes) throw new Error('CONTEXT_PACKET_ENVELOPE_EXCEEDS_BOUND');
  const checkpointBody = {
    section_manifest_id: manifest.section_manifest_id,
    next_sequence_index: nextSequenceIndex,
    prior_result_count: priorResultDigests.length,
    prior_result_digest: contentId('ordered-section-prior-results', priorResultDigests),
    unresolved_reference_count: allItems.filter((item) => item.kind === 'unresolved_reference').length,
    unresolved_reference_digest: contentId('ordered-section-unresolved-references', allItems
      .filter((item) => item.kind === 'unresolved_reference').map((item) => item.unresolved_reference_id)),
    context_overflow_count: overflow.length,
    context_overflow_digest: contentId('context-overflow-set', overflow.map((item) => item.context_overflow_id)),
    reducer_version: 'ordered-section-context/1.0.0'
  };
  const checkpoint = { context_checkpoint_id: contentId('section-context-checkpoint', checkpointBody), ...checkpointBody };
  return {
    checkpoint,
    packet: {
      context_checkpoint_id: checkpoint.context_checkpoint_id,
      candidates: provisionalPacket.candidates.map(clone),
      unresolved_references: provisionalPacket.unresolved_references.map(clone),
      overflow_summary: provisionalPacket.overflow_summary
    },
    overflow
  };
}

function contextMatchScore(item, text) {
  const fields = Object.entries(item.value || {}).filter(([key, value]) =>
    /label|alias|name|bidder|target|actor|referent/.test(key) && typeof value === 'string' && value.length >= 4);
  return fields.reduce((score, [, value]) => {
    const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const matches = new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, 'iu').test(text);
    return matches ? Math.max(score, value.length) : score;
  }, 0);
}

function reconstructRecentContext({ manifest, unitResults, nextSequenceIndex, limits, currentUnit }) {
  if (!Number.isSafeInteger(nextSequenceIndex) || nextSequenceIndex < 0 || nextSequenceIndex > manifest.units.length) {
    throw new Error('ORDERED_SECTION_SEQUENCE_INVALID');
  }
  const manifestUnit = manifest.units[nextSequenceIndex];
  if (manifestUnit && (!currentUnit || currentUnit.source_unit_id !== manifestUnit.source_unit_id
    || sha256(Buffer.from(currentUnit.text, 'utf8')) !== manifestUnit.text_sha256)) {
    throw new Error('ORDERED_CONTEXT_CURRENT_UNIT_MISMATCH');
  }
  const priorUnits = manifest.units.filter(unit => unit.sequence_index < nextSequenceIndex);
  if (priorUnits.some(unit => !unitResults[unit.source_unit_id])) throw new Error('ORDERED_SECTION_PRIOR_RESULT_MISSING');
  const items = contextItems(manifest, unitResults, nextSequenceIndex);
  const identity = item => item.candidate_id || item.unresolved_reference_id;
  const paragraphByUnit = new Map((manifest.unit_provenance || [])
    .map(row => [row.source_unit_id, row.paragraph_ref.paragraph_id]));
  const currentParagraph = paragraphByUnit.get(manifestUnit?.source_unit_id);
  const sameParagraph = item => currentParagraph != null
    && paragraphByUnit.get(item.source_unit_id) === currentParagraph;
  const unresolved = item => item.kind === 'unresolved_reference' && item.state !== 'RESOLVED';
  const mandatory = item => unresolved(item) || sameParagraph(item);
  const scored = items.map(item => ({ item, score: contextMatchScore(item, currentUnit?.text || '') }));
  scored.sort((a, b) => Number(unresolved(b.item)) - Number(unresolved(a.item))
    || Number(sameParagraph(b.item)) - Number(sameParagraph(a.item))
    || b.score - a.score || b.item.sequence_index - a.item.sequence_index || identity(a.item).localeCompare(identity(b.item)));
  const included = [];
  const omitted = [];
  const checkpointId = `section-context-checkpoint:${'0'.repeat(64)}`;
  function packetFor(rows) {
    return { context_checkpoint_id: checkpointId,
      candidates: rows.filter(item => item.kind === 'candidate').map(clone),
      unresolved_references: rows.filter(item => item.kind === 'unresolved_reference').map(clone),
      delivery_summary: { state: 'DEGRADED', omitted_item_count: items.length,
        omitted_item_digest: contentId('ordered-context-omissions', []), mandatory_items_omitted: items.length } };
  }
  for (const { item } of scored) {
    if (included.length < limits.max_context_items && utf8Length(packetFor([...included, item])) <= limits.max_context_bytes) {
      included.push(item);
    } else omitted.push(item);
  }
  const omissionIds = omitted.map(identity).sort();
  const mandatoryOmissions = omitted.filter(mandatory).length;
  const summary = { state: mandatoryOmissions > 0 ? 'DEGRADED' : omitted.length > 0 ? 'BOUNDED' : 'FULL',
    omitted_item_count: omitted.length, omitted_item_digest: contentId('ordered-context-omissions', omissionIds),
    mandatory_items_omitted: mandatoryOmissions };
  const checkpointBody = {
    section_manifest_id: manifest.section_manifest_id,
    reducer_version: 'ordered-section-context/2.0.0',
    next_sequence_index: nextSequenceIndex,
    current_source_unit_id: manifestUnit?.source_unit_id || null,
    current_source_unit_digest: manifestUnit?.text_sha256 || null,
    prior_result_count: priorUnits.length,
    prior_result_digest: contentId('ordered-section-prior-results', priorUnits.map(unit => ({
      source_unit_id: unit.source_unit_id, result_digest: contentId('ordered-section-unit-result', unitResults[unit.source_unit_id]) }))),
    included_item_count: included.length,
    included_item_digest: contentId('ordered-context-included', included),
    context_delivery: summary
  };
  const checkpoint = { context_checkpoint_id: contentId('section-context-checkpoint', checkpointBody), ...checkpointBody };
  const packet = { ...packetFor(included), context_checkpoint_id: checkpoint.context_checkpoint_id, delivery_summary: summary };
  if (utf8Length(packet) > limits.max_context_bytes) throw new Error('CONTEXT_PACKET_ENVELOPE_EXCEEDS_BOUND');
  return { checkpoint, packet, overflow: [] };
}

function buildReconciliationBatches({ manifest, unresolvedReferences, overflowRecords, limits }) {
  const work = [
    ...unresolvedReferences.map((row) => ({ ...clone(row), kind: 'unresolved_reference' })),
    ...overflowRecords.map((row) => ({ ...clone(row), kind: 'context_overflow' }))
  ].sort((left, right) => (left.unresolved_reference_id || left.context_overflow_id)
    .localeCompare(right.unresolved_reference_id || right.context_overflow_id));
  const batches = [];
  let current = [];
  let currentBytes = 0;
  for (const item of work) {
    const bytes = utf8Length(item);
    if (bytes > limits.max_reconciliation_batch_bytes) throw new Error('RECONCILIATION_ITEM_EXCEEDS_BOUND');
    if (current.length > 0 && (current.length >= limits.max_reconciliation_batch_items
      || currentBytes + bytes > limits.max_reconciliation_batch_bytes)) {
      batches.push(current);
      current = [];
      currentBytes = 0;
    }
    current.push(item);
    currentBytes += bytes;
  }
  if (current.length > 0) batches.push(current);
  return batches.map((items, batchIndex) => {
    const body = { section_manifest_id: manifest.section_manifest_id, batch_index: batchIndex, items };
    return { reconciliation_batch_id: contentId('section-reconciliation-batch', body), ...body };
  });
}

function rankReconciliationEvidence(evidence, references, sequenceByUnit) {
  if (references.length === 0) return evidence;
  const ranked = references.map(reference => {
    const origin = sequenceByUnit.get(reference.source_unit_id) ?? 0;
    return [...evidence].sort((a, b) => Number(b.candidate_id === reference.related_candidate_id)
      - Number(a.candidate_id === reference.related_candidate_id)
      || contextMatchScore(b, reference.reference_text) - contextMatchScore(a, reference.reference_text)
      || Math.abs((sequenceByUnit.get(a.source_unit_id) ?? 0) - origin)
        - Math.abs((sequenceByUnit.get(b.source_unit_id) ?? 0) - origin)
      || (sequenceByUnit.get(b.source_unit_id) ?? 0) - (sequenceByUnit.get(a.source_unit_id) ?? 0)
      || a.candidate_id.localeCompare(b.candidate_id));
  });
  const selected = new Map();
  for (let index = 0; index < evidence.length; index += 1) {
    for (const rows of ranked) {
      const item = rows[index];
      if (item && !selected.has(item.candidate_id)) selected.set(item.candidate_id, item);
    }
  }
  return [...selected.values()];
}

module.exports = {
  buildOrderedSectionManifest,
  buildReconciliationBatches,
  rankReconciliationEvidence,
  reconstructSectionContext
};
