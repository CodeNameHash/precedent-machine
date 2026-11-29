const crypto = require('node:crypto');
const zlib = require('node:zlib');

const { RELEASED_SHARED_SOURCE_CORE } = require('./released-shared-source-core');
const { sha256, sliceUtf8 } = require('./utf8-coordinates');

const MAX_RAW_BYTES = 16 * 1024 * 1024;
const MAX_CANONICAL_BYTES = 16 * 1024 * 1024;
const MAX_SOURCE_MAP_BYTES = 64 * 1024 * 1024;
const MAX_SOURCE_UNIT_BYTES = 16 * 1024;
const BLOCK_TAGS = new Set([
  'address', 'article', 'aside', 'blockquote', 'caption', 'dd', 'div', 'dt', 'fieldset',
  'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'header', 'li', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'td', 'th',
  'tr', 'ul'
]);
const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const EXPLICIT_STRUCTURAL_ANCESTRY_TAGS = new Set(['li', 'td', 'th', 'tr']);
const P_ENDING_TAGS = new Set(['address', 'article', 'aside', 'blockquote', 'div', 'dl', 'fieldset', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'ul']);
const COMBINED_BACKGROUND_LABEL
  = /^background of (?:the )?(?:offer and (?:the )?merger|merger and (?:the )?offer)$/i;
const STANDALONE_PLURAL_BACKGROUND_LABEL = /^background of (?:the )?mergers$/i;
const BACKGROUND_LABEL
  = /^(?:\([ivx]+\)\s*)?background of (?:the )?(?:(?:merger|mergers|transaction|transactions|offer)|(?:offer and (?:the )?merger)|(?:merger and (?:the )?offer))\.?$/i;
const BACKGROUND_AMENDMENT_LABEL
  = /^subsection .*background of (?:the )?offer and (?:the )?merger.*(?:amended and restated|restated).*following:?$/i;
const BOARD_RECOMMENDATION_REASONS_LABEL
  = /^reasons for (?:the )?(?:company )?board(?:'s|’s) recommendation$/i;
const BACKGROUND_TERMINAL_LABEL
  = /^(?:\([ivx]+\)\s*)?(?:recommendation of (?:the )?(?:board(?: of directors)?|[\w '&.-]+ board)(?: and reasons for (?:the )?merger)?|reasons for (?:the )?(?:merger(?:; recommendation of .* board)?|recommendation(?: of (?:the )?company board)?)\.?|subsection .*reasons for the recommendation.*(?:amended and restated|restated).*)$/i;

function fail(code) {
  throw new Error(code);
}

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}

function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
}

function sourceMapContentId(value) {
  const domain = Buffer.from('SEC_CANONICAL_TEXT_SOURCE_MAP/V2', 'utf8');
  return crypto.createHash('sha256').update(Buffer.concat([
    Buffer.from('CANONICAL_CONTENT_ID/V1\0', 'utf8'),
    Buffer.from(String(domain.length), 'ascii'),
    Buffer.from(':', 'ascii'),
    domain,
    Buffer.from('\0', 'utf8'),
    Buffer.from(canonicalJson(value), 'utf8')
  ])).digest('hex');
}

function structuralGroupContentId(value) {
  const domain = Buffer.from('storylines-source-unit-structural-group/1.0.0', 'utf8');
  return crypto.createHash('sha256').update(Buffer.concat([
    Buffer.from('CANONICAL_CONTENT_ID/V1\0', 'utf8'),
    Buffer.from(String(domain.length), 'ascii'),
    Buffer.from(':', 'ascii'),
    domain,
    Buffer.from('\0', 'utf8'),
    Buffer.from(canonicalJson(value), 'utf8')
  ])).digest('hex');
}

function createStructuralGroupId(value) {
  return `structural-group:${structuralGroupContentId(value)}`;
}

function asExactBuffer(value, code) {
  if (!Buffer.isBuffer(value)) fail(code);
  return value;
}

function isUtf8Boundary(bytes, offset) {
  return offset === 0 || offset === bytes.length || (bytes[offset] & 0xc0) !== 0x80;
}

function assertProjectedDocument(document, canonicalBytes, rawBytes) {
  if (!document || typeof document !== 'object' || Array.isArray(document)) fail('BACKGROUND_DOCUMENT_REQUIRED');
  if (typeof document.document_id !== 'string' || document.document_id.length === 0
    || document.admitted_source_id !== document.document_id) fail('BACKGROUND_DOCUMENT_ID_INVALID');
  if (document.shared_component_version !== RELEASED_SHARED_SOURCE_CORE.component_version
    || document.component_code_digest !== RELEASED_SHARED_SOURCE_CORE.component_code_digest
    || document.canonicalisation_profile_version !== RELEASED_SHARED_SOURCE_CORE.canonicalisation_profile_version) {
    fail('BACKGROUND_SOURCE_RELEASE_MISMATCH');
  }
  if (rawBytes.length === 0 || rawBytes.length > MAX_RAW_BYTES
    || canonicalBytes.length === 0 || canonicalBytes.length > MAX_CANONICAL_BYTES) fail('BACKGROUND_SOURCE_SIZE_INVALID');
  if (sha256(rawBytes) !== document.raw_sha256
    || sha256(canonicalBytes) !== document.canonical_sha256
    || document.canonical_byte_derivation?.canonical_byte_length !== canonicalBytes.length) {
    fail('BACKGROUND_SOURCE_HASH_MISMATCH');
  }
  if (document.canonical_byte_derivation?.profile_version !== RELEASED_SHARED_SOURCE_CORE.canonicalisation_profile_version
    || document.canonical_byte_derivation?.profile_digest !== RELEASED_SHARED_SOURCE_CORE.canonicalisation_profile_digest
    || document.canonical_byte_derivation?.profile_config_digest !== RELEASED_SHARED_SOURCE_CORE.canonicalisation_config_digest) {
    fail('BACKGROUND_CANONICAL_PROFILE_MISMATCH');
  }
  if (document.source_map?.encoding !== 'DEFLATE_RAW_CANONICAL_JSON_TUPLES/V1'
    || typeof document.source_map.compressed_base64 !== 'string'
    || typeof document.source_map.compressed_sha256 !== 'string'
    || typeof document.source_map.digest !== 'string') fail('BACKGROUND_SOURCE_MAP_INVALID');
}

function decodeAndValidateMap(document, canonicalBytes, rawBytes) {
  const compressed = Buffer.from(document.source_map.compressed_base64, 'base64');
  if (compressed.length === 0 || compressed.length > MAX_SOURCE_MAP_BYTES
    || compressed.toString('base64') !== document.source_map.compressed_base64
    || sha256(compressed) !== document.source_map.compressed_sha256) fail('BACKGROUND_SOURCE_MAP_INVALID');
  let bytes;
  try {
    bytes = zlib.inflateRawSync(compressed, { maxOutputLength: MAX_SOURCE_MAP_BYTES });
  } catch {
    fail('BACKGROUND_SOURCE_MAP_INVALID');
  }
  let compact;
  try {
    compact = JSON.parse(bytes.toString('utf8'));
  } catch {
    fail('BACKGROUND_SOURCE_MAP_INVALID');
  }
  if (bytes.length === 0 || canonicalJson(compact) !== bytes.toString('utf8')
    || compact?.schema_version !== 'SEC_CANONICAL_TEXT_SOURCE_MAP/V2'
    || sourceMapContentId(compact) !== document.source_map.digest
    || !Array.isArray(compact.input_regions) || !Array.isArray(compact.output_mappings)) {
    fail('BACKGROUND_SOURCE_MAP_INVALID');
  }

  let inputCursor = 0;
  const regions = compact.input_regions.map((tuple, index) => {
    if (!Array.isArray(tuple) || tuple.length !== 4
      || !Number.isSafeInteger(tuple[0]) || !Number.isSafeInteger(tuple[1])
      || tuple[0] !== inputCursor || tuple[1] <= tuple[0] || tuple[1] > rawBytes.length
      || typeof tuple[2] !== 'string' || (tuple[3] !== null && typeof tuple[3] !== 'string')
      || !isUtf8Boundary(rawBytes, tuple[0]) || !isUtf8Boundary(rawBytes, tuple[1])) {
      fail('BACKGROUND_SOURCE_MAP_INPUT_REGIONS_INVALID');
    }
    inputCursor = tuple[1];
    return { index, rawStart: tuple[0], rawEnd: tuple[1], kind: tuple[2], tagName: tuple[3] };
  });
  if (inputCursor !== rawBytes.length) fail('BACKGROUND_SOURCE_MAP_INPUT_GAP');

  let outputCursor = 0;
  let priorRawEnd = 0;
  const mappings = compact.output_mappings.map((tuple) => {
    if (!Array.isArray(tuple) || tuple.length !== 5
      || !Number.isSafeInteger(tuple[0]) || !Number.isSafeInteger(tuple[1])
      || !Number.isSafeInteger(tuple[2]) || !Number.isSafeInteger(tuple[3])
      || tuple[0] !== outputCursor || tuple[1] <= tuple[0] || tuple[1] > canonicalBytes.length
      || tuple[2] < priorRawEnd || tuple[3] <= tuple[2] || tuple[3] > rawBytes.length
      || typeof tuple[4] !== 'string'
      || !isUtf8Boundary(canonicalBytes, tuple[0]) || !isUtf8Boundary(canonicalBytes, tuple[1])
      || !isUtf8Boundary(rawBytes, tuple[2]) || !isUtf8Boundary(rawBytes, tuple[3])) {
      fail('BACKGROUND_SOURCE_MAP_OUTPUT_MAPPINGS_INVALID');
    }
    outputCursor = tuple[1];
    priorRawEnd = tuple[3];
    return { canonicalStart: tuple[0], canonicalEnd: tuple[1], rawStart: tuple[2], rawEnd: tuple[3], kind: tuple[4] };
  });
  if (outputCursor !== canonicalBytes.length) fail('BACKGROUND_SOURCE_MAP_OUTPUT_GAP');
  return { regions, mappings };
}

function tagDetails(rawBytes, region) {
  const source = rawBytes.subarray(region.rawStart, region.rawEnd).toString('utf8');
  const match = source.match(/^<\s*(\/)?\s*([A-Za-z][A-Za-z0-9:-]*)/);
  if (!match) return { closing: false, selfClosing: true, source };
  return {
    closing: Boolean(match[1]),
    selfClosing: /\/\s*>$/.test(source) || VOID_TAGS.has(match[2].toLowerCase()),
    source
  };
}

function buildStructure(rawBytes, regions) {
  const root = { id: 0, tagName: '#document', rawStart: 0, startTagEnd: 0, rawEnd: rawBytes.length, parent: null, children: [] };
  const nodes = [root];
  const regionStacks = new Array(regions.length);
  const explicitlyClosedNodes = new WeakSet();
  const stack = [root];
  const closeFrom = (index, end) => {
    for (let cursor = stack.length - 1; cursor >= index; cursor -= 1) stack[cursor].rawEnd = end;
    stack.length = index;
  };
  for (const region of regions) {
    regionStacks[region.index] = stack.slice();
    if (region.kind !== 'TAG') continue;
    if (!region.tagName) fail('BACKGROUND_SOURCE_MAP_TAG_MISMATCH');
    // The shared source map can combine adjacent tags of the same name.
    const source = rawBytes.subarray(region.rawStart, region.rawEnd).toString('utf8');
    const tags = [...source.matchAll(/<(?:[^>"']|"[^"]*"|'[^']*')*>/g)];
    if (tags.length === 0) fail('BACKGROUND_SOURCE_MAP_TAG_MISMATCH');
    for (const match of tags) {
      const rawStart = region.rawStart + Buffer.byteLength(source.slice(0, match.index));
      const tagRegion = { ...region, rawStart, rawEnd: rawStart + Buffer.byteLength(match[0]) };
      const details = tagDetails(rawBytes, tagRegion);
      const tagName = /^<\s*\/?\s*([A-Za-z][A-Za-z0-9:-]*)/.exec(match[0])?.[1]?.toLowerCase();
      if (!tagName || tagName !== region.tagName.toLowerCase()) {
        fail('BACKGROUND_SOURCE_MAP_TAG_MISMATCH');
      }
      if (details.closing) {
        const match = stack.findLastIndex((node) => node.tagName === tagName);
        if (match > 0) {
          explicitlyClosedNodes.add(stack[match]);
          closeFrom(match, tagRegion.rawEnd);
        }
        continue;
      }
      const openP = stack.findLastIndex((node) => node.tagName === 'p');
      if (openP > 0 && P_ENDING_TAGS.has(tagName)) closeFrom(openP, tagRegion.rawStart);
      const parent = stack.at(-1);
      const node = {
        id: nodes.length,
        tagName,
        rawStart: tagRegion.rawStart,
        startTagEnd: tagRegion.rawEnd,
        rawEnd: rawBytes.length,
        source: details.source,
        parent,
        children: []
      };
      parent.children.push(node);
      nodes.push(node);
      if (!details.selfClosing) stack.push(node);
    }
  }
  closeFrom(1, rawBytes.length);
  return { nodes, regionStacks, explicitlyClosedNodes };
}

function findRegionIndex(regions, rawOffset) {
  let low = 0;
  let high = regions.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const region = regions[middle];
    if (rawOffset < region.rawStart) high = middle - 1;
    else if (rawOffset >= region.rawEnd) low = middle + 1;
    else return middle;
  }
  return -1;
}

function linesFromCanonical(canonicalBytes) {
  const lines = [];
  for (let start = 0; start < canonicalBytes.length;) {
    const newline = canonicalBytes.indexOf(10, start);
    const contentEnd = newline < 0 ? canonicalBytes.length : newline;
    const end = newline < 0 ? canonicalBytes.length : newline + 1;
    lines.push({ start, contentEnd, end, text: sliceUtf8(canonicalBytes, start, contentEnd).text });
    start = end;
  }
  return lines;
}

function mappedStacksForLine(line, canonicalBytes, mappings, regions, regionStacks) {
  const stacks = [];
  let low = 0;
  let high = mappings.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (mappings[middle].canonicalEnd <= line.start) low = middle + 1;
    else high = middle;
  }
  for (let index = low; index < mappings.length; index += 1) {
    const mapping = mappings[index];
    if (mapping.canonicalStart >= line.contentEnd) break;
    const from = Math.max(mapping.canonicalStart, line.start);
    const to = Math.min(mapping.canonicalEnd, line.contentEnd);
    if (sliceUtf8(canonicalBytes, from, to).text.trim().length === 0) continue;
    const regionIndex = findRegionIndex(regions, mapping.rawStart);
    if (regionIndex < 0) fail('BACKGROUND_SOURCE_MAP_RAW_TARGET_MISSING');
    stacks.push(regionStacks[regionIndex]);
  }
  return stacks;
}

function commonBlock(stacks) {
  if (stacks.length === 0) return null;
  let common = stacks[0];
  for (const stack of stacks.slice(1)) {
    let length = 0;
    while (length < common.length && length < stack.length && common[length] === stack[length]) length += 1;
    common = common.slice(0, length);
  }
  return common.findLast((node) => BLOCK_TAGS.has(node.tagName)) || null;
}

function attribute(source, name) {
  const match = source.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  return match ? (match[1] ?? match[2] ?? match[3]) : null;
}

function normalStyle(source) {
  const style = attribute(source, 'style');
  if (!style) return '';
  return style.split(';').map((part) => part.trim()).filter(Boolean).map((part) => {
    const split = part.indexOf(':');
    return split < 0 ? part.toLowerCase() : `${part.slice(0, split).trim().toLowerCase()}:${part.slice(split + 1).trim().toLowerCase().replace(/\s+/g, ' ')}`;
  }).sort().join(';');
}

function explicitlyBoldBlock(node) {
  return ['div', 'p', 'td'].includes(node?.tagName)
    && /(?:^|;)font-weight:(?:bold|[6-9]00)(?:;|$)/.test(normalStyle(node.source || ''));
}

function descendants(node, tagName) {
  const found = [];
  const visit = (candidate) => {
    if (candidate.tagName === tagName) found.push(candidate);
    candidate.children.forEach(visit);
  };
  node.children.forEach(visit);
  return found;
}

function explicitlyBoldItalicLine(line, stacks) {
  return stacks.length > 0 && stacks.every((stack) => {
    const blockIndex = stack.indexOf(line.block);
    const descendants = stack.slice(blockIndex + 1);
    return blockIndex >= 0
      && descendants.some((node) => ['b', 'strong'].includes(node.tagName))
      && descendants.some((node) => ['i', 'em'].includes(node.tagName));
  });
}

function anchorFacts(node) {
  const anchors = descendants(node, 'a');
  return {
    hasHref: anchors.some((anchor) => attribute(anchor.source, 'href') !== null),
    hasFragmentHref: anchors.some((anchor) => /^#/.test(attribute(anchor.source, 'href') || '')),
    named: attribute(node.source || '', 'id') || anchors.map((anchor) => attribute(anchor.source, 'name') || attribute(anchor.source, 'id')).find(Boolean) || null
  };
}

function headingLike(line, stacks) {
  if (!line.text.trim() || line.text.trim().length > 240 || /[.;:]$/.test(line.text.trim())) return false;
  if (/^h[1-6]$/.test(line.block?.tagName || '')) return true;
  if (explicitlyBoldBlock(line.block)) return true;
  return stacks.length > 0 && stacks.every((stack) => stack.some((node) => node === line.block)
    && stack.slice(stack.indexOf(line.block) + 1).some((node) => node.tagName === 'b' || node.tagName === 'strong'));
}

function signature(node) {
  return canonicalJson({
    tag_name: node.tagName,
    style: normalStyle(node.source || ''),
    class_name: attribute(node.source || '', 'class') || '',
    align: (attribute(node.source || '', 'align') || '').toLowerCase()
  });
}

function containerSignature(node) {
  const container = [node.parent, node.parent?.parent].find((candidate) => candidate
    && ['article', 'body', 'div', 'section', 'td'].includes(candidate.tagName));
  return container ? signature(container) : null;
}

function pageTopPeer(candidate, line, previous, candidatePrevious, allowReverse = true) {
  if (!candidate.anchor.named || !line.anchor.named || line.anchor.hasHref) return false;
  const start = JSON.parse(signature(candidate.block));
  const end = JSON.parse(signature(line.block));
  const margin = style => style.split(';').find(part => part.startsWith('margin-top:'));
  const positive = style => /^margin-top:[1-9]\d*(?:\.\d+)?(?:px|pt)$/.test(margin(style) || '');
  const zero = style => /^margin-top:0(?:px|pt)?$/.test(margin(style) || '');
  const contents = prior => prior?.anchor.hasFragmentHref && /^table of contents$/i.test(prior.text.trim());
  if (!(positive(start.style) && zero(end.style) && contents(previous))
    && !(allowReverse && zero(start.style) && positive(end.style) && contents(candidatePrevious))) return false;
  start.style = start.style.split(';').filter(part => !part.startsWith('margin-top:')).join(';');
  end.style = end.style.split(';').filter(part => !part.startsWith('margin-top:')).join(';');
  return canonicalJson(start) === canonicalJson(end);
}

function locateSection(lines, locatorVersion) {
  if (locatorVersion != null && !/^background-section-structure\/1\.[0-6]\.0$/.test(locatorVersion)) {
    fail('BACKGROUND_LOCATOR_VERSION_UNSUPPORTED');
  }
  const pageTop = locatorVersion == null || ['background-section-structure/1.4.0', 'background-section-structure/1.5.0'].includes(locatorVersion);
  const reverse = locatorVersion == null || locatorVersion === 'background-section-structure/1.5.0';
  const explicitTerminalFallback = locatorVersion === 'background-section-structure/1.6.0';
  const candidates = lines.filter((line) => (BACKGROUND_LABEL.test(line.text.trim())
    || explicitTerminalFallback && BACKGROUND_AMENDMENT_LABEL.test(line.text.trim()))
    && line.block && (line.headingLike || explicitTerminalFallback) && !line.anchor.hasHref
    && (explicitTerminalFallback || /^h[1-6]$/.test(line.block.tagName) || line.anchor.named || explicitlyBoldBlock(line.block)
      || (COMBINED_BACKGROUND_LABEL.test(line.text.trim())
        && line.boldItalic)));
  const viable = [];
  for (const candidate of candidates) {
    const combined = COMBINED_BACKGROUND_LABEL.test(candidate.text.trim());
    const terminalFallback = locatorVersion === 'background-section-structure/1.6.0';
    const next = lines.find((line, index) => {
      if (!(line.start > candidate.start && line.block)) return false;
      if (terminalFallback && !line.anchor.hasHref
        && BACKGROUND_TERMINAL_LABEL.test(line.text.trim())) return true;
      if (!line.headingLike) return false;
      if (containerSignature(line.block) !== containerSignature(candidate.block)) return false;
      if (combined) {
        return !line.anchor.hasHref && line.block.tagName === candidate.block.tagName
          && line.boldItalic && BOARD_RECOMMENDATION_REASONS_LABEL.test(line.text.trim());
      }
      return signature(line.block) === signature(candidate.block)
        || pageTop && pageTopPeer(candidate, line, lines[index - 1], lines[lines.indexOf(candidate) - 1], reverse);
    });
    if (next) viable.push({ candidate, next });
  }
  if (viable.length === 0) fail('BACKGROUND_SECTION_STRUCTURE_MISSING');
  if (locatorVersion === 'background-section-structure/1.6.0' && viable.length > 1) {
    return viable.toSorted((left, right) => right.candidate.start - left.candidate.start)[0];
  }
  if (viable.length !== 1) fail('BACKGROUND_SECTION_STRUCTURE_AMBIGUOUS');
  return viable[0];
}

function isCentred(node) {
  return (attribute(node.source || '', 'align') || '').toLowerCase() === 'center'
    || /(?:^|;)text-align:center(?:;|$)/.test(normalStyle(node.source || ''));
}

function furnitureLineIndexes(sectionLines, rawBytes) {
  const indexes = new Set();
  for (let index = 1; index < sectionLines.length; index += 1) {
    const toc = sectionLines[index];
    const page = sectionLines[index - 1];
    if (toc.text.trim().toLowerCase() !== 'table of contents'
      || !/^h[1-6]$/.test(toc.block?.tagName || '') || !toc.anchor.hasFragmentHref
      || !/^\d{1,4}$/.test(page.text.trim()) || !page.block || !isCentred(page.block)) continue;
    const prior = sectionLines[index - 2];
    const rawStart = prior?.block?.rawEnd ?? Math.max(0, page.block.rawStart - 16384);
    const rawEnd = toc.block.rawStart;
    if (rawEnd <= rawStart || rawEnd - rawStart > 16384) continue;
    const transition = rawBytes.subarray(rawStart, rawEnd).toString('utf8');
    if (!/<\s*hr\b/i.test(transition) || !/page-break-before\s*:\s*always/i.test(transition)) continue;
    indexes.add(index - 1);
    indexes.add(index);
  }
  return indexes;
}

function segment(kind, canonicalBytes, start, end, extra = {}) {
  return { kind, start_byte: start, end_byte: end, text_sha256: sha256(canonicalBytes.subarray(start, end)), ...extra };
}

function sourceUnitRanges(canonicalBytes, start, end) {
  const ranges = [];
  for (let cursor = start; cursor < end;) {
    let boundary = Math.min(end, cursor + MAX_SOURCE_UNIT_BYTES);
    while (boundary > cursor && !isUtf8Boundary(canonicalBytes, boundary)) boundary -= 1;
    if (boundary === cursor) fail('BACKGROUND_SOURCE_UNIT_UTF8_BOUNDARY_MISSING');
    if (boundary < end) {
      const searchFloor = Math.max(cursor + 1, boundary - 2048);
      const space = canonicalBytes.lastIndexOf(32, boundary - 1);
      if (space >= searchFloor) boundary = space + 1;
    }
    ranges.push({ start: cursor, end: boundary });
    cursor = boundary;
  }
  return ranges;
}

function createStructuralRangeProjector({ document, canonicalBytes, rawBytes } = {}) {
  const canonical = asExactBuffer(canonicalBytes, 'BACKGROUND_CANONICAL_BYTES_REQUIRED');
  const raw = asExactBuffer(rawBytes, 'BACKGROUND_RAW_BYTES_REQUIRED');
  assertProjectedDocument(document, canonical, raw);
  const { regions, mappings } = decodeAndValidateMap(document, canonical, raw);
  const { regionStacks, explicitlyClosedNodes } = buildStructure(raw, regions);
  const lines = linesFromCanonical(canonical);
  const mappedStacksByLine = new WeakMap();
  for (const line of lines) {
    const stacks = mappedStacksForLine(line, canonical, mappings, regions, regionStacks);
    mappedStacksByLine.set(line, stacks);
    line.block = commonBlock(stacks);
    line.anchor = line.block ? anchorFacts(line.block) : { hasHref: false, hasFragmentHref: false, named: null };
    line.headingLike = headingLike(line, stacks);
    line.boldItalic = line.block ? explicitlyBoldItalicLine(line, stacks) : false;
  }

  function boundaryProvenance(line) {
    return {
      label: line.text.trim(),
      canonical_start_byte: line.start,
      canonical_end_byte: line.contentEnd,
      raw_start_byte: line.block?.rawStart ?? null,
      raw_end_byte: line.block?.rawEnd ?? null,
      tag_name: line.block?.tagName ?? null,
      structural_signature: line.block ? signature(line.block) : null,
      named_anchor: line.anchor.named
    };
  }

  function rangeBoundaryProvenance(line) {
    return {
      boundary_kind: line.headingLike ? 'HEADING' : 'PROSE_BLOCK',
      label: line.text.trim(),
      canonical_start_byte: line.start,
      canonical_end_byte: line.contentEnd,
      raw_start_byte: line.block?.rawStart ?? null,
      raw_end_byte: line.block?.rawEnd ?? null,
      tag_name: line.block?.tagName ?? null,
      structural_signature: line.block ? signature(line.block) : null,
      named_anchor: line.anchor.named
    };
  }

  function rangeBoundaryAt(offset) {
    if (!Number.isSafeInteger(offset) || offset < 0 || offset >= canonical.length) {
      fail('STRUCTURAL_RANGE_BOUNDARY_INVALID');
    }
    const line = lines.find((candidate) => candidate.start === offset);
    if (!line || !line.block) fail('STRUCTURAL_RANGE_BOUNDARY_INVALID');
    if (line.headingLike && line.anchor.hasHref) fail('STRUCTURAL_RANGE_LINKED_BOUNDARY_REFUSED');
    return rangeBoundaryProvenance(line);
  }

  function projectRange(startLine, endLine) {
    const sectionLines = lines.filter((line) => line.start >= startLine.start && line.start < endLine.start);
    const furniture = furnitureLineIndexes(sectionLines, raw);
    const sourceUnits = [];
    const structuralSegments = [];

    for (let index = 0; index < sectionLines.length;) {
      const line = sectionLines[index];
      if (index === 0 && startLine.headingLike) {
        structuralSegments.push(segment('heading', canonical, line.start, line.end));
        index += 1;
        continue;
      }
      if (furniture.has(index)) {
        structuralSegments.push(segment('furniture', canonical, line.start, line.end));
        index += 1;
        continue;
      }
      let lastIndex = index;
      while (lastIndex + 1 < sectionLines.length && !furniture.has(lastIndex + 1)
        && line.block && sectionLines[lastIndex + 1].block === line.block) lastIndex += 1;
      const lastLine = sectionLines[lastIndex];
      if (lastLine.contentEnd > line.start) {
        const ranges = sourceUnitRanges(canonical, line.start, lastLine.contentEnd);
        const paragraphId = `source-paragraph:${sha256(Buffer.from(`${document.document_id}:${line.start}:${lastLine.contentEnd}`, 'utf8'))}`;
        const textKind = line.headingLike ? 'heading' : 'paragraph';
        for (const [fragmentIndex, range] of ranges.entries()) {
          const exact = sliceUtf8(canonical, range.start, range.end);
          const sourceUnitId = `source-unit:${sha256(Buffer.from(`${document.document_id}:${range.start}:${range.end}`, 'utf8'))}`;
          sourceUnits.push({
            source_unit_id: sourceUnitId,
            document_id: document.document_id,
            start_byte: range.start,
            end_byte: range.end,
            text_sha256: exact.sha256,
            text: exact.text,
            paragraph_ref: {
              paragraph_id: paragraphId,
              start_byte: line.start,
              end_byte: lastLine.contentEnd,
              fragment_index: fragmentIndex,
              fragment_count: ranges.length,
              text_kind: textKind
            }
          });
        }
      }
      if (lastLine.end > lastLine.contentEnd) {
        structuralSegments.push(segment('separator', canonical, lastLine.contentEnd, lastLine.end));
      }
      index = lastIndex + 1;
    }
    if (sourceUnits.length === 0) fail('BACKGROUND_SECTION_HAS_NO_READ_TEXT');
    return { sourceUnits, structuralSegments, startLine, endLine };
  }

  function readingGroupsForLine(line) {
    const groups = new Set();
    for (const stack of mappedStacksByLine.get(line)) {
      const nested = [...stack].reverse().find(node => node.tagName === 'tr' || node.tagName === 'li');
      const selected = nested || line.block;
      if (!selected || !stack.includes(selected)) fail('BACKGROUND_STRUCTURAL_GROUP_ANCESTRY_INVALID');
      groups.add(selected);
    }
    return groups;
  }

  function assertExplicitStructuralAncestry(line) {
    if (mappedStacksByLine.get(line).some(stack => stack.some(node =>
      EXPLICIT_STRUCTURAL_ANCESTRY_TAGS.has(node.tagName) && !explicitlyClosedNodes.has(node)))) {
      fail('BACKGROUND_STRUCTURAL_GROUP_ANCESTRY_INCOMPLETE');
    }
  }

  function readingGroupForLine(line) {
    assertExplicitStructuralAncestry(line);
    const groups = readingGroupsForLine(line);
    if (groups.size !== 1) fail('BACKGROUND_STRUCTURAL_GROUP_ANCESTRY_AMBIGUOUS');
    const selected = [...groups][0];
    if ((selected.tagName === 'tr' || selected.tagName === 'li') && !explicitlyClosedNodes.has(selected)) {
      fail('BACKGROUND_STRUCTURAL_GROUP_ANCESTRY_INCOMPLETE');
    }
    return selected;
  }

  function structuralGroups(projected) {
    const selectedStart = projected.startLine.start;
    const selectedEnd = projected.endLine.start;
    const selectedGroups = new Map();
    for (const unit of projected.sourceUnits) {
      const unitLines = lines.filter(line => line.start >= unit.paragraph_ref.start_byte
        && line.contentEnd <= unit.paragraph_ref.end_byte && line.text.trim());
      const groups = new Set(unitLines.map(readingGroupForLine));
      if (groups.size !== 1) fail('BACKGROUND_STRUCTURAL_GROUP_ANCESTRY_AMBIGUOUS');
      selectedGroups.set(unit.source_unit_id, [...groups][0]);
    }
    const selectedGroupSet = new Set(selectedGroups.values());
    const linesByGroup = new Map([...selectedGroupSet].map(group => [group, []]));
    for (const line of lines.filter(candidate => candidate.text.trim())) {
      if (!mappedStacksByLine.get(line).some(stack => stack.some(node => selectedGroupSet.has(node)))) {
        continue;
      }
      const groups = readingGroupsForLine(line);
      const matches = [...groups].filter(group => selectedGroupSet.has(group));
      if (matches.length === 0) continue;
      assertExplicitStructuralAncestry(line);
      if (groups.size !== 1 || matches.length !== 1) {
        fail('BACKGROUND_STRUCTURAL_GROUP_ANCESTRY_AMBIGUOUS');
      }
      linesByGroup.get(matches[0]).push(line);
    }
    for (const group of selectedGroupSet) {
      const groupLines = linesByGroup.get(group);
      const indexes = groupLines.map(line => lines.indexOf(line));
      if (indexes.some((index, offset) => offset > 0 && index !== indexes[offset - 1] + 1)) {
        fail('BACKGROUND_STRUCTURAL_GROUP_NONCONTIGUOUS');
      }
      if (groupLines.some(line => line.start < selectedStart || line.start >= selectedEnd)) {
        fail('BACKGROUND_STRUCTURAL_GROUP_PARTIAL_SELECTION');
      }
      const memberUnits = projected.sourceUnits.filter(unit => selectedGroups.get(unit.source_unit_id) === group);
      if (groupLines.some(line => !memberUnits.some(unit => unit.paragraph_ref.start_byte <= line.start
        && unit.paragraph_ref.end_byte >= line.contentEnd))) {
        fail('BACKGROUND_STRUCTURAL_GROUP_PARTIAL_SELECTION');
      }
    }
    return [...new Set(selectedGroups.values())].map(group => {
      const members = projected.sourceUnits.filter(unit => selectedGroups.get(unit.source_unit_id) === group)
        .map((unit, memberIndex, selected) => ({
          source_unit_id: unit.source_unit_id,
          start_byte: unit.start_byte,
          end_byte: unit.end_byte,
          text_sha256: unit.text_sha256,
          paragraph_id: unit.paragraph_ref.paragraph_id,
          paragraph_fragment_index: unit.paragraph_ref.fragment_index,
          paragraph_fragment_count: unit.paragraph_ref.fragment_count,
          group_member_index: memberIndex,
          group_member_count: selected.length
        }));
      const body = {
        schema: 'storylines-source-unit-structural-group/1.0.0',
        document_id: document.document_id,
        group_kind: group.tagName === 'tr' ? 'TABLE_ROW'
          : group.tagName === 'li' ? 'LIST_ITEM' : 'BLOCK',
        group_tag_name: group.tagName,
        group_raw_start_byte: group.rawStart,
        group_raw_end_byte: group.rawEnd,
        group_structural_signature: signature(group),
        members
      };
      return { structural_group_id: createStructuralGroupId(body),
        ...body };
    }).sort((left, right) => left.members[0].start_byte - right.members[0].start_byte);
  }

  function projectExactRange({ startByte, endByte, allowProseStart = false } = {}) {
    if (!Number.isSafeInteger(startByte) || !Number.isSafeInteger(endByte)
      || startByte < 0 || endByte <= startByte || endByte > canonical.length) {
      fail('STRUCTURAL_RANGE_INVALID');
    }
    const startLine = lines.find((line) => line.start === startByte);
    const endLine = lines.find((line) => line.start === endByte);
    if (!startLine || !endLine || !startLine.block
      || (!startLine.headingLike && allowProseStart !== true)) {
      fail('STRUCTURAL_RANGE_BOUNDARY_INVALID');
    }
    return projectRange(startLine, endLine);
  }

  return Object.freeze({
    locateBackground({ locatorVersion } = {}) {
      const { candidate: startLine, next: endLine } = locateSection(lines, locatorVersion);
      return projectRange(startLine, endLine);
    },
    projectExactRange,
    projectExactRangeWithStructuralGroups(input) {
      const projected = projectExactRange(input);
      return { ...projected, structuralGroups: structuralGroups(projected) };
    },
    boundaryProvenance,
    rangeBoundaryAt
  });
}

function buildBackgroundSection({ document, canonicalBytes, rawBytes, locatorVersion } = {}) {
  const projector = createStructuralRangeProjector({ document, canonicalBytes, rawBytes });
  const { sourceUnits, structuralSegments, startLine, endLine } = projector.locateBackground({ locatorVersion });
  const sectionId = `background-section:${sha256(Buffer.from(`${document.document_id}:${startLine.start}:${endLine.start}`, 'utf8'))}`;
  const provenance = {
    locator_version: locatorVersion === 'background-section-structure/1.6.0'
      ? locatorVersion : (signature(startLine.block) !== signature(endLine.block)
      && !COMBINED_BACKGROUND_LABEL.test(startLine.text.trim())
      ? /(?:^|;)margin-top:0(?:px|pt)?(?:;|$)/.test(normalStyle(startLine.block.source || ''))
        ? 'background-section-structure/1.5.0' : 'background-section-structure/1.4.0'
      : COMBINED_BACKGROUND_LABEL.test(startLine.text.trim())
      ? 'background-section-structure/1.2.0'
      : STANDALONE_PLURAL_BACKGROUND_LABEL.test(startLine.text.trim())
        ? 'background-section-structure/1.3.0'
      : !startLine.anchor.named && explicitlyBoldBlock(startLine.block)
        ? 'background-section-structure/1.1.0' : 'background-section-structure/1.0.0'),
    start_heading: projector.boundaryProvenance(startLine),
    end_heading: projector.boundaryProvenance(endLine)
  };
  const orderedSection = {
    section_id: sectionId,
    document_id: document.document_id,
    start_byte: startLine.start,
    end_byte: endLine.start,
    source_unit_ids: sourceUnits.map((unit) => unit.source_unit_id),
    unit_provenance: sourceUnits.map((unit) => ({
      source_unit_id: unit.source_unit_id,
      paragraph_ref: unit.paragraph_ref
    })),
    structural_segments: structuralSegments,
    structural_provenance: provenance
  };
  return deepFreeze({ ordered_section: orderedSection, source_units: sourceUnits });
}

module.exports = { buildBackgroundSection, createStructuralGroupId, createStructuralRangeProjector };
