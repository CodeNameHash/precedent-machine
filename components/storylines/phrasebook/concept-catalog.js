// "Browse by pattern" — the seeded concept registry, said in English.
//
// Ben, 2026-07-27, verbatim: "on the phrasebook I'd have a way to also search
// by filters - all looking human text like not machine code."
//
// Every chip on the page comes from db/seeds/vocab/concepts.json and nowhere
// else (Principle 7: agents never invent action types/attrs/concepts). A chip
// carries three things, all of them registry-owned:
//   label   — the concept's own `label` ("Board rejected bid"), never its key
//   reading — the concept's own `definition`, cut at the first em dash and run
//             through registry-labels' prose swap so sibling keys cited inside
//             a definition come out as labels too
//   href    — /storylines?concept=<key>; the key lives in the URL, which is a
//             machine surface, and never in rendered text
//
// HOW A CHIP RUNS ITS QUERY. Not by round-tripping its label back through the
// NL compiler — that is a guess about compilability, and three of the 21 seeded
// concepts already fail to match on their own label (see validateSuggestions in
// lib/server/phrasebook-data.js). Instead the page reads the concept's SEEDED
// `compiled_predicate` and hands it to loadPhrasebookResult({ir}), the same
// door a saved `?q=` link comes through. All 21 seeded predicates pass
// lib/query-ir/validate.js today, and the page validates again at request time
// rather than trusting that; an unknown or invalid key is a typed notice, not a
// crash.
//
// SERVER-ONLY BY CONVENTION, like lib/storylines/registry-labels.js: this file
// requires the ~150 KB concepts seed, so it is required inside
// getServerSideProps and only its finished strings are shipped to the browser.

'use strict';

const CONCEPTS = require('../../../db/seeds/vocab/concepts.json');
const { validate } = require('../../../lib/query-ir/validate');
const labels = require('../../../lib/storylines/registry-labels');

const ROWS = new Map((CONCEPTS.concepts || []).map((c) => [c.key, c]));

/**
 * Group captions. The registry sorts concepts by the KIND of query they
 * compile to, which is also the only grouping a reader actually feels: a
 * wording question, a question about how something unfolds over time, or a
 * question about which deals qualify. Fixed presentation copy (IV.5 rule 2) —
 * it names no vocabulary and changes no semantics.
 */
const KIND_GROUPS = [
  { kind: 'PHRASEBOOK', title: 'How it is worded' },
  { kind: 'SEQUENCE', title: 'How it unfolds' },
  { kind: 'FILTER_LIST', title: 'Which deals' },
  { kind: 'AGGREGATE', title: 'How often' },
];

const DRAFT_GROUP_TITLE = 'Drafted, not yet certified';

/** A concept counts as certified when its registry status begins "active". */
function isActive(row) {
  return String(row.status || '').startsWith('active');
}

function chipFor(row) {
  return {
    key: row.key,
    label: labels.conceptLabel(row.key),
    reading: labels.conceptReading(row.key),
    href: `/storylines?concept=${encodeURIComponent(row.key)}`,
  };
}

/**
 * The whole affordance, ready to render: an array of
 * `{title, chips: [{key, label, reading, href}]}`, in registry order within
 * each group. Empty groups are dropped, so the page never renders a caption
 * with nothing under it.
 */
function buildConceptGroups() {
  const groups = [];
  for (const g of KIND_GROUPS) {
    const chips = [];
    for (const row of ROWS.values()) {
      if (!isActive(row)) continue;
      const kind = row.compiled_predicate ? row.compiled_predicate.kind : null;
      if (kind === g.kind) chips.push(chipFor(row));
    }
    if (chips.length) groups.push({ title: g.title, chips });
  }
  // Proposed concepts are shown rather than hidden — they run perfectly well
  // through inline emission — but they are shown for what they are, under
  // their own caption, so a reader is never told a drafted pattern is settled.
  const drafts = [...ROWS.values()].filter((row) => !isActive(row)).map(chipFor);
  if (drafts.length) groups.push({ title: DRAFT_GROUP_TITLE, chips: drafts });
  return groups;
}

/** The concept's seeded compiled predicate, as IR. Null if the key is unknown. */
function irForConcept(key) {
  const row = ROWS.get(key);
  if (!row || !row.compiled_predicate) return null;
  // The seed is deep-frozen elsewhere in the process (lib/query-nl/registry.js
  // freezes its own copy of the same require cache entry), and the executor is
  // handed this object directly — clone through JSON so nothing downstream can
  // be surprised by a frozen IR, and so what travels is exactly what a `?q=`
  // link would have carried.
  const ir = JSON.parse(JSON.stringify(row.compiled_predicate));
  const result = validate(ir);
  if (!result.ok) return null;
  return ir;
}

/** The line shown above a chip's results, in place of the "Interpreted as" reading. */
function conceptHeading(key) {
  const row = ROWS.get(key);
  if (!row) return null;
  return { title: labels.conceptLabel(key), reading: labels.conceptReading(key) };
}

module.exports = { buildConceptGroups, irForConcept, conceptHeading, isActive, KIND_GROUPS, DRAFT_GROUP_TITLE };
