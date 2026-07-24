// WP-V5-011 — crosswalk loader + validator (pure; no DB, no side effects).
// Loads db/crosswalk/event-type-crosswalk.json and validates it against the
// signed vocabulary seeds:
//   - every target action_type key exists in db/seeds/vocab/action_types.json
//   - every attr key/value validates against db/seeds/vocab/attributes.json
//     (single documented exception: 'kind' on the F16 interest_* targets,
//     validated against the crosswalk's own closed interest_kind_values list —
//     see notes.interest_kind_exception in the crosswalk file)
//   - every adjudication/drop candidate rule_ref exists in
//     db/seeds/vocab/boundary_rules.json
//   - every old enum value has exactly one disposition
//     (crosswalk | merge | adjudication | drop)

'use strict';

const fs = require('fs');
const path = require('path');

const REPO_ROOT = path.join(__dirname, '..', '..');
const DEFAULT_CROSSWALK_PATH = path.join(REPO_ROOT, 'db', 'crosswalk', 'event-type-crosswalk.json');
const DEFAULT_SEEDS_DIR = path.join(REPO_ROOT, 'db', 'seeds', 'vocab');

// The full deployed source enum. WP1 base (38 values,
// migrations/202607081930_wp1_schema.sql) ...
const WP1_ENUM_VALUES = [
  'outreach_by_bidder',
  'outreach_by_target',
  'nda_signed',
  'indication_received',
  'exclusivity_granted',
  'exclusivity_terminated',
  'negotiation_meeting',
  'board_meeting',
  'special_committee_meeting',
  'special_committee_formed',
  'process_paused',
  'process_resumed',
  'management_projections_delivered',
  'fairness_opinion_delivered',
  'agreement_signed',
  'announcement',
  'director_conflict_disclosed',
  'director_conflict_cleared',
  'director_recusal',
  'director_ownership_disclosed',
  'family_member_relationship_disclosed',
  'management_side_agreement_signed',
  '280g_analysis_delivered',
  'contingent_payout_disclosed',
  'financial_advisor_engaged',
  'financial_advisor_conflict_disclosed',
  'financial_advisor_conflict_cleared',
  'financial_advisor_disclosure_letter_delivered',
  'legal_counsel_engaged',
  'legal_counsel_conflict_disclosed',
  'legal_counsel_conflict_cleared',
  'legal_counsel_role_change',
  'activist_position_disclosed',
  'activist_opposition_filed',
  'counter_proxy_filed',
  'litigation_filed',
  'related_party_agreement_disclosed',
  'contingent_financing_signed',
];

// ... plus the v0.4.0 documentation-verb additions
// (migrations/202607101400_v2_positions.sql). WP1 + v0.4.0 = the packet's 41.
const V040_ADDITIONS = ['draft_shared', 'comments_shared', 'document_agreed'];

// ... plus two values added by intermediate migrations (also live in the
// deployed enum, so the crosswalk must cover them: 202607091500 and
// 202607100900 respectively).
const INTERMEDIATE_ADDITIONS = ['exclusivity_requested', 'exclusivity_extended'];

const ALL_OLD_EVENT_TYPES = [...WP1_ENUM_VALUES, ...V040_ADDITIONS, ...INTERMEDIATE_ADDITIONS];

const DISPOSITIONS = ['crosswalk', 'merge', 'adjudication', 'drop'];

// Registry dimensions that are first-class action columns
// (migrations/202607241003_v5_actions.sql); everything else goes to attrs
// jsonb. 'valence' column validates against the response_valence dimension.
const COLUMN_DIMENSIONS = {
  channel: 'channel',
  valence: 'response_valence',
  publicity: 'publicity',
  cause: 'cause',
  agreement_type: 'agreement_type',
  document_stage: 'document_stage',
};

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

function loadSeeds(seedsDir = DEFAULT_SEEDS_DIR) {
  return {
    actionTypes: readJson(path.join(seedsDir, 'action_types.json')),
    attributes: readJson(path.join(seedsDir, 'attributes.json')),
    boundaryRules: readJson(path.join(seedsDir, 'boundary_rules.json')),
  };
}

function seedIndexes(seeds) {
  const actionTypeKeys = new Set(seeds.actionTypes.action_types.map((t) => t.key));
  const familyByKey = new Map(seeds.actionTypes.action_types.map((t) => [t.key, t.family.id]));
  const dimensionValues = new Map();
  for (const d of seeds.attributes.dimensions) {
    dimensionValues.set(d.dimension, new Set(d.values.map((v) => v.key)));
  }
  const ruleIds = new Set(seeds.boundaryRules.boundary_rules.map((r) => r.rule_id));
  return { actionTypeKeys, familyByKey, dimensionValues, ruleIds };
}

/** The single disposition of an entry (validated to be exactly one). */
function dispositionOf(entry) {
  return entry.disposition;
}

/**
 * Validate one attrs map against the registry. `kind` is the documented F16
 * exception; every other key must resolve to a registry dimension (directly
 * or via the COLUMN_DIMENSIONS aliasing) with the value in its value set.
 */
function validateAttrs(attrs, targetType, crosswalk, idx, errors, ctx) {
  for (const [key, value] of Object.entries(attrs || {})) {
    if (key === 'kind') {
      if (!/^interest_/.test(targetType)) {
        errors.push(`${ctx}: 'kind' attr is only allowed on interest_* targets, got target ${targetType}`);
      }
      if (!crosswalk.interest_kind_values.includes(value)) {
        errors.push(`${ctx}: kind='${value}' not in crosswalk interest_kind_values`);
      }
      continue;
    }
    const dimension = COLUMN_DIMENSIONS[key] || key;
    const values = idx.dimensionValues.get(dimension);
    if (!values) {
      errors.push(`${ctx}: attr key '${key}' resolves to no attribute registry dimension`);
      continue;
    }
    if (!values.has(String(value))) {
      errors.push(`${ctx}: attr ${key}='${value}' not a registered value of dimension '${dimension}'`);
    }
  }
}

/**
 * Full crosswalk validation. Returns {ok, errors: []}. Pure.
 */
function validateCrosswalk(crosswalk, seeds) {
  const errors = [];
  const idx = seedIndexes(seeds);
  const entries = crosswalk.entries || {};

  // 1. Completeness + no strays: exactly one entry per old enum value.
  for (const oldType of ALL_OLD_EVENT_TYPES) {
    if (!entries[oldType]) errors.push(`missing entry for old event_type '${oldType}'`);
  }
  for (const oldType of Object.keys(entries)) {
    if (!ALL_OLD_EVENT_TYPES.includes(oldType)) {
      errors.push(`entry '${oldType}' is not a known old event_type enum value`);
    }
  }

  for (const [oldType, entry] of Object.entries(entries)) {
    const ctx = `entries.${oldType}`;

    // 2. Exactly one disposition, and flags consistent with it.
    if (!DISPOSITIONS.includes(entry.disposition)) {
      errors.push(`${ctx}: disposition must be one of ${DISPOSITIONS.join('|')}`);
      continue;
    }
    const flags = [entry.merge && 'merge', entry.adjudication && 'adjudication', entry.drop && 'drop'].filter(Boolean);
    if (flags.length > 1) errors.push(`${ctx}: multiple disposition flags set (${flags.join(', ')})`);
    if (flags.length === 1 && flags[0] !== entry.disposition) {
      errors.push(`${ctx}: disposition '${entry.disposition}' contradicts flag '${flags[0]}'`);
    }
    if (flags.length === 0 && entry.disposition !== 'crosswalk') {
      errors.push(`${ctx}: disposition '${entry.disposition}' requires its flag to be set`);
    }

    // 3. Rationale + amendment/taxonomy reference on every entry.
    if (!entry.rationale || !String(entry.rationale).trim()) errors.push(`${ctx}: rationale required`);
    if (!entry.ref || !String(entry.ref).trim()) errors.push(`${ctx}: ref (amendment/taxonomy reference) required`);

    // 4. Per-disposition shape.
    if (entry.disposition === 'crosswalk' || entry.disposition === 'merge') {
      if (!entry.action_type) {
        errors.push(`${ctx}: action_type required for ${entry.disposition} disposition`);
      } else if (!idx.actionTypeKeys.has(entry.action_type)) {
        errors.push(`${ctx}: target action_type '${entry.action_type}' not in action_types.json`);
      } else if (entry.action_type === 'open_world') {
        errors.push(`${ctx}: 'open_world' is the drop fallback, not a crosswalk target`);
      }
      if (!('attrs' in entry) || typeof entry.attrs !== 'object' || entry.attrs === null) {
        errors.push(`${ctx}: attrs object required (may be empty)`);
      } else {
        validateAttrs(entry.attrs, entry.action_type || '', crosswalk, idx, errors, ctx);
      }
      if (entry.candidates || entry.open_world) {
        errors.push(`${ctx}: ${entry.disposition} entries may not carry candidates/open_world`);
      }
    } else if (entry.disposition === 'adjudication') {
      if (!Array.isArray(entry.candidates) || entry.candidates.length < 2) {
        errors.push(`${ctx}: adjudication requires >= 2 candidates`);
      } else {
        for (const c of entry.candidates) {
          if (!idx.actionTypeKeys.has(c.action_type)) {
            errors.push(`${ctx}: candidate '${c.action_type}' not in action_types.json`);
          }
          if (!idx.ruleIds.has(c.rule_ref)) {
            errors.push(`${ctx}: candidate rule_ref '${c.rule_ref}' not in boundary_rules.json`);
          }
        }
      }
      if (entry.action_type) errors.push(`${ctx}: adjudication entries carry no action_type`);
    } else if (entry.disposition === 'drop') {
      const ow = entry.open_world;
      if (!ow || typeof ow !== 'object') {
        errors.push(`${ctx}: drop requires an open_world block (proposed_label/family/candidates)`);
      } else {
        if (!ow.proposed_label) errors.push(`${ctx}: open_world.proposed_label required`);
        if (!/^F([1-9]|1[0-6])$/.test(ow.proposed_family || '')) {
          errors.push(`${ctx}: open_world.proposed_family must be F1..F16`);
        }
        if (!Array.isArray(ow.candidates) || ow.candidates.length < 1) {
          errors.push(`${ctx}: open_world.candidates must name at least one candidate label`);
        } else {
          for (const c of ow.candidates) {
            if (!idx.actionTypeKeys.has(c.action_type)) {
              errors.push(`${ctx}: open_world candidate '${c.action_type}' not in action_types.json`);
            }
            if (c.rule_ref && !idx.ruleIds.has(c.rule_ref)) {
              errors.push(`${ctx}: open_world candidate rule_ref '${c.rule_ref}' not in boundary_rules.json`);
            }
          }
        }
      }
      if (entry.action_type) errors.push(`${ctx}: drop entries carry no action_type`);
    }

    // 5. participant_role_mapping values, when present, must be valid roles.
    const roleMap = entry.participant_role_mapping || crosswalk.default_participant_role_mapping;
    for (const [dir, role] of Object.entries(roleMap || {})) {
      if (!['actor', 'counterparty', 'on_behalf_of', 'subject', 'present'].includes(role)) {
        errors.push(`${ctx}: participant role '${role}' (direction '${dir}') invalid`);
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

/**
 * Load + validate. Throws on validation failure unless {lenient} is set.
 * Pure aside from reading the named files.
 */
function loadCrosswalk({ crosswalkPath = DEFAULT_CROSSWALK_PATH, seedsDir = DEFAULT_SEEDS_DIR, lenient = false } = {}) {
  const crosswalk = readJson(crosswalkPath);
  const seeds = loadSeeds(seedsDir);
  const result = validateCrosswalk(crosswalk, seeds);
  if (!result.ok && !lenient) {
    const err = /** @type {Error & {errors?: string[]}} */ (new Error(`crosswalk validation failed:\n  ${result.errors.join('\n  ')}`));
    err.errors = result.errors;
    throw err;
  }
  return { crosswalk, seeds, validation: result };
}

/** Split a crosswalk attrs map into {columns, attrs} per the v5 DDL. */
function routeAttrs(attrsMap) {
  const columns = {};
  const attrs = {};
  for (const [key, value] of Object.entries(attrsMap || {})) {
    if (key in COLUMN_DIMENSIONS) columns[key] = value;
    else attrs[key] = value;
  }
  return { columns, attrs };
}

module.exports = {
  WP1_ENUM_VALUES,
  V040_ADDITIONS,
  INTERMEDIATE_ADDITIONS,
  ALL_OLD_EVENT_TYPES,
  DISPOSITIONS,
  COLUMN_DIMENSIONS,
  DEFAULT_CROSSWALK_PATH,
  DEFAULT_SEEDS_DIR,
  loadSeeds,
  loadCrosswalk,
  validateCrosswalk,
  dispositionOf,
  routeAttrs,
};
