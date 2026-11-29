// Display labels for every registry key a user can see.
//
// Ben, 2026-07-26, on the phrasebook: raw keys like "concepts * exclusivity_declined"
// are unacceptable — "NO raw registry keys/underscores anywhere user-facing".
//
// The registries already carry most of what's needed:
//   db/seeds/vocab/action_types.json  84 rows, each with `display_label`
//   db/seeds/vocab/attributes.json    41 dimensions; every VALUE has a
//                                     `display_label`, but no dimension does
//   db/seeds/vocab/concepts.json      21 rows, each with `label` + `definition`
//
// So the only thing written here is the missing DIMENSION labels (and a short
// list of open-jsonb attribute keys the extractor emits that no dimension row
// covers). Those are presentation strings only — they name nothing new, they
// change no semantics, and Principle 7 is untouched: no action type, attribute
// value or concept is minted here.
//
// SERVER-ONLY BY CONVENTION. The three seed files total ~150 KB; requiring
// this module from a component would bundle all of it into the browser. Call
// it from lib/server/* while building props and ship the resulting strings.

'use strict';

const ACTION_TYPES = require('../../db/seeds/vocab/action_types.json');
const ATTRIBUTES = require('../../db/seeds/vocab/attributes.json');
const CONCEPTS = require('../../db/seeds/vocab/concepts.json');
const LINK_TYPES = require('../../db/seeds/vocab/link_types.json');

/* ------------------------------------------------------- written labels */

/**
 * Dimension display labels. Every registry row in attributes.json has
 * `display_label` on its VALUES and none on the dimension itself, so these are
 * written here rather than invented at each call site. Title voice: what a
 * chip's caption should read as in front of its value.
 */
const DIMENSION_LABEL = {
  channel: 'Channel',
  actor_direction: 'Role',
  response_valence: 'Response',
  position_stance: 'Stance',
  posture: 'Posture',
  term_payload: 'Term',
  agreement_type: 'Agreement',
  document_stage: 'Draft stage',
  proposal_nature: 'Proposal',
  conditionality: 'Conditional on',
  cause: 'Reason',
  firmness: 'Firmness',
  reengagement_timeline: 'Re-engagement',
  statement_subject: 'Subject',
  report_kind: 'Report',
  process_scope: 'Process',
  valence: 'Outcome',
  publicity: 'Publicity',
  first_contact: 'Contact',
  revision: 'Revision',
  context: 'Context',
  check_type: 'Market check',
  scope: 'Scope',
  catalyst_kind: 'Catalyst',
  disposition: 'Disposition',
  terms_indicated: 'Terms',
  outcome: 'Outcome',
  session_kind: 'Session',
  deadline_subject: 'Deadline for',
  deadline_bindingness: 'Deadline',
  withdrawal_mode: 'Withdrawal',
  decline_mode: 'Decline',
  permission_outcome: 'Permission',
  substance: 'Substance',
  board_impression: 'Board view',
  reverse: 'Direction',
  on_behalf_of: 'Acting for',
  deadline_date: 'Deadline date',
  notice_basis: 'Notice basis',
  information_kind: 'Information',
  information_detail: 'Detail',
  // open-jsonb keys the extractor emits that no dimension row covers
  kind: 'Interest',
  term_keys: 'Terms',
  process: 'Process',
};

/**
 * Attribute keys that must NEVER reach a reader. `_r4_attrs_note` is the
 * resolver's own round-4 adjudication marker ("positions/postures linkage
 * pending resolver task"); it is pipeline bookkeeping, not a finding about a
 * deal, and it was rendering as a chip.
 */
const SUPPRESSED_ATTRS = new Set(['_r4_attrs_note']);

/** Values whose registry label is redundant next to its dimension caption. */
const VALUE_OVERRIDE = {
  'on_behalf_of:board': 'the board',
  'on_behalf_of:committee': 'the special committee',
  'reverse:true': 'reverse',
  'reverse:false': 'standard',
  'terms_indicated:true': 'indicated',
  'terms_indicated:false': 'not indicated',
  'first_contact:true': 'first contact',
  'first_contact:false': 're-contact',
};

/* ------------------------------------------------------------- indexes */

const actionTypeRows = ACTION_TYPES.action_types || [];
const conceptRows = CONCEPTS.concepts || [];
const dimensionRows = ATTRIBUTES.dimensions || [];

const ACTION_TYPE_LABEL = new Map(actionTypeRows.map((r) => [r.key, r.display_label]));
const ACTION_TYPE_FAMILY = new Map(actionTypeRows.map((r) => [r.key, r.family && r.family.name]));
const CONCEPT = new Map(conceptRows.map((r) => [r.key, r]));

const VALUE_LABEL = new Map();
for (const dim of dimensionRows) {
  for (const v of dim.values || []) {
    if (v && v.key) VALUE_LABEL.set(`${dim.dimension}:${v.key}`, v.display_label || null);
  }
}

/* ------------------------------------------------ keys inside prose */

/**
 * The registries' own `definition` fields are written for vocabulary authors,
 * so they cite sibling keys inline:
 *
 *   exclusivity_declined: "…The response branches require a prior
 *     exclusivity_requested in the same responds_to thread."
 *   best_and_final: "…captured as the best_and_final posture."
 *
 * Rendering a definition verbatim therefore leaks keys into user-facing text —
 * caught by tests/ui/phrasebook/no-raw-keys.test.js, which is what that gate is
 * for. This substitutes each key for the label the registry ALREADY gives it,
 * so the sentence keeps its meaning and loses its underscores. It is a label
 * swap, never a rewrite: any snake_case token with no registry entry is simply
 * de-underscored rather than reworded, so nothing is silently invented.
 */
const PROSE_LABEL = new Map();
{
  for (const r of actionTypeRowsForProse()) PROSE_LABEL.set(r.key, String(r.display_label || '').toLowerCase());
  for (const r of CONCEPTS.concepts || []) PROSE_LABEL.set(r.key, String(r.label || '').toLowerCase());
  for (const r of LINK_TYPES.link_types || []) PROSE_LABEL.set(r.key, String(r.display_label || r.label || '').toLowerCase());
  for (const dim of ATTRIBUTES.dimensions || []) {
    for (const v of dim.values || []) {
      if (v && v.key && !PROSE_LABEL.has(v.key)) PROSE_LABEL.set(v.key, String(v.display_label || '').toLowerCase());
    }
  }
  for (const [k, v] of PROSE_LABEL) if (!v) PROSE_LABEL.delete(k);
}

function actionTypeRowsForProse() {
  return ACTION_TYPES.action_types || [];
}

/** Swap every registry key inside a sentence for its own registry label. */
function humanizeRegistryText(text) {
  if (!text) return text;
  return String(text).replace(/\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g, (key) => {
    const label = PROSE_LABEL.get(key);
    if (label) return label;
    return key.replace(/_/g, ' ');
  });
}

/* ------------------------------------------------------------ accessors */

/** Last-resort humanisation for a key no registry covers. Never a bare key. */
function humanizeKey(key) {
  if (key === null || key === undefined || key === '') return null;
  const s = String(key).replace(/[_:]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** `action_types.display_label`, e.g. document_executed -> "Document executed". */
function actionTypeLabel(key) {
  return ACTION_TYPE_LABEL.get(key) || humanizeKey(key);
}

function actionTypeFamily(key) {
  return ACTION_TYPE_FAMILY.get(key) || null;
}

/** Caption for an attribute dimension, e.g. agreement_type -> "Agreement". */
function dimensionLabel(dim) {
  return DIMENSION_LABEL[dim] || humanizeKey(dim);
}

/** Registry `display_label` for one attribute value, e.g. call -> "Phone call". */
function attrValueLabel(dim, value) {
  if (value === null || value === undefined || value === '') return null;
  const raw = typeof value === 'object' ? JSON.stringify(value) : String(value);
  const override = VALUE_OVERRIDE[`${dim}:${raw}`];
  if (override) return override;
  // Even a registry display_label can cite a sibling key — information_kind's
  // "other" is literally "Other materials (see information_detail)" — so the
  // prose swap runs over the label too, not just over definitions.
  // Some extractor values are comma-joined multi-values (term_keys,
  // information_kind); label each part through the registry, not the whole.
  if (raw.includes(',')) {
    const parts = raw
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => humanizeRegistryText(VALUE_LABEL.get(`${dim}:${p}`) || humanizeKey(p)));
    return parts.join(', ');
  }
  return humanizeRegistryText(VALUE_LABEL.get(`${dim}:${raw}`) || humanizeKey(raw));
}

function conceptLabel(key) {
  const c = CONCEPT.get(key);
  return (c && c.label) || humanizeKey(key);
}

/**
 * The one-line plain-English reading of a concept, for the phrasebook's
 * "Interpreted as: …" line. It is the concept's OWN `definition`, cut at the
 * first em dash — the registry writes definitions as "<the plain statement> —
 * <the branch detail>", so the head clause is already the sentence a reader
 * wants and the tail belongs in the expandable detail.
 */
function conceptReading(key) {
  const c = CONCEPT.get(key);
  if (!c || !c.definition) return null;
  const head = String(c.definition).split(/\s+—\s+/)[0].trim();
  return humanizeRegistryText(head.replace(/\.$/, ''));
}

function conceptDefinition(key) {
  const c = CONCEPT.get(key);
  return c && c.definition ? humanizeRegistryText(c.definition) : null;
}

/** The registry's own recorded phrasings for a concept — the matched terms. */
function conceptSignature(key) {
  const c = CONCEPT.get(key);
  return (c && Array.isArray(c.text_signature) ? c.text_signature : []).slice();
}

/** Every chip a row's typed record should show, already labelled. */
function recordChips(record) {
  if (!record || typeof record !== 'object') return [];
  const chips = [];
  const push = (dim, value) => {
    if (value === null || value === undefined || value === '') return;
    if (SUPPRESSED_ATTRS.has(dim)) return;
    const label = attrValueLabel(dim, value);
    if (!label) return;
    chips.push({ dimension: dimensionLabel(dim), value: label });
  };
  for (const dim of ['channel', 'valence', 'publicity', 'cause', 'agreement_type', 'document_stage']) {
    push(dim, record[dim]);
  }
  if (record.attrs && typeof record.attrs === 'object') {
    for (const [k, v] of Object.entries(record.attrs)) push(k, v);
  }
  return chips;
}

/**
 * Plain-English rendering of a compiler failure reason. The reasons are typed
 * keys (III.0); this is the sentence each one means.
 */
const FAILURE_REASON = {
  // lib/query-nl/failures.js REASONS, each said as the sentence it means.
  untyped_dimension:
    'That asks about something the corpus does not record. It indexes what parties did, said and signed — not what they thought, believed or intended.',
  no_pattern_match: 'No recorded pattern matches that question yet.',
  empty_question: 'There was no question to run.',
  not_a_string: 'There was no question to run.',
  no_lexical_content: 'That question has no searchable content in it.',
  llm_declined: 'The question could not be reduced to anything the index can search for.',
  llm_proposal_invalid: 'The question could not be reduced to a query the index would accept.',
  // reasons other callers may pass through
  concept_not_active: 'That pattern is drafted but not yet certified for querying.',
  not_answerable: 'That question is not answerable from the recorded index.',
};

function failureSentence(reason) {
  return FAILURE_REASON[reason] || `${humanizeKey(reason)}.`;
}

/** Plain-English rendering of an unmatched-fragment reason. */
const FRAGMENT_REASON = {
  stopword: 'an ordinary connecting word',
  no_lexicon_entry: 'not a phrase the index knows',
  ambiguous_term: 'the term could mean more than one thing',
  unsupported_filter: 'not something results can be filtered on',
  not_matched_to_registry_vocabulary: 'not a phrase the vocabulary records',
  // III.0: participant identity lives in action_participants, which is not a
  // selector source, so naming a party never narrows a result set.
  no_actor_identity_predicate: 'results are not filtered by who a party is',
};

function fragmentSentence(reason) {
  return FRAGMENT_REASON[reason] || humanizeKey(reason);
}

module.exports = {
  humanizeKey,
  humanizeRegistryText,
  actionTypeLabel,
  actionTypeFamily,
  dimensionLabel,
  attrValueLabel,
  conceptLabel,
  conceptReading,
  conceptDefinition,
  conceptSignature,
  recordChips,
  failureSentence,
  fragmentSentence,
  DIMENSION_LABEL,
  SUPPRESSED_ATTRS,
};
