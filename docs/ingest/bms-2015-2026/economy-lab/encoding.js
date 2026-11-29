'use strict';

// These wire prototypes never invoke a provider. Each candidate has to expand
// using only its own payload. The harness checks the entire expanded message.
const { deflateRawSync, inflateRawSync } = require('node:zlib');
const { withExactSpanReferences } = require('../../../../lib/product/span-text-references');
const { decode, ranges } = require('../compare-span-encodings');

const roles = ['operative', 'chapeau', 'full_section', 'definitions', 'cross_references'];
const bytes = value => Buffer.byteLength(JSON.stringify(value));
const clone = structuredClone;
function spans(closure) {
  return roles.flatMap(role => [closure[role]].flat().filter(Boolean).map(span => ({role, span})));
}
function walk(value, visit) {
  if (Array.isArray(value)) return visit(value.map(item => walk(item, visit)));
  if (value && typeof value === 'object') {
    return visit(Object.fromEntries(Object.entries(value).map(([key, item]) => [key, walk(item, visit)])));
  }
  return visit(value);
}

// Encode homogeneous arrays as a header plus positional rows. Mixed objects
// use separate headers rather than conflating absent fields with JSON null.
function columns(value) {
  return walk(value, item => {
    if (!Array.isArray(item) || item.length < 2 || !item.every(v => v && v.constructor === Object)) return item;
    const keys = Object.keys(item[0]);
    if (!item.every(v => JSON.stringify(Object.keys(v)) === JSON.stringify(keys))) return item;
    const result = {$columns:keys, rows:item.map(row => keys.map(key => row[key]))};
    return bytes(result) < bytes(item) ? result : item;
  });
}
function uncolumns(value) {
  return walk(value, v => v?.$columns ? v.rows.map(row => Object.fromEntries(v.$columns.map((k,i) => [k,row[i]]))) : v);
}

// A group of related legal enum values sometimes shares more letters than an
// array representation costs. Use prefix trees only on ordered unique arrays.
function prefixes(value) {
  return walk(value, item => {
    if (!Array.isArray(item) || item.length < 2 || !item.every(x => typeof x === 'string')) return item;
    let common = item[0];
    for (const word of item.slice(1)) while (common && !word.startsWith(common)) common = common.slice(0,-1);
    const candidate = {$prefix:common, suffixes:item.map(x => x.slice(common.length))};
    return common && bytes(candidate) < bytes(item) ? candidate : item;
  });
}
const unprefix = v => walk(v, x => x?.$prefix ? x.suffixes.map(s => x.$prefix + s) : x);

function sourceDefault(request, undo) {
  const r = clone(request), c = r.source_closure, rows = spans(c);
  if (undo) {
    if (!c.inherited_source_document_id) return r;
    for (const {span} of rows) span.source_document_id ??= c.inherited_source_document_id;
    delete c.inherited_source_document_id;
  } else if (rows.length && rows.every(({span}) => span.source_document_id === rows[0].span.source_document_id && span.source_document_id)) {
    c.inherited_source_document_id = rows[0].span.source_document_id;
    for (const {span} of rows) delete span.source_document_id;
  }
  return r;
}

function derivedEnd(request, undo) {
  const r = clone(request);
  for (const {span} of spans(r.source_closure)) {
    if (typeof span.exact_text !== 'string') continue;
    const expected = span.start_byte + Buffer.byteLength(span.exact_text);
    if (undo && span.end_byte === undefined) span.end_byte = expected;
    if (!undo && span.end_byte === expected) delete span.end_byte;
  }
  return r;
}

const kinds = {operative:'OPERATIVE', chapeau:'CHAPEAU', full_section:'FULL_SECTION', definitions:'DEFINITION', cross_references:'CROSS_REFERENCE'};
function implicitRole(request, undo) {
  const r = clone(request);
  for (const {role,span} of spans(r.source_closure)) {
    if (undo) span.kind ??= kinds[role];
    else if (span.kind === kinds[role]) delete span.kind;
  }
  return r;
}

function coordinateDeltas(request, undo) {
  const r = clone(request);
  let last = 0;
  for (const {span} of spans(r.source_closure)) {
    if (!Number.isInteger(span.start_byte) || !Number.isInteger(span.end_byte)) continue;
    if (undo) {
      span.start_byte += last;
      span.end_byte += span.start_byte;
      last = span.start_byte;
    } else {
      const base = span.start_byte;
      span.end_byte -= base;
      span.start_byte -= last;
      last = base;
    }
  }
  return r;
}

function internValues(value, allow) {
  const counts = new Map();
  walk(value, item => {
    if (allow(item)) {
      const key = JSON.stringify(item);
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    return item;
  });
  const vocabulary = [...counts].filter(([key,n]) => n > 1 && (n-1)*Buffer.byteLength(key) > n*12 + 10)
    .map(([key]) => JSON.parse(key));
  const index = new Map(vocabulary.map((v,i) => [JSON.stringify(v),i]));
  // Replace longest complete subtree first. Entries of the dictionary are
  // always literal; a decoder never has to chase a cycle.
  function replace(v) {
    const i = index.get(JSON.stringify(v));
    if (i !== undefined) return {$v:i};
    if (Array.isArray(v)) return v.map(replace);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k,x]) => [k,replace(x)]));
    return v;
  }
  return {vocabulary, payload:replace(value)};
}
const expandValues = v => walk(v.payload,x => x && Object.hasOwn(x,'$v') ? v.vocabulary[x.$v] : x);

function projection(request, undo) {
  const r = clone(request);
  for (const family of r.family_contracts) {
    const key = family.family_key, schema = r.response_contract;
    const projected = {allowed_fact_types_by_family:family.required_fact_types,
      allowed_subtypes_by_family:family.subtypes.map(s=>s.subtype_key)};
    for (const [field, value] of Object.entries(projected)) {
      if (undo && schema[field][key]?.$from_family) schema[field][key] = value;
      if (!undo && JSON.stringify(schema[field][key]) === JSON.stringify(value)) schema[field][key] = {$from_family:true};
    }
  }
  return r;
}

// Reconstruct repetitive fact-level coverage enums as a Cartesian product of
// one status list and the fact names. Preserve divergent lists literally.
function coverage(request,undo) {
  const r = clone(request), coverage = r.response_contract.fact_type_coverage;
  for (const [family,rows] of Object.entries(coverage)) {
    if (undo) {
      if (rows.$facts) coverage[family] = Object.fromEntries(rows.$facts.map(k => [k,rows.statuses]));
    } else {
      const keys = Object.keys(rows), first = rows[keys[0]];
      if (keys.length && keys.every(k => JSON.stringify(rows[k]) === JSON.stringify(first))) coverage[family] = {$facts:keys,statuses:first};
    }
  }
  return r;
}

function sourceFrames(request) {
  const json = clone(request), source = [];
  for (const {span} of spans(json.source_closure)) {
    if (typeof span.exact_text !== 'string') continue;
    source.push(span.exact_text);
    span.frame_bytes = Buffer.byteLength(span.exact_text);
    delete span.exact_text;
  }
  const header = JSON.stringify(json);
  return Buffer.byteLength(header)+'\n'+header+source.join('');
}
function unframe(input) {
  const b=Buffer.from(input), split=b.indexOf(10);
  const headerEnd=split+1+Number(b.subarray(0,split));
  const r=JSON.parse(b.subarray(split+1,headerEnd));
  let pos=headerEnd;
  for (const {span} of spans(r.source_closure)) {
    if (span.frame_bytes === undefined) continue;
    span.exact_text=b.subarray(pos,pos+span.frame_bytes).toString();
    pos+=span.frame_bytes;
    delete span.frame_bytes;
  }
  if (pos!==b.length) throw Error('Unused frame bytes');
  return r;
}

function dictionaryWords(request, undo) {
  const r = clone(request), c = r.source_closure;
  // Source whitespace, punctuation, and occurrences must survive byte for byte.
  if (!undo) {
    const counts = new Map();
    for (const {span} of spans(c)) for (const word of (span.exact_text||'').match(/[A-Za-z]{7,}/g)||[]) counts.set(word,(counts.get(word)||0)+1);
    const dict = [...counts].filter(([w,n]) => (n-1)*(w.length-4)>w.length+12).map(([w])=>w);
    if (spans(c).some(({span})=>(span.exact_text||'').includes('~'))) return r;
    const ids = new Map(dict.map((w,i)=>[w,i.toString(36)]));
    r.word_dictionary = dict;
    for (const {span} of spans(c)) if (span.exact_text) span.exact_text=span.exact_text.replace(/[A-Za-z]{7,}/g,w=>ids.has(w)?'~'+ids.get(w)+'~':w);
  } else if (r.word_dictionary) {
    for (const {span} of spans(c)) if (span.exact_text) span.exact_text=span.exact_text.replace(/~([\da-z]+)~/g,(_,i)=>r.word_dictionary[parseInt(i,36)]);
    delete r.word_dictionary;
  }
  return r;
}

function shortKeys(request, undo) {
  // A model needs the field legend in each independent call. Charge for it.
  if (undo) return walk(request.payload,v => v && v.constructor === Object ? Object.fromEntries(Object.entries(v).map(([k,x])=>[request.legend[k]||k,x])) : v);
  const freq = new Map();
  walk(request,v => {if(v && v.constructor===Object) for(const k of Object.keys(v)) freq.set(k,(freq.get(k)||0)+1); return v;});
  const legend={}, names=new Map();
  for(const [key,count] of freq) {
    const alias='@'+names.size.toString(36);
    if((key.length-alias.length)*(count-1)>8 && !freq.has(alias)) {legend[alias]=key; names.set(key,alias);}
  }
  return {legend,payload:walk(request,v=>v && v.constructor===Object?Object.fromEntries(Object.entries(v).map(([k,x])=>[names.get(k)||k,x])):v)};
}

const methods = [
  ['exact-text','Refer to the first identical span while preserving independent citation coordinates',withExactSpanReferences,decode,'supported-default','A short packet stays inline. Four holdout inputs and one blind reader pair supported this narrow change.'],
  ['nested-ranges','Recover nested source from byte ranges in enclosing inline spans',ranges,decode,'defer','Requires readers to slice UTF-8 across large strings.'],
  ['columnar','Serialize homogeneous object arrays as column names and positional rows',columns,uncolumns,'defer','Tuple-reading errors have no provider-output comparison.'],
  ['inherit-document','Lift the common source document identity into closure scope',sourceDefault,r=>sourceDefault(r,true),'candidate','Explicit model interpretation and provenance regression needed.'],
  ['derive-end','Recompute the end coordinate from the literal UTF-8 byte length',derivedEnd,r=>derivedEnd(r,true),'defer','Local decode is exact; readers should not count multibyte text.'],
  ['implicit-roles','Derive source kind from named role groups, keeping exceptions explicit',implicitRole,r=>implicitRole(r,true),'candidate','Missing-kind semantics require a versioned schema.'],
  ['delta-offsets','Delta-code ordered span starts and encode lengths instead of end offsets',coordinateDeltas,r=>coordinateDeltas(r,true),'defer','A reader must accumulate coordinates across records.'],
  ['enum-dictionary','Intern repeated relation, family and other controlled scalar values',r=>internValues(r,v=>typeof v==='string' && /^[A-Z_][A-Z_0-9]+$/.test(v)),expandValues,'defer','Code lookups add work when emitting controlled vocabulary.'],
  ['subtree-reuse','Share identical complete structured subtrees through a local object table',r=>internValues(r,v=>v&&typeof v==='object' && bytes(v)>35),expandValues,'defer','Nested high-fanout constraints require reader trials.'],
  ['prefix-factor','Factor common lexical prefixes across neighboring schema enumeration strings',prefixes,unprefix,'defer','The reader reconstructs full legal subtype names.'],
  ['family-projection','Derive routed response fact and subtype lists from family contracts',projection,r=>projection(r,true),'candidate','Use exclusively on byte-equivalent ordered lists.'],
  ['coverage-product','Express the complete fact-by-status grid as a Cartesian product',coverage,r=>coverage(r,true),'candidate','Needs coverage-vector emission tests on broad families.'],
  ['raw-frames','Frame raw source as byte-length-delimited UTF-8 after a JSON header',sourceFrames,unframe,'defer','Provider consumes text; local frame parsing is unavailable to it.'],
  ['word-glossary','Dictionary-code repeated legal words inside the evidence text',dictionaryWords,r=>dictionaryWords(r,true),'reject','A direct quote has to be reconstructed word by word.'],
  ['key-legend','Abbreviate repeated JSON property names with an in-request legend',shortKeys,r=>shortKeys(r,true),'defer','Aliases per document change the model-facing grammar.'],
  ['binary-codec','Deflate and base64 the entire packet and test local round trip',r=>deflateRawSync(JSON.stringify(r)).toString('base64'),s=>JSON.parse(inflateRawSync(Buffer.from(s,'base64'))),'reject','The CLI prohibits executable tools and supplies no decoder.'],
];

module.exports={methods,spans,bytes,walk};
