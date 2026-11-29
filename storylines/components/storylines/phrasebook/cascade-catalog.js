// The "Detailed filters" cascade — the model behind the dropdowns.
//
// Ben, 2026-07-27, verbatim: "this should be fucking simple". So: no chip
// walls. One collapsed disclosure, and inside it a cascade of ordinary
// dropdowns — pick an event type, the next dropdown fills with THAT type's
// sub-categories, press Go.
//
// This module is the pure model for that affordance. It owns no React and no
// DOM: it turns the seeded registries into finished option lists (display
// labels only — a key never reaches rendered text, only an option `value`,
// which is a machine surface exactly as an href is) and it is unit-testable
// on its own. ./DetailedFilters.js renders it.
//
// THREE DROPDOWN GROUPS, three different query doors, all of them already
// built:
//
//   1. Event type      -> `?type=<action_type>` (+ `&attr=<dim>:<value>`)
//      the door ./vocabulary-catalog.js irForType() opens. All 84 registry
//      action types, split across two selects because one select of 84 is a
//      scroll, not a control. The split is by FAMILY, not by hand: F1–F4, F6,
//      F9 and F14 are the running of a process; F7, F8, F10–F13, F15 and F16
//      are what comes out of it and who governs it. Every type appears in
//      exactly one select, and the family's OWN `family.name` is the optgroup
//      caption — nothing here is written, per Principle 7.
//
//   2. Curated patterns -> `?concept=<concept>`
//      the door ./concept-catalog.js irForConcept() opens. The 21 seeded
//      concepts, as one dropdown instead of the chip row they used to be.
//
//   3. Who does what    -> `?q=<base64url IR>`
//      the door lib/storylines/ir-url.js buildShareUrl() opens — the same one
//      a saved link comes through, which already executes arbitrary VALIDATED
//      IR. See WHO_ENTRIES below for what is and is not expressible.
//
// SERVER-ONLY BY CONVENTION, like its two sibling catalogs: it requires the
// seed registries, so it is required inside getServerSideProps and only its
// finished strings ship.

'use strict';

const ACTION_TYPES = require('../../../db/seeds/vocab/action_types.json');
const vocab = require('./vocabulary-catalog');
const concepts = require('./concept-catalog');
const { validate } = require('../../../lib/query-ir/validate');
const { buildShareUrl } = require('../../../lib/storylines/ir-url');

const TYPES = ACTION_TYPES.action_types || [];

/* ------------------------------------------------------ 1. the type selects */

/**
 * Which of the two type selects each registry family belongs to. Keyed by
 * family id so a family RENAME does not move a type between selects, and
 * asserted exhaustive at module load: a new family in the seed is a loud
 * failure here rather than 6 action types silently vanishing from the page.
 */
const FAMILY_SPLIT = {
  F1: 'process', // Process initiation & outreach
  F2: 'process', // IOIs & bids
  F3: 'process', // Responses & price negotiation
  F4: 'process', // Exclusivity
  F6: 'process', // Diligence
  F9: 'process', // Alternatives & go-shop
  F14: 'process', // Financing
  F7: 'outcome', // Board & committee
  F8: 'outcome', // Advisors & conflicts
  F10: 'outcome', // Interruption, termination & resumption
  F11: 'outcome', // Leaks & public
  F12: 'outcome', // Documentation, execution & announcement
  F13: 'outcome', // Post-signing
  F15: 'outcome', // Regulatory & litigation
  F16: 'outcome', // Shareholders, activists & interests
};

/** Fixed presentation copy (IV.5 rule 2) — names no vocabulary. */
const SELECT_TITLES = {
  process: 'Process events',
  outcome: 'Outcome & governance events',
};

const SELECT_ORDER = ['process', 'outcome'];

function familyIdOf(row) {
  return (row.family && row.family.id) || 'F0';
}

function familyNameOf(row) {
  return (row.family && row.family.name) || 'Other';
}

/**
 * The two type dropdowns, each as optgroups of its families.
 *
 * @returns {{id: string, title: string, groups: {label: string, options:
 *   {value: string, label: string, draft: boolean}[]}[]}[]}
 */
function buildTypeSelects() {
  const bySelect = new Map(SELECT_ORDER.map((id) => [id, new Map()]));
  for (const row of TYPES) {
    const familyId = familyIdOf(row);
    const selectId = FAMILY_SPLIT[familyId];
    if (!selectId) {
      // Exhaustiveness, enforced rather than assumed — a family the seed adds
      // and this table does not know about must not disappear from the page.
      throw new Error(
        `cascade-catalog: action type "${row.key}" is in family "${familyId}", which FAMILY_SPLIT does not place in a select`
      );
    }
    const groups = bySelect.get(selectId);
    const name = familyNameOf(row);
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push({
      value: row.key,
      label: row.display_label,
      draft: !vocab.isActive(row),
    });
  }
  return SELECT_ORDER.map((id) => ({
    id,
    title: SELECT_TITLES[id],
    groups: [...bySelect.get(id).entries()].map(([label, options]) => ({ label, options })),
  }));
}

/* --------------------------------------------- 2. the sub-filter dropdowns */

/**
 * type key -> its applicable sub-categories, as option lists. Only the 21
 * types the registry actually scopes an ENUMERATED dimension to appear; the
 * other 63 have no second dropdown to fill, which is the honest answer rather
 * than an empty control. ~7.5 KB of finished strings, small enough to ship
 * whole so the cascade repopulates with no round trip.
 *
 * @returns {Object<string, {dimension: string, label: string, options:
 *   {value: string, label: string}[]}[]>}
 */
function buildSubFilterMap() {
  const out = {};
  for (const key of vocab.TYPES.keys()) {
    const dims = vocab.subFiltersFor(key);
    if (!dims.length) continue;
    out[key] = dims.map((d) => ({
      dimension: d.dimension,
      label: d.label,
      // `<dimension>:<value>` is exactly what ?attr= already parses
      // (vocabulary-catalog.parseAttrParam), so the select's value IS the
      // submitted param and needs no assembly on the way out.
      options: d.values.map((v) => ({ value: `${d.dimension}:${v.value}`, label: v.label })),
    }));
  }
  return out;
}

/**
 * The pure repopulation helper the cascade turns on, and the thing the test
 * suite exercises instead of a DOM: given the currently-picked type, what does
 * the next dropdown contain?
 *
 * @param {Object} subFilterMap as built by buildSubFilterMap()
 * @param {string|null} typeKey
 * @returns {{dimension: string, label: string, options: {value, label}[]}[]}
 *   always an array — [] when no type is picked, or when the picked type has
 *   no enumerated sub-category. Never null, so a caller never branches on shape.
 */
function subFilterSelectsFor(subFilterMap, typeKey) {
  if (!typeKey) return [];
  const dims = (subFilterMap || {})[typeKey];
  return Array.isArray(dims) ? dims : [];
}

/* ------------------------------------------------ 3. the curated patterns */

/** The 21 seeded concepts as one dropdown, grouped as the chip rows were. */
function buildConceptSelect() {
  return concepts.buildConceptGroups().map((g) => ({
    label: g.title,
    options: g.chips.map((c) => ({ value: c.key, label: c.label })),
  }));
}

/* --------------------------------------------------- 4. "Who does what" ---
 *
 * Ben, 2026-07-27, verbatim: "Why can't I filter by bidder offering best and
 * final or target asking for it?"
 *
 * WHAT THE IR CAN AND CANNOT EXPRESS HERE — established by running each
 * candidate against the live executor, not by reading the schema:
 *
 *   CAN. `postures` is a first-class IR source (lib/query-exec/rest.js
 *   SOURCES) whose `posture_type` is a queryable column. The registry assigns
 *   best_and_final for the term of art only (db/seeds/vocab/concepts.json:
 *   "a party claims its proposal is 'best and final'"), so the posture itself
 *   carries the claim. Live: 17 passages.
 *
 *   CAN. `actions.action_type` and the per-type `attrs.*` keys are queryable,
 *   so "solicits final bids" is deadline_imposed narrowed to
 *   deadline_subject=final_bids, unioned with bid_solicited. Live: 1 passage
 *   (bid_solicited has no rows in this 12-deal corpus; deadline_imposed has
 *   one final-bids row).
 *
 *   CANNOT — and this is the honest limit of the two labels below. The party
 *   ROLE is not enforceable by either predicate:
 *
 *     - `postures` carries `actor_id` (a uuid into `actors`) but no side or
 *       role column, `actors` is not an IR source at all, and the IR permits
 *       exactly ONE hop, so `action.action_participants.side` off a posture is
 *       rejected outright: "dotted path crosses more than one hop".
 *     - `actions` DOES hop to `action_participants`, whose `side`
 *       (target|bidder) and `role` (actor|counterparty|present) are queryable
 *       and compile correctly — but under the pinned release the phrasebook
 *       always executes against, EVERY such predicate returns zero. The hop is
 *       deferred and rewound by lib/query-exec/select.js rewindHops(), which
 *       maps each hop row to a deal via `r.deal_id`; `action_participants` has
 *       no deal_id column, so applyWatermark() excludes all of them as
 *       "deal_not_in_release" and no hop row is left to witness EXISTS.
 *       Reproduced: the final-bids selector returns 1 row live and 1 row
 *       pinned; add `participants.side = target` and it is 1 live, 0 pinned.
 *
 *   So the two entries are labelled with the party the REGISTRY's own
 *   semantics put behind the move, and the `note` on each selector records
 *   that the side is not a filter. Corroborated against the ledger rather than
 *   assumed: the one final-bids row carries action_participants side=target
 *   role=actor. Nothing here fabricates a predicate it cannot run.
 */

const WHO_ENTRIES = [
  {
    id: 'bidder_best_and_final',
    label: 'Bidder claims best and final',
    ir: {
      kind: 'PHRASEBOOK',
      level: 'track',
      select: {
        union: [
          {
            source: 'postures',
            where: [{ field: 'posture_type', op: 'eq', value: 'best_and_final' }],
            // Kept short: this note travels inside the ?q= URL. The full
            // reasoning is in this module's header.
            note: 'Claimant side is registry semantics, not a predicate — postures has no side column.',
          },
        ],
      },
      limit_contract: { page_size: 25, per_deal_cap: 3 },
    },
  },
  {
    id: 'target_solicits_final_bids',
    label: 'Target solicits final bids',
    ir: {
      kind: 'PHRASEBOOK',
      level: 'track',
      select: {
        union: [
          {
            source: 'actions',
            where: [
              { field: 'action_type', op: 'eq', value: 'deadline_imposed' },
              { field: 'attrs.deadline_subject', op: 'eq', value: 'final_bids' },
            ],
            note: 'Soliciting side verified in the ledger (side=target, role=actor), not filterable under a pinned release.',
          },
          {
            source: 'actions',
            where: [{ field: 'action_type', op: 'eq', value: 'bid_solicited' }],
            note: 'No rows in the 12-deal corpus yet; carried so the entry keeps its meaning as the corpus grows.',
          },
        ],
      },
      limit_contract: { page_size: 25, per_deal_cap: 3 },
    },
  },
];

/**
 * The "Who does what" dropdown: hand-written labels over VALIDATED IR, each
 * carried in the `?q=` link a saved query already travels in. An entry whose
 * IR does not validate is DROPPED rather than shipped as a dead option — the
 * page must never offer a control that cannot run.
 *
 * @returns {{value: string, label: string}[]} `value` is the base64url `?q=`
 *   payload, which is the form value the select submits.
 */
function buildWhoSelect() {
  const options = [];
  for (const entry of WHO_ENTRIES) {
    if (!validate(entry.ir).ok) continue;
    // buildShareUrl encodes and re-validates; take the q it produced so the
    // option value is byte-identical to what a shared link carries.
    const url = buildShareUrl({ ir: entry.ir });
    const q = new URLSearchParams(url.slice(url.indexOf('?') + 1)).get('q');
    if (!q) continue;
    options.push({ value: q, label: entry.label });
  }
  return options;
}

/** The IR behind a "Who does what" entry, by id — for tests and for reuse. */
function irForWho(id) {
  const entry = WHO_ENTRIES.find((e) => e.id === id);
  if (!entry) return null;
  const ir = JSON.parse(JSON.stringify(entry.ir));
  return validate(ir).ok ? ir : null;
}

/* ---------------------------------------------------------- the whole model */

/**
 * Everything ./DetailedFilters.js needs, as finished strings, plus the
 * currently-applied selection so reopening the disclosure shows the controls
 * that produced the view rather than an empty form.
 *
 * @param {{typeKey?: string|null, attr?: {dimension: string, value: string}|null,
 *   conceptKey?: string|null}} [current]
 */
function buildCascadeModel(current = {}) {
  const { typeKey = null, attr = null, conceptKey = null } = current || {};
  const applicable = typeKey && vocab.TYPES.has(typeKey) ? typeKey : null;
  return {
    typeSelects: buildTypeSelects(),
    subFilterMap: buildSubFilterMap(),
    conceptGroups: buildConceptSelect(),
    whoOptions: buildWhoSelect(),
    current: {
      type: applicable,
      attr:
        applicable && attr && attr.dimension && attr.value && vocab.isApplicable(applicable, attr.dimension, attr.value)
          ? `${attr.dimension}:${attr.value}`
          : null,
      concept: conceptKey || null,
    },
  };
}

module.exports = {
  FAMILY_SPLIT,
  SELECT_TITLES,
  SELECT_ORDER,
  WHO_ENTRIES,
  buildTypeSelects,
  buildSubFilterMap,
  subFilterSelectsFor,
  buildConceptSelect,
  buildWhoSelect,
  irForWho,
  buildCascadeModel,
};
