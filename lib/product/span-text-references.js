'use strict';

// A wire representation of the source closure at the model boundary.
// Order owned spans first so a repeated definition or cross-reference points to
// an owned passage whenever possible. No source IDs, ranges or roles change.
const SPAN_ROLES = ['operative', 'chapeau', 'full_section', 'definitions', 'cross_references'];
const INSTRUCTION = 'When a span has same_text_as, its exact_text is identical to the named source_closure entry (zero-based array indexes). Cite the span whose own role and coordinates support your answer.';

function withExactSpanReferences(request) {
  const original = request?.source_closure;
  if (!original || request.span_text_instruction) return request;
  // A new or already encoded input may have its own pointer semantics. Keep
  // that input intact rather than overwriting a field the caller supplied.
  if (SPAN_ROLES.some(role => [original[role]].flat().some(span =>
    span && (Object.hasOwn(span, 'same_text_as') || Object.hasOwn(span, 'range_in'))))) return request;
  const closure = { ...original };
  const locations = new Map();
  let savedBytes = 0;
  for (const role of SPAN_ROLES) {
    const group = original[role];
    if (!group) continue;
    const array = Array.isArray(group);
    const spans = array ? group : [group];
    const packed = spans.map((span, index) => {
      if (typeof span?.exact_text !== 'string' || !span.exact_text) return span;
      const first = locations.get(span.exact_text);
      if (!first) {
        locations.set(span.exact_text, array ? role + '[' + index + ']' : role);
        return span;
      }
      const difference = Buffer.byteLength(JSON.stringify({exact_text:span.exact_text}))
        - Buffer.byteLength(JSON.stringify({same_text_as:first}));
      if (difference <= 0) return span;
      const packedSpan = { ...span, same_text_as: first };
      delete packedSpan.exact_text;
      savedBytes += difference;
      return packedSpan;
    });
    closure[role] = array ? packed : packed[0];
  }
  // Splitting or a short section may leave too little duplication to pay for
  // telling the model how to resolve the pointers.
  if (savedBytes <= Buffer.byteLength(JSON.stringify({span_text_instruction:INSTRUCTION}))) return request;
  return { ...request, source_closure:closure, span_text_instruction:INSTRUCTION };
}

// The pinned CLI run controls this transformation at both provider and replay
// boundaries; other providers retain their own request layouts.
function prepareClaudeCliInput(input, modelConfig) {
  if (input?.call_kind !== 'EXTRACTION' || modelConfig?.span_text_encoding !== 'exact_references') return input;
  const request = withExactSpanReferences(input.request);
  return input.request === request ? input : { ...input, request };
}

module.exports = { withExactSpanReferences, prepareClaudeCliInput };
