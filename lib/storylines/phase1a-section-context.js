const { contentId } = require('./phase0-analysis');
const { createStructuralGroupId } = require('./background-section-source');
const { STRUCTURAL_RANGE_COLLECTION_VERSION, STRUCTURAL_RANGE_COLLECTION_VERSION_V2 }
  = require('./process-structural-range-profiles');
const { sha256 } = require('./utf8-coordinates');
const { isDeepStrictEqual } = require('node:util');

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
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
      byUnit.set(row.source_unit_id, row);
    }
    const paragraphs = new Map();
    result.unit_provenance = units.map((unit) => {
      const row = byUnit.get(unit.source_unit_id);
      const ref = row?.paragraph_ref;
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
      const projected = { source_unit_id: unit.source_unit_id, paragraph_ref: clone(ref) };
      if ([STRUCTURAL_RANGE_COLLECTION_VERSION, STRUCTURAL_RANGE_COLLECTION_VERSION_V2]
        .includes(section.collection_version)) {
        const rangeRef = row.range_ref;
        const range = section.ranges?.find((candidate) => candidate.range_id === rangeRef?.range_id);
        const first = range?.source_unit_ids?.[0] === unit.source_unit_id;
        const preceding = section.exclusions?.filter((candidate) => candidate.end_byte === range?.start_byte)
          .map((candidate) => candidate.exclusion_id) || [];
        const heading = range?.structural_provenance?.start_boundary;
        const expectedHeading = heading && {
          label: heading.label,
          start_byte: heading.canonical_start_byte,
          end_byte: heading.canonical_end_byte,
          text_sha256: sha256(canonicalBytes.subarray(heading.canonical_start_byte, heading.canonical_end_byte))
        };
        if (!exactKeys(rangeRef, ['range_id', 'range_key', 'scope_role', 'structural_heading',
          'noncontiguous_with_prior_selected_range', 'preceding_exclusion_ids'])
          || !range || rangeRef.range_key !== range.range_key || rangeRef.scope_role !== range.scope_role
          || !isDeepStrictEqual(rangeRef.structural_heading, expectedHeading)
          || rangeRef.noncontiguous_with_prior_selected_range !== (first && preceding.length > 0)
          || JSON.stringify(rangeRef.preceding_exclusion_ids) !== JSON.stringify(first ? preceding : [])) {
          throw new Error('ORDERED_SECTION_RANGE_PROVENANCE_INVALID');
        }
        projected.range_ref = clone(rangeRef);
        if (section.collection_version === STRUCTURAL_RANGE_COLLECTION_VERSION_V2) {
          const groupRef = row.structural_group_ref;
          const group = section.structural_groups?.find(candidate =>
            candidate.structural_group_id === groupRef?.structural_group_id);
          const member = group?.members.find(candidate => candidate.source_unit_id === unit.source_unit_id);
          if (!exactKeys(groupRef, ['structural_group_id', 'group_member_index', 'group_member_count'])
            || !member || groupRef.group_member_index !== member.group_member_index
            || groupRef.group_member_count !== member.group_member_count) {
            throw new Error('ORDERED_SECTION_STRUCTURAL_GROUP_PROVENANCE_INVALID');
          }
          projected.structural_group_ref = clone(groupRef);
        }
      }
      return projected;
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

function validateStructuralSegments(segments, startByte, endByte, canonicalBytes) {
  if (!Array.isArray(segments)
    || segments.some((segment) => !['heading', 'separator', 'furniture'].includes(segment.kind)
      || !Number.isSafeInteger(segment.start_byte) || !Number.isSafeInteger(segment.end_byte)
      || segment.start_byte < startByte || segment.end_byte > endByte
      || segment.end_byte <= segment.start_byte || typeof segment.text_sha256 !== 'string')) {
    throw new Error('ORDERED_SECTION_STRUCTURAL_SEGMENTS_INVALID');
  }
  const ordered = segments.map(clone)
    .sort((left, right) => left.start_byte - right.start_byte || left.end_byte - right.end_byte);
  if (ordered.some((segment) => sha256(canonicalBytes.subarray(segment.start_byte, segment.end_byte))
    !== segment.text_sha256)) throw new Error('ORDERED_SECTION_STRUCTURAL_SEGMENT_BYTES_MISMATCH');
  return ordered;
}

function accountRange(startByte, endByte, units, structuralSegments) {
  const accounted = [
    ...units.map((unit) => ({ kind: 'source_unit', start_byte: unit.start_byte, end_byte: unit.end_byte })),
    ...structuralSegments
  ].sort((left, right) => left.start_byte - right.start_byte || left.end_byte - right.end_byte);
  let cursor = startByte;
  for (const segment of accounted) {
    if (segment.start_byte !== cursor) throw new Error(segment.start_byte < cursor
      ? 'ORDERED_SECTION_SEGMENTS_OVERLAP' : 'ORDERED_SECTION_BYTES_UNACCOUNTED');
    cursor = segment.end_byte;
  }
  if (cursor !== endByte) throw new Error('ORDERED_SECTION_BYTES_UNACCOUNTED');
}

function validateRangeStructuralProvenance(range, canonicalBytes) {
  const provenance = range.structural_provenance;
  const backgroundProse = range.scope_role === 'BACKGROUND'
    && provenance?.locator_version === 'pinned-structural-range-background-prose/1.0.0';
  if (!exactKeys(provenance, ['locator_version', 'start_boundary', 'end_boundary'])
    || provenance.locator_version !== 'pinned-structural-range/1.1.0' && !backgroundProse) {
    throw new Error('ORDERED_SECTION_RANGE_STRUCTURAL_PROVENANCE_INVALID');
  }
  for (const [key, expectedStart, allowedKinds] of [
    ['start_boundary', range.start_byte,
      range.scope_role === 'SUPPLEMENT_SIGNING_CONTEXT' || backgroundProse
        ? ['PROSE_BLOCK'] : ['HEADING']],
    ['end_boundary', range.end_byte, ['HEADING', 'PROSE_BLOCK']]
  ]) {
    const boundary = provenance[key];
    if (!exactKeys(boundary, ['boundary_kind', 'label', 'canonical_start_byte', 'canonical_end_byte',
      'raw_start_byte', 'raw_end_byte', 'tag_name', 'structural_signature', 'named_anchor'])
      || !allowedKinds.includes(boundary.boundary_kind)
      || typeof boundary.label !== 'string' || !boundary.label
      || !Number.isSafeInteger(boundary.canonical_start_byte)
      || !Number.isSafeInteger(boundary.canonical_end_byte)
      || boundary.canonical_start_byte !== expectedStart
      || boundary.canonical_end_byte <= boundary.canonical_start_byte
      || boundary.canonical_end_byte > canonicalBytes.length
      || !Number.isSafeInteger(boundary.raw_start_byte) || !Number.isSafeInteger(boundary.raw_end_byte)
      || boundary.raw_start_byte < 0 || boundary.raw_end_byte <= boundary.raw_start_byte
      || typeof boundary.tag_name !== 'string' || !boundary.tag_name
      || typeof boundary.structural_signature !== 'string' || !boundary.structural_signature
      || (boundary.named_anchor !== null
        && (typeof boundary.named_anchor !== 'string' || !boundary.named_anchor))
      || canonicalBytes.subarray(boundary.canonical_start_byte, boundary.canonical_end_byte)
        .toString('utf8').trim() !== boundary.label) {
      throw new Error('ORDERED_SECTION_RANGE_STRUCTURAL_PROVENANCE_INVALID');
    }
  }
  if (provenance.start_boundary.label !== range.start_heading) {
    throw new Error('ORDERED_SECTION_RANGE_STRUCTURAL_PROVENANCE_INVALID');
  }
}

function validateOrderedSectionStructuralGroupProjection({ collection_version: collectionVersion,
  document_id: documentId, source_unit_ids: sourceUnitIds, structural_groups: suppliedGroups,
  unit_provenance: unitProvenance, units } = {}) {
  if (collectionVersion !== STRUCTURAL_RANGE_COLLECTION_VERSION_V2
    || !Array.isArray(units) || units.length === 0
    || new Set(units.map(unit => unit?.source_unit_id)).size !== units.length
    || !Array.isArray(sourceUnitIds)
    || !Array.isArray(suppliedGroups) || suppliedGroups.length === 0
    || !Array.isArray(unitProvenance)
    || unitProvenance.length !== units.length
    || new Set(unitProvenance.map(row => row?.source_unit_id)).size !== unitProvenance.length) {
    throw new Error('ORDERED_SECTION_STRUCTURAL_GROUPS_INVALID');
  }
  if (JSON.stringify(sourceUnitIds) !== JSON.stringify(units.map(unit => unit.source_unit_id))) {
    throw new Error('ORDERED_SECTION_STRUCTURAL_GROUP_ORDER_INVALID');
  }
  if (units.some(unit => unit.document_id !== documentId)
    || units.some(unit => !Number.isSafeInteger(unit.start_byte)
      || !Number.isSafeInteger(unit.end_byte)
      || unit.start_byte < 0 || unit.end_byte <= unit.start_byte)
    || unitProvenance.some(row => !units.some(unit => unit.source_unit_id === row.source_unit_id))) {
    throw new Error('ORDERED_SECTION_STRUCTURAL_GROUPS_INVALID');
  }
  const canonicalUnits = [...units].sort((left, right) => left.start_byte - right.start_byte
    || left.end_byte - right.end_byte || left.source_unit_id.localeCompare(right.source_unit_id));
  if (canonicalUnits.some((unit, index) => index > 0
    && canonicalUnits[index - 1].end_byte > unit.start_byte)) {
    throw new Error('ORDERED_SECTION_STRUCTURAL_GROUP_ORDER_INVALID');
  }
  if (JSON.stringify(units.map(unit => unit.source_unit_id))
    !== JSON.stringify(canonicalUnits.map(unit => unit.source_unit_id))) {
    throw new Error('ORDERED_SECTION_STRUCTURAL_GROUP_ORDER_INVALID');
  }
  const sourceById = new Map(units.map(unit => [unit.source_unit_id, unit]));
  const provenanceById = new Map(unitProvenance.map(row => [row.source_unit_id, row]));
  const paragraphs = new Map();
  const groupByParagraph = new Map();
  for (const unit of units) {
    const ref = provenanceById.get(unit.source_unit_id)?.paragraph_ref;
    if (!exactKeys(ref, ['paragraph_id', 'start_byte', 'end_byte', 'fragment_index',
      'fragment_count', 'text_kind'])
      || typeof ref.paragraph_id !== 'string' || !ref.paragraph_id
      || !Number.isSafeInteger(ref.start_byte) || !Number.isSafeInteger(ref.end_byte)
      || ref.start_byte < 0 || ref.end_byte <= ref.start_byte
      || ref.start_byte > unit.start_byte || ref.end_byte < unit.end_byte
      || !Number.isSafeInteger(ref.fragment_index) || !Number.isSafeInteger(ref.fragment_count)
      || ref.fragment_index < 0 || ref.fragment_count < 1 || ref.fragment_index >= ref.fragment_count
      || !['heading', 'paragraph'].includes(ref.text_kind)) {
      throw new Error('ORDERED_SECTION_STRUCTURAL_GROUP_PROVENANCE_INVALID');
    }
    const siblings = paragraphs.get(ref.paragraph_id) || [];
    siblings.push({ unit, ref });
    paragraphs.set(ref.paragraph_id, siblings);
  }
  for (const siblings of paragraphs.values()) {
    const first = siblings[0].ref;
    let cursor = first.start_byte;
    if (siblings.length !== first.fragment_count) {
      throw new Error('ORDERED_SECTION_STRUCTURAL_GROUP_PROVENANCE_INVALID');
    }
    siblings.forEach(({ unit, ref }, index) => {
      if (ref.start_byte !== first.start_byte || ref.end_byte !== first.end_byte
        || ref.fragment_count !== first.fragment_count || ref.fragment_index !== index
        || ref.text_kind !== first.text_kind || unit.start_byte !== cursor) {
        throw new Error('ORDERED_SECTION_STRUCTURAL_GROUP_PROVENANCE_INVALID');
      }
      cursor = unit.end_byte;
    });
    if (cursor !== first.end_byte) {
      throw new Error('ORDERED_SECTION_STRUCTURAL_GROUP_PROVENANCE_INVALID');
    }
  }
  const seenGroups = new Set();
  const seenMembers = new Set();
  const structuralGroups = suppliedGroups.map((group) => {
    if (!exactKeys(group, ['structural_group_id', 'schema', 'document_id', 'group_kind',
      'group_tag_name', 'group_raw_start_byte', 'group_raw_end_byte',
      'group_structural_signature', 'members'])
      || group.schema !== 'storylines-source-unit-structural-group/1.0.0'
      || group.document_id !== documentId
      || !['TABLE_ROW', 'LIST_ITEM', 'BLOCK'].includes(group.group_kind)
      || typeof group.group_tag_name !== 'string' || !group.group_tag_name
      || (group.group_kind === 'TABLE_ROW') !== (group.group_tag_name === 'tr')
      || (group.group_kind === 'LIST_ITEM') !== (group.group_tag_name === 'li')
      || (group.group_kind === 'BLOCK' && ['tr', 'li'].includes(group.group_tag_name))
      || !Number.isSafeInteger(group.group_raw_start_byte)
      || !Number.isSafeInteger(group.group_raw_end_byte)
      || group.group_raw_start_byte < 0 || group.group_raw_end_byte <= group.group_raw_start_byte
      || typeof group.group_structural_signature !== 'string' || !group.group_structural_signature
      || !Array.isArray(group.members) || group.members.length === 0
      || seenGroups.has(group.structural_group_id)) {
      throw new Error('ORDERED_SECTION_STRUCTURAL_GROUPS_INVALID');
    }
    const members = group.members.map((member, index) => {
      const unit = sourceById.get(member?.source_unit_id);
      const paragraph = provenanceById.get(member?.source_unit_id)?.paragraph_ref;
      if (!exactKeys(member, ['source_unit_id', 'start_byte', 'end_byte', 'text_sha256',
        'paragraph_id', 'paragraph_fragment_index', 'paragraph_fragment_count',
        'group_member_index', 'group_member_count'])
        || !unit || seenMembers.has(member.source_unit_id)
        || member.start_byte !== unit.start_byte || member.end_byte !== unit.end_byte
        || member.text_sha256 !== unit.text_sha256
        || member.paragraph_id !== paragraph?.paragraph_id
        || member.paragraph_fragment_index !== paragraph?.fragment_index
        || member.paragraph_fragment_count !== paragraph?.fragment_count
        || member.group_member_index !== index || member.group_member_count !== group.members.length) {
        throw new Error('ORDERED_SECTION_STRUCTURAL_GROUP_MEMBERS_INVALID');
      }
      seenMembers.add(member.source_unit_id);
      return clone(member);
    });
    const memberPositions = members.map(member => sourceUnitIds.indexOf(member.source_unit_id));
    if (memberPositions.some((position, index) => position < 0
      || index > 0 && position !== memberPositions[index - 1] + 1)) {
      throw new Error('ORDERED_SECTION_STRUCTURAL_GROUP_MEMBERS_INVALID');
    }
    const body = Object.fromEntries(Object.entries(group)
      .filter(([key]) => key !== 'structural_group_id'));
    if (group.structural_group_id !== createStructuralGroupId(body)) {
      throw new Error('ORDERED_SECTION_STRUCTURAL_GROUP_ID_MISMATCH');
    }
    seenGroups.add(group.structural_group_id);
    return { structural_group_id: group.structural_group_id, ...clone(body) };
  });
  if (seenMembers.size !== units.length || units.some(unit => !seenMembers.has(unit.source_unit_id))) {
    throw new Error('ORDERED_SECTION_STRUCTURAL_GROUP_COVERAGE_INVALID');
  }
  if (JSON.stringify(structuralGroups.flatMap(group => group.members
    .map(member => member.source_unit_id))) !== JSON.stringify(units.map(unit => unit.source_unit_id))) {
    throw new Error('ORDERED_SECTION_STRUCTURAL_GROUP_ORDER_INVALID');
  }
  for (const unit of units) {
    const row = provenanceById.get(unit.source_unit_id);
    const ref = row?.structural_group_ref;
    const group = structuralGroups.find(candidate => candidate.structural_group_id === ref?.structural_group_id);
    const member = group?.members.find(candidate => candidate.source_unit_id === unit.source_unit_id);
    if (!exactKeys(ref, ['structural_group_id', 'group_member_index', 'group_member_count'])
      || !member || ref.group_member_index !== member.group_member_index
      || ref.group_member_count !== member.group_member_count) {
      throw new Error('ORDERED_SECTION_STRUCTURAL_GROUP_PROVENANCE_INVALID');
    }
    const paragraphId = row.paragraph_ref.paragraph_id;
    const priorGroupId = groupByParagraph.get(paragraphId);
    if (priorGroupId && priorGroupId !== group.structural_group_id) {
      throw new Error('ORDERED_SECTION_STRUCTURAL_GROUP_PROVENANCE_INVALID');
    }
    groupByParagraph.set(paragraphId, group.structural_group_id);
  }
  return structuralGroups;
}

function validateRangeCollection(section, units, canonicalBytes) {
  const grouped = section?.collection_version === STRUCTURAL_RANGE_COLLECTION_VERSION_V2;
  const supported = section?.collection_version === STRUCTURAL_RANGE_COLLECTION_VERSION || grouped;
  if (!exactKeys(section, ['section_id', 'collection_version', 'selection_profile_id',
    'selection_profile_version', 'selection_profile_digest', 'document_id', 'start_byte', 'end_byte',
    'ranges', 'exclusions', 'source_unit_ids', 'unit_provenance', ...(grouped ? ['structural_groups'] : [])])
    || !supported
    || typeof section.selection_profile_id !== 'string' || !section.selection_profile_id
    || typeof section.selection_profile_version !== 'string' || !section.selection_profile_version
    || typeof section.selection_profile_digest !== 'string'
    || !Array.isArray(section.ranges) || section.ranges.length === 0
    || !Array.isArray(section.exclusions)) throw new Error('ORDERED_SECTION_RANGE_COLLECTION_INVALID');
  const sourceIds = new Set(units.map((unit) => unit.source_unit_id));
  let structuralGroups = [];
  if (grouped) {
    structuralGroups = validateOrderedSectionStructuralGroupProjection({
      collection_version: section.collection_version, document_id: section.document_id,
      source_unit_ids: section.source_unit_ids, structural_groups: section.structural_groups,
      unit_provenance: section.unit_provenance, units
    });
  }
  const rangeIds = new Set();
  const selectedRanges = section.ranges.map((range) => {
    if (!exactKeys(range, ['range_id', 'document_id', 'range_key', 'scope_role', 'start_byte',
      'end_byte', 'text_sha256', 'start_heading', 'source_unit_ids', 'structural_segments',
      'structural_provenance', ...(grouped ? ['structural_group_ids'] : [])])
      || range.document_id !== section.document_id
      || typeof range.range_id !== 'string' || !range.range_id || rangeIds.has(range.range_id)
      || typeof range.range_key !== 'string' || !range.range_key
      || !['BACKGROUND', 'BOARD_RECOMMENDATION_REASONS', 'ADVISER_GENERAL_DISCLOSURE', 'PROJECTION_INTRODUCTION',
        'DISCLOSED_INTEREST_INTRODUCTION', 'SUPPLEMENT_SIGNING_CONTEXT',
        'SUPPLEMENT_UPDATE'].includes(range.scope_role)
      || !Number.isSafeInteger(range.start_byte) || !Number.isSafeInteger(range.end_byte)
      || range.start_byte < section.start_byte || range.end_byte > section.end_byte
      || range.end_byte <= range.start_byte
      || sha256(canonicalBytes.subarray(range.start_byte, range.end_byte)) !== range.text_sha256
      || !Array.isArray(range.source_unit_ids) || range.source_unit_ids.length === 0
      || new Set(range.source_unit_ids).size !== range.source_unit_ids.length
      || range.source_unit_ids.some((id) => !sourceIds.has(id))) {
      throw new Error('ORDERED_SECTION_SELECTED_RANGE_INVALID');
    }
    if (grouped) {
      const expectedGroupIds = structuralGroups.filter(group => group.members.every(member =>
        range.source_unit_ids.includes(member.source_unit_id))).map(group => group.structural_group_id);
      if (!Array.isArray(range.structural_group_ids)
        || JSON.stringify(range.structural_group_ids) !== JSON.stringify(expectedGroupIds)
        || expectedGroupIds.some(groupId => {
          const group = structuralGroups.find(candidate => candidate.structural_group_id === groupId);
          return group.members.some(member => !range.source_unit_ids.includes(member.source_unit_id));
        })) {
        throw new Error('ORDERED_SECTION_SELECTED_RANGE_GROUPS_INVALID');
      }
      const assignedIds = new Set(expectedGroupIds.flatMap(groupId => structuralGroups
        .find(group => group.structural_group_id === groupId).members.map(member => member.source_unit_id)));
      if (assignedIds.size !== range.source_unit_ids.length
        || range.source_unit_ids.some(id => !assignedIds.has(id))) {
        throw new Error('ORDERED_SECTION_SELECTED_RANGE_GROUPS_INVALID');
      }
    }
    rangeIds.add(range.range_id);
    const rangeUnits = units.filter((unit) => unit.start_byte >= range.start_byte && unit.end_byte <= range.end_byte);
    if (JSON.stringify(rangeUnits.map((unit) => unit.source_unit_id)) !== JSON.stringify(range.source_unit_ids)) {
      throw new Error('ORDERED_SECTION_SELECTED_RANGE_UNITS_INVALID');
    }
    const structuralSegments = validateStructuralSegments(range.structural_segments,
      range.start_byte, range.end_byte, canonicalBytes);
    accountRange(range.start_byte, range.end_byte, rangeUnits, structuralSegments);
    validateRangeStructuralProvenance(range, canonicalBytes);
    const body = {
      document_id: range.document_id,
      range_key: range.range_key,
      scope_role: range.scope_role,
      start_byte: range.start_byte,
      end_byte: range.end_byte,
      text_sha256: range.text_sha256,
      start_heading: range.start_heading,
      source_unit_ids: [...range.source_unit_ids],
      structural_segments: structuralSegments,
      structural_provenance: clone(range.structural_provenance),
      ...(grouped ? { structural_group_ids: [...range.structural_group_ids] } : {})
    };
    if (range.range_id !== contentId('structural-range', body)) {
      throw new Error('ORDERED_SECTION_SELECTED_RANGE_ID_MISMATCH');
    }
    return { range_id: range.range_id, ...body };
  });
  const exclusionIds = new Set();
  const exclusions = section.exclusions.map((exclusion) => {
    if (!exactKeys(exclusion, ['exclusion_id', 'document_id', 'start_byte', 'end_byte',
      'text_sha256', 'classification', 'opening_heading'])
      || exclusion.document_id !== section.document_id
      || typeof exclusion.exclusion_id !== 'string' || !exclusion.exclusion_id
      || exclusionIds.has(exclusion.exclusion_id)
      || exclusion.classification !== 'SUBSTANTIVE_NOT_SELECTED'
      || !Number.isSafeInteger(exclusion.start_byte) || !Number.isSafeInteger(exclusion.end_byte)
      || exclusion.start_byte < section.start_byte || exclusion.end_byte > section.end_byte
      || exclusion.end_byte <= exclusion.start_byte
      || sha256(canonicalBytes.subarray(exclusion.start_byte, exclusion.end_byte)) !== exclusion.text_sha256
      || units.some((unit) => unit.start_byte < exclusion.end_byte && unit.end_byte > exclusion.start_byte)) {
      throw new Error('ORDERED_SECTION_EXCLUSION_INVALID');
    }
    const body = Object.fromEntries(Object.entries(exclusion).filter(([key]) => key !== 'exclusion_id'));
    if (exclusion.exclusion_id !== contentId('structural-range-exclusion', body)) {
      throw new Error('ORDERED_SECTION_EXCLUSION_ID_MISMATCH');
    }
    exclusionIds.add(exclusion.exclusion_id);
    return clone(exclusion);
  });
  const envelope = [
    ...selectedRanges.map((range) => ({ kind: 'selected', ...range })),
    ...exclusions.map((exclusion) => ({ kind: 'excluded', ...exclusion }))
  ].sort((left, right) => left.start_byte - right.start_byte || left.end_byte - right.end_byte);
  let cursor = section.start_byte;
  for (const item of envelope) {
    if (item.start_byte !== cursor) throw new Error(item.start_byte < cursor
      ? 'ORDERED_SECTION_RANGE_COLLECTION_OVERLAP' : 'ORDERED_SECTION_RANGE_COLLECTION_GAP');
    cursor = item.end_byte;
  }
  if (cursor !== section.end_byte) throw new Error('ORDERED_SECTION_RANGE_COLLECTION_GAP');
  const sectionBody = Object.fromEntries(Object.entries(section).filter(([key]) => key !== 'section_id'));
  if (section.section_id !== contentId('ordered-structural-range-collection', sectionBody)) {
    throw new Error('ORDERED_SECTION_RANGE_COLLECTION_ID_MISMATCH');
  }
  return {
    collection_version: section.collection_version,
    selection_profile_id: section.selection_profile_id,
    selection_profile_version: section.selection_profile_version,
    selection_profile_digest: section.selection_profile_digest,
    ranges: selectedRanges,
    exclusions,
    ...(grouped ? { structural_groups: structuralGroups } : {}),
    source_scope: {
      state: 'SELECTED_RANGES_ONLY',
      whole_document_complete: false,
      selected_range_ids: selectedRanges.map((range) => range.range_id),
      excluded_range_ids: exclusions.map((exclusion) => exclusion.exclusion_id)
    }
  };
}

function buildOrderedSectionManifest({ admission, admissionSetId, orderedSection,
  priorSourceEvidence = null }) {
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
  const rangeCollection = orderedSection.collection_version == null ? null
    : validateRangeCollection(orderedSection, units, canonicalBytes);
  const structuralSegments = rangeCollection ? null : validateStructuralSegments(orderedSection.structural_segments,
    orderedSection.start_byte, orderedSection.end_byte, canonicalBytes);
  if (!rangeCollection) accountRange(orderedSection.start_byte, orderedSection.end_byte, units, structuralSegments);
  const body = {
    mode: 'ordered-section-v1',
    admission_set_id: admissionSetId,
    document_id: orderedSection.document_id,
    section_id: orderedSection.section_id,
    start_byte: orderedSection.start_byte,
    end_byte: orderedSection.end_byte,
    ...(rangeCollection ? rangeCollection : { structural_segments: structuralSegments }),
    ...sectionProvenance(orderedSection, units, canonicalBytes),
    units: units.map((unit, sequenceIndex) => ({
      source_unit_id: unit.source_unit_id,
      document_id: unit.document_id,
      start_byte: unit.start_byte,
      end_byte: unit.end_byte,
      sequence_index: sequenceIndex,
      text_sha256: unit.text_sha256
    })),
    ...(priorSourceEvidence ? { prior_source_evidence: clone(priorSourceEvidence) } : {})
  };
  return { section_manifest_id: contentId('ordered-section-manifest', body), ...body };
}

function contextItems(manifest, unitResults, nextSequenceIndex, referenceEligibilityVersion) {
  if (referenceEligibilityVersion !== undefined && referenceEligibilityVersion !== '1.0.0') {
    throw new Error('PROPOSAL_REFERENCE_ELIGIBILITY_VERSION_INVALID');
  }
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
        supporting_evidence: clone(candidate.supporting_evidence || []),
        ...(referenceEligibilityVersion && candidate.concept_id === 'bid.proposal' ? {
          reference_eligibility: require('./phase2-checked-proposal-response-profile')
            .createProposalReferenceEligibility(candidate)
        } : {})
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
  selectorVersion = 'ordered-section-context/1.0.0', replayRanking = null, referenceEligibilityVersion, sourceUnits, originalUnitResults }) {
  if ((sourceUnits !== undefined || originalUnitResults !== undefined) && selectorVersion !== 'ordered-section-context/3.2.0') {
    throw new Error('RECENT_MEETING_SOURCE_INPUT_UNSUPPORTED');
  }
  if (['ordered-section-context/3.0.0', 'ordered-section-context/3.1.0', 'ordered-section-context/3.2.0'].includes(selectorVersion)
    && manifest.collection_version !== undefined) throw new Error('DEPENDENCY_CONTEXT_RANGE_UNSUPPORTED');
  if (replayRanking && selectorVersion !== 'ordered-section-context/2.0.0') {
    throw new Error('PREFIX_REPLAY_SELECTOR_UNSUPPORTED');
  }
  if (replayRanking) require('./source-prefix-replay').assertSourcePrefixReplayRanking(
    replayRanking, manifest.section_manifest_id, nextSequenceIndex);
  if (['ordered-section-context/2.0.0', 'ordered-section-context/3.0.0', 'ordered-section-context/3.1.0', 'ordered-section-context/3.2.0', 'ordered-structural-range-context/1.0.0'].includes(selectorVersion)) {
    if (selectorVersion === 'ordered-structural-range-context/1.0.0'
      && manifest.collection_version !== STRUCTURAL_RANGE_COLLECTION_VERSION) {
      throw new Error('ORDERED_RANGE_CONTEXT_COLLECTION_REQUIRED');
    }
    return reconstructRecentContext({ manifest, unitResults, nextSequenceIndex, limits, currentUnit,
      selectorVersion, replayRanking, referenceEligibilityVersion, sourceUnits, originalUnitResults });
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
  const allItems = contextItems(manifest, unitResults, nextSequenceIndex, referenceEligibilityVersion);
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
    if (value.length > text.length) return score;
    const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const matches = new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, 'iu').test(text);
    return matches ? Math.max(score, value.length) : score;
  }, 0);
}

function contextEvidenceRecords(items) {
  return items.flatMap((item) => {
    const primary = item.evidence?.evidence_span_id ? [item.evidence] : [];
    return [...primary, ...(item.supporting_evidence || [])];
  });
}

function buildRangeEvidenceScopeIndex({ manifest, evidenceRecords, anchorSourceUnitIds }) {
  if (manifest?.collection_version !== STRUCTURAL_RANGE_COLLECTION_VERSION) {
    throw new Error('ORDERED_RANGE_EVIDENCE_SCOPE_COLLECTION_REQUIRED');
  }
  if (!Array.isArray(evidenceRecords) || !Array.isArray(anchorSourceUnitIds)
    || anchorSourceUnitIds.length === 0) throw new Error('ORDERED_RANGE_EVIDENCE_SCOPE_INVALID');
  const unitById = new Map(manifest.units.map((unit) => [unit.source_unit_id, unit]));
  const rangeByUnit = new Map((manifest.unit_provenance || [])
    .filter((row) => row.range_ref).map((row) => [row.source_unit_id, row.range_ref]));
  const priorEvidenceById = new Map((manifest.prior_source_evidence?.sources || [])
    .map((row) => row.evidence).filter((evidence) => evidence?.evidence_span_id)
    .map((evidence) => [evidence.evidence_span_id, evidence]));
  const anchors = [...new Set(anchorSourceUnitIds)].map((sourceUnitId) => {
    const unit = unitById.get(sourceUnitId);
    const rangeRef = rangeByUnit.get(sourceUnitId);
    if (!unit || !rangeRef) throw new Error('ORDERED_RANGE_EVIDENCE_SCOPE_INVALID');
    return { unit, rangeRef };
  }).sort((left, right) => left.unit.sequence_index - right.unit.sequence_index
    || left.unit.source_unit_id.localeCompare(right.unit.source_unit_id));
  const evidenceById = new Map();
  for (const evidence of evidenceRecords) {
    if (!evidence || typeof evidence.evidence_span_id !== 'string' || !evidence.evidence_span_id
      || typeof evidence.source_unit_id !== 'string' || !evidence.source_unit_id) {
      throw new Error('ORDERED_RANGE_EVIDENCE_SCOPE_INVALID');
    }
    const existing = evidenceById.get(evidence.evidence_span_id);
    if (existing && existing.source_unit_id !== evidence.source_unit_id) {
      throw new Error('ORDERED_RANGE_EVIDENCE_SCOPE_CONFLICT');
    }
    evidenceById.set(evidence.evidence_span_id, evidence);
  }
  return [...evidenceById.values()].sort((left, right) =>
    left.evidence_span_id.localeCompare(right.evidence_span_id)).flatMap((evidence) => {
    const evidenceUnit = unitById.get(evidence.source_unit_id);
    const evidenceRange = rangeByUnit.get(evidence.source_unit_id);
    if (!evidenceUnit || !evidenceRange) {
      const priorEvidence = priorEvidenceById.get(evidence.evidence_span_id);
      if (!priorEvidence || !isDeepStrictEqual(priorEvidence, evidence)) {
        throw new Error('ORDERED_RANGE_EVIDENCE_SCOPE_INVALID');
      }
      return [];
    }
    return [{
      evidence_span_id: evidence.evidence_span_id,
      source_unit_id: evidence.source_unit_id,
      range_ref: clone(evidenceRange),
      anchor_scopes: anchors.map(({ unit: anchorUnit, rangeRef: anchorRange }) => {
        const low = Math.min(evidenceUnit.end_byte, anchorUnit.end_byte);
        const high = Math.max(evidenceUnit.start_byte, anchorUnit.start_byte);
        const crossed = evidenceUnit.source_unit_id === anchorUnit.source_unit_id ? [] : manifest.exclusions
          .filter((row) => row.start_byte >= low && row.end_byte <= high)
          .map((row) => row.exclusion_id);
        return {
          anchor_source_unit_id: anchorUnit.source_unit_id,
          sequence_relation: evidenceUnit.sequence_index < anchorUnit.sequence_index
            ? 'BEFORE' : evidenceUnit.sequence_index > anchorUnit.sequence_index ? 'AFTER' : 'SAME',
          selected_range_relation: evidenceRange.range_id === anchorRange.range_id ? 'SAME_RANGE' : 'CROSS_RANGE',
          crossed_exclusion_ids: crossed
        };
      })
    }];
  });
}

function checkedDependencyGroup(item, items) {
  const group = new Map();
  const visiting = new Set();
  function visit(row) {
    if (row.kind !== 'candidate') return group.set(row.unresolved_reference_id, row);
    if (visiting.has(row.candidate_id)) throw new Error('DEPENDENCY_CYCLE');
    if (group.has(row.candidate_id)) return;
    if (items.filter(x => x.candidate_id === row.candidate_id).length !== 1) throw new Error('DEPENDENCY_AMBIGUOUS');
    visiting.add(row.candidate_id);
    function scan(value) {
      if (!value || typeof value !== 'object') return;
      if (['CANDIDATE', 'PRIOR_CONTEXT', 'SOURCE_ANCHOR'].includes(value.kind)) {
        const anchor = value.kind === 'SOURCE_ANCHOR';
        const keys = anchor ? ['kind', 'concept_id', 'document_id', 'source_unit_id', 'evidence_span_id']
          : ['kind', 'candidate_id', 'concept_id', 'evidence_span_id'];
        if (Object.keys(value).length !== keys.length || keys.some(key => typeof value[key] !== 'string' || !value[key])) {
          throw new Error('DEPENDENCY_REFERENCE_INVALID');
        }
        const matches = items.filter(target => target.kind === 'candidate'
          && (anchor ? target.source_unit_id === value.source_unit_id
            && target.evidence.document_id === value.document_id : target.candidate_id === value.candidate_id)
          && target.concept_id === value.concept_id && target.evidence_span_id === value.evidence_span_id);
        if (matches.length !== 1) throw new Error(matches.length ? 'DEPENDENCY_AMBIGUOUS' : 'DEPENDENCY_UNAVAILABLE');
        visit(matches[0]);
        return;
      }
      for (const child of Object.values(value)) scan(child);
    }
    scan(row.value);
    visiting.delete(row.candidate_id);
    group.set(row.candidate_id, row);
  }
  visit(item);
  return [...group.values()];
}

function reconstructRecentContext({ manifest, unitResults, nextSequenceIndex, limits, currentUnit,
  selectorVersion = 'ordered-section-context/2.0.0', replayRanking = null, referenceEligibilityVersion, sourceUnits, originalUnitResults }) {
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
  const items = contextItems(manifest, unitResults, nextSequenceIndex, referenceEligibilityVersion);
  let recentMeetingSource = null;
  if (selectorVersion === 'ordered-section-context/3.2.0') {
    if (originalUnitResults !== undefined) {
      for (const unit of priorUnits) {
        const original = originalUnitResults?.[unit.source_unit_id];
        if (!original || !Array.isArray(original.candidates)
          || !isDeepStrictEqual({ ...original, candidates: original.candidates.filter(candidate =>
            !candidate.disposition_reason?.startsWith('REPORTED_OCCURRENCE_UNVERIFIED:')) },
          unitResults[unit.source_unit_id])) throw new Error('RECENT_MEETING_ORIGINAL_RESULTS_MISMATCH');
      }
    }
    if (!Array.isArray(sourceUnits) || sourceUnits.length !== manifest.units.length) {
      throw new Error('RECENT_MEETING_SOURCE_INPUT_REQUIRED');
    }
    for (const [index, unit] of manifest.units.entries()) {
      const source = sourceUnits[index];
      if (!source || ['source_unit_id', 'document_id', 'start_byte', 'end_byte', 'text_sha256']
        .some(key => source[key] !== unit[key]) || typeof source.text !== 'string'
        || Buffer.byteLength(source.text, 'utf8') !== unit.end_byte - unit.start_byte
        || sha256(Buffer.from(source.text, 'utf8')) !== unit.text_sha256) {
        throw new Error('RECENT_MEETING_SOURCE_BINDING_MISMATCH');
      }
    }
    for (let index = nextSequenceIndex - 1; index >= 0; index -= 1) {
      const text = sourceUnits[index].text.replace(/\u200b/g, '').trim();
      const result = (originalUnitResults || unitResults)[sourceUnits[index].source_unit_id];
      if (/^(?:\d+|TABLE OF CONTENTS)$/u.test(text)
        && result.candidates.length === 0 && (result.unresolved_references || []).length === 0) continue;
      recentMeetingSource = sourceUnits[index].source_unit_id;
      break;
    }
  }
  const identity = item => item.candidate_id || item.unresolved_reference_id;
  const rankIdentity = replayRanking ? item => require('./source-prefix-replay').sourcePrefixReplayRankIdentity(
    replayRanking, manifest.section_manifest_id, nextSequenceIndex, item) : identity;
  const paragraphByUnit = new Map((manifest.unit_provenance || [])
    .map(row => [row.source_unit_id, row.paragraph_ref.paragraph_id]));
  const rangeByUnit = new Map((manifest.unit_provenance || [])
    .filter((row) => row.range_ref).map((row) => [row.source_unit_id, row.range_ref]));
  const rangeAware = selectorVersion === 'ordered-structural-range-context/1.0.0';
  const currentRange = rangeByUnit.get(manifestUnit?.source_unit_id);
  const unitById = new Map(manifest.units.map((unit) => [unit.source_unit_id, unit]));
  function projectContextItem(item) {
    const projected = clone(item);
    if (!rangeAware) return projected;
    const itemRange = rangeByUnit.get(item.source_unit_id);
    const itemUnit = unitById.get(item.source_unit_id);
    const current = manifestUnit;
    const crossed = manifest.exclusions.filter((row) => itemUnit && current
      && row.start_byte >= itemUnit.end_byte && row.end_byte <= current.start_byte)
      .map((row) => row.exclusion_id);
    projected.context_scope = itemRange?.range_id === currentRange?.range_id
      ? 'CONTIGUOUS_PRIOR_CONTEXT' : 'NONCONTIGUOUS_PRIOR_RANGE_CONTEXT';
    projected.crossed_exclusion_ids = crossed;
    return projected;
  }
  const currentParagraph = paragraphByUnit.get(manifestUnit?.source_unit_id);
  const sameParagraph = item => currentParagraph != null
    && paragraphByUnit.get(item.source_unit_id) === currentParagraph;
  const unresolved = item => item.kind === 'unresolved_reference' && item.state !== 'RESOLVED';
  const immediatePreceding = item => rangeAware && item.sequence_index === nextSequenceIndex - 1;
  const mandatory = item => unresolved(item) || sameParagraph(item) || immediatePreceding(item);
  const scored = items.map(item => ({ item, score: contextMatchScore(item, currentUnit?.text || '') }));
  scored.sort((a, b) => (rangeAware
    ? Number(immediatePreceding(b.item)) - Number(immediatePreceding(a.item))
      || Number(sameParagraph(b.item)) - Number(sameParagraph(a.item))
      || Number(unresolved(b.item)) - Number(unresolved(a.item))
    : Number(unresolved(b.item)) - Number(unresolved(a.item))
      || Number(sameParagraph(b.item)) - Number(sameParagraph(a.item)))
    || b.score - a.score || b.item.sequence_index - a.item.sequence_index || rankIdentity(a.item).localeCompare(rankIdentity(b.item)));
  const recentMeetingIds = new Set();
  if (['ordered-section-context/3.1.0', 'ordered-section-context/3.2.0'].includes(selectorVersion)) {
    const protectedRows = scored.filter(row => mandatory(row.item));
    const rest = scored.filter(row => !mandatory(row.item));
    const offerRelevant = row => typeof row.item.value?.bidder === 'string'
      && !/^(?:the\s+)?(?:company|target|buyer|bidder)$/iu.test(row.item.value.bidder.trim())
      && contextMatchScore({ value: { bidder: row.item.value.bidder } }, currentUnit?.text || '') > 0;
    const recentOwners = selectorVersion === 'ordered-section-context/3.2.0' ? rest.filter(row =>
      row.item.concept_id === 'meeting.occurrence' && row.item.source_unit_id === recentMeetingSource) : [];
    for (const row of recentOwners) recentMeetingIds.add(identity(row.item));
    const seeds = [...recentOwners, ...['bid.proposal', 'meeting.occurrence'].map(concept => rest.find(row =>
      row.item.concept_id === concept && (concept === 'bid.proposal' ? offerRelevant(row) : row.score > 0))).filter(Boolean)];
    scored.splice(0, scored.length, ...protectedRows, ...seeds, ...rest.filter(row => !seeds.includes(row)));
  }
  const included = [];
  const omitted = [];
  const dependencyAware = ['ordered-section-context/3.0.0', 'ordered-section-context/3.1.0', 'ordered-section-context/3.2.0'].includes(selectorVersion);
  const dependencyRefusals = [];
  const staticContextItemCount = manifest.prior_source_evidence?.sources?.length || 0;
  const dynamicContextItemLimit = Math.max(0, limits.max_context_items - staticContextItemCount);
  const checkpointId = `section-context-checkpoint:${'0'.repeat(64)}`;
  function packetFor(rows) {
    const projected = rows.map(projectContextItem);
    return { context_checkpoint_id: checkpointId,
      candidates: projected.filter(item => item.kind === 'candidate'),
      unresolved_references: projected.filter(item => item.kind === 'unresolved_reference'),
      ...(manifest.prior_source_evidence
        ? { prior_source_evidence: clone(manifest.prior_source_evidence) } : {}),
      ...(rangeAware && manifestUnit ? { evidence_scope_index: buildRangeEvidenceScopeIndex({
        manifest,
        evidenceRecords: contextEvidenceRecords(rows),
        anchorSourceUnitIds: [manifestUnit.source_unit_id]
      }) } : {}),
      delivery_summary: { state: 'DEGRADED', omitted_item_count: items.length,
        omitted_item_digest: contentId('ordered-context-omissions', []), mandatory_items_omitted: items.length } };
  }
  for (const { item } of scored) {
    if (dependencyAware && included.some(row => identity(row) === identity(item))) continue;
    let additions = [item];
    if (dependencyAware) {
      try {
        additions = checkedDependencyGroup(item, items)
          .filter(row => !included.some(existing => identity(existing) === identity(row)));
      } catch (error) {
        if (recentMeetingIds.has(identity(item))) throw error;
        dependencyRefusals.push({ item_id: identity(item), reason: error.message });
        continue;
      }
    }
    if (included.length + additions.length <= dynamicContextItemLimit
      && utf8Length(packetFor([...included, ...additions])) <= limits.max_context_bytes) {
      included.push(...additions);
    } else if (recentMeetingIds.has(identity(item))) throw new Error('RECENT_MEETING_CONTEXT_BOUND_EXCEEDED');
    else if (dependencyAware) dependencyRefusals.push({ item_id: identity(item), reason: 'DEPENDENCY_GROUP_EXCEEDS_BOUND' });
    else omitted.push(item);
  }
  if (dependencyAware) omitted.push(...items.filter(item => !included.some(row => identity(row) === identity(item))));
  const omissionIds = omitted.map(identity).sort();
  const mandatoryOmissions = omitted.filter(mandatory).length;
  const summary = { state: mandatoryOmissions > 0 ? 'DEGRADED' : omitted.length > 0 ? 'BOUNDED' : 'FULL',
    omitted_item_count: omitted.length, omitted_item_digest: contentId('ordered-context-omissions', omissionIds),
    mandatory_items_omitted: mandatoryOmissions };
  const checkpointBody = {
    section_manifest_id: manifest.section_manifest_id,
    reducer_version: selectorVersion,
    next_sequence_index: nextSequenceIndex,
    current_source_unit_id: manifestUnit?.source_unit_id || null,
    current_source_unit_digest: manifestUnit?.text_sha256 || null,
    prior_result_count: priorUnits.length,
    prior_result_digest: contentId('ordered-section-prior-results', priorUnits.map(unit => ({
      source_unit_id: unit.source_unit_id, result_digest: contentId('ordered-section-unit-result', unitResults[unit.source_unit_id]) }))),
    included_item_count: included.length,
    included_item_digest: contentId('ordered-context-included', included.map(projectContextItem)),
    context_delivery: summary,
    ...(dependencyAware ? { dependency_group_refusal_count: dependencyRefusals.length,
      dependency_group_refusal_digest: contentId('dependency-group-refusals', dependencyRefusals) } : {}),
    ...(manifest.prior_source_evidence ? {
      prior_source_evidence_digest: contentId('prior-source-evidence', manifest.prior_source_evidence)
    } : {}),
    ...(rangeAware ? {
      collection_version: manifest.collection_version,
      current_range_ref: clone(currentRange || null),
      source_scope_digest: contentId('ordered-range-source-scope', manifest.source_scope)
    } : {})
  };
  const checkpoint = { context_checkpoint_id: contentId('section-context-checkpoint', checkpointBody), ...checkpointBody };
  const packet = { ...packetFor(included), context_checkpoint_id: checkpoint.context_checkpoint_id, delivery_summary: summary };
  if (utf8Length(packet) > limits.max_context_bytes) throw new Error('CONTEXT_PACKET_ENVELOPE_EXCEEDS_BOUND');
  return { checkpoint, packet, overflow: [],
    ...(dependencyAware ? { dependency_group_refusals: dependencyRefusals } : {}) };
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
  buildRangeEvidenceScopeIndex,
  buildReconciliationBatches,
  rankReconciliationEvidence,
  reconstructSectionContext,
  validateOrderedSectionStructuralGroupProjection
};
