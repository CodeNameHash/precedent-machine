// "The full vocabulary" — every action type the registry carries, said in
// English, with its applicable attribute values as sub-categories.
//
// Ben, 2026-07-27, verbatim: "why do few options - why can't we show the full
// suite of options - like board met - offer received with all of the sub
// categories?"
//
// The answer to "why do few options" is that ./concept-catalog.js browses the
// 21 seeded CONCEPTS — the compiled patterns — which is a much smaller thing
// than the vocabulary itself. This module browses the vocabulary: all 84 action
// types from db/seeds/vocab/action_types.json, grouped by their own
// `family.name`, and for each type the attribute dimensions whose `applies_to`
// names it (db/seeds/vocab/attributes.json) with their values' display labels.
// Nothing here is invented — Principle 7 — and no key reaches rendered text:
// every chip carries its registry `display_label`, the key travels in the href,
// which is a machine surface (tests/ui/phrasebook/no-raw-keys.test.js).
//
// HOW A TYPE CHIP RUNS ITS QUERY. Literally, not by re-compiling a label: the
// page builds
//   {kind: 'PHRASEBOOK', level: 'track',
//    select: {union: [{source: 'actions', where: [{field: 'action_type', ...},
//                                                 {field: 'attrs.<dim>', ...}]}]}}
// runs it through lib/query-ir/validate.js, and hands it to
// loadPhrasebookResult({ir}) — the same door ?concept= and a saved ?q= link
// come through.
//
// THE `attrs.` PREFIX IS LOAD-BEARING. Per-type attributes live in the actions
// row's jsonb `attrs` column, not as executor-visible columns (see
// ATTR_DIMENSIONS in lib/query-nl/registry.js and normalizeIrFields in
// lib/query-ir/ir.js). A bare dimension name throws at execution — verified
// live: `field "context" is not queryable on source "actions"`. Addressed as
// `attrs.context` the same query returns rows.
//
// SERVER-ONLY BY CONVENTION, like ./concept-catalog.js and
// lib/storylines/registry-labels.js: it requires two seed registries, so it is
// required inside getServerSideProps and only its finished strings ship.

'use strict';

const ACTION_TYPES = require('../../../db/seeds/vocab/action_types.json');
const ATTRIBUTES = require('../../../db/seeds/vocab/attributes.json');
const { validate } = require('../../../lib/query-ir/validate');
const labels = require('../../../lib/storylines/registry-labels');

const TYPES = new Map((ACTION_TYPES.action_types || []).map((t) => [t.key, t]));

/**
 * dimension key -> row, restricted to dimensions that (a) declare `applies_to`
 * and (b) carry an enumerated value list. A dimension with no `applies_to`
 * (channel, posture, term_payload …) applies corpus-wide and is not a
 * SUB-category of any one type; a free-text dimension (notice_basis,
 * information_detail, deadline_date — `value_type: 'text'`, empty `values`)
 * has no finite set of chips to offer. Neither is guessed at.
 */
const SCOPED_DIMENSIONS = (ATTRIBUTES.dimensions || []).filter(
  (d) => Array.isArray(d.applies_to) && d.applies_to.length && Array.isArray(d.values) && d.values.length
);

/**
 * Scoped to a type but with NO enumerable values — `value_type: 'text'` rows
 * such as board_impression (which is the only sub-category the registry scopes
 * to board_met, the very example Ben named). They cannot become chips, and the
 * page says so in a line rather than leaving a reader to conclude the type has
 * no sub-categories at all.
 */
const FREE_TEXT_DIMENSIONS = (ATTRIBUTES.dimensions || []).filter(
  (d) => Array.isArray(d.applies_to) && d.applies_to.length && !(Array.isArray(d.values) && d.values.length)
);

/** action type key -> the dimension rows whose applies_to names it. */
const DIMENSIONS_BY_TYPE = new Map();
for (const d of SCOPED_DIMENSIONS) {
  for (const typeKey of d.applies_to) {
    if (!DIMENSIONS_BY_TYPE.has(typeKey)) DIMENSIONS_BY_TYPE.set(typeKey, []);
    DIMENSIONS_BY_TYPE.get(typeKey).push(d);
  }
}

const FREE_TEXT_BY_TYPE = new Map();
for (const d of FREE_TEXT_DIMENSIONS) {
  for (const typeKey of d.applies_to) {
    if (!FREE_TEXT_BY_TYPE.has(typeKey)) FREE_TEXT_BY_TYPE.set(typeKey, []);
    FREE_TEXT_BY_TYPE.get(typeKey).push(d);
  }
}

/** Display labels of the free-text sub-categories scoped to a type. */
function freeTextDimensionsFor(typeKey) {
  return (FREE_TEXT_BY_TYPE.get(typeKey) || []).map((d) => labels.dimensionLabel(d.dimension));
}

/** A registry `status` of "active" is certified; anything else is a draft. */
function isActive(row) {
  return String(row.status || '').startsWith('active');
}

/**
 * A definition's first sentence, with any sibling registry key inside it
 * swapped for its label. Shown as the chip's tooltip only — the definitions run
 * to several lines and 84 of them between the ask box and the answer would be
 * the wall of text the concept chips already avoid.
 */
function typeReading(key) {
  const row = TYPES.get(key);
  if (!row || !row.definition) return null;
  const humanised = labels.humanizeRegistryText(row.definition);
  const cut = /^[^.;]+[.;]/.exec(humanised);
  return (cut ? cut[0].replace(/[.;]$/, '') : humanised).trim() || null;
}

/**
 * @param {string} typeKey
 * @returns {{dimension: string, label: string, values: {value: string, label: string}[]}[]}
 *   the sub-categories that genuinely apply to this type, [] for the 60-odd
 *   types the registry scopes no dimension to.
 */
function subFiltersFor(typeKey) {
  const dims = DIMENSIONS_BY_TYPE.get(typeKey) || [];
  return dims
    .filter((d) => isActive(d))
    .map((d) => ({
      dimension: d.dimension,
      label: labels.dimensionLabel(d.dimension),
      values: d.values.map((v) => ({
        value: v.key,
        label: labels.attrValueLabel(d.dimension, v.key),
      })),
    }));
}

/** True when `dimension`/`value` is a real sub-category of `typeKey`. */
function isApplicable(typeKey, dimension, value) {
  const dim = subFiltersFor(typeKey).find((d) => d.dimension === dimension);
  if (!dim) return false;
  if (value === null || value === undefined) return true;
  return dim.values.some((v) => v.value === value);
}

function chipFor(row) {
  return {
    key: row.key,
    label: row.display_label,
    reading: typeReading(row.key),
    draft: !isActive(row),
    href: `/storylines?type=${encodeURIComponent(row.key)}`,
    subCount: subFiltersFor(row.key).reduce((n, d) => n + d.values.length, 0),
  };
}

/**
 * The whole affordance, ready to render: one group per registry family, in
 * family-id order, each chip in registry order. The captions are the families'
 * OWN `family.name` — nothing is written here.
 *
 * @returns {{familyId: string, title: string, chips: object[]}[]}
 */
function buildVocabularyGroups() {
  const byFamily = new Map();
  for (const row of TYPES.values()) {
    const id = (row.family && row.family.id) || 'F0';
    const title = (row.family && row.family.name) || 'Other';
    if (!byFamily.has(id)) byFamily.set(id, { familyId: id, title, chips: [] });
    byFamily.get(id).chips.push(chipFor(row));
  }
  return [...byFamily.values()].sort((a, b) => {
    const n = (s) => Number(String(s.familyId).replace(/\D/g, '')) || 0;
    return n(a) - n(b) || a.familyId.localeCompare(b.familyId);
  });
}

/**
 * The literal typed query behind a type chip. Returns null — never a throw and
 * never a partial IR — for an unknown type, an inapplicable dimension, a value
 * outside that dimension, or an IR the validator rejects. The page turns a null
 * into the same typed "not in the vocabulary" notice an unknown ?concept= gets.
 *
 * @param {string} typeKey a db/seeds/vocab/action_types.json key
 * @param {{dimension?: string|null, value?: string|null}} [attr]
 */
function irForType(typeKey, attr = {}) {
  if (!TYPES.has(typeKey)) return null;
  const where = [{ field: 'action_type', op: 'eq', value: typeKey }];
  const { dimension = null, value = null } = attr || {};
  if (dimension) {
    if (value === null || value === undefined) return null;
    if (!isApplicable(typeKey, dimension, value)) return null;
    // `attrs.<dimension>`, never the bare name — see the header note.
    where.push({ field: `attrs.${dimension}`, op: 'eq', value });
  }
  const ir = {
    kind: 'PHRASEBOOK',
    level: 'track',
    select: { union: [{ source: 'actions', where }] },
    limit_contract: { page_size: 25, per_deal_cap: 3 },
  };
  return validate(ir).ok ? ir : null;
}

/**
 * The line shown above a type chip's results, in display labels only:
 * `{title: 'Diligence session held', reading: 'Session: Management presentation'}`.
 */
function typeHeading(typeKey, attr = {}) {
  const row = TYPES.get(typeKey);
  if (!row) return null;
  const { dimension = null, value = null } = attr || {};
  let reading = null;
  if (dimension && value != null && isApplicable(typeKey, dimension, value)) {
    reading = `${labels.dimensionLabel(dimension)}: ${labels.attrValueLabel(dimension, value)}`;
  }
  return { title: row.display_label, reading };
}

/**
 * The sub-filter row shown alongside a type's results: one group per applicable
 * dimension, every chip carrying its finished label and its own href. `active`
 * marks the value currently applied so the row can show it as chosen and offer
 * the way back out.
 */
function subFilterView(typeKey, attr = {}) {
  const { dimension = null, value = null } = attr || {};
  const groups = subFiltersFor(typeKey).map((d) => ({
    dimension: d.dimension,
    label: d.label,
    values: d.values.map((v) => ({
      value: v.value,
      label: v.label,
      active: d.dimension === dimension && v.value === value,
      href: `/storylines?type=${encodeURIComponent(typeKey)}&attr=${encodeURIComponent(`${d.dimension}:${v.value}`)}`,
    })),
  }));
  const freeText = freeTextDimensionsFor(typeKey);
  if (!groups.length && !freeText.length) return null;
  return {
    groups,
    freeText,
    allHref: `/storylines?type=${encodeURIComponent(typeKey)}`,
    anyActive: Boolean(dimension && value),
  };
}

/** "session_kind:management_presentation" -> {dimension, value}; null if unparseable. */
function parseAttrParam(raw) {
  if (typeof raw !== 'string') return null;
  const i = raw.indexOf(':');
  if (i <= 0 || i === raw.length - 1) return null;
  return { dimension: raw.slice(0, i), value: raw.slice(i + 1) };
}

module.exports = {
  buildVocabularyGroups,
  subFiltersFor,
  freeTextDimensionsFor,
  subFilterView,
  isApplicable,
  irForType,
  typeHeading,
  typeReading,
  parseAttrParam,
  isActive,
  TYPES,
  DIMENSIONS_BY_TYPE,
};
