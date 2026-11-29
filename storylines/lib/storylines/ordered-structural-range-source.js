const { createStructuralRangeProjector } = require('./background-section-source');
const { contentId } = require('./phase0-analysis');
const {
  STRUCTURAL_RANGE_COLLECTION_VERSION,
  STRUCTURAL_RANGE_COLLECTION_VERSION_V2,
  STRUCTURAL_RANGE_SELECTION_PROFILE_VERSION
} = require('./process-structural-range-profiles');
const { sha256 } = require('./utf8-coordinates');

const RANGE_ROLES = new Set([
  'BACKGROUND',
  'BOARD_RECOMMENDATION_REASONS',
  'ADVISER_GENERAL_DISCLOSURE',
  'PROJECTION_INTRODUCTION',
  'DISCLOSED_INTEREST_INTRODUCTION',
  'SUPPLEMENT_SIGNING_CONTEXT',
  'SUPPLEMENT_UPDATE'
]);

function fail(code) {
  throw new Error(code);
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}

function validateBoundary(boundary, expectedStart, allowedKinds) {
  if (!exactKeys(boundary, ['boundary_kind', 'label', 'canonical_start_byte', 'canonical_end_byte',
    'raw_start_byte', 'raw_end_byte', 'tag_name', 'structural_signature', 'named_anchor'])
    || !allowedKinds.includes(boundary.boundary_kind)
    || typeof boundary.label !== 'string' || !boundary.label
    || boundary.canonical_start_byte !== expectedStart
    || !Number.isSafeInteger(boundary.canonical_end_byte)
    || boundary.canonical_end_byte <= boundary.canonical_start_byte
    || !Number.isSafeInteger(boundary.raw_start_byte) || !Number.isSafeInteger(boundary.raw_end_byte)
    || boundary.raw_start_byte < 0 || boundary.raw_end_byte <= boundary.raw_start_byte
    || typeof boundary.tag_name !== 'string' || !boundary.tag_name
    || typeof boundary.structural_signature !== 'string' || !boundary.structural_signature
    || (boundary.named_anchor !== null
      && (typeof boundary.named_anchor !== 'string' || !boundary.named_anchor))) {
    fail('STRUCTURAL_RANGE_PROFILE_BOUNDARY_INVALID');
  }
}

function validateProfile(profile, document, canonicalBytes, { allowBackgroundProseStart = false } = {}) {
  if (!exactKeys(profile, ['schema', 'profile_id', 'version', 'document_id', 'ranges', 'exclusions', 'profile_digest'])
    || profile.schema !== STRUCTURAL_RANGE_SELECTION_PROFILE_VERSION
    || typeof profile.profile_id !== 'string' || !profile.profile_id
    || typeof profile.version !== 'string' || !profile.version
    || profile.document_id !== document?.document_id
    || !Array.isArray(profile.ranges) || profile.ranges.length === 0
    || !Array.isArray(profile.exclusions)) fail('STRUCTURAL_RANGE_PROFILE_INVALID');
  const profileBody = Object.fromEntries(Object.entries(profile).filter(([key]) => key !== 'profile_digest'));
  if (profile.profile_digest !== contentId('structural-range-selection-profile', profileBody)) {
    fail('STRUCTURAL_RANGE_PROFILE_DIGEST_MISMATCH');
  }
  const rangeKeys = new Set();
  for (const range of profile.ranges) {
    if (!exactKeys(range, ['range_key', 'scope_role', 'start_byte', 'end_byte', 'text_sha256',
      'start_boundary', 'end_boundary'])
      || typeof range.range_key !== 'string' || !range.range_key || rangeKeys.has(range.range_key)
      || !RANGE_ROLES.has(range.scope_role)) {
      fail('STRUCTURAL_RANGE_PROFILE_RANGE_INVALID');
    }
    validateBoundary(range.start_boundary, range.start_byte,
      range.scope_role === 'SUPPLEMENT_SIGNING_CONTEXT'
        ? ['PROSE_BLOCK']
        : range.scope_role === 'SUPPLEMENT_UPDATE'
          ? ['HEADING', 'PROSE_BLOCK']
          : range.scope_role === 'BACKGROUND' && allowBackgroundProseStart
            ? ['HEADING', 'PROSE_BLOCK'] : ['HEADING']);
    validateBoundary(range.end_boundary, range.end_byte, ['HEADING', 'PROSE_BLOCK']);
    rangeKeys.add(range.range_key);
  }
  for (const exclusion of profile.exclusions) {
    if (!exactKeys(exclusion, ['start_byte', 'end_byte', 'text_sha256', 'opening_heading'])
      || typeof exclusion.opening_heading !== 'string' || !exclusion.opening_heading) {
      fail('STRUCTURAL_RANGE_PROFILE_EXCLUSION_INVALID');
    }
  }
  const ordered = [
    ...profile.ranges.map((item) => ({ kind: 'range', ...item })),
    ...profile.exclusions.map((item) => ({ kind: 'exclusion', ...item }))
  ].sort((left, right) => left.start_byte - right.start_byte || left.end_byte - right.end_byte);
  if (ordered.length !== profile.ranges.length + profile.exclusions.length
    || ordered[0]?.kind !== 'range' || ordered.at(-1)?.kind !== 'range') {
    fail('STRUCTURAL_RANGE_PROFILE_SEQUENCE_INVALID');
  }
  let cursor = ordered[0].start_byte;
  for (const item of ordered) {
    if (!Number.isSafeInteger(item.start_byte) || !Number.isSafeInteger(item.end_byte)
      || item.start_byte !== cursor || item.end_byte <= item.start_byte || item.end_byte > canonicalBytes.length
      || !/^[0-9a-f]{64}$/.test(item.text_sha256)) fail('STRUCTURAL_RANGE_PROFILE_SEQUENCE_INVALID');
    if (sha256(canonicalBytes.subarray(item.start_byte, item.end_byte)) !== item.text_sha256) {
      fail('STRUCTURAL_RANGE_PROFILE_BYTES_MISMATCH');
    }
    const firstLine = canonicalBytes.subarray(item.start_byte, item.end_byte).toString('utf8').split('\n')[0].trim();
    const expectedHeading = item.kind === 'range' ? item.start_boundary.label : item.opening_heading;
    if (firstLine !== expectedHeading) fail('STRUCTURAL_RANGE_PROFILE_HEADING_MISMATCH');
    cursor = item.end_byte;
  }
  return ordered;
}

function buildOrderedStructuralRangeCollection({ document, canonicalBytes, rawBytes, selectionProfile,
  collectionVersion = STRUCTURAL_RANGE_COLLECTION_VERSION, allowBackgroundProseStart = false } = {}) {
  if (!Buffer.isBuffer(canonicalBytes)) fail('STRUCTURAL_RANGE_CANONICAL_BYTES_REQUIRED');
  if (![STRUCTURAL_RANGE_COLLECTION_VERSION, STRUCTURAL_RANGE_COLLECTION_VERSION_V2]
    .includes(collectionVersion)) fail('STRUCTURAL_RANGE_COLLECTION_VERSION_UNSUPPORTED');
  const grouped = collectionVersion === STRUCTURAL_RANGE_COLLECTION_VERSION_V2;
  const ordered = validateProfile(selectionProfile, document, canonicalBytes, { allowBackgroundProseStart });
  const projector = createStructuralRangeProjector({ document, canonicalBytes, rawBytes });
  const sourceUnits = [];
  const ranges = [];
  const exclusions = [];
  const structuralGroups = [];

  for (const item of ordered) {
    if (item.kind === 'exclusion') {
      const body = {
        document_id: document.document_id,
        start_byte: item.start_byte,
        end_byte: item.end_byte,
        text_sha256: item.text_sha256,
        classification: 'SUBSTANTIVE_NOT_SELECTED',
        opening_heading: item.opening_heading
      };
      const exclusion = { exclusion_id: contentId('structural-range-exclusion', body), ...body };
      exclusions.push(exclusion);
      continue;
    }
    const observedStart = projector.rangeBoundaryAt(item.start_byte);
    const observedEnd = projector.rangeBoundaryAt(item.end_byte);
    if (JSON.stringify(observedStart) !== JSON.stringify(item.start_boundary)
      || JSON.stringify(observedEnd) !== JSON.stringify(item.end_boundary)) {
      fail('STRUCTURAL_RANGE_PROFILE_BOUNDARY_MISMATCH');
    }
    const projectionInput = { startByte: item.start_byte, endByte: item.end_byte,
      allowProseStart: ['SUPPLEMENT_SIGNING_CONTEXT', 'SUPPLEMENT_UPDATE'].includes(item.scope_role)
        || item.scope_role === 'BACKGROUND' && allowBackgroundProseStart };
    const projected = grouped
      ? projector.projectExactRangeWithStructuralGroups(projectionInput)
      : projector.projectExactRange(projectionInput);
    const rangeBody = {
      document_id: document.document_id,
      range_key: item.range_key,
      scope_role: item.scope_role,
      start_byte: item.start_byte,
      end_byte: item.end_byte,
      text_sha256: item.text_sha256,
      start_heading: item.start_boundary.label,
      source_unit_ids: projected.sourceUnits.map((unit) => unit.source_unit_id),
      structural_segments: projected.structuralSegments,
      structural_provenance: {
        locator_version: item.scope_role === 'BACKGROUND' && allowBackgroundProseStart
          && observedStart.boundary_kind === 'PROSE_BLOCK'
          ? 'pinned-structural-range-background-prose/1.0.0'
          : 'pinned-structural-range/1.1.0',
        start_boundary: observedStart,
        end_boundary: observedEnd
      },
      ...(grouped ? { structural_group_ids: projected.structuralGroups
        .map((group) => group.structural_group_id) } : {})
    };
    const range = { range_id: contentId('structural-range', rangeBody), ...rangeBody };
    ranges.push(range);
    sourceUnits.push(...projected.sourceUnits);
    if (grouped) structuralGroups.push(...projected.structuralGroups);
  }

  const unitRange = new Map(ranges.flatMap((range) => range.source_unit_ids.map((id) => [id, range])));
  const precedingByRange = new Map();
  for (const range of ranges) {
    const preceding = exclusions.filter((row) => row.end_byte === range.start_byte).map((row) => row.exclusion_id);
    precedingByRange.set(range.range_id, preceding);
  }
  const sectionBody = {
    collection_version: collectionVersion,
    selection_profile_id: selectionProfile.profile_id,
    selection_profile_version: selectionProfile.version,
    selection_profile_digest: selectionProfile.profile_digest,
    document_id: document.document_id,
    start_byte: ordered[0].start_byte,
    end_byte: ordered.at(-1).end_byte,
    ranges: ranges.map(clone),
    exclusions: exclusions.map(clone),
    source_unit_ids: sourceUnits.map((unit) => unit.source_unit_id),
    ...(grouped ? { structural_groups: structuralGroups.map(clone) } : {}),
    unit_provenance: sourceUnits.map((unit) => {
      const range = unitRange.get(unit.source_unit_id);
      const first = range.source_unit_ids[0] === unit.source_unit_id;
      const provenance = {
        source_unit_id: unit.source_unit_id,
        paragraph_ref: clone(unit.paragraph_ref),
        range_ref: {
          range_id: range.range_id,
          range_key: range.range_key,
          scope_role: range.scope_role,
          structural_heading: {
            label: range.structural_provenance.start_boundary.label,
            start_byte: range.structural_provenance.start_boundary.canonical_start_byte,
            end_byte: range.structural_provenance.start_boundary.canonical_end_byte,
            text_sha256: sha256(canonicalBytes.subarray(
              range.structural_provenance.start_boundary.canonical_start_byte,
              range.structural_provenance.start_boundary.canonical_end_byte))
          },
          noncontiguous_with_prior_selected_range: first && precedingByRange.get(range.range_id).length > 0,
          preceding_exclusion_ids: first ? precedingByRange.get(range.range_id) : []
        }
      };
      if (grouped) {
        const group = structuralGroups.find((candidate) => candidate.members
          .some((member) => member.source_unit_id === unit.source_unit_id));
        const member = group?.members.find((candidate) => candidate.source_unit_id === unit.source_unit_id);
        if (!group || !member) fail('STRUCTURAL_RANGE_GROUP_MEMBERSHIP_INVALID');
        provenance.structural_group_ref = {
          structural_group_id: group.structural_group_id,
          group_member_index: member.group_member_index,
          group_member_count: member.group_member_count
        };
      }
      return provenance;
    })
  };
  const orderedSection = {
    section_id: contentId('ordered-structural-range-collection', sectionBody),
    ...sectionBody
  };
  return deepFreeze({ ordered_section: orderedSection, source_units: sourceUnits });
}

module.exports = { buildOrderedStructuralRangeCollection };
