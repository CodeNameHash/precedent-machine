'use strict';

// Apply alternative encodings to the serialized CLI input. Only the exact-text
// option is available in cost-ablation. The other two are arithmetic controls.
const assert = require('node:assert/strict');
const { withExactSpanReferences } = require('../../../lib/product/span-text-references');

function entries(closure) {
  return Object.entries(closure).flatMap(([role, value]) => (Array.isArray(value) ? value : [value])
    .map((span, i) => [Array.isArray(value) ? role + '[' + i + ']' : role, span])
    .filter(([, span]) => span && typeof span === 'object'));
}

function decode(message) {
  const copy = structuredClone(message);
  const spans = new Map(entries(copy.source_closure));
  for (const span of spans.values()) {
    if (!span.same_text_as && !span.range_in) continue;
    const base = spans.get(span.same_text_as || span.range_in);
    assert.ok(typeof base?.exact_text === 'string', 'missing inline reference target');
    if (span.range_in) {
      const start = span.start_byte - base.start_byte, end = span.end_byte - base.start_byte;
      const bytes = Buffer.from(base.exact_text);
      assert.ok(start >= 0 && end <= bytes.length && start < end);
      span.exact_text = new TextDecoder('utf-8', {fatal:true}).decode(bytes.subarray(start,end));
    } else {
      span.exact_text = base.exact_text;
    }
    delete span.range_in;
    delete span.same_text_as;
  }
  delete copy.span_text_instruction;
  return copy;
}

function ranges(message) {
  const packed = structuredClone(message);
  // Keep the largest verbatim containers. Never rely on a pointer to a pointer.
  const ordered = entries(packed.source_closure).filter(([,s]) => typeof s.exact_text === 'string' && s.exact_text)
    .sort((a,b) => (b[1].end_byte - b[1].start_byte) - (a[1].end_byte - a[1].start_byte));
  const parents = [];
  let changed = false;
  for (const [label, span] of ordered) {
    const base = parents.find(p => p.start <= span.start_byte && p.end >= span.end_byte
      && p.bytes.subarray(span.start_byte - p.start, span.end_byte - p.start).equals(Buffer.from(span.exact_text)));
    if (base && Buffer.byteLength(span.exact_text) > Buffer.byteLength(base.label) + 10) {
      delete span.exact_text;
      span.range_in = base.label;
      changed = true;
    } else {
      const bytes = Buffer.from(span.exact_text);
      if (bytes.length === span.end_byte - span.start_byte) parents.push({label, start:span.start_byte, end:span.end_byte, bytes});
    }
  }
  if (changed) packed.span_text_instruction = 'A range_in span takes its exact text from the named source_closure entry. Slice by its absolute UTF-8 start and exclusive end byte offsets relative to that entry. Cite the original span.';
  return packed;
}

function checkOwnedWording(message, sourceDocument, phrases) {
  const span = message.source_closure.full_section;
  const section = Buffer.from(span.exact_text);
  const canonical = Buffer.from(sourceDocument.canonical_text);
  return phrases.map(([wording, wrong]) => {
    const index = section.indexOf(wording);
    assert.ok(index >= 0, 'missing operative wording: ' + wording);
    assert.ok(!section.includes(wrong), 'known counterexample found in this section');
    const start = span.start_byte + index;
    const end = start + Buffer.byteLength(wording);
    assert.equal(canonical.subarray(start, end).toString('utf8'), wording);
    return {wording, wrong, start_byte:start, end_byte:end, span_id:span.span_id};
  });
}

function compareEncodings(message, system, sourceDocument, wordingChecks = []) {
  const wireBytes = payload => Buffer.byteLength(system) + Buffer.byteLength(JSON.stringify(payload));
  const original = wireBytes(message);
  const exact = withExactSpanReferences(message);
  const expandedExact = decode(exact);
  assert.deepEqual(expandedExact, message);
  const range = ranges(message);
  const expandedRange = decode(range);
  assert.deepEqual(expandedRange, message);
  const anchors = checkOwnedWording(message, sourceDocument, wordingChecks);
  for (const restored of [expandedExact, expandedRange]) {
    assert.deepEqual(checkOwnedWording(restored, sourceDocument, wordingChecks), anchors);
  }
  // Baseline and exact use the whole original family/relationship vocabulary.
  // Removing the off-route families risks losing *targets* of a local link.
  const allowed = new Set(message.family_contracts.map(record => record.family_key));
  const contracts = Object.fromEntries(Object.entries(message.cross_section_target_contracts).filter(([key]) => allowed.has(key)));
  const pruned = {...message, cross_section_target_contracts:contracts};
  const invalid = structuredClone(exact);
  const ref = entries(invalid.source_closure).map(([,s]) => s).find(s => s.same_text_as);
  if (ref) {
    ref.same_text_as = 'cross_references[999999]';
    assert.throws(() => decode(invalid), /missing inline reference target/);
  }
  return { original, exact:wireBytes(exact), ranges:wireBytes(range), routed_target_contracts:wireBytes(pruned), verified_anchors:anchors,
    removed_target_families:Object.keys(message.cross_section_target_contracts).filter(family => !Object.hasOwn(contracts,family)),
    exact_references:entries(exact.source_closure).filter(([,s]) => s.same_text_as).length,
    range_references:entries(range.source_closure).filter(([,s]) => s.range_in).length };
}

module.exports = {compareEncodings, decode, ranges};
